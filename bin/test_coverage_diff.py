#!/usr/bin/env python3
"""Tests of bin/coverage-diff.py (film gap 4, 2026-11-28): a dropped chapter is named, a renumbered one is not."""
import json
import os
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(HERE, "coverage-diff.py")
tmp = tempfile.mkdtemp(prefix="pg-covdiff-")
fails = []


def check(name: str, ok: object, detail: object = "") -> None:
    print(("ok   " if ok else "FAIL ") + name + ("" if ok else f" :: {str(detail)[-500:]}"))
    if not ok:
        fails.append(name)


def run(a, b, *extra):
    pa, pb = os.path.join(tmp, "in.md"), os.path.join(tmp, "out.md")
    for p, t in ((pa, a), (pb, b)):
        with open(p, "w", encoding="utf-8") as f:
            f.write(t)
    return subprocess.run([sys.executable, TOOL, pa, pb, *extra], capture_output=True, text=True, check=False)


LONG = " ".join(["slowo"] * 40)
DOC = f"""# Raport
Wstep o firmie client-app i kliencie Lemkin, 21 lipca 2025.
## Rozdzial pierwszy
{LONG}
## Koszty
Budzet 4300 zl na 12 miesiecy. {LONG}
## Ryzyka
{LONG}
"""
CUT = DOC.split("## Koszty")[0] + "## Ryzyka\n" + LONG + "\n"
r = run(DOC, CUT, "--json")
d = json.loads(r.stdout)
check("dropped chapter is named (positive)", r.returncode == 0 and [m["title"] for m in d["missing_sections"]] == ["Koszty"], d)
check("its numbers are listed as gone", "4300" in d["missing_numbers"] and "12" in d["missing_numbers"], d["missing_numbers"])
check("length percent below 100", d["length_pct"] < 100, d["length_pct"])
r = run(DOC, DOC, "--json")
d = json.loads(r.stdout)
check("identical text = nothing missing (negative)", not (d["missing_sections"] or d["shrunk_sections"] or d["missing_names"] or d["missing_numbers"]), d)
r = run(DOC, DOC.replace("client-app i kliencie Lemkin", "klienta"), "--json")
d = json.loads(r.stdout)
check("dropped proper names are listed", set(d["missing_names"]) == {"client-app", "Lemkin"}, d["missing_names"])
P1 = f"[BLOK 3 · Przytakuje · ~2:14 · SHORT: tak]\n{LONG}\n[BLOK 4 · Zmysla zrodla · ~3:12]\n{LONG}\n"
P2 = f"[BLOK 4 · Przytakuje · ~2:40 · SHORT: tak]\n{LONG}\n[BLOK 5 · Zmysla zrodla · ~3:50]\nkrotko\n"
r = run(P1, P2, "--json")
d = json.loads(r.stdout)
check("renumbered prompter block with new timing is NOT missing", d["missing_sections"] == [] and not d["missing_numbers"], d)
check("block cut below half its words = shrunk", [m["title"] for m in d["shrunk_sections"]] == ["Zmysla zrodla"], d["shrunk_sections"])
r = run(f"## Etap 1\n{LONG}\n## Etap 2\n{LONG}\n## Etap 3\n{LONG}\n", f"## Etap 1\n{LONG}\n", "--json")
d = json.loads(r.stdout)
check("numbered headings are distinct sections (Etap 2, Etap 3 missing)", [m["title"] for m in d["missing_sections"]] == ["Etap 2", "Etap 3"], d["missing_sections"])
t0 = time.time()
r = run("# a" + " " * 4000 + "x \n## Koszty ##\ntekst\n", "# a x\n", "--json")
d = json.loads(r.stdout)
check("long whitespace heading = no ReDoS (< 5 s); trailing ## stripped", time.time() - t0 < 5 and "Koszty" in [m["title"] for m in d["missing_sections"]], (time.time() - t0, d["missing_sections"]))
r = run(f"## 2. Koszty ~3 min\n{LONG}\n## 3. Plan\n{LONG}\n", f"## 2. Nowa\n{LONG}\n## 3. Koszty ~4 min\n{LONG}\n## 4. Plan\n{LONG}\n", "--json")
d = json.loads(r.stdout)
check("renumbered heading and new block length = same section, not MISSING", d["missing_sections"] == [], d["missing_sections"])
r = run(f"## Koszty (3 min)\n{LONG}\n## Plan ~3,5 min\n{LONG}\n", f"## Koszty (4 min)\n{LONG}\n## Plan ~4,5 min\n{LONG}\n", "--json")
d = json.loads(r.stdout)
check("block length in brackets or with a decimal comma = same section (code r4)", d["missing_sections"] == [], d["missing_sections"])
r = run(DOC, CUT)
check("text report names the chapter, exit 0 (report, never a block)", r.returncode == 0 and "MISSING heading: Koszty" in r.stdout, r.stdout)
r = subprocess.run([sys.executable, TOOL, os.path.join(tmp, "in.md")], capture_output=True, text=True, check=False)
check("one argument = exit 2", r.returncode == 2, r.returncode)
r = subprocess.run([sys.executable, TOOL, os.path.join(tmp, "in.md"), os.path.join(tmp, "absent.md")], capture_output=True, text=True, check=False)
check("missing file = exit 2", r.returncode == 2, r.returncode)

# brief acceptance: real prompter versions (.bak5 -> v6 merged two blocks; v7 -> v8 dropped four)
S = os.path.expanduser("~/laptop-setup/voice-prompter/scripts")
pairs = [("ai-mowi-gotowe-v6.txt.bak5", "ai-mowi-gotowe-v6.txt", {"O czym jest film", "Kim jestem"})]
for a, b, want in pairs:
    fa, fb = os.path.join(S, a), os.path.join(S, b)
    if os.path.exists(fa) and os.path.exists(fb):
        r = subprocess.run([sys.executable, TOOL, fa, fb, "--json"], capture_output=True, text=True, check=False)
        got = {m["title"] for m in json.loads(r.stdout)["missing_sections"]}
        check(f"real {a} -> {b}: removed blocks shown", want <= got, got)
    else:
        print(f"skip real prompter pair {a} (not on this machine)")

print(f"\n{len(fails)} FAIL" if fails else "\nall ok")
sys.exit(1 if fails else 0)
