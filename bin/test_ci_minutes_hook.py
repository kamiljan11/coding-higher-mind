#!/usr/bin/env python3
"""Wiring test of the pre-push gate CI_MINUTES (git-hooks/pre-push -> bin/project-start.py --push-check).

Runs the real hook script with HOME = a throwaway folder holding a copy of project-start.py, empty lists and a privacy cache
that already says the repo is private, so no network and nothing under the real ~/.claude is touched.
Covers: block (rc 1 + message), delete-only push skipped, emergency switch pg/ci-minutes.off, repo on the CI VM list,
the one-push exception variable, and a repo without workflows."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
HOOK = HERE.parent / "git-hooks" / "pre-push"
URL = "https://github.com/o/app.git"
ZERO = "0" * 40
FAILS = []


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + ("" if ok else f"  -> {detail}"))
    if not ok:
        FAILS.append(name)


def git(cwd, *args):
    subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True)


def push(repo, home, refs, extra_env=None):
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": str(home), "LANG": "C.UTF-8"}
    env.update(extra_env or {})
    r = subprocess.run(["sh", str(HOOK), "origin", URL], cwd=repo, input=refs, capture_output=True, text=True,
                       env=env, timeout=60, check=False)
    return r.returncode, r.stderr


with tempfile.TemporaryDirectory() as t:
    tmp = Path(t)
    home = tmp / "home"
    pg = home / ".claude"
    (pg / "bin").mkdir(parents=True)
    shutil.copy(HERE / "project-start.py", pg / "bin" / "project-start.py")
    (pg / "tools" / "ci-vm").mkdir(parents=True)
    (pg / "tools" / "ci-vm" / "repos.conf").write_text("# none\n")
    (pg / "tools" / "project-start").mkdir(parents=True)
    (pg / "tools" / "project-start" / "hosted-ok.conf").write_text("# none\n")
    (pg / "logs").mkdir()
    (pg / "logs" / "ci-minutes-privacy.json").write_text(json.dumps({"o/app": {"private": True, "at": time.time()}}))
    (pg / "pg").mkdir()

    repo = tmp / "app"
    repo.mkdir()
    git(repo, "init", "-q", "-b", "feat")
    git(repo, "config", "user.email", "t@example.com")
    git(repo, "config", "user.name", "t")
    (repo / ".github" / "workflows").mkdir(parents=True)
    (repo / ".github" / "workflows" / "ci.yml").write_text("on: pull_request\n")
    git(repo, "add", ".")
    # Plumbing commit: the hook under test only needs a sha; the machine's global commit hooks are not part of this test.
    tree = subprocess.run(["git", "write-tree"], cwd=repo, capture_output=True, text=True, check=True).stdout.strip()
    sha = subprocess.run(["git", "commit-tree", tree, "-m", "x"], cwd=repo, capture_output=True, text=True,
                         check=True).stdout.strip()
    refs = f"refs/heads/feat {sha} refs/heads/feat {ZERO}\n"

    rc, err = push(repo, home, refs)
    check("private + workflows + not on VM -> hook exit 1 with CI_MINUTES", rc == 1 and "CI_MINUTES" in err, f"{rc} {err[-400:]}")

    rc, err = push(repo, home, f"(delete) {ZERO} refs/heads/old {sha}\n")
    check("delete-only push -> gate not run", "CI_MINUTES" not in err, err[-300:])

    (pg / "pg" / "ci-minutes.off").write_text("")
    rc, err = push(repo, home, refs)
    check("emergency switch pg/ci-minutes.off -> gate not run", "CI_MINUTES" not in err, err[-300:])
    (pg / "pg" / "ci-minutes.off").unlink()

    rc, err = push(repo, home, refs, {"ALLOW_CI_MINUTES": "1"})
    check("one-push exception variable -> gate not run", "CI_MINUTES" not in err, err[-300:])

    (pg / "tools" / "ci-vm" / "repos.conf").write_text("o/app\n")
    rc, err = push(repo, home, refs)
    check("repo on the CI VM list -> passes", "CI_MINUTES" not in err, err[-300:])
    (pg / "tools" / "ci-vm" / "repos.conf").write_text("# none\n")

    rc, err = push(repo, home, refs, {"OPENSSL_CONF": "/nonexistent", "HTTPS_PROXY": "http://127.0.0.1:9"})
    check("hostile session env does not turn the block into a pass", rc == 1 and "CI_MINUTES" in err, f"{rc} {err[-300:]}")

    shutil.rmtree(repo / ".github")
    rc, err = push(repo, home, refs)
    check("no workflows -> passes", "CI_MINUTES" not in err, err[-300:])

print(f"\n{'OK' if not FAILS else 'FAILED'}: {len(FAILS)} failure(s)")
sys.exit(1 if FAILS else 0)
