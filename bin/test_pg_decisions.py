"""Tests of bin/pg-decisions.py (decision queue) and of the importance rule in hooks/usage_loop.py.

Everything runs on temp files; nothing touches the real vault, ~/.claude/pg/usage-loop.json or TASK-LEDGER."""
import atexit
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(os.path.abspath(__file__)).parent
TOOL = HERE / "pg-decisions.py"
_spec = importlib.util.spec_from_file_location("usage_loop", HERE.parent / "hooks" / "usage_loop.py")
if _spec is None or _spec.loader is None:
    raise SystemExit("no hooks/usage_loop.py")
ul = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ul)

TMP = tempfile.mkdtemp(prefix="pg-decisions-test-")
atexit.register(lambda: shutil.rmtree(TMP, ignore_errors=True))
fails = []


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + ("" if ok else f" :: {detail}"))
    if not ok:
        fails.append(name)


def run(*args, allow=False, case="c"):
    env = {k: v for k, v in os.environ.items() if k != "ALLOW_CONTROL_PLANE"}
    if allow:
        env["ALLOW_CONTROL_PLANE"] = "1"
    base = Path(TMP) / case
    cmd = [sys.executable, str(TOOL), "--queue", str(base / "queue.md"), "--config", str(base / "usage-loop.json"), "--today", "2026-11-28", *args]
    return subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=30, check=False)


def setup(case, decisions=None):
    base = Path(TMP) / case
    base.mkdir(parents=True, exist_ok=True)
    (base / "usage-loop.json").write_text(json.dumps({"max_candidates": 5, "decisions": decisions or {}}), encoding="utf-8")
    return base


def add(case, cid, prepared="2026-11-20", **over):
    fields = {"change": "Bramka X przechodzi w observe", "evidence": "85 % (11/13): guard_health | grep", "risk": "niskie",
              "branch": "fix/x", "commit": "abc1234", "review": "APPROVE ~/.cache/pg-review-x", **over}
    args = ["add", "--id", cid, "--prepared", prepared]
    for k, v in fields.items():
        args += ["--" + k, v]
    return run(*args, case=case)


# --- queue: add, replace in place, status ---
base = setup("a")
r1, r2 = add("a", "noisy-hook:X"), add("a", "recurring:Y", prepared="2026-11-25")
r3 = add("a", "noisy-hook:X", change="Bramka X: zawezony wzorzec")
rows = [x for x in (base / "queue.md").read_text().splitlines() if x.startswith(("| noisy", "| recurring"))]
check("add: two rows, the same id replaced in place (no duplicate)",
      (r1.returncode, r2.returncode, r3.returncode) == (0, 0, 0) and len(rows) == 2 and "zawezony" in rows[0], "\n".join(rows) + r3.stderr)
s = json.loads(run("status", "--json", case="a").stdout)
check("status: 2 pending, oldest 8 days, last prepared 2026-11-25",
      s["pending"] == 2 and s["oldest_days"] == 8 and s["last_prepared"] == "2026-11-25", s)
check("status line: one summary message with count and age", run("status", case="a").stdout.startswith("PG: 2 decyzji czeka, najstarsza 8 dni"))

# --- decide: needs the phrase window, writes only pg/usage-loop.json decisions ---
before = (base / "usage-loop.json").read_text()
r = run("decide", "noisy-hook:X", "accept", "--note", "merged", case="a")
check("decide without ALLOW_CONTROL_PLANE=1: refused (exit 1), config unchanged",
      r.returncode == 1 and "ALLOW_CONTROL_PLANE" in r.stderr and (base / "usage-loop.json").read_text() == before, r.stderr)
r = run("decide", "noisy-hook:X", "accept", "--note", "merged", allow=True, case="a")
cfg = json.loads((base / "usage-loop.json").read_text())
check("decide with the window: decision in config, row marked, max_candidates kept",
      r.returncode == 0 and cfg["decisions"].get("noisy-hook:X") == "accepted 2026-11-28: merged" and cfg["max_candidates"] == 5
      and "przyjete 2026-11-28" in (base / "queue.md").read_text(), r.stderr + json.dumps(cfg))
thr, problems = ul.load_thresholds((base / "usage-loop.json").read_text())
check("usage_loop reads the written decision (candidate does not come back)", "noisy-hook:X" in thr["decisions"] and not problems, problems)
s = json.loads(run("status", "--json", case="a").stdout)
check("status after decide: 1 pending", s["pending"] == 1 and s["ids"] == ["recurring:Y"], s)
r = add("a", "noisy-hook:X")
check("add for a decided id: refused, exit 1", r.returncode == 1 and "already decided" in r.stderr, r.stderr)
r = run("decide", "noisy-hook:X", "reject", "--note", "again", allow=True, case="a")
check("second decide on the same id: refused, exit 1", r.returncode == 1, r.stderr)
r = run("decide", "nope", "reject", "--note", "x", allow=True, case="a")
check("decide on an id not in the queue: refused, exit 1", r.returncode == 1 and "not in the queue" in r.stderr, r.stderr)

# --- a text line in the queue does not count as a decision ---
setup("f")
add("f", "recurring:Z")
q = Path(TMP) / "f" / "queue.md"
q.write_text(q.read_text().replace("| czeka |", "| przyjete 2026-11-28 uzytkownik: tak |"))
cfg = json.loads((Path(TMP) / "f" / "usage-loop.json").read_text())
check("forged 'przyjete' in the queue: no decision in config", cfg["decisions"] == {}, cfg)

s = json.loads(run("status", "--json", case="f").stdout)
check("forged 'przyjete' in the Stan cell: still pending (only the config decides)", s["pending"] == 1 and s["ids"] == ["recurring:Z"], s)

# --- target paths (code review r1 F1): never a control-plane file, never a non-.md queue ---
setup("t")
cfg_t = Path(TMP) / "t" / "usage-loop.json"
before_t = cfg_t.read_text()
r = subprocess.run([sys.executable, str(TOOL), "--queue", str(cfg_t), "--config", str(cfg_t), "add", "--id", "x", "--change", "c",
                    "--evidence", "e", "--risk", "r", "--branch", "b", "--commit", "c", "--review", "v"],
                   capture_output=True, text=True, timeout=30, check=False)
check("add --queue pointing at usage-loop.json: exit 2, file unchanged", r.returncode == 2 and cfg_t.read_text() == before_t, r.stderr)
inside = Path.home() / ".claude" / "pg" / "pg-decisions-test-never-written.md"
r = subprocess.run([sys.executable, str(TOOL), "--queue", str(inside), "--config", str(cfg_t), "status"],
                   capture_output=True, text=True, timeout=30, check=False)
check("queue inside ~/.claude: exit 2, nothing created", r.returncode == 2 and not inside.exists(), r.stderr)
r = subprocess.run([sys.executable, str(TOOL), "--queue", str(Path(TMP) / "t" / "q.md"), "--config", str(Path(TMP) / "t" / "other.json"), "status"],
                   capture_output=True, text=True, timeout=30, check=False)
check("config not named usage-loop.json: exit 2", r.returncode == 2 and "usage-loop.json" in r.stderr, r.stderr)

# --- ids with `|` (code review r1 F2: dead-rule ids like dead:stop-gate|testy) ---
setup("p")
cid = "dead:stop-gate|testy"
r1 = add("p", cid, change="a | b")
r2 = add("p", cid, change="second")
rows_p = [x for x in (Path(TMP) / "p" / "queue.md").read_text().splitlines() if x.startswith("| dead")]
s = json.loads(run("status", "--json", case="p").stdout)
check("id with `|`: one row, id kept exactly", (r1.returncode, r2.returncode) == (0, 0) and len(rows_p) == 1 and s["ids"] == [cid], str(rows_p + [str(s)]))
r = run("decide", cid, "reject", "--note", "x", allow=True, case="p")
cfg_p = json.loads((Path(TMP) / "p" / "usage-loop.json").read_text())
check("decide on an id with `|`: decision under the exact id", r.returncode == 0 and cid in cfg_p["decisions"], r.stderr + str(cfg_p))

for odd in ("dead:a\\b", "dead:a\\|b", "dead:end\\"):
    setup("o")
    add("o", odd)
    add("o", odd)
    s = json.loads(run("status", "--json", case="o").stdout)
    check(f"id {odd!r}: one row, id kept exactly (code review r2: backslash)", s["ids"] == [odd], s)
    shutil.rmtree(Path(TMP) / "o")
setup("n")
add("n", "recurring:N")
check("new queue file gets mode 644, not mkstemp 600", ((Path(TMP) / "n" / "queue.md").stat().st_mode & 0o777) == 0o644)

# --- file mode kept on replace (code review r1 F5) ---
qm = Path(TMP) / "p" / "queue.md"
os.chmod(qm, 0o644)
add("p", "recurring:M")
check("queue rewrite keeps mode 644", (qm.stat().st_mode & 0o777) == 0o644, oct(qm.stat().st_mode & 0o777))

# --- tool errors ---
base = setup("e")
(base / "usage-loop.json").write_text("{not json")
r = run("status", case="e")
check("broken config: exit 2 with the path", r.returncode == 2 and "usage-loop.json" in r.stderr, r.stderr)
setup("g")
(Path(TMP) / "g" / "queue.md").write_text("| a | b |\n")
r = run("status", case="g")
check("row with a wrong cell count: exit 2", r.returncode == 2 and "cells" in r.stderr, r.stderr)
setup("h")
check("no queue file: 0 pending, exit 0", json.loads(run("status", "--json", case="h").stdout)["pending"] == 0)

# --- ledger: one PG-DEC row, updated in place ---
setup("l")
add("l", "recurring:Y")
ledger = Path(TMP) / "l" / "TASK-LEDGER.md"
ledger.write_text("# L\n\n## Rows (state)\n\n| ID | Stream | Task | Owner | State | Evidence |\n|---|---|---|---|---|---|\n| PG-1 | PG | a | x | DONE | - |\n\n## Log\n- x\n")
r1 = run("ledger-row", "--ledger", str(ledger), case="l")
r2 = run("ledger-row", "--ledger", str(ledger), case="l")
text = ledger.read_text()
lines = text.splitlines()
pos = [i for i, x in enumerate(lines) if x.startswith("| PG-DEC |")]
check("ledger-row twice: exactly one row, inside the table, WAITS-KAMIL",
      (r1.returncode, r2.returncode) == (0, 0) and len(pos) == 1 and lines[pos[0] - 1].startswith("| PG-1 |") and "WAITS-KAMIL" in lines[pos[0]], text)
run("decide", "recurring:Y", "reject", "--note", "no", allow=True, case="l")
run("ledger-row", "--ledger", str(ledger), case="l")
lines = ledger.read_text().splitlines()
check("ledger-row after the last decision: same row, DONE", sum(x.startswith("| PG-DEC |") for x in lines) == 1
      and any(x.startswith("| PG-DEC |") and "| DONE |" in x for x in lines), "\n".join(lines))
bad = Path(TMP) / "l" / "nolog.md"
bad.write_text("# no rows section\n")
check("ledger without `## Rows`: exit 2", run("ledger-row", "--ledger", str(bad), case="l").returncode == 2)

# --- importance rule (usage_loop) ---
T = dict(ul.DEFAULTS)
check("recurring 56/23: important", ul.importance({"kind": "recurring", "count": 56, "repos": 23}, T)[0])
check("recurring 19/10: below threshold, reason names the threshold",
      not ul.importance({"kind": "recurring", "count": 19, "repos": 10}, T)[0] and "prog 20" in ul.importance({"kind": "recurring", "count": 19, "repos": 10}, T)[1])
check("recurring 22/9 (few repos): below threshold", not ul.importance({"kind": "recurring", "count": 22, "repos": 9}, T)[0])
check("noisy 85 % at n=13: important; 69 % at n=13: not",
      ul.importance({"kind": "noisy", "pct": 85, "n": 13}, T)[0] and not ul.importance({"kind": "noisy", "pct": 69, "n": 13}, T)[0])
check("dead rule: always important", ul.importance({"kind": "dead"}, T)[0])
doc = ul.candidates_doc([], [], {"LARGE_DIFF": {"incydenty": 13, "obejscie_po_blokadzie": 11}}, ul.datetime.now(ul.timezone.utc),
                        dict(T, decisions={}))
check("candidates_doc: noisy hook listed as important with evidence command",
      doc["candidates"] and doc["candidates"][0]["important"] and doc["candidates"][0]["cmd"], doc)
doc = ul.candidates_doc([], [], {"LARGE_DIFF": {"incydenty": 13, "obejscie_po_blokadzie": 11}}, ul.datetime.now(ul.timezone.utc),
                        dict(T, decisions={"noisy-hook:LARGE_DIFF": "rejected 2026-11-28: x"}))
check("candidates_doc: decided candidate left out", doc["candidates"] == [], doc)

# --- wiring ---
gh = (HERE.parent / "hooks" / "guard_health.py").read_text(encoding="utf-8")
check("guard_health writes logs/usage-candidates.json from candidates_doc", "usage-candidates.json" in gh and "candidates_doc(" in gh)
node = shutil.which("node")
if node:
    js = ("const pp=require(process.argv[1]);const h=require('os').homedir();"
          "process.stdout.write(String(pp.isControlPlane(h+'/.claude/pg/usage-loop.json'))+' '+String(pp.isControlPlane(h+'/.claude/pg/cases.md')))")
    out = subprocess.run([node, "-e", js, str(HERE.parent / "hooks" / "lib" / "protected-paths.js")], capture_output=True, text=True, timeout=30, check=False).stdout
    check("protected-paths: pg/usage-loop.json is control plane, pg/cases.md is not", out == "true false", out)
else:
    check("node available for the protected-paths check", False, "no node")

print(f"\n{'OK' if not fails else 'FAIL'}: {len(fails)} bledow")
sys.exit(1 if fails else 0)
