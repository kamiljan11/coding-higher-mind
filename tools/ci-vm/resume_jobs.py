#!/usr/bin/env python3
"""Re-run PR jobs that were lost because the laptop was off, asleep or shut down mid-job.

Looks at the latest Quality Gate run of every open PR head in every repository of repos.conf. A job counts as lost (not a
real failure, not a human decision) when it asked for the `ci-vm` label and:
- conclusion "cancelled", it never got a runner and it waited >= QUEUE_TIMEOUT_H in the queue (GitHub cancels jobs
  queued for 24 h; a person cancelling a queued job does it sooner and is left alone), or
- conclusion "failure" on a ci-vm runner while no step failed (runner lost mid-job). A "cancelled" job that ran is a
  person or `concurrency` cancelling it, never re-run.
Jobs routed to GitHub-hosted (paid) runners are never re-run. Superseded runs are never touched (only the latest run of
the current head SHA). At most MAX_ATTEMPTS attempts per run. `--dry-run` prints what it would re-run.
Every line it prints starts with `resume:` (run-vm.sh keeps only those in the journal). Exit 0 / 2 tool error.

Usage (token only through the Infisical bridge):
  infisical run --env=dev -- python3 ~/.claude/tools/ci-vm/resume_jobs.py
"""
import calendar
import sys
import time
import urllib.error

from ghapi import LABEL, call, repos

WORKFLOW = "quality.yml"
MAX_ATTEMPTS = 3
QUEUE_TIMEOUT_H = 23


def ts(s: str | None) -> float:
    return calendar.timegm(time.strptime(s, "%Y-%m-%dT%H:%M:%SZ")) if s else 0.0


def lost(job: dict) -> bool:
    if LABEL not in job.get("labels", []):  # only jobs routed to the laptop VM; never re-run GitHub-hosted (paid) jobs
        return False
    if job["conclusion"] == "cancelled" and not job.get("runner_name"):
        waited = ts(job.get("completed_at")) - ts(job.get("created_at"))
        return waited >= QUEUE_TIMEOUT_H * 3600
    if job["conclusion"] == "failure" and (job.get("runner_name") or "").startswith(LABEL):
        return not any(s.get("conclusion") == "failure" for s in job.get("steps", []))
    return False


def one(repo: str, dry: bool) -> None:
    for pr in call(f"/repos/{repo}/pulls?state=open&per_page=100"):
        if pr["head"]["repo"] is None or pr["head"]["repo"]["full_name"] != repo:
            continue
        sha = pr["head"]["sha"]
        runs = call(f"/repos/{repo}/actions/workflows/{WORKFLOW}/runs?head_sha={sha}&event=pull_request&per_page=5")["workflow_runs"]
        if not runs:
            continue
        run = max(runs, key=lambda r: r["created_at"])
        if run["status"] != "completed" or run["conclusion"] not in ("failure", "cancelled"):
            continue
        tag = f"resume: {repo} PR #{pr['number']} run {run['id']}"
        if run["run_attempt"] >= MAX_ATTEMPTS:
            print(f"{tag}: already at attempt {run['run_attempt']}, leaving it")
            continue
        jobs = call(f"/repos/{repo}/actions/runs/{run['id']}/attempts/{run['run_attempt']}/jobs?per_page=100")["jobs"]
        bad = [j for j in jobs if j["conclusion"] in ("failure", "cancelled")]
        if not bad:
            continue
        if not all(lost(j) for j in bad):
            print(f"{tag}: real failure or a cancel, not re-running")
            continue
        names = ", ".join(j["name"] for j in bad)
        if dry:
            print(f"{tag}: would re-run {names}")
            continue
        try:
            call(f"/repos/{repo}/actions/runs/{run['id']}/rerun-failed-jobs", "POST")
            print(f"{tag}: re-ran {len(bad)} lost job(s): {names}")
        except urllib.error.HTTPError as e:
            print(f"{tag}: re-run refused HTTP {e.code}")


def main() -> int:
    rc = 0
    dry = "--dry-run" in sys.argv
    try:
        names = repos()
    except OSError as e:
        print(f"resume: tool error reading repos.conf {e!r}")
        return 2
    for repo in names:
        try:
            one(repo, dry)
        except (urllib.error.URLError, TimeoutError, KeyError, ValueError, OSError) as e:
            print(f"resume: {repo}: tool error {e!r}")
            rc = 2
    return rc


if __name__ == "__main__":
    sys.exit(main())
