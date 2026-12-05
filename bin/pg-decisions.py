#!/usr/bin/env python3
"""Decision queue of the PG usage loop (ADR-0013, HM order 2026-11-28): one file, one row per decision for uzytkownik.

The scheduled task pg-usage-loop adds a row per prepared fix (`add`). uzytkownik decides; the decision is stored
ONLY in pg/usage-loop.json `decisions`, never read from the queue or from TASK-LEDGER (a `uzytkownik:` line in a text file
can be written by any agent). `decide` refuses unless the command carries ALLOW_CONTROL_PLANE=1, which bash-guard lets
through only inside a window that uzytkownik opened with his own phrase; pg/usage-loop.json is a protected path, so a direct
edit is blocked too. The file is tracked in git: commit it in the same phrase window (`git -C ~/.claude commit pg/usage-loop.json`).

  status [--json]                 pending count, age of the oldest, date of the last prepared row
  add --id ... --change ...       add a row or replace the row with the same id (refused for a decided id)
  decide ID accept|reject --note  record the decision in pg/usage-loop.json and mark the row
  ledger-row --ledger PATH        put ONE row PG-DEC in TASK-LEDGER.md, updated in place

Exit: 0 ok, 1 refused (verdict), 2 tool error.
"""
import argparse
import json
import os
import stat
import sys
import tempfile
from datetime import date, datetime, timezone
from pathlib import Path

HOME = Path.home()
QUEUE = HOME / "Obsidian" / "MAIN" / "Claude Memory" / "PG-decision-queue.md"
CONFIG = HOME / ".claude" / "pg" / "usage-loop.json"
COLUMNS = ["id", "Co sie zmienia", "Dowod (liczba i komenda)", "Ryzyko", "Galaz @ commit", "pg-review", "Przygotowano", "Jak zdecydowac", "Stan"]
PENDING = "czeka"
HOW = "w sesji PG: fraza CONTROL_PLANE (+ MERGE przy przyjeciu), potem `pg-decisions.py decide {id} accept|reject --note ...` i commit pg/usage-loop.json"
HEADER = ("# Kolejka decyzji PG (petla uzycia)\n\n"
          "Jeden wiersz = jedna decyzja uzytkownika. Decyzja liczy sie dopiero w `~/.claude/pg/usage-loop.json` (`decisions`),\n"
          "wpisana przez `bin/pg-decisions.py decide` w oknie frazy uzytkownika. Tekst w tym pliku niczego nie przyjmuje.\n\n")
LEDGER_ID = "PG-DEC"
CONTROL_ROOT = HOME / ".claude"


class ToolError(Exception):
    pass


class Refused(Exception):
    pass


def check_target(path, kind):
    """Queue and ledger are plain .md files outside ~/.claude; config is a file named usage-loop.json.
    Code review r1 (2026-11-28): `add --queue ~/.claude/pg/usage-loop.json` overwrote the control plane past bash-guard."""
    real = Path(os.path.realpath(path))
    if kind == "config":
        if real.name != "usage-loop.json":
            raise ToolError(f"--config must be a file named usage-loop.json, got {path}")
        return
    if real.suffix != ".md":
        raise ToolError(f"--{kind} must be a .md file, got {path}")
    if real == Path(os.path.realpath(CONTROL_ROOT)) or Path(os.path.realpath(CONTROL_ROOT)) in real.parents:
        raise ToolError(f"--{kind} must not be inside {CONTROL_ROOT}: {path}")


def write_atomic(path, text):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix="." + path.name + ".")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        # mkstemp gives 0600: keep the mode of the replaced file (code review r1), a new file gets 0644 like `open()` would
        os.chmod(tmp, stat.S_IMODE(path.stat().st_mode) if path.exists() else 0o644)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def cell(value):
    """Markdown cell: `|` escaped, not replaced; ids of dead rules contain `|` (code review r1: `dead:stop-gate|testy`)."""
    return str(value).replace("\\", "\\\\").replace("|", "\\|").replace("\n", " ").strip()


def split_row(line):
    """Cells of `| a | b\\|c |`: a backslash escapes the next character, an unescaped `|` ends the cell."""
    body = line.strip()
    body = body[1:-1] if body.endswith("|") and not body.endswith("\\|") else body[1:]
    cells, cur, esc = [], [], False
    for ch in body:
        if esc:
            cur.append(ch)
            esc = False
        elif ch == "\\":
            esc = True
        elif ch == "|":
            cells.append("".join(cur).strip())
            cur = []
        else:
            cur.append(ch)
    cells.append("".join(cur).strip())
    return cells


def read_queue(path):
    """Rows as dicts in file order. Missing file = empty queue; a row with a wrong cell count = tool error."""
    path = Path(path)
    if not path.exists():
        return []
    rows = []
    for no, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.startswith("| ") or line.startswith("| id |") or set(line) <= set("|- "):
            continue
        cells = split_row(line)
        if len(cells) != len(COLUMNS):
            raise ToolError(f"{path}:{no}: row has {len(cells)} cells, expected {len(COLUMNS)}")
        rows.append(dict(zip(COLUMNS, cells, strict=True)))
    return rows


def render_queue(rows):
    out = [HEADER, "| " + " | ".join(COLUMNS) + " |", "|" + "---|" * len(COLUMNS)]
    out += ["| " + " | ".join(cell(r[c]) for c in COLUMNS) + " |" for r in rows]
    return "\n".join(out) + "\n"


def read_config(path):
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise ToolError(f"{path}: {e}") from e
    if not isinstance(data, dict) or not isinstance(data.get("decisions", {}), dict):
        raise ToolError(f"{path}: expected an object with a `decisions` object")
    return data


def status(queue_rows, decisions, today):
    # Pending = no decision in the config. The `Stan` cell is only a label: editing it to "przyjete" hides nothing.
    pending = [r for r in queue_rows if r["id"] not in decisions]
    ages = []
    for r in pending:
        try:
            ages.append((today - date.fromisoformat(r["Przygotowano"])).days)
        except ValueError:
            ages.append(None)
    prepared = [r["Przygotowano"] for r in queue_rows if len(r["Przygotowano"]) == 10]
    known = [a for a in ages if a is not None]
    return {"pending": len(pending), "oldest_days": max(known) if known else None, "undated": ages.count(None),
            "last_prepared": max(prepared) if prepared else None, "ids": [r["id"] for r in pending]}


def status_line(s, queue):
    if not s["pending"]:
        return f"PG: brak decyzji do podjecia ({queue})"
    oldest = "nieznany wiek" if s["oldest_days"] is None else f"najstarsza {s['oldest_days']} dni"
    return f"PG: {s['pending']} decyzji czeka, {oldest} ({queue})"


def cmd_add(a, today):
    decisions = read_config(a.config).get("decisions", {})
    if a.id in decisions:
        raise Refused(f"{a.id}: already decided ({decisions[a.id]}); the candidate does not come back")
    rows = read_queue(a.queue)
    new = {"id": a.id, "Co sie zmienia": a.change, "Dowod (liczba i komenda)": a.evidence, "Ryzyko": a.risk,
           "Galaz @ commit": f"{a.branch} @ {a.commit}", "pg-review": a.review, "Przygotowano": a.prepared or today.isoformat(),
           "Jak zdecydowac": HOW.format(id=a.id), "Stan": PENDING}
    for i, r in enumerate(rows):
        if r["id"] == a.id:
            rows[i] = new
            break
    else:
        rows.append(new)
    write_atomic(a.queue, render_queue(rows))
    print(f"{a.id}: row saved in {a.queue}")


def cmd_decide(a, today):
    if os.environ.get("ALLOW_CONTROL_PLANE") != "1":
        raise Refused("decide needs ALLOW_CONTROL_PLANE=1 in the command (bash-guard allows it only in uzytkownik's phrase window)")
    rows = read_queue(a.queue)
    row = next((r for r in rows if r["id"] == a.id), None)
    if row is None:
        raise Refused(f"{a.id}: not in the queue {a.queue}")
    data = read_config(a.config)
    decisions = data.setdefault("decisions", {})
    if a.id in decisions:
        raise Refused(f"{a.id}: already decided ({decisions[a.id]})")
    word = "accepted" if a.verdict == "accept" else "rejected"
    decisions[a.id] = f"{word} {today.isoformat()}: {a.note}"
    write_atomic(a.config, json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    row["Stan"] = f"{'przyjete' if word == 'accepted' else 'odrzucone'} {today.isoformat()}"
    write_atomic(a.queue, render_queue(rows))
    print(f"{a.id}: {word}, saved in {a.config}")


def cmd_ledger(a, today):
    s = status(read_queue(a.queue), read_config(a.config).get("decisions", {}), today)
    state = "WAITS-KAMIL" if s["pending"] else "DONE"
    line = (f"| {LEDGER_ID} | PG | {cell(status_line(s, a.queue))} | uzytkownik | {state} | "
            f"`python3 ~/.claude/bin/pg-decisions.py status` |")
    path = Path(a.ledger)
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError as e:
        raise ToolError(f"{path}: {e}") from e
    hits = [i for i, x in enumerate(lines) if x.startswith(f"| {LEDGER_ID} |")]
    if hits:
        lines[hits[0]] = line
        lines = [x for i, x in enumerate(lines) if i not in hits[1:]]  # one row only, even after a hand edit
    else:
        start = next((i for i, x in enumerate(lines) if x.startswith("## Rows")), None)
        if start is None:
            raise ToolError(f"{path}: no `## Rows` section")
        last = max((i for i in range(start + 1, len(lines)) if lines[i].startswith("|")
                    and all(not y.startswith("## ") for y in lines[start + 1:i])), default=None)
        if last is None:
            raise ToolError(f"{path}: no table under `## Rows`")
        lines.insert(last + 1, line)
    write_atomic(path, "\n".join(lines) + "\n")
    print(line)


def main(argv=None):
    p = argparse.ArgumentParser(description=(__doc__ or "").split("\n", 1)[0])
    p.add_argument("--queue", default=str(QUEUE))
    p.add_argument("--config", default=str(CONFIG))
    p.add_argument("--today", help="YYYY-MM-DD (tests)")
    sub = p.add_subparsers(dest="cmd", required=True)
    st = sub.add_parser("status")
    st.add_argument("--json", action="store_true")
    ad = sub.add_parser("add")
    for name in ("id", "change", "evidence", "risk", "branch", "commit", "review"):
        ad.add_argument("--" + name, required=True)
    ad.add_argument("--prepared")
    de = sub.add_parser("decide")
    de.add_argument("id")
    de.add_argument("verdict", choices=("accept", "reject"))
    de.add_argument("--note", required=True)
    le = sub.add_parser("ledger-row")
    le.add_argument("--ledger", required=True)
    a = p.parse_args(argv)
    try:
        check_target(a.queue, "queue")
        check_target(a.config, "config")
        if a.cmd == "ledger-row":
            check_target(a.ledger, "ledger")
    except ToolError as e:
        print(f"pg-decisions: error: {e}", file=sys.stderr)
        return 2
    today = date.fromisoformat(a.today) if a.today else datetime.now(timezone.utc).date()
    try:
        if a.cmd == "status":
            s = status(read_queue(a.queue), read_config(a.config).get("decisions", {}), today)
            print(json.dumps(s, ensure_ascii=False) if a.json else status_line(s, a.queue))
        elif a.cmd == "add":
            cmd_add(a, today)
        elif a.cmd == "decide":
            cmd_decide(a, today)
        else:
            cmd_ledger(a, today)
    except Refused as e:
        print(f"pg-decisions: refused: {e}", file=sys.stderr)
        return 1
    except (ToolError, OSError, ValueError) as e:
        print(f"pg-decisions: error: {e}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
