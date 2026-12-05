"""Tests of bin/rebuild-index.py (film gap 1, 2026-11-28): the catalogue is built from the folder listing, never a delta."""
import contextlib
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile

TOOL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rebuild-index.py")
FAILS = []
# backups go to $HOME/.cache/rebuild-index: tests point HOME at a temp dir, never the real cache
HOME = tempfile.mkdtemp(prefix="rebuild-index-home-")
ENV = dict(os.environ, HOME=HOME)


def check(name, ok, detail: object = ""):
    print(("ok   " if ok else "FAIL ") + name + ("" if ok else f" :: {str(detail)[-400:]}"))
    if not ok:
        FAILS.append(name)


def run(*args):
    r = subprocess.run([sys.executable, TOOL, *args], capture_output=True, text=True, timeout=60, check=False, env=ENV)
    return r.returncode, r.stdout, r.stderr


def folder(tmp, names, index_rows, tail="\n## Run Log\nkeep me\n"):
    d = os.path.join(tmp, "Claude Chats")
    os.makedirs(d, exist_ok=True)
    for n in names:
        with open(os.path.join(d, n + ".md"), "w", encoding="utf-8") as f:
            f.write("x")
    rows = "\n".join(f"| {i} | {n[:10]} | desc {n} | [[Claude Chats/{n}|{n}]] |" for i, n in enumerate(index_rows, 1))
    with open(os.path.join(d, "_Index.md"), "w", encoding="utf-8") as f:
        f.write(f"# Claude Chats Index\n\nPlikow: **{len(index_rows)}**\n\n| # | Data | Tytul | Notatka |\n|---|---|---|---|\n{rows}\n{tail}")
    return d


def read(p):
    with open(p, encoding="utf-8") as f:
        return f.read()


with tempfile.TemporaryDirectory() as tmp:
    notes = [f"2026-08-{d:02d} - chat {d}" for d in range(1, 21)]
    # incident shape: 20 notes, index lists only the last 3 (partial batch)
    d = folder(tmp, notes, notes[-3:])
    rc, out, err = run(d, "--check", "--json")
    s = json.loads(out)
    check("--check on partial index = exit 1, names 17 missing notes, writes nothing",
          rc == 1 and len(s["missing_before"]) == 17 and "written" not in s and read(os.path.join(d, "_Index.md")).count("[[") == 3, (rc, out, err))

    rc, out, err = run(d, "--json")
    text = read(os.path.join(d, "_Index.md"))
    rows = [ln for ln in text.splitlines() if ln.startswith("| ") and "[[" in ln]
    check("rebuild = one row per note (20 = ls *.md minus index)", rc == 0 and len(rows) == 20 == len([f for f in os.listdir(d) if f.endswith(".md") and f != "_Index.md"]), (rc, len(rows), err))
    check("existing description kept verbatim", f"desc {notes[-1]}" in text, text[-400:])
    check("new row gets date and title from the file name", "| 2026-08-01 | chat 1 | [[Claude Chats/2026-08-01 - chat 1|2026-08-01 - chat 1]] |" in text, rows[:2])
    check("numbering 1..20 in file-name order", [ln.split("|")[1].strip() for ln in rows] == [str(i) for i in range(1, 21)], rows[:3])
    check("counter Plikow updated to 20, text after the table kept", "Plikow: **20**" in text and "keep me" in text, text[:200])

    rc, out, err = run(d, "--check")
    check("--check after rebuild = exit 0", rc == 0, (rc, out, err))

    # a row whose note was deleted is dropped and reported
    os.remove(os.path.join(d, notes[0] + ".md"))
    rc, out, err = run(d)
    check("deleted note without a reason -> refused (exit 2), row kept", rc == 2 and notes[0] in read(os.path.join(d, "_Index.md")), (rc, err))
    rc, out, err = run(d, "--json", "--allow-shrink", "note deleted on purpose")
    s = json.loads(out) if rc == 0 else {}
    check("deleted note + --allow-shrink -> row dropped and reported", rc == 0 and s["dropped"] == [notes[0]] and notes[0] not in read(os.path.join(d, "_Index.md")), out)

    # continuation rows after a paragraph (real Claude Chats/_Index.md shape) are not duplicated
    with tempfile.TemporaryDirectory() as tmp2:
        d2 = folder(tmp2, notes, notes[:10], tail="\nRun note in between.\n\n" + "\n".join(
            f"| {i} | x | y | [[Claude Chats/{n}|{n}]] |" for i, n in enumerate(notes[10:], 11)) + "\n")
        rc, out, err = run(d2, "--check", "--json")
        s = json.loads(out)
        check("rows continued after a paragraph count as present (no false missing)", rc == 0 and s["rows_before"] == 20 and not s["missing_before"], out)
        run(d2)
        t2 = read(os.path.join(d2, "_Index.md"))
        check("rebuild does not duplicate continued rows", t2.count("[[Claude Chats/") == 20 and "Run note in between." in t2, t2.count("[[Claude Chats/"))

    # --out writes a copy, index untouched
    before = read(os.path.join(d, "_Index.md"))
    out_file = os.path.join(tmp, "copy.md")
    rc, out, err = run(d, "--out", out_file)
    check("--out writes the copy, index untouched", rc == 0 and os.path.exists(out_file) and read(os.path.join(d, "_Index.md")) == before, (rc, err))

    # list-format index (Gemini Chats shape): check counts its links, rebuild refuses instead of converting the format
    with tempfile.TemporaryDirectory() as tmp3:
        d3 = os.path.join(tmp3, "Gemini Chats")
        os.makedirs(d3)
        for n in ("001 - a", "002 - b", "003 - c"):
            with open(os.path.join(d3, n + ".md"), "w", encoding="utf-8") as f:
                f.write("x")
        with open(os.path.join(d3, "_Index.md"), "w", encoding="utf-8") as f:
            f.write("# Gemini\n\n- [[001 - a]]\n- [[002 - b]]\n")
        rc, out, err = run(d3, "--check", "--json")
        s = json.loads(out)
        check("list-format index: --check = exit 1, exactly the 1 unlisted note missing", rc == 1 and s["missing_before"] == ["003 - c"] and s["list_format"], out)
        rc, out, err = run(d3)
        check("list-format index: rebuild refused (exit 2), file untouched", rc == 2 and "list format" in err and read(os.path.join(d3, "_Index.md")).count("[[") == 2, (rc, err))

    # the builder itself refuses an empty / partial listing (ops review 2026-11-28: same failure class as 357 -> 16)
    with tempfile.TemporaryDirectory() as tmp4:
        d4 = folder(tmp4, [], notes[:5])
        before4 = read(os.path.join(d4, "_Index.md"))
        rc, out, err = run(d4)
        check("empty folder: rebuild refused (exit 2), rows kept", rc == 2 and "would be lost" in err and read(os.path.join(d4, "_Index.md")) == before4, (rc, err))
        rc, out, err = run(d4, "--allow-shrink", "notes moved to Archive/", "--json")
        s = json.loads(out) if rc == 0 else {}
        check("--allow-shrink <reason> rebuilds and records the reason", rc == 0 and s.get("allow_shrink") == "notes moved to Archive/" and s["rows_after"] == 0, (rc, out, err))

    # any single lost row needs a reason (r4: no silent loss under the 10% threshold)
    with tempfile.TemporaryDirectory() as tmp8:
        d8 = folder(tmp8, notes[1:], notes)
        rc, out, err = run(d8)
        check("1 lost row of 20 -> refused without --allow-shrink, note named", rc == 2 and notes[0] in err, (rc, err))

    # code review r5: link case differs from the file name ([[alpha]] for Alpha.md) = same note, as in Obsidian and index-guard.js
    with tempfile.TemporaryDirectory() as tmp11:
        d11 = folder(tmp11, ["Alpha"], [])
        with open(os.path.join(d11, "_Index.md"), "w", encoding="utf-8") as f:
            f.write("| # | Opis | Notatka |\n|---|---|---|\n| 1 | kept desc | [[alpha]] |\n")
        rc, out, err = run(d11, "--check", "--json")
        s = json.loads(out)
        check("[[alpha]] for Alpha.md: --check exit 0, nothing missing or dropped", rc == 0 and not s["missing_before"] and not s["dropped"], out)

    # data review r5: a row whose link has an empty target is kept verbatim, not silently dropped
    with tempfile.TemporaryDirectory() as tmp10:
        d10 = folder(tmp10, notes[:2], notes[:2], tail="\n| 9 | x | important orphan desc | [[ ]] |\n| 8 | y | z | [[sub/]] |\n")
        rc, out, err = run(d10, "--json")
        s = json.loads(out) if rc == 0 else {}
        t10 = read(os.path.join(d10, "_Index.md"))
        check("row with an empty link target kept verbatim and counted", rc == 0 and "important orphan desc" in t10 and "[[sub/]]" in t10
              and s.get("unmapped_rows") == 2, (rc, out, err))

    # duplicate rows reported, wider rows folded into the last column, not cut
    with tempfile.TemporaryDirectory() as tmp5:
        d5 = folder(tmp5, notes[:3], notes[:2], tail=f"\n| 9 | x | y | [[Claude Chats/{notes[0]}|dup]] |\n| 8 | a | b | [[Claude Chats/{notes[2]}|z]] | extra |\n")
        rc, out, err = run(d5)
        check("duplicate row with a different text = lost row -> refused without --allow-shrink", rc == 2 and "would be lost" in err, (rc, err))
        rc, out, err = run(d5, "--json", "--allow-shrink", "duplicate merged")
        s = json.loads(out)
        check("duplicate row of one note is reported", rc == 0 and s["duplicates"] == [notes[0]] and s["lost_duplicates"] == [notes[0]], out)
        check("row wider than the header is folded into the last cell, not cut", s["wide_rows"] == [notes[2]] and "| extra |" in read(os.path.join(d5, "_Index.md")), out)

    # data review r2: link spellings Obsidian treats as the same note keep their row verbatim (no silent empty rows)
    with tempfile.TemporaryDirectory() as tmp6:
        d6 = os.path.join(tmp6, "Notes")
        os.makedirs(d6)
        for n in ("A", "B", "C", "D"):
            with open(os.path.join(d6, n + ".md"), "w", encoding="utf-8") as f:
                f.write("x")
        idx6 = os.path.join(d6, "_Index.md")
        with open(idx6, "w", encoding="utf-8", newline="") as f:
            f.write("# N\r\n\r\n| # | Opis | Notatka |\r\n|---|---|---|\r\n| 1 | descA | [[A.md]] |\r\n| 2 | descB | [[Notes/B\\|bee]] |\r\n"
                    "| 3 | see [[Other]] | [[C]] |\r\n| 4 | descD | [[D]] |\r\n")
        os.chmod(idx6, 0o644)
        rc, out, err = run(d6, "--json")
        s = json.loads(out) if rc == 0 else {}
        with open(idx6, encoding="utf-8", newline="") as f:
            t6 = f.read()
        check("[[X.md]], [[dir/X\\|alias]] and a row whose first link is elsewhere keep their descriptions",
              rc == 0 and all(x in t6 for x in ("descA", "descB", "see [[Other]]", "descD")) and not s.get("added") and s.get("dropped") == [], (rc, out, err, t6))
        check("CRLF line ends kept", "\r\n" in t6 and "\n" not in t6.replace("\r\n", ""), repr(t6[:80]))
        check("file mode kept (0644, not mkstemp 0600)", (os.stat(idx6).st_mode & 0o777) == 0o644, oct(os.stat(idx6).st_mode))
        check("backup copy written before the rewrite, path in the summary", bool(s.get("backup")) and os.path.exists(s["backup"]) and "descA" in read(s["backup"]), s.get("backup"))
        if s.get("backup"):
            os.remove(s["backup"])
        # data review r3: a description mentioning another existing note does not move the row to that note
        with open(idx6, "w", encoding="utf-8") as f:
            f.write("| # | Opis | Notatka |\n|---|---|---|\n| 1 | first | [[A]] |\n| 2 | follow-up to [[A]] | [[B]] |\n| 3 | c | [[C]] |\n| 4 | d | [[D]] |\n")
        rc, out, err = run(d6, "--json")
        s = json.loads(out) if rc == 0 else {}
        check("row of B that mentions [[A]] stays B's row (note column decides)", rc == 0 and "follow-up to [[A]] | [[B]]" in read(idx6) and not s.get("duplicates"), (rc, out, err))
        rc2 = run(d6)[0]
        backups = os.listdir(os.path.join(HOME, ".cache", "rebuild-index"))
        check("two rebuilds in one second -> two backups, none overwritten", rc2 == 0 and len([b for b in backups if "Notes-_Index.md" in b]) == 2, backups)
        # data review r4: escaped pipe in a description, a second table after the catalogue, one lost row of many
        with open(idx6, "w", encoding="utf-8") as f:
            f.write("| # | Opis | Notatka |\n|---|---|---|\n| 1 | a \\| pipe | [[A]] |\n| 2 | b | [[B]] |\n| 3 | c | [[C]] |\n| 4 | d | [[D]] |\n"
                    "\n## Other\n\n| Name | Ref |\n|---|---|\n| z | [[Elsewhere/Z]] |\n| c2 | [[C]] |\n")
        rc, out, err = run(d6, "--json")
        t7 = read(idx6)
        check("escaped pipe stays text in its cell; second table kept verbatim", rc == 0 and "| a \\| pipe | [[A]] |" in t7
              and "| z | [[Elsewhere/Z]] |" in t7 and "| c2 | [[C]] |" in t7, (rc, out, err, t7))
        # notes renamed: row count stays, but 4 described rows would become empty generated ones -> refused
        for n in ("A", "B", "C", "D"):
            os.rename(os.path.join(d6, n + ".md"), os.path.join(d6, n + " renamed.md"))
        before6 = read(idx6)
        rc, out, err = run(d6)
        check("renamed notes (same count, rows lost) -> refused without --allow-shrink", rc == 2 and "would be lost" in err and read(idx6) == before6, (rc, err))
        # folder given as '.': generated links use the folder name, not './'
        rc = subprocess.run([sys.executable, TOOL, ".", "--allow-shrink", "renamed in test", "--out", os.path.join(tmp6, "o.md")],
                            cwd=d6, capture_output=True, text=True, timeout=60, check=False, env=ENV).returncode
        check("folder '.' -> links [[Notes/X|X]], not [[./X|X]]", rc == 0 and "[[Notes/A renamed|" in read(os.path.join(tmp6, "o.md")) and "[[./" not in read(os.path.join(tmp6, "o.md")), rc)
        # undecodable index = tool error (exit 2), never the verdict exit 1
        with open(idx6, "wb") as f:
            f.write(b"\xff\xfe broken")
        rc, out, err = run(d6, "--check")
        check("non-UTF-8 index -> exit 2 (tool error), no traceback", rc == 2 and "Traceback" not in err, (rc, err))

    for bad in (["--out"],["--index"], ["--allow-shrink"], ["--frobnicate"]):
        rc, out, err = run(d, *bad)
        check(f"usage error {bad[0]} = exit 2, no traceback", rc == 2 and "Traceback" not in err, (rc, err))

    rc, out, err = run(os.path.join(tmp, "nope"))
    check("missing folder = exit 2 with message", rc == 2 and "not a folder" in err, (rc, err))

# retention (review r4): only this tool's backups are pruned, newest kept, a foreign file survives
spec = importlib.util.spec_from_file_location("rebuild_index", TOOL)
assert spec is not None and spec.loader is not None
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
with tempfile.TemporaryDirectory() as tmp7:
    bdir = os.path.join(tmp7, "b")
    os.makedirs(bdir)
    for i in range(5):
        with open(os.path.join(bdir, f"2026112{i}-120000-X-_Index.md"), "w", encoding="utf-8") as f:
            f.write(str(i))
        os.utime(os.path.join(bdir, f"2026112{i}-120000-X-_Index.md"), (1000 + i, 1000 + i))
    with open(os.path.join(bdir, "keep-me.txt"), "w", encoding="utf-8") as f:
        f.write("not ours")
    newest = os.path.join(bdir, "20261120-120000-X-_Index.md")  # oldest name, newest mtime: must survive as `protect`
    os.utime(newest, (9999999999, 9999999999))
    mod.prune_backups(bdir, 3, protect=newest)
    left = sorted(os.listdir(bdir))
    check("retention keeps the protected copy + 2 newest by name, never other files",
          left == ["20261120-120000-X-_Index.md", "20261123-120000-X-_Index.md", "20261124-120000-X-_Index.md", "keep-me.txt"], left)
    err_buf = io.StringIO()
    with contextlib.redirect_stderr(err_buf):
        mod.prune_backups(os.path.join(tmp7, "missing"), 2)
    check("retention on a missing dir: no exception, reason on stderr", "retention skipped" in err_buf.getvalue(), err_buf.getvalue())
    # security r4: a symlinked backup dir is refused (retention would delete in the link target)
    home9 = os.path.join(tmp7, "h")
    victim = os.path.join(tmp7, "victim")
    os.makedirs(os.path.join(home9, ".cache"))
    os.makedirs(victim)
    with open(os.path.join(victim, "20261101-000000-mine"), "w", encoding="utf-8") as f:
        f.write("x")
    os.symlink(victim, os.path.join(home9, ".cache", "rebuild-index"))
    d9 = folder(tmp7, ["2026-08-01 - a"], ["2026-08-01 - a"])
    r9 = subprocess.run([sys.executable, TOOL, d9], capture_output=True, text=True, timeout=60, check=False, env=dict(os.environ, HOME=home9))
    check("symlinked backup dir -> exit 2, nothing deleted in the target", r9.returncode == 2 and "symlink" in r9.stderr and os.listdir(victim) == ["20261101-000000-mine"], (r9.returncode, r9.stderr))
# a symlinked index is written through the link; a row that names no note stays in the table (data review r1)
with tempfile.TemporaryDirectory() as tmp10:
    notes10 = ["2026-08-01 - a", "2026-08-02 - b", "2026-08-03 - c"]
    d10 = folder(tmp10, notes10, notes10[:2])
    real_dir = os.path.join(tmp10, "catalogues")
    os.makedirs(real_dir)
    real_index = os.path.join(real_dir, "chats-index.md")
    shutil.move(os.path.join(d10, "_Index.md"), real_index)
    os.symlink(real_index, os.path.join(d10, "_Index.md"))
    rc, out, err = run(d10, "--json")
    link10 = os.path.join(d10, "_Index.md")
    check("symlinked index: still a symlink after the rebuild", rc == 0 and os.path.islink(link10) and os.path.realpath(link10) == os.path.realpath(real_index), (rc, err, os.path.islink(link10)))
    check("symlinked index: the real file got the new row", read(real_index).count("[[") == 3 and "2026-08-03 - c" in read(real_index), read(real_index)[-300:])
    check("symlinked index: no temp file left in either folder", not [f for f in os.listdir(d10) + os.listdir(real_dir) if f.startswith(".rebuild-index-")], os.listdir(d10) + os.listdir(real_dir))
    rc, out, err = run(d10, "--check")
    check("symlinked index: --check after the rebuild = exit 0", rc == 0, (rc, out, err))
    precious = os.path.join(tmp10, "precious.md")
    with open(precious, "w", encoding="utf-8") as f:
        f.write("precious")
    out_link = os.path.join(tmp10, "out.md")
    os.symlink(precious, out_link)
    rc, out, err = run(d10, "--out", out_link)
    check("--out on a symlink: the link's target is NOT overwritten (dry run stays a dry run) (code r2)", rc == 0 and read(precious) == "precious" and "[[" in read(out_link), (rc, err, read(precious)[:40]))
    before10 = read(real_index)
    os.chmod(real_index, 0o444)
    with open(os.path.join(d10, "2026-08-04 - d.md"), "w", encoding="utf-8") as f:
        f.write("x")
    rc, out, err = run(d10)
    check("read-only index = exit 2, content unchanged (data r2)", rc == 2 and "not writable" in err and read(real_index) == before10, (rc, err))
    os.chmod(real_index, 0o644)
    os.remove(link10)
    os.symlink(os.path.join(tmp10, "no-such-dir", "x.md"), link10)
    rc, out, err = run(d10)
    check("dangling symlink into a missing folder = exit 2, the link is left alone", rc == 2 and os.path.islink(link10), (rc, err))
    os.remove(link10)
    os.symlink(os.path.join(d10, "gone.md"), link10)
    rc, out, err = run(d10)
    check("dangling symlink in the same folder = exit 2, link left alone, no file created", rc == 2 and os.path.islink(link10) and not os.path.exists(os.path.join(d10, "gone.md")), (rc, err))
    os.remove(link10)
    os.symlink(link10, link10)
    rc, out, err = run(d10)
    check("symlink loop = exit 2, the link is not replaced by a file (data r2)", rc == 2 and os.path.islink(link10), (rc, err))

with tempfile.TemporaryDirectory() as tmp11:
    notes11 = ["2026-08-01 - a", "2026-08-02 - b", "2026-08-03 - c"]
    d11 = os.path.join(tmp11, "Claude Chats")
    os.makedirs(d11)
    for n in notes11:
        with open(os.path.join(d11, n + ".md"), "w", encoding="utf-8") as f:
            f.write("x")
    with open(os.path.join(d11, "_Index.md"), "w", encoding="utf-8") as f:
        f.write("# Index\n\n| # | Tytul | Notatka |\n|---|---|---|\n| 1 | a | [[2026-08-01 - a]] |\n| 2 | archiwum papierowe, bez notatki | brak |\n| 3 | b | [[2026-08-02 - b]] |\n\n## Run Log\nkeep me\n")
    rc, out, err = run(d11, "--json")
    text11 = read(os.path.join(d11, "_Index.md"))
    lines11 = text11.splitlines()
    plain = next((i for i, ln in enumerate(lines11) if "archiwum papierowe" in ln), -1)
    note_rows = [i for i, ln in enumerate(lines11) if "[[" in ln]
    check("row without a link: kept, right after the note rows, still inside the table", rc == 0 and note_rows and plain == note_rows[-1] + 1 and lines11[plain + 1] == "", (rc, err, text11))
    check("row without a link: its old number is cleared (no second row 2)", lines11[plain].startswith("|  |") and sum(ln.startswith("| 2 |") for ln in lines11) == 1, lines11[plain] if plain >= 0 else text11)
    check("row without a link: counted in unmapped_rows, text after the table kept", json.loads(out)["unmapped_rows"] == 1 and text11.rstrip().endswith("keep me"), (out, text11[-80:]))
    rc, out, err = run(d11, "--json")
    check("row without a link: second rebuild changes nothing (stable)", rc == 0 and read(os.path.join(d11, "_Index.md")) == text11, read(os.path.join(d11, "_Index.md")))
    rc, out, err = run(d11, "--check")
    check("row without a link: --check = exit 0", rc == 0, (rc, out, err))

# pipe lines that are not rows of the catalogue stay where they are (review r2)
with tempfile.TemporaryDirectory() as tmp12:
    d12 = os.path.join(tmp12, "Claude Chats")
    os.makedirs(d12)
    for n in ("a", "b", "c"):
        with open(os.path.join(d12, n + ".md"), "w", encoding="utf-8") as f:
            f.write("x")
    src12 = ("# Index\r\n\r\n| # | Tytul | Notatka |\r\n|---|---|---|\r\n| 1 | a | [[a]] |\r\n| x7 | papier | brak |\r\n| -- | -- | -- |\r\n\r\n"
             "Przyklad:\r\n```\r\n| 9 | w kodzie | nic |\r\n```\r\n\r\n## Legenda\r\n| 5 | skrot | znaczenie |\r\n| 6 | inny | opis |\r\n\r\n"
             "ciag dalszy:\r\n| 2 | b | [[b]] |\r\n| 8 | kaseta | brak |\r\n")
    with open(os.path.join(d12, "_Index.md"), "w", encoding="utf-8", newline="") as f:
        f.write(src12)
    rc, out, err = run(d12, "--json")
    with open(os.path.join(d12, "_Index.md"), encoding="utf-8", newline="") as f:
        raw12 = f.read()
    t12 = raw12.replace("\r\n", "\n")
    check("pipe line inside fenced code stays inside the fence, untouched", rc == 0 and "```\n| 9 | w kodzie | nic |\n```" in t12, (rc, err, t12))
    check("pipe lines of another section (no link in the block) stay there, untouched", "## Legenda\n| 5 | skrot | znaczenie |\n| 6 | inny | opis |\n" in t12, t12)
    check("continued block with a linked row: its row without a link joins the table, number cleared", "|  | kaseta | brak |" in t12 and "ciag dalszy:\n| 2 |" not in t12, t12)
    check("row without a link: a non-numeric first cell is kept as written", "| x7 | papier | brak |" in t12 and "| -- | -- | -- |" in t12, t12)
    check("CRLF kept, 3 note rows, 3 rows without a note", "\n" not in raw12.replace("\r\n", "") and t12.count("[[") == 3 and json.loads(out)["unmapped_rows"] == 3, (out, raw12.count("\r\n")))
    rc, out, err = run(d12, "--json")
    with open(os.path.join(d12, "_Index.md"), encoding="utf-8", newline="") as f:
        check("second rebuild changes nothing (stable)", rc == 0 and f.read() == raw12, err)
    with open(os.path.join(d12, "_Index.md"), "w", encoding="utf-8") as f:
        f.write("# Index\n\n| # | Tytul | Notatka |\n|---|---|---|\n| 1 | papier | brak |\n")
    rc, out, err = run(d12, "--json")
    t12b = read(os.path.join(d12, "_Index.md"))
    check("index with only note-less rows: rebuild adds the notes, keeps the row, no refusal", rc == 0 and t12b.count("[[") == 3 and "|  | papier | brak |" in t12b, (rc, err, t12b))

# fences never decide about rows WITH a link (review r3): mixed / stray / unclosed fences lose nothing
with tempfile.TemporaryDirectory() as tmp13:
    d13 = os.path.join(tmp13, "Claude Chats")
    os.makedirs(d13)
    for n in ("a", "b", "c"):
        with open(os.path.join(d13, n + ".md"), "w", encoding="utf-8") as f:
            f.write("x")
    idx13 = os.path.join(d13, "_Index.md")
    head13 = "# Index\n\n| # | Tytul | Notatka |\n|---|---|---|\n| 1 | opis a | [[a]] |\n\n"
    with open(idx13, "w", encoding="utf-8") as f:
        f.write(head13 + "~~~\n```\n| 9 | w kodzie | brak |\n~~~\n\n```\nciag dalszy:\n| 2 | opis b | [[b]] |\n| 3 | opis c | [[c]] |\n")
    rc, out, err = run(d13, "--check", "--json")
    check("stray fence before a continued table: --check still sees every note (exit 0)", rc == 0 and not json.loads(out)["missing_before"], (rc, out, err))
    rc, out, err = run(d13, "--json")
    t13 = read(idx13)
    sm = json.loads(out)
    check("stray / unclosed fence: described rows stay described rows (3 before, 3 after, none re-created)", rc == 0 and sm["rows_before"] == 3 and t13.count("[[") == 3 and "opis b" in t13 and "opis c" in t13 and "| 9 | w kodzie | brak |" in t13, (rc, err, out, t13))
    check("``` inside a ~~~ block does not close it: the pipe line stays in the fence", "~~~\n```\n| 9 | w kodzie | brak |\n~~~" in t13, t13)
    again = read(idx13)
    rc, out, err = run(d13)
    check("fences: second rebuild changes nothing", rc == 0 and read(idx13) == again, err)
    # one unclosed fence right above described rows (a toggle would call them code and re-create them empty)
    with open(idx13, "w", encoding="utf-8") as f:
        f.write(head13 + "```\n| 2 | opis b | [[b]] |\n| 3 | opis c | [[c]] |\n| 7 | luzny | brak |\n")
    rc, out, err = run(d13, "--json")
    t13 = read(idx13)
    check("unclosed fence above described rows: descriptions kept, nothing re-created empty", rc == 0 and json.loads(out)["rows_before"] == 3 and "| 2 | opis b | [[b]] |" in t13 and "| 3 | opis c | [[c]] |" in t13 and t13.count("[[") == 3, (rc, err, out, t13))
    check("unclosed fence: the row without a link below it stays text, number kept", "| 7 | luzny | brak |" in t13, t13)
    # closer rules: an info string does not close, a longer run of the same char does, 4 spaces of indent is no fence
    with open(idx13, "w", encoding="utf-8") as f:
        f.write(head13 + "```\n```python\n| 7 | w kodzie | brak |\n`````\n\n    ```\n| 2 | opis b | [[b]] |\n| 8 | papier | brak |\n")
    rc, out, err = run(d13, "--json")
    t13 = read(idx13)
    check("```python does not close a fence; a longer closer does; indented 4 = not a fence", rc == 0 and "| 7 | w kodzie | brak |" in t13 and "|  | papier | brak |" in t13 and json.loads(out)["unmapped_rows"] == 1, (rc, err, out, t13))
    with open(idx13, "w", encoding="utf-8") as f:
        f.write("# Index\n\n| # | Tytul | Notatka |\n|---|---|---|\n| 1 | opis a | [[a]] |\n| [[c]] | opis c |\n| 2 | opis b | [[b]] |\n")
    rc, out, err = run(d13, "--json")
    t13 = read(idx13)
    check("short row with its link in the `#` column: link and description survive numbering (data r2)", rc == 0 and t13.count("[[c]]") == 1 and "| 3 | [[c]] | opis c |" in t13, (rc, err, t13))
    rc, out, err = run(d13)
    check("short row: second rebuild changes nothing", rc == 0 and read(idx13) == t13, read(idx13))

check("backups landed in the test HOME, not the real cache", os.path.isdir(os.path.join(HOME, ".cache", "rebuild-index")))
shutil.rmtree(HOME, ignore_errors=True)
print(f"\n{len(FAILS)} FAIL" if FAILS else "\nall ok")
sys.exit(1 if FAILS else 0)
