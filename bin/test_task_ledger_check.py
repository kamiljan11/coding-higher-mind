#!/usr/bin/env python3
"""Tests of bin/task-ledger-check.py (film gap 5, 2026-11-28): 1 clean round = error, 2 = pass, `uzytkownik:` = pass."""
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(HERE, "task-ledger-check.py")
tmp = tempfile.mkdtemp(prefix="pg-taskledger-")
fails = []


def check(name: str, ok: object, detail: object = "") -> None:
    print(("ok   " if ok else "FAIL ") + name + ("" if ok else f" :: {str(detail)[-500:]}"))
    if not ok:
        fails.append(name)


ROWS = """# TASK LEDGER
## Rows
| id | stream | task | owner | state | evidence / next |
|---|---|---|---|---|---|
| ST-1 | client-app | area A | s3 | {state} | gh |
| ST-2 | client-app | old task | s3 | DONE | before rounds existed |
| PG-1 | PG | open | s1 | RUNNING | - |
"""


def run(state, rounds, *extra):
    p = os.path.join(tmp, "TASK-LEDGER.md")
    text = ROWS.format(state=state)
    if rounds is not None:
        text += "\n## Rounds\n| id | date | blocker | major | note |\n|---|---|---|---|---|\n" + rounds
    with open(p, "w", encoding="utf-8") as f:
        f.write(text)
    return subprocess.run([sys.executable, TOOL, p, *extra], capture_output=True, text=True, check=False)


R_DIRTY = "| ST-1 | 2026-11-27 | 0 | 2 | r1 |\n"
R_CLEAN1 = "| ST-1 | 2026-11-28 | 0 | 0 | r2 |\n"
R_CLEAN2 = "| ST-1 | 2026-11-28 | 0 | 0 | r3 |\n"
r = run("DONE", R_DIRTY + R_CLEAN1)
check("closed after 1 clean round = error, exit 1", r.returncode == 1 and "NOT ST-1" in r.stdout, r.stdout + r.stderr)
r = run("DONE", R_DIRTY + R_CLEAN1 + R_CLEAN2)
check("closed after 2 clean rounds in a row = pass, exit 0", r.returncode == 0 and "ok  ST-1" in r.stdout, r.stdout + r.stderr)
r = run("STOP (marginal)", R_CLEAN1 + R_DIRTY + R_CLEAN2)
check("2 clean rounds but not in a row = error", r.returncode == 1, r.stdout)
r = run("DONE", R_DIRTY + R_CLEAN1 + "| ST-1 | 2026-11-28 | | | uzytkownik: deadline, accepted with 1 clean round |\n")
check("'uzytkownik:' line with a reason = pass", r.returncode == 0 and "uzytkownik:" in r.stdout, r.stdout + r.stderr)
r = run("DONE", R_DIRTY + R_CLEAN1 + "| ST-1 | 2026-11-28 | | | uzytkownik: |\n")
check("'uzytkownik:' without a reason = not an override (row is malformed -> exit 2)", r.returncode == 2, r.returncode)
r = run("RUNNING", R_CLEAN1)
check("open row with 1 clean round = not checked, exit 0", r.returncode == 0, r.stdout)
r = run("DONE", None)
check("ledger without a Rounds section: old closed rows pass (exit 0)", r.returncode == 0, r.stdout)
r = run("DONE", "", "--require", "client-app")
check("--require STREAM: closed row with no rounds = error", r.returncode == 1 and "NOT ST-2" in r.stdout, r.stdout)
r = run("DONE", "| ST-1 | 2026-11-28 | zero | 0 | r1 |\n")
check("non-numeric blocker = exit 2 (tool error, not a verdict)", r.returncode == 2, r.returncode)
# review r2 (data, code): rounds hidden behind a blank line, a stale uzytkownik line, a typo in the id
r = run("DONE", R_CLEAN1 + R_CLEAN2 + "\n- note between rounds\n\n" + "| ST-1 | 2026-11-29 | 1 | 2 | r4 found blockers |\n")
check("round after a blank/text line still counts (dirty last round = error)", r.returncode == 1, r.stdout)
r = run("DONE", "| ST-1 | d1 | | | uzytkownik: accept for the demo |\n" + R_DIRTY)
check("uzytkownik line BEFORE a dirty round does not close the row", r.returncode == 1, r.stdout)
r = run("DONE", R_DIRTY + "| ST-1 | d2 | | | uzytkownik: accept for the demo |\n")
check("uzytkownik line after the last dirty round closes the row", r.returncode == 0, r.stdout)
r = run("DONE", R_DIRTY + "| ST-1 | d2 | 0 | 0 | uzytkownik: |\n")
check("'uzytkownik:' without a reason on a scored line = just a round, not an override", r.returncode == 1, r.stdout)
r = run("DONE", "| ST-01 | d | 0 | 2 | typo id |\n")
check("round for an id that matches no row = error (typo cannot switch the check off)", r.returncode == 1 and "ST-01" in r.stdout, r.stdout)
r = run("DONE", "| st-1 | d | 0 | 0 | a |\n| **ST-1** | d | 0 | 0 | b |\n")
check("ids match case-insensitively and without ** (2 clean = pass)", r.returncode == 0, r.stdout)
r = run("STOPPED", R_DIRTY)
check("STOPPED counts as closed", r.returncode == 1, r.stdout)
r = run("✅ DONE", R_DIRTY)
check("emoji before DONE counts as closed", r.returncode == 1, r.stdout)
r = run("RUNNING", R_DIRTY + R_CLEAN1, "--row", "ST-1")
check("--row ID checks an open row before it is closed (1 clean = error)", r.returncode == 1, r.stdout)
r = run("RUNNING", R_CLEAN1 + R_CLEAN2, "--row", "ST-1")
check("--row ID with 2 clean rounds = pass", r.returncode == 0, r.stdout)
r = run("RUNNING", R_CLEAN1, "--row", "NOPE-9")
check("--row with an unknown id = exit 2", r.returncode == 2, r.returncode)
p = os.path.join(tmp, "rr.md")
with open(p, "w", encoding="utf-8") as f:
    f.write(ROWS.format(state="DONE") + "\n## Review rounds\n| id | date | blocker | major | note |\n|---|---|---|---|---|\n" + R_DIRTY + R_CLEAN1)
r = subprocess.run([sys.executable, TOOL, p], capture_output=True, text=True, check=False)
check("heading 'Review rounds' is the rounds section too", r.returncode == 1, r.stdout)

r = run("DONE", None, "--json")
j = json.loads(r.stdout)
check("closed rows without any rounds: exit 0 but named in closed_without_rounds (never silent)", r.returncode == 0 and j["checked"] == 0 and "ST-1" in j["closed_without_rounds"], r.stdout)
r = run("DONE", None)
check("closed rows without rounds: the text summary says so", r.returncode == 0 and "NO review rounds" in r.stdout, r.stdout)
r = run("DONE", None, "--require", "*")
check("--require '*': a closed row without rounds = exit 1", r.returncode == 1, r.stdout)
r = run("IN PROGRESS", None, "--json")
check("an open row without rounds is not listed (only closed ones are)", r.returncode == 0 and "ST-1" not in json.loads(r.stdout)["closed_without_rounds"], r.stdout)


def run_text(name, text):
    q = os.path.join(tmp, name)
    with open(q, "w", encoding="utf-8") as f:
        f.write(text)
    return subprocess.run([sys.executable, TOOL, q], capture_output=True, text=True, check=False)


HDR = "| id | date | blocker | major | note |\n|---|---|---|---|---|\n"
r = run_text("log.md", ROWS.format(state="DONE") + "\n## Review log\n" + HDR + R_DIRTY + R_CLEAN1)
check("rounds table under another heading is found by its columns (ops r3)", r.returncode == 1, r.stdout)
r = run_text("queue.md", ROWS.format(state="RUNNING") + "\n## Open rounds queue\n| task | who |\n|---|---|\n| x | y |\n")
check("other table under a heading containing 'rounds' = not a rounds table, exit 0 (code/data r3)", r.returncode == 0, r.stdout + r.stderr)
r = run_text("bad.md", ROWS.format(state="DONE") + "\n## Rounds\n| id | blocker | major |\n|---|---|---|\n| ST-1 | 0 | 0 |\n")
check("'## Rounds' with wrong columns = loud error, exit 2", r.returncode == 2, r.stdout + r.stderr)
r = run_text("complete.md", ROWS.format(state="COMPLETE") + "\n## Rounds\n" + HDR + R_DIRTY + R_CLEAN1)
check("COMPLETE counts as closed (ops r3)", r.returncode == 1, r.stdout)
r = run_text("r14.md", ROWS.format(state="DONE") + "\n## Rounds (r1-r4)\n| id | blocker | major |\n|---|---|---|\n| ST-1 | 0 | 0 |\n")
check("'Rounds (r1-r4)' with wrong columns = loud error, exit 2 (code r4)", r.returncode == 2, r.stdout + r.stderr)
r = run_text("log4.md", ROWS.format(state="DONE") + "\n## Review log\n| id | date | blocker | major |\n|---|---|---|---|\n| ST-1 | d | 3 | 1 |\n")
check("4-column rounds table under 'Review log' = loud error, never a silent 0 (ops r4)", r.returncode == 2, r.stdout + r.stderr)
r = run_text("coll.md", '## Rows\n| id | stream | task | owner | state | evidence |\n|---|---|---|---|---|---|\n| ST_1 | s | a | x | DONE | e |\n| ST1 | s | b | x | DONE | e |\n\n## Rounds\n| id | date | blocker | major | note |\n|---|---|---|---|---|\n| ST_1 | d | 0 | 0 | a |\n| ST_1 | d | 0 | 0 | b |\n| ST1 | d | 0 | 3 | c |\n')
check("ST_1 and ST1 stay distinct rows: only ST1 (dirty) is too early (data r3)", r.returncode == 1 and "NOT ST1:" in r.stdout and "NOT ST_1" not in r.stdout, r.stdout)
r = run_text("bold.md", ROWS.format(state="DONE") + "\n## Rounds\n" + HDR + "| **st-1** | d | 0 | 0 | a |\n| `ST-1` | d | 0 | 0 | b |\n")
check("bold / code / case-different id = same row, 2 clean rounds pass", r.returncode == 0, r.stdout + r.stderr)
p = os.path.join(tmp, "empty.md")
with open(p, "w", encoding="utf-8") as f:
    f.write("no tables\n")
r = subprocess.run([sys.executable, TOOL, p], capture_output=True, text=True, check=False)
check("no rows table = exit 2", r.returncode == 2, r.returncode)
r = subprocess.run([sys.executable, TOOL], capture_output=True, text=True, check=False)
check("no arguments = exit 2", r.returncode == 2, r.returncode)

print(f"\n{len(fails)} FAIL" if fails else "\nall ok")
sys.exit(1 if fails else 0)
