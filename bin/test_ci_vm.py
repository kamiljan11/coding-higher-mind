#!/usr/bin/env python3
"""Tests of tools/ci-vm (gen_jit.py, resume_jobs.py, ghapi.py) with a fake GitHub API: no network, no token, no VM.
Covers the exit-code contract of gen_jit (0 written / 3 nothing / 2 tool error), the host-side fork and public-repo
refusal, and which jobs resume_jobs re-runs (lost vs real failure vs cancel by a person)."""
import contextlib
import email.message
import importlib.util
import io
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
from pathlib import Path
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.join(os.path.dirname(HERE), "tools", "ci-vm")
sys.path.insert(0, TOOLS)


def load(name: str):
    spec = importlib.util.spec_from_file_location(name, os.path.join(TOOLS, name + ".py"))
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


ghapi = load("ghapi")
gen_jit = load("gen_jit")
resume_jobs = load("resume_jobs")

fails = []
REPO = "o/r"


def check(name: str, ok: object, detail: object = "") -> None:
    print(("ok   " if ok else "FAIL ") + name + ("" if ok else f" :: {str(detail)[-500:]}"))
    if not ok:
        fails.append(name)


class FakeAPI:
    """Routes GET/POST paths to canned answers; records POSTs."""

    def __init__(self, routes: dict, error: Exception | None = None):
        self.routes, self.error, self.posts = routes, error, []

    def __call__(self, path, method="GET", body=None, agent="x"):
        if self.error:
            raise self.error
        if method == "POST":
            self.posts.append(path)
        for prefix, answer in self.routes.items():
            if path.startswith(prefix):
                return answer
        raise KeyError(path)


def run(head=REPO, event="pull_request", rid=1):
    return {"id": rid, "event": event, "head_repository": {"full_name": head}}


def api_for_gen(runs, jobs, private=True, fork_on: bool | None = False, in_progress=()):
    fork_answer = {} if fork_on is None else {"run_workflows_from_fork_pull_requests": fork_on}
    return FakeAPI({
        f"/repos/{REPO}/actions/runs?status=queued": {"workflow_runs": runs},
        f"/repos/{REPO}/actions/runs?status=in_progress": {"workflow_runs": list(in_progress)},
        f"/repos/{REPO}/actions/runs?status=": {"workflow_runs": []},
        f"/repos/{REPO}/actions/runs/": {"jobs": jobs},
        f"/repos/{REPO}/actions/permissions/fork-pr-workflows-private-repos": fork_answer,
        f"/repos/{REPO}/actions/runners/generate-jitconfig": {"encoded_jit_config": "CFG"},
        f"/repos/{REPO}": {"private": private},
    })


def gen_main(api) -> tuple[int, str, bytes]:
    tmp = tempfile.TemporaryDirectory()
    out = os.path.join(tmp.name, "jit.img")
    sys.argv = ["gen_jit.py", out]
    err = io.StringIO()
    with mock.patch.object(gen_jit, "call", api), mock.patch.object(gen_jit, "repos", lambda: [REPO]), \
            contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
        rc = gen_jit.main()
    data = Path(out).read_bytes() if os.path.exists(out) else b""
    tmp.cleanup()
    return rc, err.getvalue(), data


QUEUED = [{"status": "queued", "labels": ["self-hosted", "ci-vm"]}]

rc, err, data = gen_main(api_for_gen([run()], QUEUED))
check("gen_jit: same-repo PR job -> rc 0, config written, 512-byte padded", rc == 0 and data.startswith(b"CFG") and len(data) == 512, (rc, err))
rc, err, data = gen_main(api_for_gen([], []))
check("gen_jit: nothing queued -> rc 3, nothing written", rc == 3 and data == b"", (rc, err))
rc, err, data = gen_main(api_for_gen([run()], [{"status": "queued", "labels": ["ubuntu-latest"]}]))
check("gen_jit: queued job without ci-vm label -> rc 3", rc == 3, (rc, err))
rc, err, data = gen_main(api_for_gen([run(head="evil/fork")], QUEUED))
check("gen_jit: fork run asks for ci-vm -> REFUSED, rc 3", rc == 3 and "REFUSED" in err and data == b"", (rc, err))
rc, err, data = gen_main(api_for_gen([run(), run(head="evil/fork", rid=2)], QUEUED))
check("gen_jit: fork run next to a safe one -> whole repo refused", rc == 3 and "REFUSED" in err, (rc, err))
rc, err, data = gen_main(api_for_gen([run(event="push")], QUEUED))
check("gen_jit: push run asks for ci-vm -> REFUSED", rc == 3 and "REFUSED" in err, (rc, err))
rc, err, data = gen_main(api_for_gen([run()], QUEUED, private=False))
check("gen_jit: public repo -> REFUSED", rc == 3 and "public" in err, (rc, err))
rc, err, data = gen_main(api_for_gen([run()], QUEUED, fork_on=True))
check("gen_jit: fork PR workflows enabled -> REFUSED", rc == 3 and "fork pull requests" in err, (rc, err))
rc, err, data = gen_main(api_for_gen([run()], QUEUED, fork_on=None))
check("gen_jit: fork setting missing in the answer -> REFUSED (fail closed)", rc == 3 and "REFUSED" in err, (rc, err))
rc, err, data = gen_main(api_for_gen([run(), run(event="push", rid=2)], [{"status": "queued", "labels": ["self-hosted"]}, QUEUED[0]]))
check("gen_jit: push run with plain self-hosted job -> REFUSED (runner could take it)", rc == 3 and "REFUSED" in err, (rc, err))
rc, err, data = gen_main(api_for_gen([run()], QUEUED, in_progress=[run(head="evil/fork", rid=3)]))
check("gen_jit: fork run in_progress with a queued job -> REFUSED", rc == 3 and "REFUSED" in err, (rc, err))
rc, err, data = gen_main(api_for_gen([run()], [{"status": "queued", "labels": ["self-hosted", "gpu"]}]))
check("gen_jit: job needing a label the runner lacks -> ignored, rc 3", rc == 3 and "REFUSED" not in err, (rc, err))
rc, err, data = gen_main(api_for_gen([run(rid=i) for i in range(100)], QUEUED))
check("gen_jit: full page of runs (more may exist) -> REFUSED", rc == 3 and "too many" in err, (rc, err))
rc, err, data = gen_main(FakeAPI({}, error=urllib.error.URLError("down")))
check("gen_jit: network down -> rc 2 (tool error, not 'no job')", rc == 2 and "tool error" in err, (rc, err))
rc, err, data = gen_main(FakeAPI({}, error=urllib.error.HTTPError("u", 401, "x", email.message.Message(), None)))
check("gen_jit: HTTP 401 -> rc 2", rc == 2 and "401" in err, (rc, err))


def job(conclusion, runner=None, created="2026-12-04T00:00:00Z", completed="2026-12-05T00:00:00Z", failed_step=False, labels=("self-hosted", "ci-vm")):
    return {"name": "j", "conclusion": conclusion, "runner_name": runner, "labels": list(labels), "created_at": created,
            "completed_at": completed, "steps": [{"conclusion": "failure" if failed_step else "success"}]}


L = resume_jobs.lost
check("lost: cancelled after 24 h in queue, no runner -> lost", L(job("cancelled")))
check("lost: cancelled after 5 min in queue (person) -> not lost", not L(job("cancelled", completed="2026-12-04T00:05:00Z")))
check("lost: failure on ci-vm runner, no failed step -> lost", L(job("failure", runner="ci-vm-1")))
check("lost: failure on ci-vm runner with failed step -> real failure", not L(job("failure", runner="ci-vm-1", failed_step=True)))
check("lost: cancelled while running on ci-vm (person/concurrency) -> not lost", not L(job("cancelled", runner="ci-vm-1")))
check("lost: GitHub-hosted job -> never re-run", not L(job("cancelled", labels=("ubuntu-latest",))))


def resume_main(api, dry=False) -> tuple[int, str]:
    sys.argv = ["resume_jobs.py"] + (["--dry-run"] if dry else [])
    out = io.StringIO()
    with mock.patch.object(resume_jobs, "call", api), mock.patch.object(resume_jobs, "repos", lambda: [REPO]), \
            contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        rc = resume_jobs.main()
    return rc, out.getvalue()


def api_for_resume(jobs, attempt=1):
    pr = {"number": 7, "head": {"sha": "abc", "repo": {"full_name": REPO}}}
    r = {"id": 9, "status": "completed", "conclusion": "failure", "run_attempt": attempt, "created_at": "2026-12-05T00:00:00Z"}
    return FakeAPI({
        f"/repos/{REPO}/pulls": [pr],
        f"/repos/{REPO}/actions/workflows/": {"workflow_runs": [r]},
        f"/repos/{REPO}/actions/runs/9/attempts/": {"jobs": jobs},
        f"/repos/{REPO}/actions/runs/9/rerun-failed-jobs": {},
    })


api = api_for_resume([job("failure", runner="ci-vm-1")])
rc, out = resume_main(api)
check("resume: lost job -> rerun-failed-jobs POST, rc 0", rc == 0 and api.posts and "re-ran" in out, (rc, out, api.posts))
api = api_for_resume([job("failure", runner="ci-vm-1"), job("failure", runner="ci-vm-2", failed_step=True)])
rc, out = resume_main(api)
check("resume: one real failure in the run -> nothing re-run", not api.posts and "not re-running" in out, (out, api.posts))
api = api_for_resume([job("failure", runner="ci-vm-1")], attempt=3)
rc, out = resume_main(api)
check("resume: attempt 3 -> left alone", not api.posts and "leaving it" in out, out)
api = api_for_resume([job("failure", runner="ci-vm-1")])
rc, out = resume_main(api, dry=True)
check("resume: --dry-run -> no POST", not api.posts and "would re-run" in out, out)
rc, out = resume_main(FakeAPI({}, error=urllib.error.URLError("down")))
check("resume: network down -> rc 2 and a resume: line (not silent)", rc == 2 and out.startswith("resume:"), (rc, out))
check("resume: every printed line starts with resume:", all(ln.startswith("resume:") for ln in out.splitlines()), out)

with tempfile.TemporaryDirectory() as d:
    conf = Path(d) / "repos.conf"
    conf.write_text("# comment\n\n  a/b  \nc/d\n")
    check("ghapi.repos: skips comments and blanks, strips", ghapi.repos(conf) == ["a/b", "c/d"], ghapi.repos(conf))


# Shell failure paths on the real files: cloud-init runcmd (user-data.tmpl) and the image gate (build-image.sh).
def runcmd_script(fail_at: int | None, serial: str) -> str:
    """runcmd of user-data.tmpl as /bin/sh runs it; real commands stubbed (`true`, or `false` at index fail_at)."""
    lines, inside = [], False
    for ln in Path(TOOLS, "guest", "user-data.tmpl").read_text().splitlines():
        if ln.startswith("runcmd:"):
            inside = True
            continue
        if inside and ln.startswith("  - "):
            lines.append(ln[4:])
        elif inside and ln.strip() and not ln.startswith("  #"):
            break
    out, real = [], 0
    for ln in lines:
        if ln.startswith(("set -e", "trap", "echo ci-image-ready")) or ln == "poweroff":
            out.append(ln.replace("/dev/ttyS0", serial).replace("poweroff", ":"))
        else:
            out.append("false" if real == fail_at else "true")
            real += 1
    return "\n".join(out) + "\n"


with tempfile.TemporaryDirectory() as d:
    serial = os.path.join(d, "ttyS0")
    ok_run = subprocess.run(["sh", "-c", runcmd_script(None, serial)], capture_output=True, check=False)
    ok_text = Path(serial).read_text() if os.path.exists(serial) else ""
    check("runcmd: all steps pass -> ci-image-ready, no ci-image-failed", ok_run.returncode == 0 and "ci-image-ready" in ok_text and "failed" not in ok_text, ok_text)
    for i in (0, 3, 4):  # docker, runner sha check, tar
        if os.path.exists(serial):
            os.unlink(serial)
        subprocess.run(["sh", "-c", runcmd_script(i, serial)], capture_output=True, check=False)
        text = Path(serial).read_text() if os.path.exists(serial) else ""
        check(f"runcmd: step {i} fails -> ci-image-failed and never ci-image-ready", "ci-image-failed" in text and "ready" not in text, text)

    gate = [ln for ln in Path(TOOLS, "build-image.sh").read_text().splitlines() if "ci-image-failed\" console.log" in ln or "ci-image-ready\" console.log" in ln]
    check("build-image: gate lines found", len(gate) == 2, gate)
    script = "STATE=.\n" + "\n".join(gate) + "\necho ACCEPTED\n"
    for console, want in (("ci-image-ready\n", True), ("ci-image-failed\nci-image-ready\n", False), ("", False)):
        Path(d, "console.log").write_text(console)
        r = subprocess.run(["bash", "-c", script], cwd=d, capture_output=True, text=True, check=False)
        check(f"build-image: console {console.strip()!r} -> {'accept' if want else 'reject'}", ("ACCEPTED" in r.stdout) == want, r.stdout)

    # run-vm.sh back-off: a VM gone within 60 s waits 5 min only when it did not finish a job.
    src = Path(TOOLS, "run-vm.sh").read_text()
    cond = next((ln.strip() for ln in src.splitlines() if 'if [ "$took" -lt 60 ]' in ln), "")
    check("run-vm: back-off condition found", bool(cond), cond)
    probe = 'STATE=.\ntook=$1\n' + cond.replace("then", "then echo BACKOFF; else echo GO; fi #", 1)
    for took, console, want in (("30", "Job Gitleaks completed with result: Succeeded\n", "GO"), ("30", "boot failed\n", "BACKOFF"),
                                ("30", "", "BACKOFF"), ("400", "", "GO")):
        Path(d, "console.log").write_text(console)
        r = subprocess.run(["bash", "-c", probe, "x", took], cwd=d, capture_output=True, text=True, check=False)
        check(f"run-vm: {took}s, console {console.strip()[:20]!r} -> {want}", r.stdout.strip() == want, (r.stdout, r.stderr))

    # Two instances (ci-vm.service + ci-vm-2.service): stopping one VM must not touch the other (2026-12-15: the console
    # cap used `pkill -x qemu-system-x86`, which would have stopped every VM on the laptop).
    check("run-vm: no laptop-wide qemu kill in the job loop", "pkill -TERM -x qemu" not in src.split('case "${1:-}" in')[1])
    fn = re.search(r"^stop_own_vm\(\) \{.*?^\}", src, re.DOTALL | re.MULTILINE)
    check("run-vm: stop_own_vm found", bool(fn))
    if fn:
        procs = {}
        for name in ("ci-runner", "ci-runner-2"):
            sock = os.path.join(d, name, "monitor.sock")
            procs[name] = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)", "-monitor", f"unix:{sock},server,nowait"])
        time.sleep(0.3)
        subprocess.run(["bash", "-c", f'STATE="$1"\n{fn.group(0)}\nstop_own_vm', "x", os.path.join(d, "ci-runner")], check=False)
        try:
            procs["ci-runner"].wait(timeout=5)
        except subprocess.TimeoutExpired:
            pass
        check("run-vm: stop_own_vm stops its own VM", procs["ci-runner"].poll() is not None)
        check("run-vm: stop_own_vm leaves the other instance running", procs["ci-runner-2"].poll() is None)
        for p in procs.values():
            p.kill()
    # maintenance / build-image write the shared image: refuse while EITHER unit is active (idle unit = no qemu yet).
    for tool in ("run-vm.sh", "build-image.sh"):
        body = Path(TOOLS, tool).read_text()
        check(f"{tool}: image-writing guard checks both units", "for unit in ci-vm.service ci-vm-2.service" in body and "is-active --quiet" in body)
    unit2 = Path(TOOLS, "ci-vm-2.service").read_text()
    for want in ("CI_VM_HOME=%h/vm/ci-runner-2", "CI_VM_SSH_PORT=2223", "CI_VM_RESUME=0", "CI_VM_DISK=%h/vm/ci-runner/disk.qcow2"):
        check(f"ci-vm-2.service: {want}", want in unit2)

print(f"\n{'FAIL' if fails else 'OK'}: {len(fails)} failure(s)")
sys.exit(1 if fails else 0)
