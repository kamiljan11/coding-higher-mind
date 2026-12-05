#!/usr/bin/env python3
"""rebuild-index.py: build a folder catalogue (`_Index.md`) from the FULL folder listing, never from a run's delta.

Film gap 1 (2026-11-28). Incident 2026-08-24: an archiver rebuilt `Claude Chats/_Index.md` from its own batch
(357 -> 16 rows) and then reported "0 orphans" against the broken index (Self-Evolution Log, cycle 29).
This is the one sanctioned way for an automation to (re)build a catalogue; hooks/lib/index-guard.js watches the rest.

Usage:
  python3 bin/rebuild-index.py <folder> [--index _Index.md] [--check] [--out FILE] [--json]

  (default)  rewrite the index in place (atomic replace): one table row per note, sorted by file name (stable).
             Rows already in the index are kept verbatim (descriptions survive), only `#` is renumbered.
             New notes get a generated row; rows whose note no longer exists are dropped and reported.
             Text before the table and after it is kept; a `Plikow: **N**` / `Files: **N**` counter is updated.
             Table rows that name no note (no link, empty link) stay in the table after the note rows, `#` cleared.
             (Only rows in the table's own block of rows; pipe lines in fenced code or other sections are text.)
             A symlinked index is written through the link (the link stays a link); a broken link, a link loop
             or a read-only index = exit 2, nothing written. --out replaces the path itself, never a link's target.
  --check    write nothing; exit 1 when the index misses notes or lists notes that do not exist.
  --out F    write the result to F instead of the index (dry run on a copy).
  --json     machine-readable summary on stdout.
  --allow-shrink "<reason>"  accept losing > 10% of the rows (notes moved/deleted on purpose); reason in the summary.

Before an in-place write the old index is copied to ~/.cache/rebuild-index/ (path in the summary: `backup`);
file mode and CRLF line ends are kept. Link targets are matched as Obsidian does: `[[X]]`, `[[X.md]]`,
`[[dir/X|alias]]`, `[[X\\|alias]]` (escaped pipe in a table) all mean note X; a row is matched by any of its links.

Notes = `*.md` in the folder (not recursive), except the index itself and files starting with `_index`.
Exit: 0 ok / written, 1 --check found a gap, 2 usage or I/O error.
"""
import json
import os
import re
import shutil
import sys
import tempfile
import time
from typing import NoReturn

LINK_RX = re.compile(r"\[\[([^\[\]|#\n]+)(?:[#|][^\[\]\n]*)?\]\]")  # linear: no [ ] newline inside (= index-guard.js)
ROW_RX = re.compile(r"^\|.*\|\s*$")
FENCE_RX = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
SEP_RX = re.compile(r"^\|(\s*:?-{3,}:?\s*\|)+\s*$")
COUNT_RX = re.compile(r"((?:Plikow|Plików|Files):\s*\*\*)(\d+)(\*\*)")
SHRINK_RATIO = 0.9  # = hooks/lib/index-guard.js RATIO (parity asserted in bin/test_index_guard.js)
BACKUP_KEEP = 200
DATE_RX = re.compile(r"^(\d{4}-\d{2}-\d{2})\s*-\s*(.*)$")


def die(msg) -> NoReturn:
    print(f"rebuild-index: {msg}", file=sys.stderr)
    sys.exit(2)


def notes_of(folder, index_name):
    return sorted(f[:-3] for f in os.listdir(folder)
                  if f.endswith(".md") and f != index_name and not f.lower().startswith("_index"))


def norm(target):
    """Note name of a link target: [[dir/X.md]], [[X\\|alias]] (table-escaped pipe) and [[X]] are all X."""
    t = os.path.basename(target.strip().rstrip("\\").strip())
    return t[:-3] if t.lower().endswith(".md") else t


NOTE_COL_RX = re.compile(r"^(notat|note|link|plik|file)", re.IGNORECASE)


def row_target(row_cells, note_col, notes=()):
    """The note a row describes.

    With a note column in the header (Notatka/Note/Link/Plik/File) only that cell counts: a description that mentions
    another note must not move the row to it (data review r3). Without one: the first link naming an existing note,
    else the first link (r2: [[X.md]] / [[X\\|alias]] / link outside the last column).
    """
    if note_col is not None and note_col < len(row_cells):
        first = LINK_RX.search(row_cells[note_col])
        if first:
            return norm(first.group(1))
    targets = [norm(m.group(1)) for m in LINK_RX.finditer(" | ".join(row_cells))]
    return next((t for t in targets if t.lower() in notes), targets[0] if targets else None)


def split_table(lines):
    """(head, header_rows, body_rows, tail).

    header = the first `| ... |` + separator pair. body = every table row with a wiki link up to a second table,
    plus rows WITHOUT a link that sit in the same block of rows (build() keeps them after the note rows); pipe
    lines without a link in fenced code or in a block with no link at all are text and stay put. Real indexes continue the table after a paragraph without repeating the header (Claude Chats/_Index.md rows
    372-420 sit after a run note), and taking only the first block would list those notes twice.
    head/tail = the other lines before/after the header, in order; the rebuilt rows go right after the header.
    """
    start = next((i - 1 for i, line in enumerate(lines) if i > 0 and SEP_RX.match(line) and ROW_RX.match(lines[i - 1])), None)
    if start is None:
        return lines, None, [], []
    body, tail = [], []
    rest = lines[start + 2:]
    i, fence = 0, None  # fence = (char, length) of the open code fence, CommonMark: closed by the same char, >= length
    while i < len(rest):
        line = rest[i]
        m = FENCE_RX.match(line)
        if m and fence is None:
            fence = (m.group(1)[0], len(m.group(1)))
        elif m and fence is not None and m.group(1)[0] == fence[0] and len(m.group(1)) >= fence[1] and not m.group(2).strip():
            fence = None
        if not ROW_RX.match(line):
            tail.append(line)
            i += 1
            continue
        j = i
        while j < len(rest) and ROW_RX.match(rest[j]):
            j += 1
        block = rest[i:j]  # consecutive `| ... |` lines (a fence line is not one: a block is all in or all out)
        second = next((k for k in range(len(block) - 1) if SEP_RX.match(block[k + 1])), None)
        part = block if second is None else block[:second]
        # A row WITH a link is a catalogue row wherever it is (as before this change: a fence or a paragraph in
        # between must not turn described rows into text). A row WITHOUT a link is one only in the block right
        # under the header or in a block that has a linked row, and never inside fenced code (an unclosed fence
        # counts as open to the end): everywhere else a pipe line is somebody's text and stays in place (r2, r3).
        ours = fence is None and (i == 0 or any(LINK_RX.search(r) for r in part))
        for r in part:
            (body if not SEP_RX.match(r) and (ours or LINK_RX.search(r)) else tail).append(r)
        if second is not None:
            tail.extend(rest[i + second:])  # a second table (own header) is not part of the catalogue: verbatim (r4)
            break
        i = j
    return lines[:start], lines[start:start + 2], body, tail


def cells(row):
    """Cells of a table row; a `|` inside [[target|alias]] is part of the link, not a column break."""
    inner = row.strip()
    inner = inner.removeprefix("|").removesuffix("|")
    out, cur, depth, i = [], "", 0, 0
    while i < len(inner):
        two = inner[i:i + 2]
        if two in ("[[", "]]"):
            depth += 1 if two == "[[" else -1
            cur += two
            i += 2
            continue
        if two == "\\|":  # escaped pipe in a table cell is text, not a column break (Obsidian; data review r4)
            cur += two
            i += 2
            continue
        if inner[i] == "|" and depth <= 0:
            out.append(cur.strip())
            cur = ""
        else:
            cur += inner[i]
        i += 1
    out.append(cur.strip())
    return out


def new_row(columns, folder_name, note):
    m = DATE_RX.match(note)
    date, title = (m.group(1), m.group(2)) if m else ("", note)
    link = f"[[{folder_name}/{note}|{note}]]"
    out = []
    for col in columns:
        c = col.lower()
        if c in ("#", "nr", "no"):
            out.append("")
        elif c.startswith(("data", "date")):
            out.append(date)
        elif c.startswith(("tytu", "title", "temat")):
            out.append(title)
        elif c.startswith(("notat", "note", "link", "plik", "file")):
            out.append(link)
        else:
            out.append("")
    if link not in out:
        out[-1] = link
    return out


def build(folder, index_name):
    path = os.path.join(folder, index_name)
    folder_name = os.path.basename(os.path.abspath(folder))
    text = f"# {folder_name} Index\n"
    if os.path.exists(path):
        with open(path, encoding="utf-8", newline="") as f:
            text = f.read()
    crlf = "\r\n" in text
    text = text.replace("\r\n", "\n")
    notes = notes_of(folder, index_name)
    # Obsidian (and hooks/lib/index-guard.js) match link targets case-insensitively: [[a]] links A.md (code r5)
    by_lower = {n.lower(): n for n in notes}
    note_set = set(by_lower)
    lines = text.split("\n")
    head, header, body, tail = split_table(lines)
    if header is None:
        header = ["| # | Notatka |", "|---|---|"]
        head = head + [""]
        tail = [""] + tail if tail else [""]
    columns = cells(header[0])
    num_col = next((i for i, col in enumerate(columns) if col.lower() in ("#", "nr", "no")), None)
    note_col = next((i for i, col in enumerate(columns) if NOTE_COL_RX.match(col)), None)
    kept, duplicates, lost_duplicates, wide, unmapped = {}, [], [], [], []
    for row in body:
        row_cells = cells(row)
        target = row_target(row_cells, note_col, note_set)
        target = by_lower.get(target.lower(), target) if target else target
        if not target:
            # no link, or a link with an empty target ([[ ]], [[sub/]]): the row describes no note. It stays in the
            # table after the note rows (data r5); its old `#` would repeat a note's number, so that cell is cleared
            # (only a plain number is cleared: any other text in that cell is the author's, data r2)
            if num_col is not None and num_col < len(row_cells) and row_cells[num_col].strip().isdigit():
                row_cells[num_col] = ""
                row = "| " + " | ".join(row_cells) + " |"
            unmapped.append(row)
            continue
        if target in kept:
            # second row of the same note: dropped and reported; a different text in it is a lost row (r3)
            duplicates.append(target)
            if [x for i, x in enumerate(row_cells) if i != num_col] != [x for i, x in enumerate(kept[target]) if i != num_col]:
                lost_duplicates.append(target)
            continue
        if num_col is not None and num_col < len(row_cells) and LINK_RX.search(row_cells[num_col]):
            row_cells.insert(num_col, "")  # short row with its link where `#` goes: numbering must not eat it (data r2)
        if len(row_cells) > len(columns):
            wide.append(target)  # extra cells are folded into the last column instead of being cut off
            row_cells = row_cells[:len(columns) - 1] + [" | ".join(row_cells[len(columns) - 1:])]
        kept[target] = row_cells
    rows, added = [], []
    for number, note in enumerate(notes, 1):
        row_cells = kept.get(note)
        if row_cells is None:
            row_cells = new_row(columns, folder_name, note)
            added.append(note)
        row_cells = (row_cells + [""] * len(columns))[:len(columns)]
        if num_col is not None:
            row_cells[num_col] = str(number)
        rows.append("| " + " | ".join(row_cells) + " |")
    dropped = sorted(set(kept) - set(notes))
    # The check measures every link in the file, not only table rows: list-format indexes (`- [[NNN - Title]]`,
    # Gemini Chats) would otherwise show every note as missing. Rebuilding is supported for table indexes only.
    linked = {by_lower.get(norm(m.group(1)).lower(), norm(m.group(1))) for m in LINK_RX.finditer(text)}
    list_format = bool(linked) and not kept
    out = "\n".join(head + header + rows + unmapped + tail)
    out = COUNT_RX.sub(lambda m: f"{m.group(1)}{len(notes)}{m.group(3)}", out, count=1)
    if crlf:
        out = out.replace("\n", "\r\n")
    return out, {"index": path, "notes": len(notes), "rows_before": len(kept), "rows_after": len(rows),
                 "missing_before": [n for n in notes if n not in linked], "dropped": dropped if kept else [],
                 "list_format": list_format, "duplicates": duplicates, "lost_duplicates": lost_duplicates,
                 "unmapped_rows": len(unmapped),
                 "wide_rows": wide}


BACKUP_NAME_RX = re.compile(r"^\d{8}-\d{6}-")


def prune_backups(d, keep, protect=None):
    """Keep the newest `keep` backups of this tool; best effort: a race or a vanished file never fails the write (r4)."""
    try:
        # order by the timestamp in the NAME (not mtime: clock skew / touch must not delete the copy just made, r4)
        own = sorted(os.path.join(d, f) for f in os.listdir(d) if BACKUP_NAME_RX.match(f) and os.path.join(d, f) != protect)
        for f in own[:-(keep - 1)] if keep > 1 else own:
            try:
                os.remove(f)
            except FileNotFoundError:
                pass  # removed by a parallel run: already gone, which is the goal
            except OSError as e:  # one bad entry (dir, permission) must not stop pruning the rest (security r5)
                print(f"rebuild-index: backup retention: cannot remove {f}: {e}", file=sys.stderr)
    except OSError as e:
        print(f"rebuild-index: backup retention skipped: {e}", file=sys.stderr)


def backup(path, keep=None):
    """Copy of the index before an in-place rewrite: the vault has no git and no sync history (data review r2)."""
    if not os.path.exists(path):
        return None
    d = os.path.join(os.path.expanduser("~"), ".cache", "rebuild-index")
    if os.path.islink(d):  # retention deletes in this dir: never through a link to somewhere else (security r4)
        raise OSError(f"backup dir is a symlink, refusing: {d}")
    os.makedirs(d, mode=0o700, exist_ok=True)
    parent = os.path.basename(os.path.dirname(os.path.abspath(path)))
    stem = f"{time.strftime('%Y%m%d-%H%M%S')}-{parent}-{os.path.basename(path)}"
    for attempt in range(1000):  # unique name: two runs in one second must not overwrite the original's copy (r3)
        dest = os.path.join(d, stem if attempt == 0 else f"{stem}.{attempt}")
        try:
            fd = os.open(dest, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            continue
        with os.fdopen(fd, "wb") as out, open(path, "rb") as src:
            shutil.copyfileobj(src, out)
        break
    else:
        raise OSError(f"no free backup name for {stem}")
    # retention: newest BACKUP_KEEP copies; the directory must not grow forever under a recurring automation (r3)
    prune_backups(d, BACKUP_KEEP if keep is None else keep, protect=dest)
    return dest


def write_atomic(path, text, follow=True):
    """Atomic write. follow=True (the index): a symlinked index (catalogue kept in another folder) is written
    THROUGH the link, since os.replace on the link itself would leave a regular file here and the real catalogue
    stale (data review r1); a broken link or a link loop is an error, never replaced. follow=False (--out): the
    path itself is replaced, so a dry run cannot overwrite the file a link points to (code review r2).
    A file without write permission is left alone: os.replace would overwrite it anyway (data review r2)."""
    if follow and os.path.islink(path):
        path = os.path.realpath(path, strict=True)  # FileNotFoundError (broken) / OSError ELOOP (loop)
    if os.path.exists(path) and not os.access(path, os.W_OK):
        raise PermissionError(f"not writable: {path}")
    d = os.path.dirname(os.path.abspath(path))
    fd, tmp = tempfile.mkstemp(dir=d, prefix=".rebuild-index-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        if os.path.exists(path):
            shutil.copymode(path, tmp)  # mkstemp creates 0600; keep the index's own mode
        else:
            os.chmod(tmp, 0o644)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise


def parse_args(argv):
    opts = {"index": "_Index.md", "out": None, "allow_shrink": None, "check": False, "json": False}
    rest, i = [], 0
    while i < len(argv):
        a = argv[i]
        if a in ("--index", "--out", "--allow-shrink"):
            if i + 1 >= len(argv) or argv[i + 1].startswith("--"):
                die(f"{a} needs a value")
            opts[a[2:].replace("-", "_")] = argv[i + 1]
            i += 2
            continue
        if a in ("--check", "--json"):
            opts[a[2:]] = True
        elif a.startswith("--"):
            die(f"unknown option {a}")
        else:
            rest.append(a)
        i += 1
    if len(rest) != 1:
        die("usage: rebuild-index.py <folder> [--index _Index.md] [--check] [--out FILE] [--allow-shrink REASON] [--json]")
    return rest[0], opts


def main(argv):
    folder, o = parse_args(argv)
    if not os.path.isdir(folder):
        die(f"not a folder: {folder}")
    try:
        text, summary = build(folder, o["index"])
    except (OSError, ValueError) as e:  # ValueError = UnicodeDecodeError: a tool error (2), never a verdict (1)
        die(f"{type(e).__name__}: {e}")
    gap = bool(summary["missing_before"] or summary["dropped"])
    if not o["check"]:
        if summary["list_format"]:
            die(f"{summary['index']}: links outside a table (list format); rebuild supports table indexes only, use --check")
        # The builder obeys the same rule as hooks/lib/index-guard.js: an empty or partial listing (unmounted folder,
        # wrong path, sync gap) must not wipe the rows. Losing > 10% of rows needs a stated reason (review 2026-11-28).
        # Measured on rows LOST (kept rows whose note is gone, duplicates with another text), not only on the row
        # count: renamed notes keep the count but replace described rows with empty ones (data review r2). Any lost
        # row needs a stated reason (r4: every parsing edge case ends here instead of in a silent 9%).
        before = summary["rows_before"]
        lost = len(summary["dropped"]) + len(summary["lost_duplicates"])
        if before and (lost or summary["rows_after"] < SHRINK_RATIO * before) and not (o["allow_shrink"] or "").strip():
            die(f"{summary['index']}: rows {before} -> {summary['rows_after']}, {lost} existing rows would be lost"
                f" ({', '.join((summary['dropped'] + summary['lost_duplicates'])[:5])});"
                " refusing without --allow-shrink \"<reason>\"")
        try:
            if not o["out"]:
                summary["backup"] = backup(summary["index"])
            write_atomic(o["out"] or summary["index"], text, follow=not o["out"])
        except OSError as e:
            die(f"write failed: {e}")
        summary["written"] = o["out"] or summary["index"]
        if o["allow_shrink"]:
            summary["allow_shrink"] = o["allow_shrink"].strip()
    if o["json"]:
        print(json.dumps(summary, ensure_ascii=False))
    else:
        print(f"{summary['index']}: {summary['notes']} notes, {summary['rows_before']} rows before -> {summary['rows_after']}"
              f" (missing {len(summary['missing_before'])}, dropped {len(summary['dropped'])},"
              f" duplicate rows {len(summary['duplicates'])}, widened rows {len(summary['wide_rows'])})")
    return 1 if (o["check"] and gap) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
