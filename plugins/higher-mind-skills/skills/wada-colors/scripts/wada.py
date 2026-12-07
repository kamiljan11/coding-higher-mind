#!/usr/bin/env python3
"""Colour combinations from Sanzo Wada's "A Dictionary of Colour Combinations".

Dataset: data/colors.json (159 colours, 348 combinations of 2-4 colours),
MIT, github.com/mattdesl/dictionary-of-colour-combinations.

Commands (all print plain text or JSON with --json):
  palette ID [ID...]          colours of a combination
  near HEX [-k N]             nearest Wada colours (CIEDE2000)
  with HEX [-k N]             combinations that contain a colour close to HEX
  match HEX [HEX...] [-k N]   combinations closest to a brand palette (+ what they add)
  mood WORD [WORD...] [-k N]  combinations by mood: dark light pastel vivid muted warm cool earthy mono contrast
  roles ID [--dark]           assign bg/ink/accent/support + WCAG contrast, print CSS vars
  contrast HEX HEX            WCAG 2.x contrast ratio
  tokens ID|HEX ... [--ground-light HEX --ground-dark HEX --min 3]
                              series colours fitted to both grounds: CSS light-dark() vars + ECharts theme JSON
  html OUT.html ID [ID...]    swatch sheet to look at (or "all")
"""
from __future__ import annotations

import argparse
import html as htmlmod
import json
import math
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data" / "colors.json"


# ---------- data ----------
def load(path: Path = DATA) -> tuple[list[dict], dict[int, list[dict]]]:
    colors = json.loads(path.read_text(encoding="utf8"))
    pal: dict[int, list[dict]] = {}
    for c in colors:
        # compare everything in the same space: Lab of the sRGB hex we actually render
        c["lab_print"] = c["lab"]
        c["lab"] = rgb_lab(hex_rgb(c["hex"]))
        for pid in c["combinations"]:
            pal.setdefault(pid, []).append(c)
    return colors, dict(sorted(pal.items()))


# ---------- colour math ----------
def hex_rgb(h: str) -> tuple[int, int, int]:
    h = h.strip().lstrip("#")
    if len(h) == 3:
        h = "".join(ch * 2 for ch in h)
    if len(h) != 6:
        raise ValueError(f"bad hex: {h!r}")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def _lin(v: float) -> float:
    v /= 255
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def rgb_lab(rgb: tuple[int, int, int]) -> tuple[float, float, float]:
    r, g, b = (_lin(v) for v in rgb)
    x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047
    y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883
    f = lambda t: t ** (1 / 3) if t > 216 / 24389 else (24389 / 27 * t + 16) / 116
    fx, fy, fz = f(x), f(y), f(z)
    return 116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)


def de2000(l1, l2) -> float:
    """CIEDE2000 colour difference (Sharma et al. 2005)."""
    L1, a1, b1 = l1
    L2, a2, b2 = l2
    C1, C2 = math.hypot(a1, b1), math.hypot(a2, b2)
    Cb = (C1 + C2) / 2
    G = 0.5 * (1 - math.sqrt(Cb**7 / (Cb**7 + 25**7)))
    a1p, a2p = a1 * (1 + G), a2 * (1 + G)
    C1p, C2p = math.hypot(a1p, b1), math.hypot(a2p, b2)
    h1p = math.degrees(math.atan2(b1, a1p)) % 360
    h2p = math.degrees(math.atan2(b2, a2p)) % 360
    dLp, dCp = L2 - L1, C2p - C1p
    if C1p * C2p == 0:
        dhp = 0.0
    elif abs(h2p - h1p) <= 180:
        dhp = h2p - h1p
    elif h2p - h1p > 180:
        dhp = h2p - h1p - 360
    else:
        dhp = h2p - h1p + 360
    dHp = 2 * math.sqrt(C1p * C2p) * math.sin(math.radians(dhp / 2))
    Lbp, Cbp = (L1 + L2) / 2, (C1p + C2p) / 2
    if C1p * C2p == 0:
        hbp = h1p + h2p
    elif abs(h1p - h2p) <= 180:
        hbp = (h1p + h2p) / 2
    elif h1p + h2p < 360:
        hbp = (h1p + h2p + 360) / 2
    else:
        hbp = (h1p + h2p - 360) / 2
    T = (1 - 0.17 * math.cos(math.radians(hbp - 30)) + 0.24 * math.cos(math.radians(2 * hbp))
         + 0.32 * math.cos(math.radians(3 * hbp + 6)) - 0.20 * math.cos(math.radians(4 * hbp - 63)))
    dth = 30 * math.exp(-(((hbp - 275) / 25) ** 2))
    Rc = 2 * math.sqrt(Cbp**7 / (Cbp**7 + 25**7))
    Sl = 1 + 0.015 * (Lbp - 50) ** 2 / math.sqrt(20 + (Lbp - 50) ** 2)
    Sc, Sh = 1 + 0.045 * Cbp, 1 + 0.015 * Cbp * T
    Rt = -math.sin(math.radians(2 * dth)) * Rc
    return math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh))


def lum(rgb) -> float:
    r, g, b = (_lin(v) for v in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(h1: str, h2: str) -> float:
    a, b = sorted((lum(hex_rgb(h1)), lum(hex_rgb(h2))), reverse=True)
    return round((a + 0.05) / (b + 0.05), 2)


def chroma(c: dict) -> float:
    return math.hypot(c["lab"][1], c["lab"][2])


def hue(c: dict) -> float:
    return math.degrees(math.atan2(c["lab"][2], c["lab"][1])) % 360


# ---------- queries ----------
def near(hexv: str, colors, k=5):
    lab = rgb_lab(hex_rgb(hexv))
    return sorted(((round(de2000(lab, c["lab"]), 1), c) for c in colors), key=lambda t: t[0])[:k]


def with_color(hexv: str, colors, pal, k=8, tol=12.0):
    lab = rgb_lab(hex_rgb(hexv))
    out = []
    for pid, cs in pal.items():
        d = min(de2000(lab, c["lab"]) for c in cs)
        if d <= tol:
            out.append((round(d, 1), pid))
    return sorted(out)[:k]


def match(hexes: list[str], pal, k=6):
    """Rank combinations by how well they cover a brand palette.

    score = mean over brand colours of the distance to the closest palette colour.
    Lower is better; colours in the palette far from every brand colour are what it adds.
    """
    labs = [rgb_lab(hex_rgb(h)) for h in hexes]
    out = []
    for pid, cs in pal.items():
        ds = [min(de2000(l, c["lab"]) for c in cs) for l in labs]
        adds = [c for c in cs if min(de2000(l, c["lab"]) for l in labs) > 15]
        out.append((round(sum(ds) / len(ds), 1), pid, adds))
    return sorted(out, key=lambda t: (t[0], -len(pal[t[1]])))[:k]


MOODS = {
    "dark": lambda cs: sum(c["lab"][0] for c in cs) / len(cs) < 40,
    "light": lambda cs: sum(c["lab"][0] for c in cs) / len(cs) > 70,
    "pastel": lambda cs: all(c["lab"][0] > 70 and chroma(c) < 40 for c in cs),
    "vivid": lambda cs: max(chroma(c) for c in cs) > 70,
    "muted": lambda cs: all(chroma(c) < 35 for c in cs),
    "warm": lambda cs: all(hue(c) < 100 or hue(c) > 330 or chroma(c) < 10 for c in cs),
    "cool": lambda cs: all(150 < hue(c) < 320 or chroma(c) < 10 for c in cs),
    "earthy": lambda cs: all(20 < hue(c) < 100 and chroma(c) < 50 and c["lab"][0] < 75 or chroma(c) < 8 for c in cs),
    "mono": lambda cs: max(hue(c) for c in cs if chroma(c) > 10) - min(hue(c) for c in cs if chroma(c) > 10) < 40
    if sum(chroma(c) > 10 for c in cs) > 1 else True,
    "contrast": lambda cs: max(c["lab"][0] for c in cs) - min(c["lab"][0] for c in cs) > 60,
}


def mood(words: list[str], pal, k=8):
    bad = [w for w in words if w not in MOODS]
    if bad:
        raise SystemExit(f"unknown mood {bad}; use: {', '.join(MOODS)}")
    hits = [pid for pid, cs in pal.items() if all(MOODS[w](cs) for w in words)]
    return hits[:k], len(hits)


def roles(cs: list[dict], dark=False) -> dict:
    """bg = lightest (or darkest with dark=True); ink = best contrast with bg;
    accent = highest chroma of the rest; support = what is left."""
    by_l = sorted(cs, key=lambda c: c["lab"][0], reverse=not dark)
    bg = by_l[0]
    # no colour light/dark enough for a ground -> neutral ground, palette becomes accents
    if (not dark and bg["lab"][0] < 80) or (dark and bg["lab"][0] > 30):
        h = "#f7f5f0" if not dark else "#151311"
        bg = {"hex": h, "lab": rgb_lab(hex_rgb(h)), "name": "neutral ground"}
        rest = list(cs)
    else:
        rest = [c for c in cs if c is not bg]
    ink_c = max(rest, key=lambda c: contrast(bg["hex"], c["hex"]))
    fallback = max(("#111111", "#f4f1ea"), key=lambda h: contrast(bg["hex"], h))
    ink = ink_c["hex"] if contrast(bg["hex"], ink_c["hex"]) >= 4.5 else fallback
    rest2 = [c for c in rest if c["hex"] != ink] or rest
    acc = max(rest2, key=chroma) if rest2 else ink_c
    sup = [c["hex"] for c in rest2 if c is not acc]
    r = {"bg": bg["hex"], "ink": ink, "accent": acc["hex"], "support": sup,
         "contrast_ink_bg": contrast(bg["hex"], ink), "contrast_accent_bg": contrast(bg["hex"], acc["hex"])}
    r["accent_text_ok"] = r["contrast_accent_bg"] >= 4.5
    r["accent_large_ok"] = r["contrast_accent_bg"] >= 3
    return r


def css(r: dict, prefix="--") -> str:
    lines = [f"{prefix}bg:{r['bg']};", f"{prefix}ink:{r['ink']};", f"{prefix}accent:{r['accent']};"]
    lines += [f"{prefix}support{i + 1}:{h};" for i, h in enumerate(r["support"])]
    return "\n".join(lines)


def html(pids, pal, out: Path):
    rows = []
    for pid in pids:
        cs = pal[pid]
        sw = "".join(
            f'<div style="flex:1;background:{c["hex"]};color:{"#111" if c["lab"][0] > 60 else "#fff"};padding:8px;font:12px system-ui">{htmlmod.escape(c["name"])}<br>{c["hex"]}</div>'
            for c in cs)
        rows.append(f'<div style="margin:0 0 10px"><b style="font:13px system-ui">#{pid}</b><div style="display:flex;height:90px;border-radius:6px;overflow:hidden">{sw}</div></div>')
    out.write_text(f'<!DOCTYPE html><meta charset="utf-8"><title>Wada</title><body style="margin:20px;max-width:900px">{"".join(rows)}</body>', encoding="utf8")



# ---------- tokens for a concrete stack ----------
def lab_rgb(lab) -> tuple[int, int, int]:
    L, a, b = lab
    fy = (L + 16) / 116
    fx, fz = fy + a / 500, fy - b / 200
    inv = lambda t: t**3 if t**3 > 216 / 24389 else (116 * t - 16) / (24389 / 27)
    x, y, z = inv(fx) * 0.95047, inv(fy), inv(fz) * 1.08883
    r = 3.2406 * x - 1.5372 * y - 0.4986 * z
    g = -0.9689 * x + 1.8758 * y + 0.0415 * z
    bl = 0.0557 * x - 0.2040 * y + 1.0570 * z
    enc = lambda v: max(0, min(255, round(255 * (12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055))))
    return enc(r), enc(g), enc(bl)


def rgb_hex(rgb) -> str:
    r, g, b = rgb
    return f"#{r:02x}{g:02x}{b:02x}"


def fit(hexv: str, ground: str, minc: float = 3.0) -> str:
    """Shift lightness (hue and chroma kept) until contrast with ground >= minc."""
    if contrast(hexv, ground) >= minc:
        return rgb_hex(hex_rgb(hexv))  # normalised #rrggbb, also for input without '#' 
    L0, a, b = rgb_lab(hex_rgb(hexv))
    first = -1 if lum(hex_rgb(ground)) > 0.18 else 1
    for step in (first, -first):  # mid-tone grounds may only be reachable in the other direction
        L = L0
        while 0 < L < 100:
            L += step
            h = rgb_hex(lab_rgb((L, a, b)))
            if contrast(h, ground) >= minc:
                return h
    # target unreachable on this ground: return the highest contrast there is
    return max(("#000000", "#ffffff"), key=lambda x: contrast(x, ground))


def tokens(hexes: list[str], light_ground: str, dark_ground: str, minc: float = 3.0, prefix="s") -> dict:
    """Series colours for both themes, each >= minc against its ground (WCAG 1.4.11 for marks)."""
    lt = [fit(h, light_ground, minc) for h in hexes]
    dk = [fit(h, dark_ground, minc) for h in hexes]
    css_vars = "\n".join(f"--{prefix}{i + 1}:light-dark({a},{b});" for i, (a, b) in enumerate(zip(lt, dk)))
    echarts = lambda cols, ground, ink: {"color": cols, "backgroundColor": "transparent",
                                         "textStyle": {"color": ink}, "legend": {"textStyle": {"color": ink}}}
    return {"source": hexes, "light": lt, "dark": dk, "css": css_vars,
            "echarts_light": echarts(lt, light_ground, "#111111"), "echarts_dark": echarts(dk, dark_ground, "#f1ece4")}

def fmt_pal(pid, cs):
    return f"#{pid}: " + "  ".join(f'{c["hex"]} {c["name"]}' for c in cs)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd")
    ap.add_argument("args", nargs="*")
    ap.add_argument("-k", type=int, default=6)
    ap.add_argument("--dark", action="store_true")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--ground-light", dest="gl", default="#ffffff", help="light ground for tokens")
    ap.add_argument("--ground-dark", dest="gd", default="#151311", help="dark ground for tokens")
    ap.add_argument("--min", type=float, default=3.0, help="min contrast for tokens (3 marks, 4.5 text)")
    a = ap.parse_args(argv)
    colors, pal = load()
    if not a.args and a.cmd not in ("mood",):
        ap.exit(2, f"wada.py {a.cmd}: needs arguments (see --help)\n")
    try:
        run(a, ap, colors, pal)
    except (KeyError, ValueError, IndexError) as e:
        # unknown combination id or malformed hex: say so instead of a traceback
        ap.exit(2, f"wada.py {a.cmd}: bad input {e} (combination ids 1-{max(pal)}, colours as #RRGGBB)\n")


def run(a, ap, colors, pal):
    j = a.json
    if a.cmd == "palette":
        res = {int(p): pal[int(p)] for p in a.args}
        print(json.dumps(res) if j else "\n".join(fmt_pal(p, cs) for p, cs in res.items()))
    elif a.cmd == "near":
        res = near(a.args[0], colors, a.k)
        print(json.dumps([{"de": d, **c} for d, c in res]) if j else "\n".join(
            f'dE {d:5}  {c["hex"]}  {c["name"]}  in {c["combinations"]}' for d, c in res))
    elif a.cmd == "with":
        res = with_color(a.args[0], colors, pal, a.k)
        print(json.dumps(res) if j else "\n".join(f"dE {d:5}  " + fmt_pal(p, pal[p]) for d, p in res) or "none within dE 12")
    elif a.cmd == "match":
        res = match(a.args, pal, a.k)
        print(json.dumps([{"score": s, "id": p, "adds": [c["hex"] for c in ad]} for s, p, ad in res]) if j else "\n".join(
            f"score {s:5}  " + fmt_pal(p, pal[p]) + (f"\n             adds: {' '.join(c['hex'] + ' ' + c['name'] for c in ad)}" if ad else "")
            for s, p, ad in res))
    elif a.cmd == "mood":
        res, n = mood(a.args, pal, a.k)
        print(json.dumps(res) if j else f"{n} combinations\n" + "\n".join(fmt_pal(p, pal[p]) for p in res))
    elif a.cmd == "roles":
        r = roles(pal[int(a.args[0])], a.dark)
        print(json.dumps(r) if j else css(r) + f"\n/* ink/bg {r['contrast_ink_bg']}:1, accent/bg {r['contrast_accent_bg']}:1"
              f" -> accent as text: {'ok' if r['accent_text_ok'] else 'NO, only fills/large text' if r['accent_large_ok'] else 'NO, fills only'} */")
    elif a.cmd == "contrast":
        if len(a.args) != 2:
            ap.exit(2, "wada.py contrast: needs exactly two colours\n")
        print(contrast(a.args[0], a.args[1]))
    elif a.cmd == "tokens":
        hexes = [c["hex"] for p in a.args if p.isdigit() and len(p) <= 3 for c in pal[int(p)]] + [h for h in a.args if not (h.isdigit() and len(h) <= 3)]
        print(json.dumps(tokens(hexes, a.gl, a.gd, a.min), indent=1) if j else tokens(hexes, a.gl, a.gd, a.min)["css"])
    elif a.cmd == "html":
        if len(a.args) < 2:
            ap.exit(2, "wada.py html: needs OUT.html and at least one combination id (or all)\n")
        out = Path(a.args[0])
        pids = list(pal) if a.args[1:] == ["all"] else [int(p) for p in a.args[1:]]
        html(pids, pal, out)
        print(out)
    else:
        ap.error(f"unknown command {a.cmd}")


if __name__ == "__main__":
    main()
