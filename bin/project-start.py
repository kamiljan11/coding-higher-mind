#!/usr/bin/env python3
"""project-start: checks to run before work starts in a project repository (uzytkownik 2026-12-05).

Before coding in a repo, three things that cost money or disk when skipped:
1. CI cost: the repo runs GitHub Actions but is not connected to the laptop CI VM (tools/ci-vm/repos.conf), so its PR
   jobs pay GitHub minutes; or it is connected and ci-vm.service is not running, so its PR jobs wait.
2. Old work: git worktrees left behind. Offline mode only counts the clean, idle ones. `--clean` (needs GITHUB_Token,
   through the Infisical bridge) asks GitHub for each branch's PR and removes a worktree only when ALL hold: its PR is
   merged or closed (detached HEAD: no PR needed), no tracked or untracked change, no ignored file outside the build
   allowlist (an .env.local is never lost), its HEAD commit exists on a remote branch, idle >= IDLE_H hours, not in the
   keep list. The branch itself stays (`git worktree remove`, never `--force`). It also lists open PRs: merge or close
   them before new work, instead of piling new branches on old ones.
3. Duplicates: another clone of the same GitHub repo elsewhere on disk (SCAN_ROOTS; env PROJECT_START_SCAN =
   colon-separated folders, default ~/src:~/Documents:~/Dane) = work in one place.

Observe only: nothing blocks. Consumer: hooks/session-context.js (offline mode, a few lines at session start).
Pre-push gate CI_MINUTES (blocks, uzytkownik 2026-12-06): project-start.py --repo PATH --push-check URL (git-hooks/pre-push).
Usage: project-start.py --repo PATH [--clean] [--json]. Exit 0 = nothing to report, 1 = report printed,
2 = tool error (not a git repo, API error).
Clean run: infisical run --env=dev -- \\
  python3 ~/.claude/bin/project-start.py --repo PATH --clean
"""
import argparse
import calendar
import http.client
import importlib.util
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

PG = Path(__file__).resolve().parent.parent
# Gate inputs have no env override (security-review SEC-2: PROJECT_START_*=<file> switched the gate off). Tests patch them.
REPOS_CONF = PG / "tools" / "ci-vm" / "repos.conf"
KEEP_CONF = Path(os.environ.get("PROJECT_START_KEEP", PG / "tools" / "project-start" / "keep.conf"))
HOSTED_OK = PG / "tools" / "project-start" / "hosted-ok.conf"
API_TIMEOUT_S = 4
PRIVACY_CACHE = PG / "logs" / "ci-minutes-privacy.json"
PUBLIC_TTL_S = 86400  # a cached "public" is re-checked daily: a repo made private must not pass for a week (code-review C6)
PRIVACY_TTL_S = 86400  # a cached "private" is re-checked daily too (a 404 that became a public repo); older entries
# are used only when the API fails, which keeps the gate alive when the anonymous limit (60/h) runs out (review r2)
HOME = Path.home()
SCAN_ROOTS = [Path(p) for p in os.environ.get("PROJECT_START_SCAN", f"{HOME}/src:{HOME}/Documents:{HOME}/Dane").split(":")]
SCAN_DEPTH = 4
SCAN_BUDGET_S = 1.5
IDLE_H = 24
BUILD_IGNORED = re.compile(r"(^|/)(node_modules|\.next|\.gates|\.release|\.turbo|dist|build|coverage|test-results|"
                           r"playwright-report|supabase/\.temp|\.vercel)(/|$)|next-env\.d\.ts$|\.tsbuildinfo$")
PRUNE_DIRS = {"node_modules", ".git", ".next", ".cache", "dist", "build", ".venv", "venv", "__pycache__", "worktrees"}


def git(repo, *args, timeout=10):
    r = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True, timeout=timeout, check=False)
    return r.returncode, r.stdout.strip()


def slug(url: str) -> str | None:
    """owner/name of a github.com remote URL (https, ssh://, scp-like), else None. Host anchored (no evilgithub.com);
    names limited to GitHub's own characters, so nothing else reaches a message or the API URL."""
    m = re.search(r"^(?:https?://(?:[^@/\s]+@)?|ssh://(?:[^@/\s]+@)?|[^@/\s]+@)?(?:ssh\.|www\.)?github\.com\.?(?::443)?[:/]"
                  r"([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?/?$", url or "", re.IGNORECASE)  # hosts are case-insensitive
    return f"{m.group(1)}/{m.group(2)}" if m else None


def github_slug(url: str) -> str | None:
    """slug() plus SSH host aliases (`gh:o/r` with `Host gh` -> github.com in ~/.ssh/config; security-review SEC-3)."""
    s = slug(url)
    if s:
        return s
    m = re.match(r"^(?:ssh://)?(?:([^@/\s:]+)@)?([A-Za-z0-9][A-Za-z0-9_.-]*)(?::\d+)?[:/]([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?/?$", url or "")
    if not m or "://" in (url or "") and not url.startswith("ssh://"):
        return None
    try:
        r = subprocess.run(["ssh", "-G", m.group(2)], capture_output=True, text=True, timeout=3, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return None
    host = next((ln.split()[1] for ln in r.stdout.splitlines() if ln.startswith("hostname ")), "")
    return f"{m.group(3)}/{m.group(4)}" if host.lower() in ("github.com", "ssh.github.com") else None


def github_host(url: str) -> bool:
    """Is the remote's HOST GitHub, whatever the path looks like? Host only, so odd paths cannot hide a GitHub push."""
    u = (url or "").strip()
    if "://" in u:
        host = urllib.parse.urlsplit(u).hostname or ""
    else:
        m = re.match(r"^(?:[^@/\s:]+@)?([^/\s:]+):", u)  # scp-like user@host:path
        host = m.group(1) if m else ""
    host = host.lower().rstrip(".")
    return host.removeprefix("www.") in ("github.com", "ssh.github.com")


def lines_of(path: Path) -> list[str]:
    try:
        return [ln.strip() for ln in path.read_text().splitlines() if ln.strip() and not ln.lstrip().startswith("#")]
    except OSError:
        return []


def has_workflows(top: Path) -> bool:
    wf = top / ".github" / "workflows"
    return wf.is_dir() and any(wf.glob("*.y*ml"))


def ci_check(top: Path, repo: str | None, has_origin: bool = True) -> list[str]:
    if not has_workflows(top):
        return []
    if not repo:
        # No remote yet (e.g. a new local project): the first push to a private GitHub repo starts paying minutes.
        return [] if has_origin else [("[CI-VM] this repo has GitHub Actions workflows and no remote yet. Before the first push "
                                       "to a private GitHub repo: skill ci-vm › Connect a repository, or the pre-push gate "
                                       "CI_MINUTES stops the push.")]
    connected = [ln.strip() for ln in REPOS_CONF.read_text().splitlines()]  # missing file = tool error (rc 2), not "not connected"
    if repo not in connected:
        return [(f"[CI-VM] {repo} runs GitHub Actions but is not connected to the laptop CI VM: its PR jobs pay GitHub "
                 "minutes. Before new work: skill ci-vm › Connect a repository (repos.conf + runs-on + variables).")]
    r = subprocess.run(["systemctl", "--user", "is-active", "ci-vm.service"], capture_output=True, text=True,
                       timeout=2, check=False)
    if r.stdout.strip() != "active":
        return [(f"[CI-VM] {repo} is connected but ci-vm.service is {r.stdout.strip() or 'unknown'}: its PR jobs wait "
                 "in Queued. Start: systemctl --user start ci-vm.service")]
    return []


def _cache() -> dict:
    try:
        data = json.loads(PRIVACY_CACHE.read_text())
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def is_private(repo: str, fetch=None, now=None) -> bool:
    """True when GitHub does not show the repo to an anonymous caller (404 = private or not created yet).
    Unauthenticated on purpose: no token in a git hook. A verdict from the last PRIVACY_TTL_S comes from the cache, so the
    API limit does not switch the gate off. Any other answer raises = tool error, never a verdict."""
    now = time.time() if now is None else now
    key = repo.lower()
    cached = _cache().get(key)
    if not (isinstance(cached, dict) and isinstance(cached.get("at"), (int, float)) and isinstance(cached.get("private"), bool)):
        cached = None  # a malformed entry is no verdict (verifier 2026-12-06: str `at` raised TypeError = false block)
    if cached and now - cached["at"] < (PRIVACY_TTL_S if cached["private"] else PUBLIC_TTL_S):
        return cached["private"]
    try:
        verdict = _ask_github(repo, fetch)
    except (OSError, ValueError, http.client.HTTPException):
        if cached:
            return cached["private"]  # API down or limit hit: an older verdict beats letting the push through
        raise
    cache = _cache()
    cache[key] = {"private": verdict, "at": now}
    try:
        PRIVACY_CACHE.parent.mkdir(parents=True, exist_ok=True)
        tmp = PRIVACY_CACHE.with_suffix(".tmp")
        tmp.write_text(json.dumps(cache))
        tmp.replace(PRIVACY_CACHE)
    except OSError:
        pass  # no cache = next push asks again; the verdict itself stands
    return verdict


def _github_fetch(url):
    req = urllib.request.Request(url, headers={"Accept": "application/vnd.github+json", "User-Agent": "pg-project-start"})
    try:
        # No proxy from the environment (security-review SEC-4: HTTPS_PROXY=<dead port> forced a tool error = pass).
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(req, timeout=API_TIMEOUT_S) as r:
            return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, None


def _ask_github(repo: str, fetch=None) -> bool:
    if fetch is None:
        fetch = _github_fetch
    status, data = fetch(f"https://api.github.com/repos/{repo}")
    if status == 404:
        return True
    if status == 200 and isinstance(data, dict) and "private" in data:
        return bool(data["private"])
    raise ValueError(f"GitHub API answered {status} for {repo}" + (" (anonymous rate limit?)" if status in (403, 429) else ""))


def push_check(top: Path, url: str, fetch=None) -> tuple[int, str]:
    """Pre-push gate CI_MINUTES (uzytkownik 2026-12-06: no needless costs while we work on a project).
    1 = a push to a PRIVATE GitHub repo with Actions workflows that is neither connected to the laptop CI VM nor listed in
    hosted-ok.conf: its jobs pay GitHub minutes. 0 = fine (public repos have free minutes; non-GitHub remotes do not run
    GitHub Actions). Tool errors raise (caller: exit 2, the hook lets the push through and logs `skipped`)."""
    if not has_workflows(top):
        return 0, ""
    repo = github_slug(url)
    if not repo:
        if github_host(url):
            # GitHub host, path we cannot read (`//o/r`, `%2D`): fail closed, not a silent pass (verifier r3, security-3).
            # The URL itself is not printed: it may carry a token (https://user:TOKEN@github.com/...) — ops-review OPS-10.
            return 1, ("[pre-push] CI_MINUTES: push to a GitHub remote whose owner/repo could not be read; write the "
                       "remote as https://github.com/OWNER/REPO.git. | BLOCKED: unreadable GitHub remote.")
        return 0, ""
    key = repo.lower()  # GitHub owner/name are case-insensitive
    if key in [ln.strip().lower() for ln in REPOS_CONF.read_text().splitlines()]:
        return 0, ""
    if key in [ln.split()[0].lower() for ln in lines_of(HOSTED_OK)]:
        return 0, ""
    if not is_private(repo, fetch):
        return 0, ""
    return 1, (f"[pre-push] CI_MINUTES: {repo} is private (or not visible anonymously, 404: check the remote for a typo), runs GitHub Actions and is not connected to the laptop CI VM: "
               "every PR job pays GitHub minutes. Connect it first: skill ci-vm › Connect a repository (repos.conf + runs-on). "
               "Hosted runners on purpose = uzytkownik adds a line with the reason to ~/.claude/tools/project-start/hosted-ok.conf. "
               "One push now: only uzytkownik, with the chat phrase `pozwol ALLOW_CI_MINUTES` (level C), then the push with "
               "ALLOW_CI_MINUTES=1. | BLOCKED: private repo with Actions "
               "not on the CI VM.")


def worktrees(top: Path) -> list[dict]:
    _, out = git(top, "worktree", "list", "--porcelain")
    items = []
    for blk in out.split("\n\n"):
        d = {}
        for ln in blk.splitlines():
            k, _, v = ln.partition(" ")
            d[k] = v
        if "worktree" in d and Path(d["worktree"]).resolve() != top.resolve():
            items.append({"path": d["worktree"], "head": d.get("HEAD", ""),
                          "branch": d.get("branch", "").removeprefix("refs/heads/") or None})
    return items


def idle_hours(path: str) -> float:
    newest = 0.0
    for root, dirs, files in os.walk(path):
        dirs[:] = [x for x in dirs if x not in PRUNE_DIRS]
        for f in files:
            try:
                newest = max(newest, os.path.getmtime(os.path.join(root, f)))
            except OSError:
                continue
    return (time.time() - newest) / 3600 if newest else 1e9


def state(wt: dict) -> dict:
    """Local facts of a worktree: changes, risky ignored files, HEAD on a remote, idle hours."""
    _, st = git(wt["path"], "status", "--porcelain", "--ignored")
    changed = [ln for ln in st.splitlines() if ln and not ln.startswith("!!")]
    risky = [ln[3:] for ln in st.splitlines() if ln.startswith("!!") and not BUILD_IGNORED.search(ln[3:].rstrip("/"))]
    _, remote = git(wt["path"], "branch", "-r", "--contains", wt["head"]) if wt["head"] else (1, "")
    return {"changed": len(changed), "risky_ignored": risky, "on_remote": bool(remote), "idle_h": idle_hours(wt["path"])}


def clean_reason(wt: dict, st: dict, pr_state: str | None, keep: list[str], check_pr: bool = True) -> str | None:
    """None = safe to remove; else why the worktree stays. check_pr=False (offline): local checks only."""
    if any(Path(wt["path"]).resolve() == Path(k).expanduser().resolve() for k in keep):
        return "in keep list"
    if st["changed"]:
        return f"{st['changed']} uncommitted change(s)"
    if st["risky_ignored"]:
        return "ignored files outside build output: " + ", ".join(st["risky_ignored"][:3])
    if not st["on_remote"]:
        return "HEAD commit not on any remote branch"
    if st["idle_h"] < IDLE_H:
        return f"used {st['idle_h']:.0f} h ago"
    if check_pr and wt["branch"] and pr_state not in ("merged", "closed"):
        return f"PR {pr_state or 'none'}"
    return None


def pr_of(repo: str, branch: str, call) -> str | None:
    owner = repo.split("/")[0]
    prs = call(f"/repos/{repo}/pulls?state=all&head={owner}:{urllib.parse.quote(branch, safe='')}&per_page=5")
    if not prs:
        return None
    p = max(prs, key=lambda x: x["number"])
    return "merged" if p.get("merged_at") else p["state"]


def open_prs(repo: str, call) -> list[str]:
    prs = call(f"/repos/{repo}/pulls?state=open&per_page=100")
    now = time.time()
    out = [] if len(prs) < 100 else ["(100+ open, first page only)"]
    for p in prs:
        age = (now - calendar.timegm(time.strptime(p["created_at"], "%Y-%m-%dT%H:%M:%SZ"))) / 86400
        out.append(f"#{p['number']} {p['head']['ref']} ({age:.0f} d)")
    return out


def load_ghapi():
    spec = importlib.util.spec_from_file_location("ghapi", PG / "tools" / "ci-vm" / "ghapi.py")
    if spec is None or spec.loader is None:
        raise OSError("tools/ci-vm/ghapi.py not found")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def duplicates(top: Path, repo: str | None) -> list[str]:
    if not repo:
        return []
    found, start = [], time.time()
    for root in SCAN_ROOTS:
        base = len(root.parts)
        for cur, dirs, _ in os.walk(root):
            if time.time() - start > SCAN_BUDGET_S:
                return found
            p = Path(cur)
            if (p / ".git" / "config").is_file() and p.resolve() != top.resolve():
                try:
                    cfg = (p / ".git" / "config").read_text(errors="replace")
                except OSError:
                    cfg = ""
                if any(slug(u) == repo for u in re.findall(r"url\s*=\s*(\S+)", cfg)):
                    found.append(str(p))
            dirs[:] = [] if len(p.parts) - base >= SCAN_DEPTH else [x for x in dirs if x not in PRUNE_DIRS and not x.startswith(".")]
    return found


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", required=True)
    ap.add_argument("--clean", action="store_true")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--push-check", metavar="URL", help="pre-push gate CI_MINUTES for a push to URL")
    a = ap.parse_args(argv)
    removed: list[str] = []
    try:
        if a.push_check is not None:
            rc, top = git(a.repo, "rev-parse", "--show-toplevel")
            if rc != 0:
                print(f"project-start: not a git repository: {a.repo}", file=sys.stderr)
                return 2
            try:
                code, msg = push_check(Path(top), a.push_check)
            except (OSError, ValueError, TypeError, KeyError, http.client.HTTPException, subprocess.TimeoutExpired) as e:
                # gate contract: network/API/parse trouble = tool error (2), never a block (1); URLError is an OSError
                print(f"project-start: push-check tool error {e!r}", file=sys.stderr)
                return 2
            if msg:
                print(msg, file=sys.stderr)
            return code
        return run(a, removed)
    except (urllib.error.URLError, TimeoutError, KeyError, ValueError, OSError, subprocess.TimeoutExpired) as e:
        # Contract: 2 = tool error, never a report. Say what --clean already removed before it stopped.
        print(f"project-start: tool error {e!r}" + (f"; already removed: {', '.join(removed)}" if removed else ""),
              file=sys.stderr)
        return 2


def run(a, removed: list[str]) -> int:
    rc, top = git(a.repo, "rev-parse", "--show-toplevel")
    if rc != 0:
        print(f"project-start: not a git repository: {a.repo}", file=sys.stderr)
        return 2
    top = Path(top)
    _, common = git(top, "rev-parse", "--path-format=absolute", "--git-common-dir")
    main_top = Path(common).parent if common.endswith(".git") else top  # run from a worktree -> its main checkout
    _, url = git(main_top, "remote", "get-url", "origin")
    repo = slug(url)
    if a.clean and not repo:
        print("project-start: --clean needs a github.com origin", file=sys.stderr)
        return 2
    report = {"repo": repo, "ci": ci_check(main_top, repo, has_origin=bool(url)), "duplicates": duplicates(main_top, repo),
              "worktrees": [], "removed": removed, "open_prs": []}
    keep = lines_of(KEEP_CONF)
    call = load_ghapi().call if a.clean else None  # host tool, token from the Infisical bridge
    for wt in worktrees(main_top):
        st = state(wt)
        pr = pr_of(repo, wt["branch"], call) if (call and repo and wt["branch"]) else None
        why = clean_reason(wt, st, pr, keep, check_pr=call is not None)
        report["worktrees"].append({**wt, **st, "pr": pr, "keep_reason": why})
        if call and why is None:
            r, _ = git(main_top, "worktree", "remove", wt["path"], timeout=120)
            if r == 0:
                removed.append(wt["path"])
            else:
                report["worktrees"][-1]["keep_reason"] = "git worktree remove failed (locked?)"
    if call and repo:
        report["open_prs"] = open_prs(repo, call)
    if a.json:
        print(json.dumps(report, indent=1))
        return 1 if (report["ci"] or report["duplicates"] or report["removed"] or report["open_prs"]) else 0
    out = list(report["ci"])
    if report["duplicates"]:
        out.append(f"[PROJECT-START] Other clones of {repo}: {', '.join(report['duplicates'])} - work in one place "
                   "(check them for unpushed work, then remove the extra clone).")
    if call:
        kept = [w for w in report["worktrees"] if w["keep_reason"]]
        out.append(f"[PROJECT-START] Worktrees: removed {len(report['removed'])}, kept {len(kept)}"
                   + (": " + "; ".join(f"{Path(w['path']).name} ({w['keep_reason']})" for w in kept[:12]) if kept else ""))
        if report["open_prs"]:
            out.append(f"[PROJECT-START] Open PRs {len(report['open_prs'])}: {', '.join(report['open_prs'][:10])} - "
                       "merge or close these before starting new work on the same area.")
    else:
        idle = [w for w in report["worktrees"] if not w["keep_reason"]]
        if idle:
            out.append(f"[PROJECT-START] {len(idle)} worktree(s) clean, pushed and idle >= {IDLE_H} h. Before new work run "
                       "(removes only merged/closed, pushed, clean ones; lists open PRs): cd ~/infisical && python3 "
                       "infisical run --env=dev -- python3 ~/.claude/bin/project-start.py "
                       f"--repo {main_top} --clean")
    if out:
        print("\n".join(out))
    return 1 if out else 0


if __name__ == "__main__":
    sys.exit(main())
