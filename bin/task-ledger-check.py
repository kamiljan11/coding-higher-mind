#!/usr/bin/env python3
"""task-ledger-check.py: a work stream is closed only after 2 clean review rounds in a row (film gap 5, 2026-11-28).

Film block 13: "two consecutive passes with 0 blocker/major findings = stop" lived only as prose in the
orchestrator's TASK-LEDGER.md (Watchdog protocol, point 4), carried out by the same AI the film criticises.
(Not bin/ledger-check.py: that one checks the knowledge ledger pg/knowledge-ledger.jsonl.)

Usage:
  python3 bin/task-ledger-check.py <TASK-LEDGER.md> [--json] [--require STREAM]... [--row ID]

Ledger format (markdown):
  Rows table   header with `id` and `state` columns (optional `stream`); state DONE... or STOP... = closed.
  ## Rounds    (any heading; known by its columns) table `| id | date | blocker | major | note |`, one line per review
               round of a row, in time order; blank or text lines inside the section do not end it.
               A line whose note starts with `uzytkownik:` followed by a reason closes the row on uzytkownik's word, but only
               when no round with blocker/major was logged AFTER it.
Rule: a closed row (DONE / STOP / STOPPED / CLOSED, emoji or ** allowed) that has rounds (or whose stream is given
with --require) needs its LAST TWO scored rounds with blocker = 0 and major = 0, or a later-standing `uzytkownik:` line.
Ids match case-insensitively without ** / backticks. A round whose id matches no row = error (a typo must not
switch the check off). --row ID checks that row as if it were closed (run it BEFORE setting DONE/STOP).
A closed row without rounds whose stream is not required is not judged (rows closed before the rule) but is named in
the summary and in --json `closed_without_rounds`; --require '*' requires rounds for every closed row.
Exit: 0 every closed row is allowed, 1 at least one is not, 2 usage error or unreadable / malformed ledger.
"""
import json
import re
import sys
from typing import NoReturn

CLOSED_RX = re.compile(r"^\W*(DONE|STOP(PED)?|CLOSED|COMPLETE[D]?|MERGED|FINISHED)\b", re.IGNORECASE)
KAMIL_RX = re.compile(r"^\s*uzytkownik:\s*(\S.{4,})")


def die(msg) -> NoReturn:
    print(f"task-ledger-check: {msg}", file=sys.stderr)
    sys.exit(2)


def cells(line):
    return [c.strip() for c in line.strip().strip("|").split("|")]


SEP_RX = re.compile(r"^\s*\|[\s:|-]+\|\s*$")


def norm_id(x):
    """Markdown wrapping (**ST-1**, `ST-1`, _ST-1_) and edge spaces off, case folded; inner characters stay, so
    ST_1 and ST1 remain two rows (data r3: merging them mixed their rounds and gave a false verdict)."""
    return x.strip(" \t*_`").casefold()


def tables(text):
    """[(heading, header_cells, [row_cells])]: a table runs until the next heading or the next table header, so a
    blank or text line between rows does not hide the rows after it (data review r2: rounds silently dropped)."""
    out, heading, cur = [], "", None
    lines = text.splitlines()
    for i, line in enumerate(lines):
        if line.startswith("#"):
            heading, cur = line.lstrip("#").strip(), None
            continue
        if not line.lstrip().startswith("|") or SEP_RX.match(line):
            continue
        if i + 1 < len(lines) and SEP_RX.match(lines[i + 1]):
            cur = (heading, [c.lower() for c in cells(line)], [])
            out.append(cur)
        elif cur is not None:
            cur[2].append(cells(line))
    return out


def check(text, require=(), only_row=None, unscored=None):
    """Verdicts for closed rows. `unscored` (a list, when given) receives the ids of closed rows that were NOT
    judged because they have no rounds and their stream is not required: the caller reports them, so "0 checked"
    is never read as "everything was reviewed"."""
    rows, rounds, round_ids = [], {}, {}
    for heading, head, body in tables(text):
        need = ["id", "date", "blocker", "major", "note"]
        # A rounds table is known by its columns under any heading: a `blocker` or `major` column makes it one, and
        # then the header must be exact or the run stops loudly (ops r3/r4: "Review log" with 4 columns passed
        # silently). A table without those columns is not a rounds table, whatever the heading says (code/data r3).
        if {"blocker", "major"} & set(head):
            if head[:5] != need:
                die(f"Rounds table header must be {' | '.join(need)}, found {' | '.join(head)}")
            for r in body:
                r = (r + [""] * 5)[:5]
                note = r[4]
                k = KAMIL_RX.match(note)
                rid = norm_id(r[0])
                round_ids.setdefault(rid, r[0])
                if k:
                    rounds.setdefault(rid, []).append({"date": r[1], "kamil": k.group(1).strip()})
                    continue
                try:
                    b, m = int(r[2]), int(r[3])
                except ValueError:
                    die(f"Rounds row {r[0]!r}: blocker/major must be numbers, found {r[2]!r} / {r[3]!r}")
                rounds.setdefault(rid, []).append({"date": r[1], "blocker": b, "major": m})
        elif "id" in head and "state" in head:
            i_id, i_st = head.index("id"), head.index("state")
            i_stream = head.index("stream") if "stream" in head else None
            for r in body:
                if len(r) > max(i_id, i_st):
                    rows.append({"id": r[i_id], "state": r[i_st], "stream": r[i_stream] if i_stream is not None and len(r) > i_stream else ""})
    if not rows:
        die("no rows table (header with id and state) found")
    req = {s.lower() for s in require}
    known = {norm_id(r["id"]) for r in rows}
    verdicts = [{"id": round_ids[x], "ok": False, "why": "rounds logged for an id that matches no row (typo?)"}
                for x in round_ids if x not in known]
    if only_row is not None and norm_id(only_row) not in known:
        die(f"--row {only_row}: no such row")
    for row in rows:
        target = only_row is not None and norm_id(row["id"]) == norm_id(only_row)
        if only_row is not None and not target:
            continue
        if not target and not CLOSED_RX.match(row["state"]):
            continue
        rs = rounds.get(norm_id(row["id"]), [])
        if not rs and not target and row["stream"].lower() not in req and "*" not in req:
            if unscored is not None:
                unscored.append(row["id"])
            continue
        last_k = max((i for i, x in enumerate(rs) if "kamil" in x), default=-1)
        after_k = [x for x in rs[last_k + 1:] if "kamil" not in x]
        scored = [x for x in rs if "kamil" not in x]
        if last_k >= 0 and all(x["blocker"] == 0 and x["major"] == 0 for x in after_k):
            verdicts.append({"id": row["id"], "ok": True, "why": f"uzytkownik: {rs[last_k]['kamil']}"})
        elif len(scored) >= 2 and all(x["blocker"] == 0 and x["major"] == 0 for x in scored[-2:]):
            verdicts.append({"id": row["id"], "ok": True, "why": f"2 clean rounds ({scored[-2]['date']}, {scored[-1]['date']})"})
        else:
            clean = 0
            for x in reversed(scored):
                if x["blocker"] or x["major"]:
                    break
                clean += 1
            verdicts.append({"id": row["id"], "ok": False,
                             "why": f"closed after {clean} clean round(s) in a row of {len(scored)}; needs 2, or a 'uzytkownik:' line with a reason"})
    return verdicts


def main(argv):
    as_json, require, files, only_row, i = False, [], [], None, 0
    while i < len(argv):
        a = argv[i]
        if a == "--json":
            as_json = True
        elif a == "--require":
            if i + 1 >= len(argv):
                die("--require needs a stream name")
            require.append(argv[i + 1])
            i += 1
        elif a == "--row":
            if i + 1 >= len(argv):
                die("--row needs a row id")
            only_row = argv[i + 1]
            i += 1
        elif a.startswith("--"):
            die(f"unknown option {a}")
        else:
            files.append(a)
        i += 1
    if len(files) != 1:
        die("usage: task-ledger-check.py <TASK-LEDGER.md> [--json] [--require STREAM]...")
    try:
        with open(files[0], encoding="utf-8") as f:
            text = f.read()
    except (OSError, UnicodeDecodeError) as e:
        die(f"{files[0]}: {e}")
    unscored = []
    v = check(text, require, only_row, unscored)
    bad = [x for x in v if not x["ok"]]
    if as_json:
        print(json.dumps({"checked": len(v), "not_allowed": len(bad), "closed_without_rounds": unscored, "rows": v}, ensure_ascii=False))
    else:
        for x in v:
            print(f"{'ok ' if x['ok'] else 'NOT'} {x['id']}: {x['why']}")
        print(f"task-ledger-check: {len(v)} closed rows with rounds checked, {len(bad)} closed too early")
        if unscored:  # not a verdict (rows closed before the rule), but never silent
            print(f"task-ledger-check: {len(unscored)} closed row(s) with NO review rounds, not judged: {', '.join(unscored[:5])}"
                  + (" ..." if len(unscored) > 5 else "") + " (--require '*' makes every closed row need rounds)")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
