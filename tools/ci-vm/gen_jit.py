#!/usr/bin/env python3
"""Pick a repository with a PR job waiting for the laptop CI VM and write a single-use (JIT) runner config for it.

Scans the repositories in repos.conf for queued jobs that asked for the `ci-vm` label. The first safe one gets a JIT
runner config, written to OUT (raw disk image, 0600) for the VM. Exit codes (contract, ADR-0008):
  0 = config written, 3 = no job waiting or repo refused (nothing written), 2 = tool error (API, token, config file).

Host-side guard (the `runs-on` fork guard lives in the workflow file, which a PR can edit): a repo is refused, with a
`gen_jit: REFUSED` line, while any queued job the runner could take (labels within RUNNER_LABELS, e.g. plain
`self-hosted`) comes from a run that is not a same-repo pull_request, or when the repo is public or the fork-PR setting
is not explicitly off. A JIT runner takes any queued job whose labels it has, so the whole repo waits until the foreign
run is gone. Residual gap: a foreign run queued after this check, during the VM boot (README › Known limits).

Usage (token only through the Infisical bridge, never in the guest):
  infisical run --env=dev -- python3 ~/.claude/tools/ci-vm/gen_jit.py OUT.img
"""
import os
import sys
import time
import urllib.error

from ghapi import LABEL, call, repos

RUNNER_LABELS = {"self-hosted", LABEL, "linux", "x64"}  # what the JIT runner accepts (GitHub adds os/arch)
RUN_STATES = ("queued", "in_progress", "waiting", "pending", "requested")
PAGE = 100  # a full page = more may exist unseen = refuse (the guard never reads a partial picture)


def takeable(job: dict) -> bool:
    """A queued job this runner could be given: all its labels are runner labels (case-insensitive)."""
    labels = {lb.lower() for lb in job.get("labels", [])}
    return job["status"] == "queued" and bool(labels) and labels <= RUNNER_LABELS


def refusal(repo: str) -> str | None:
    """Why this repo must not get a runner now (None = safe). Checked only when a ci-vm job is waiting."""
    if not call(f"/repos/{repo}").get("private"):
        return "repository is public"
    fork = call(f"/repos/{repo}/actions/permissions/fork-pr-workflows-private-repos")
    if fork.get("run_workflows_from_fork_pull_requests") is not False:  # missing field = unknown = refuse
        return "workflows from fork pull requests are not explicitly disabled"
    return None


def waiting(repo: str) -> bool:
    """True when a queued ci-vm job is waiting in this repo and every such job is safe to run on the VM."""
    found = False
    for status in RUN_STATES:
        runs = call(f"/repos/{repo}/actions/runs?status={status}&per_page={PAGE}")["workflow_runs"]
        if len(runs) >= PAGE:
            print(f"gen_jit: REFUSED {repo}: {len(runs)}+ runs {status}, too many to check", file=sys.stderr)
            return False
        for run in runs:
            jobs = call(f"/repos/{repo}/actions/runs/{run['id']}/jobs?filter=latest&per_page={PAGE}")["jobs"]
            if len(jobs) >= PAGE:
                print(f"gen_jit: REFUSED {repo}: run {run['id']} has {len(jobs)}+ jobs, too many to check", file=sys.stderr)
                return False
            mine = [j for j in jobs if takeable(j)]
            if not mine:
                continue
            head = (run.get("head_repository") or {}).get("full_name")
            if run.get("event") != "pull_request" or head != repo:
                print(f"gen_jit: REFUSED {repo}: run {run['id']} ({run.get('event')}, head {head}) has a job this "
                      f"runner could take; only same-repo pull_request runs may use the VM", file=sys.stderr)
                return False
            found = found or any(LABEL in {lb.lower() for lb in j.get("labels", [])} for j in mine)
    if not found:
        return False
    why = refusal(repo)
    if why:
        print(f"gen_jit: REFUSED {repo}: {why}", file=sys.stderr)
        return False
    return True


def write_config(out: str, cfg: str) -> int:
    data = cfg.encode()
    size = (len(data) // 512 + 1) * 512
    fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(data + b"\0" * (size - len(data)))
    return len(data)


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: gen_jit.py OUT.img", file=sys.stderr)
        return 2
    out = sys.argv[1]
    try:
        repo = next((r for r in repos() if waiting(r)), None)
        if repo is None:
            return 3
        name = f"ci-vm-{time.strftime('%Y%m%d-%H%M%S')}-{os.getpid()}"  # pid: two instances (ci-vm-2) in one second differ
        cfg = call(
            f"/repos/{repo}/actions/runners/generate-jitconfig",
            "POST",
            {"name": name, "runner_group_id": 1, "labels": ["self-hosted", LABEL], "work_folder": "_work"},
        )["encoded_jit_config"]
        size = write_config(out, cfg)
    except urllib.error.HTTPError as e:
        print(f"gen_jit: GitHub API HTTP {e.code} ({e.url})", file=sys.stderr)
        return 2
    except (urllib.error.URLError, TimeoutError, KeyError, ValueError, OSError) as e:
        print(f"gen_jit: tool error: {e!r}", file=sys.stderr)
        return 2
    print(f"gen_jit: {repo}: runner {name} config written ({size} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
