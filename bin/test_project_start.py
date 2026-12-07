#!/usr/bin/env python3
"""Tests of bin/project-start.py on throwaway git repos with a fake GitHub API: no network, no token.
Covers which worktrees --clean removes (only merged/closed PR, clean, pushed, idle, not kept) and which it keeps,
the CI VM hint, duplicate clones and the exit-code contract (0 nothing / 1 report / 2 tool error)."""
import contextlib
import importlib.util
import io
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("project_start", HERE / "project-start.py")
assert spec and spec.loader
ps = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ps)

FAILS = []
OLD = time.time() - 72 * 3600


def check(name: str, ok: bool, detail: object = "") -> None:
    print(("ok   " if ok else "FAIL ") + name + ("" if ok else f"  -> {detail}"))
    if not ok:
        FAILS.append(name)


def sh(cwd, *args):
    subprocess.run(args, cwd=cwd, check=True, capture_output=True)


def age(path):
    for root, dirs, files in os.walk(path):
        dirs[:] = [d for d in dirs if d != ".git"]
        for f in files:
            os.utime(os.path.join(root, f), (OLD, OLD))


def make_repo(tmp: Path) -> Path:
    main = tmp / "src" / "app"
    main.mkdir(parents=True)
    sh(main, "git", "init", "-q", "-b", "main")
    sh(main, "git", "config", "user.email", "t@t")
    sh(main, "git", "config", "user.name", "t")
    sh(main, "git", "config", "core.hooksPath", "/dev/null")  # throwaway repo: no global PG commit hooks
    sh(main, "git", "config", "commit.gpgsign", "false")
    (main / ".gitignore").write_text("node_modules/\n.env*\n")
    (main / "a.txt").write_text("a\n")
    sh(main, "git", "add", ".")
    sh(main, "git", "commit", "-qm", "init")
    sh(main, "git", "remote", "add", "origin", "https://github.com/o/app.git")
    return main


def add_wt(main: Path, name: str, pushed=True, detached=False) -> Path:
    wt = main / ".claude" / "worktrees" / name
    if detached:
        sh(main, "git", "worktree", "add", "-q", "--detach", str(wt))
    else:
        sh(main, "git", "worktree", "add", "-q", "-b", name, str(wt))
    (wt / f"{name}.txt").write_text(name)
    sh(wt, "git", "add", ".")
    sh(wt, "git", "commit", "-qm", name)
    if pushed:
        head = subprocess.run(["git", "-C", str(wt), "rev-parse", "HEAD"], capture_output=True, text=True, check=True)
        sh(main, "git", "update-ref", f"refs/remotes/origin/{name}", head.stdout.strip())
    return wt


def fake_api(states: dict, fail=False):
    def call(path, method="GET", body=None, agent="x"):
        if fail:
            raise urllib.error.URLError("offline")
        if "state=open" in path:
            return [{"number": 9, "head": {"ref": "feat-open"}, "created_at": "2026-12-01T00:00:00Z"}]
        br = path.split("head=o:")[1].split("&")[0]
        st = states.get(br)
        if st is None:
            return []
        return [{"number": 1, "state": "closed" if st == "merged" else st, "merged_at": "x" if st == "merged" else None}]
    return call


def run(argv, call=None, env=None):
    out, err = io.StringIO(), io.StringIO()
    patches: list[contextlib.AbstractContextManager] = [mock.patch.dict(os.environ, env or {})]
    if call:
        patches.append(mock.patch.object(ps, "load_ghapi", return_value=mock.Mock(call=call)))
    with contextlib.ExitStack() as st:
        for p in patches:
            st.enter_context(p)
        st.enter_context(contextlib.redirect_stdout(out))
        st.enter_context(contextlib.redirect_stderr(err))
        rc = ps.main(argv)
    return rc, out.getvalue(), err.getvalue()


with tempfile.TemporaryDirectory() as t:
    tmp = Path(t)
    main = make_repo(tmp)
    rc, out, _ = run(["--repo", str(main)])
    check("no workflows, no worktrees -> rc 0, silent", rc == 0 and not out, (rc, out))

    wts = {
        "merged": add_wt(main, "merged"),
        "closed": add_wt(main, "closed"),
        "open": add_wt(main, "open"),
        "dirty": add_wt(main, "dirty"),
        "envfile": add_wt(main, "envfile"),
        "nodemods": add_wt(main, "nodemods"),
        "unpushed": add_wt(main, "unpushed", pushed=False),
        "kept": add_wt(main, "kept"),
        "recent": add_wt(main, "recent"),
        "detached": add_wt(main, "detached", detached=True),
    }
    (wts["dirty"] / "a.txt").write_text("changed\n")
    (wts["envfile"] / ".env.local").write_text("X=1\n")
    (wts["nodemods"] / "node_modules").mkdir()
    (wts["nodemods"] / "node_modules" / "m.js").write_text("")
    for name, p in wts.items():
        if name != "recent":
            age(p)

    rc, out, _ = run(["--repo", str(main)])
    check("offline: idle clean worktrees counted, --clean command printed", rc == 1 and "--clean" in out and "worktree(s)" in out, out)
    check("offline: nothing removed", all(p.exists() for p in wts.values()))

    keep = tmp / "keep"
    keep.write_text(str(wts["kept"]) + "\n")
    states = {n: "merged" for n in wts}
    states.update({"closed": "closed", "open": "open"})
    with mock.patch.object(ps, "KEEP_CONF", keep):
        rc, out, _ = run(["--repo", str(main), "--clean"], call=fake_api(states))
    gone = {n for n, p in wts.items() if not p.exists()}
    check("clean: removes merged, closed, node_modules-only, detached-on-remote",
          gone == {"merged", "closed", "nodemods", "detached"}, sorted(gone))
    check("clean: open PR kept", "open (PR open)" in out, out)
    check("clean: uncommitted change kept", "dirty (1 uncommitted" in out, out)
    check("clean: ignored .env.local kept", "envfile (ignored files outside build output: .env.local" in out, out)
    check("clean: unpushed HEAD kept", "unpushed (HEAD commit not on any remote" in out, out)
    check("clean: keep list honoured", "kept (in keep list)" in out, out)
    check("clean: recently used kept", "recent (used 0 h ago)" in out, out)
    check("clean: open PRs listed", "Open PRs 1: #9 feat-open" in out, out)
    branches = subprocess.run(["git", "-C", str(main), "branch"], capture_output=True, text=True, check=True).stdout
    check("clean: branches of removed worktrees stay", "merged" in branches and "closed" in branches, branches)

    rc, _, err = run(["--repo", str(main), "--clean"], call=fake_api({}, fail=True))
    check("clean: API error -> rc 2", rc == 2 and "tool error" in err, (rc, err))
    with mock.patch.object(ps.subprocess, "run", side_effect=subprocess.TimeoutExpired("git", 10)):
        rc, out, err = run(["--repo", str(main)])
    check("local tool timeout -> rc 2, no report", rc == 2 and not out and "tool error" in err, (rc, out, err))
    w2 = add_wt(main, "mid1")
    age(w2)
    w3 = add_wt(main, "mid2")
    age(w3)

    def half_api(path, method="GET", body=None, agent="x"):
        if "head=o:mid2" in path:
            raise urllib.error.URLError("dropped")
        if "head=o:mid1" in path:
            return [{"number": 2, "state": "closed", "merged_at": "x"}]
        return [{"number": 3, "state": "open", "merged_at": None}]
    rc, out, err = run(["--repo", str(main), "--clean"], call=half_api)
    check("API error mid --clean -> rc 2 and names what was already removed",
          rc == 2 and "already removed" in err and "mid1" in err, (rc, err))
    rc, _, err = run(["--repo", str(tmp / "nope")])
    check("not a git repo -> rc 2", rc == 2, (rc, err))

    wf = main / ".github" / "workflows"
    wf.mkdir(parents=True)
    (wf / "ci.yml").write_text("on: pull_request\n")
    conf = tmp / "repos.conf"
    conf.write_text("# none\n")
    with mock.patch.object(ps, "REPOS_CONF", conf), mock.patch.object(ps, "SCAN_ROOTS", []):
        rc, out, _ = run(["--repo", str(main)])
    check("workflows + not connected -> CI-VM hint", rc == 1 and "[CI-VM] o/app" in out and "not connected" in out, out)
    conf.write_text("o/app\n")
    inactive = mock.Mock(stdout="inactive\n")
    with mock.patch.object(ps, "REPOS_CONF", conf), mock.patch.object(ps, "SCAN_ROOTS", []), \
            mock.patch.object(ps.subprocess, "run", return_value=inactive):
        lines = ps.ci_check(main, "o/app")
    check("connected + service inactive -> start hint", len(lines) == 1 and "systemctl --user start" in lines[0], lines)

    # Pre-push gate CI_MINUTES: private + workflows + not connected + not in hosted-ok -> 1; everything else 0; API oddity -> raise.
    hosted = tmp / "hosted-ok.conf"
    hosted.write_text("# none\n")
    priv = lambda url: (404, None)
    pub = lambda url: (200, {"private": False})
    with mock.patch.object(ps, "REPOS_CONF", conf), mock.patch.object(ps, "HOSTED_OK", hosted), \
            mock.patch.object(ps, "PRIVACY_CACHE", tmp / "nocache" / "p.json"), mock.patch.object(ps, "PRIVACY_TTL_S", 0):
        conf.write_text("# none\n")
        rc, msg = ps.push_check(main, "git@github.com:o/app.git", fetch=priv)
        check("push: private + workflows + not connected -> blocked", rc == 1 and "CI_MINUTES" in msg and "ALLOW_CI_MINUTES=1" in msg, (rc, msg))
        check("push: public repo -> free minutes, passes", ps.push_check(main, "https://github.com/o/app", fetch=pub) == (0, ""))
        check("push: non-GitHub remote -> passes", ps.push_check(main, "https://gitlab.com/o/app.git", fetch=priv) == (0, ""))
        hosted.write_text("o/app  # needs macOS runner, uzytkownik 2026-12-06\n")
        check("push: listed in hosted-ok -> passes", ps.push_check(main, "git@github.com:o/app.git", fetch=priv) == (0, ""))
        hosted.write_text("# none\n")
        conf.write_text("o/app\n")
        check("push: connected to CI VM -> passes", ps.push_check(main, "git@github.com:o/app.git", fetch=priv) == (0, ""))
        conf.write_text("# none\n")
        try:
            with mock.patch.object(ps, "PRIVACY_CACHE", tmp / "empty-cache.json"):
                ps.push_check(main, "git@github.com:o/app.git", fetch=lambda url: (403, None))
            check("push: rate limit 403 -> tool error, not a verdict", False, "no exception")
        except ValueError:
            check("push: rate limit 403 -> tool error, not a verdict", True)
        for odd in ("https://github.com//o/app", "https://github.com/o/app%2Dx", "https://WWW.GitHub.com./o//app"):
            rc, msg = ps.push_check(main, odd, fetch=priv)
            check(f"push: unreadable GitHub path {odd} -> fail closed", rc == 1 and "could not be read" in msg, (rc, msg))
        rc, msg = ps.push_check(main, "https://user:ghp_SECRET123@github.com//o/r.git", fetch=priv)
        check("push: fail-closed message never echoes the URL (token)", rc == 1 and "SECRET" not in msg, msg)
        check("push: GitLab with odd path -> passes", ps.push_check(main, "https://gitlab.com//o/app", fetch=priv) == (0, ""))
        nowf = tmp / "nowf"
        nowf.mkdir()
        check("push: no workflows -> passes", ps.push_check(nowf, "git@github.com:o/app.git", fetch=priv) == (0, ""))
    with mock.patch.object(ps, "REPOS_CONF", conf), mock.patch.object(ps, "HOSTED_OK", hosted):
        conf.write_text("O/App\n")
        check("push: case-insensitive match with repos.conf",
              ps.push_check(main, "git@github.com:o/app.git", fetch=priv) == (0, ""))
        conf.write_text("# none\n")
        # main() exit contract for --push-check: verdict 1, unexpected error 2 (never a false block)
        with mock.patch.object(ps, "is_private", return_value=True):
            rc, _, err = run(["--repo", str(main), "--push-check", "git@github.com:o/app.git"])
        check("--push-check verdict -> rc 1 with CI_MINUTES on stderr", rc == 1 and "CI_MINUTES" in err, (rc, err))
        with mock.patch.object(ps, "is_private", side_effect=__import__("http.client").client.IncompleteRead(b"")):
            rc, _, err = run(["--repo", str(main), "--push-check", "git@github.com:o/app.git"])
        check("--push-check unexpected error -> rc 2, not a block", rc == 2 and "tool error" in err, (rc, err))
    # Privacy cache (ops OPS-1, security SEC-4): fresh verdict from cache, API not asked; API error -> older verdict.
    cache = tmp / "privacy.json"
    calls = []
    def counting(url):
        calls.append(url)
        return 404, None
    with mock.patch.object(ps, "PRIVACY_CACHE", cache):
        first = ps.is_private("o/Cached", fetch=counting, now=1000.0)
        second = ps.is_private("o/cached", fetch=counting, now=2000.0)
        check("cache: second check within TTL does not ask GitHub", first and second and len(calls) == 1, calls)
        late = 1000.0 + ps.PRIVACY_TTL_S + 1
        check("cache: API limit after TTL -> older verdict, not a pass",
              ps.is_private("o/cached", fetch=lambda url: (403, None), now=late) is True)
        try:
            ps.is_private("o/never-seen", fetch=lambda url: (403, None), now=late)
            check("cache: unseen repo + API limit -> tool error", False, "no exception")
        except ValueError:
            check("cache: unseen repo + API limit -> tool error", True)
        cache.write_text('{"o/bad": {"private": true, "at": "yesterday"}}')
        check("cache: malformed entry is ignored, API asked", ps.is_private("o/bad", fetch=lambda url: (200, {"private": False}), now=late) is False)
        cache.write_text('{"o/pub": {"private": false, "at": 1000.0}}')
        check("cache: 'public' older than a day is asked again", ps.is_private("o/pub", fetch=lambda url: (404, None),
              now=1000.0 + ps.PUBLIC_TTL_S + 1) is True)
    # slug anchoring and aliases (security SEC-3, SEC-5, SEC-6)
    check("slug: look-alike host is not GitHub", ps.slug("https://evilgithub.com/o/r.git") is None)
    check("slug: www. and trailing-dot hosts are GitHub", ps.slug("https://www.github.com/o/r") == "o/r"
          and ps.slug("https://github.com./o/r.git") == "o/r")
    check("slug: host case does not matter", ps.slug("https://GitHub.com/o/r.git") == "o/r")
    check("slug: ssh.github.com:443 is GitHub", ps.slug("ssh://git@ssh.github.com:443/o/r.git") == "o/r")
    check("slug: control characters never reach the message", ps.slug("https://github.com/o/r\x1b[2J") is None)
    alias = mock.Mock(stdout="user git\nhostname github.com\nport 22\n")
    with mock.patch.object(ps.subprocess, "run", return_value=alias):
        check("ssh host alias resolving to github.com -> slug", ps.github_slug("gh:o/app.git") == "o/app")
    other = mock.Mock(stdout="hostname gitlab.com\n")
    with mock.patch.object(ps.subprocess, "run", return_value=other):
        check("ssh host alias to another host -> not GitHub", ps.github_slug("git@gitlab.com:o/app.git") is None)
    check("ssh alias: host starting with '-' is never passed to ssh", ps.github_slug("-oProxyCommand=x:o/app") is None
          and ps.github_slug("-Gx:o/app") is None)
    check("gate inputs have no env override", "PROJECT_START_HOSTED_OK" not in (HERE / "project-start.py").read_text()
          and "PROJECT_START_REPOS_CONF" not in (HERE / "project-start.py").read_text())
    check("no remote + workflows -> first-push hint", any("no remote yet" in x for x in ps.ci_check(main, None, has_origin=False)))
    check("other remote (GitLab) + workflows -> no hint", ps.ci_check(main, None, has_origin=True) == [])

    dup = tmp / "Documents" / "copy"
    dup.mkdir(parents=True)
    sh(dup, "git", "init", "-q")
    sh(dup, "git", "remote", "add", "origin", "git@github.com:o/app.git")
    with mock.patch.object(ps, "SCAN_ROOTS", [tmp]):
        found = ps.duplicates(main, "o/app")
    check("duplicate clone found (ssh URL), own checkout not listed", found == [str(dup)], found)

check("slug parses https and ssh", ps.slug("https://github.com/a/b.git") == "a/b" and ps.slug("git@github.com:a/b") == "a/b"
      and ps.slug("https://gitlab.com/a/b") is None)

print(f"\n{'OK' if not FAILS else 'FAILED'}: {len(FAILS)} failure(s)")
sys.exit(1 if FAILS else 0)
