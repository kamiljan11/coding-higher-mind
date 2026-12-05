#!/usr/bin/env python3
"""coverage-diff.py: what from the INPUT text is missing in the OUTPUT text (film gap 4, 2026-11-28).

Film block 11: the AI hands back a shorter text and does not say what it dropped. Report only, never a block
(shortening is often intended): the person confirms the cut or asks for it back.

Usage:
  python3 bin/coverage-diff.py <input> <output> [--json]

Compares:
  sections   markdown headings (# ...), prompter blocks ([BLOK N · title · ...]) and numbered points (1. / 1)),
             matched by title (numbers and timings ignored, so a renumbered block is not "missing");
             a section kept but cut to < 50 % of its words is listed as "shrunk"
  words      total count and output length as % of input
  names      capitalised words not at a sentence start (people, firms, products) present in input, absent in output
  numbers    numbers present in input, absent in output (dates, counts, prices: the facts a summary loses first;
             m:ss timings ignored)
Exit: 0 report written (gaps or not), 2 usage or I/O error.
"""
import json
import re
import sys
import unicodedata

HEADING_RX = re.compile(r"^(#{1,6})\s+(\S.*)$")  # linear; trailing "#" and spaces stripped outside the regex (ReDoS r2)
BLOCK_RX = re.compile(r"^\[BLOK\s+\d+\s*·\s*([^·\]]+)")
NUMBERED_RX = re.compile(r"^\s{0,3}(\d{1,3})[.)]\s+(.{3,80})")
WORD_RX = re.compile(r"[\w'’-]+", re.UNICODE)
NUMBER_RX = re.compile(r"(?<![\w.,:])\d+(?:[.,:]\d+)*(?![\w:])")
TIMING_RX = re.compile(r"^\d{1,2}:\d{2}$")  # prompter timings (~3:40) move with every edit: not facts
NAME_RX = re.compile(r"(?<![.!?:]\s)(?<!^)\b([A-ZĄĆĘŁŃÓŚŹŻ][\wąćęłńóśźż'’-]{2,})")
SHRUNK = 0.5


def die(msg):
    print(f"coverage-diff: {msg}", file=sys.stderr)
    sys.exit(2)


def key(title):
    """Section identity: lower-case, no accents, no timings (~3:40, ~3 min), leading list number or punctuation. Other digits stay, so
    "Etap 1" and "Etap 2" are different sections (review r2); block numbers are outside the title already."""
    t = unicodedata.normalize("NFKD", title.lower())
    t = "".join(c for c in t if not unicodedata.combining(c))
    t = re.sub(r"~?\d{1,2}:\d{2}", " ", t)
    t = re.sub(r"[~(]\s*\d+(?:[.,]\d+)?\s*(?:min|sek|s)\b\)?", " ", t)  # block length (~3 min) moves with every edit (review r3)
    t = re.sub(r"^\s*\d{1,3}[.)]\s+", "", t)  # list number of a heading: renumbering is not a new section (r3)
    return " ".join(re.findall(r"[a-z0-9]+", t))


def sections(text):
    """[(kind, title, key, words)] in order; words = words until the next section start of any kind."""
    out, cur = [], None
    for line in text.splitlines():
        m = HEADING_RX.match(line) or BLOCK_RX.match(line) or NUMBERED_RX.match(line)
        if m:
            kind = "heading" if line.startswith("#") else "block" if line.startswith("[BLOK") else "point"
            title = (m.group(2) if kind != "block" else m.group(1)).strip()
            if kind == "heading":
                title = title.rstrip("#").strip()
            cur = [kind, title, key(title), 0]
            if cur[2]:
                out.append(cur)
            continue
        if cur is not None:
            cur[3] += len(WORD_RX.findall(line))
    return out


def names(text):
    found = set()
    for line in text.splitlines():
        found.update(n for n in NAME_RX.findall(line) if not n.isupper())  # ALL CAPS = stage directions, not names
    return found


def numbers(text):
    text = re.sub(r"\[BLOK\s+\d+", "[BLOK", text)  # block numbers change on every reorder
    return {n for n in NUMBER_RX.findall(text) if not TIMING_RX.match(n)}


def compare(src, dst):
    s_sec, d_sec = sections(src), sections(dst)
    d_by_key = {}
    for s in d_sec:
        d_by_key.setdefault(s[2], s)
    missing = [{"kind": k, "title": t, "words": w} for k, t, kk, w in s_sec if kk not in d_by_key]
    shrunk = []
    for k, t, kk, w in s_sec:
        d = d_by_key.get(kk)
        if d and w >= 20 and d[3] < w * SHRUNK:
            shrunk.append({"kind": k, "title": t, "words_in": w, "words_out": d[3]})
    w_in, w_out = len(WORD_RX.findall(src)), len(WORD_RX.findall(dst))
    return {
        "words_in": w_in, "words_out": w_out, "length_pct": round(100.0 * w_out / w_in, 1) if w_in else None,
        "sections_in": len(s_sec), "sections_out": len(d_sec),
        "missing_sections": missing, "shrunk_sections": shrunk,
        "missing_names": sorted(names(src) - names(dst)),
        "missing_numbers": sorted(numbers(src) - numbers(dst), key=lambda x: (len(x), x)),
    }


def report(r, src, dst):
    lines = [f"coverage-diff: {src} -> {dst}",
             f"  words {r['words_in']} -> {r['words_out']} ({r['length_pct']} %), sections {r['sections_in']} -> {r['sections_out']}"]
    for m in r["missing_sections"]:
        lines.append(f"  MISSING {m['kind']}: {m['title']} ({m['words']} words)")
    for m in r["shrunk_sections"]:
        lines.append(f"  SHRUNK  {m['kind']}: {m['title']} ({m['words_in']} -> {m['words_out']} words)")
    if r["missing_names"]:
        lines.append(f"  names gone ({len(r['missing_names'])}): " + ", ".join(r["missing_names"][:40]))
    if r["missing_numbers"]:
        lines.append(f"  numbers gone ({len(r['missing_numbers'])}): " + ", ".join(r["missing_numbers"][:40]))
    if not (r["missing_sections"] or r["shrunk_sections"] or r["missing_names"] or r["missing_numbers"]):
        lines.append("  nothing from the input is missing")
    return "\n".join(lines)


def main(argv):
    as_json = "--json" in argv
    files = [a for a in argv if a != "--json"]
    if len(files) != 2 or any(a.startswith("--") for a in files):
        die("usage: coverage-diff.py <input> <output> [--json]")
    texts = []
    for f in files:
        try:
            with open(f, encoding="utf-8", errors="replace") as fh:
                texts.append(fh.read())
        except OSError as e:
            die(f"{f}: {e}")
    r = compare(*texts)
    print(json.dumps(r, ensure_ascii=False) if as_json else report(r, *files))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
