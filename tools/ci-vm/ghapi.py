"""Shared GitHub API helpers for the CI VM host tools (gen_jit.py, resume_jobs.py). Host only: the token comes from the
Infisical bridge (env GITHUB_Token) and never enters the guest."""
import json
import os
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
LABEL = "ci-vm"


def repos(conf: Path = HERE / "repos.conf") -> list[str]:
    """Repositories allowed to use the VM (one owner/name per line, # comments)."""
    lines = conf.read_text().splitlines()
    return [ln.strip() for ln in lines if ln.strip() and not ln.lstrip().startswith("#")]


def call(path: str, method: str = "GET", body: dict | None = None, agent: str = "ci-vm"):
    """GitHub REST call; path starts with /repos/... Raises urllib errors, the caller maps them to exit 2."""
    data = json.dumps(body).encode() if body is not None else (b"{}" if method == "POST" else None)
    req = urllib.request.Request(
        "https://api.github.com" + path,
        method=method,
        data=data,
        headers={
            "Authorization": "Bearer " + os.environ["GITHUB_Token"],
            "Accept": "application/vnd.github+json",
            "User-Agent": agent,
        },
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read()
        return json.loads(raw) if raw else {}
