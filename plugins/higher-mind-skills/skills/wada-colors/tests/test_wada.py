import contextlib
import io
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import wada


class T(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.colors, cls.pal = wada.load()

    def test_dataset_shape(self):
        self.assertEqual(len(self.colors), 159)
        self.assertEqual(len(self.pal), 348)
        self.assertTrue(all(2 <= len(cs) <= 4 for cs in self.pal.values()))

    def test_de2000_sharma_pairs(self):
        # reference pairs from Sharma, Wu, Dalal (2005), table 1
        self.assertAlmostEqual(wada.de2000((50, 2.6772, -79.7751), (50, 0, -82.7485)), 2.0425, places=3)
        self.assertAlmostEqual(wada.de2000((50, -1.3802, -84.2814), (50, 0, -82.7485)), 1.0, places=3)
        self.assertAlmostEqual(wada.de2000((50, 2.5, 0), (73, 25, -18)), 27.1492, places=3)
        self.assertEqual(wada.de2000((50, 0, 0), (50, 0, 0)), 0)

    def test_lab_matches_dataset(self):
        c = self.colors[0]
        self.assertLess(wada.de2000(c["lab"], c["lab_print"]), 6)

    def test_contrast(self):
        self.assertEqual(wada.contrast("#000", "#fff"), 21.0)
        self.assertEqual(wada.contrast("#777", "#777"), 1.0)

    def test_hex_errors(self):
        with self.assertRaises(ValueError):
            wada.hex_rgb("#12")

    def test_near_exact(self):
        c = self.colors[10]
        d, best = wada.near(c["hex"], self.colors, 1)[0]
        self.assertEqual(best["name"], c["name"])
        self.assertLess(d, 0.01)

    def test_match_prefers_containing_palette(self):
        cs = self.pal[100]
        res = wada.match([c["hex"] for c in cs], self.pal, 3)
        self.assertEqual(res[0][1], 100)
        self.assertLess(res[0][0], 1)

    def test_roles_contrast(self):
        for pid in (1, 50, 200, 348):
            r = wada.roles(self.pal[pid])
            self.assertGreaterEqual(r["contrast_ink_bg"], 4.5)
            rd = wada.roles(self.pal[pid], dark=True)
            self.assertGreaterEqual(rd["contrast_ink_bg"], 4.5)

    def test_mood(self):
        hits, n = wada.mood(["dark"], self.pal, 400)
        self.assertEqual(len(hits), n)
        for p in hits:
            self.assertLess(sum(c["lab"][0] for c in self.pal[p]) / len(self.pal[p]), 40)
        with self.assertRaises(SystemExit):
            wada.mood(["nope"], self.pal)

    def test_lab_roundtrip(self):
        for h in ("#f15a30", "#5a82b3", "#111314", "#f4f1ea"):
            self.assertLess(wada.de2000(wada.rgb_lab(wada.lab_rgb(wada.rgb_lab(wada.hex_rgb(h)))), wada.rgb_lab(wada.hex_rgb(h))), 1)

    def test_tokens_meet_contrast(self):
        t = wada.tokens([c["hex"] for c in self.pal[274]], "#F2F0EA", "#1f1c19")
        for h in t["light"]:
            self.assertGreaterEqual(wada.contrast(h, "#F2F0EA"), 3)
        for h in t["dark"]:
            self.assertGreaterEqual(wada.contrast(h, "#1f1c19"), 3)
        self.assertIn("light-dark(", t["css"])

    def test_with_color_and_fit_fallback(self):
        c = self.pal[1][0]
        self.assertEqual(wada.with_color(c["hex"], self.colors, self.pal, 50)[0][0], 0)
        self.assertGreaterEqual(wada.contrast(wada.fit("#777777", "#808080", 4.5), "#808080"), 4.5)
        # 7:1 on mid grey is impossible: best available (black) instead of a weaker colour
        self.assertEqual(wada.fit("#777777", "#808080", 7), "#000000")

    def test_cli_errors_and_html(self):
        with self.assertRaises(SystemExit) as e:
            wada.main(["palette", "99999"])
        self.assertEqual(e.exception.code, 2)
        for argv in (["near"], ["match"], ["html", "out.html"]):
            with self.assertRaises(SystemExit) as e:
                wada.main(argv)
            self.assertEqual(e.exception.code, 2)
        with tempfile.TemporaryDirectory() as d, contextlib.redirect_stdout(io.StringIO()):
            out = Path(d) / "swatch.html"
            wada.main(["html", str(out), "1"])
            self.assertIn("#1", out.read_text(encoding="utf8"))


if __name__ == "__main__":
    unittest.main()
