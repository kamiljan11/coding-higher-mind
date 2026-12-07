---
name: wada-colors
description: Colour combinations from Sanzo Wada's "A Dictionary of Colour Combinations" (159 colours, 348 tested combinations of 2-4) with a script that finds combinations for a brand colour, a mood, or a whole brand palette, assigns roles (ground, ink, accent) and checks WCAG contrast. Use whenever a palette is chosen or fixed: new site, landing, deck, chart colours, poster, logo colours, "jakie kolory", "dobierz kolory", "paleta", "co pasuje do tego koloru", "kolory do wykresu", "kolory marki", "Wada", "colour combinations", "palette for". Not for full style direction (design-styles) or fonts+colors themes (theme-factory).
---

# Wada colours

Sanzo Wada (1883-1967) published *Haishoku Sōkan* in the 1930s, reissued by Seigensha as *A Dictionary of Colour Combinations*. Every combination in it is a set of 2-4 colours chosen by eye to work together. This skill uses the open dataset of the book (`data/colors.json`, MIT, github.com/mattdesl/dictionary-of-colour-combinations, licence in `data/LICENSE-dataset.md`). The book scan itself is copyrighted: do not download or ship it.

## Why use it instead of inventing a palette

A generated palette is usually a hue wheel trick (complementary, triad) and looks it. Wada's combinations are human-picked, often unexpected (pink + olive, cerulean + English red) and come with their proportions implied by order. Pick from them, then only adjust lightness for contrast.

## Script

`python3 ~/.claude/skills/wada-colors/scripts/wada.py <cmd>` (stdlib only, `--json` for machine output):

| cmd | what it does |
|---|---|
| `match HEX HEX ...` | combinations closest to an existing brand palette + which colours each one **adds** |
| `with HEX` | combinations containing a colour close to HEX (dE2000 <= 12) |
| `near HEX` | nearest named Wada colours |
| `mood dark contrast` | filter by mood words: dark light pastel vivid muted warm cool earthy mono contrast (AND) |
| `palette ID ...` | show a combination |
| `roles ID [--dark]` | bg / ink / accent / support as CSS vars + contrast verdict |
| `contrast HEX HEX` | WCAG ratio |
| `tokens ID\|HEX ... --ground-light HEX --ground-dark HEX [--min 3]` | series colours shifted in lightness until >= min contrast on each ground: CSS `light-dark()` vars + ECharts theme JSON (`--json`). A bare 1-3 digit argument is a combination id, so write hex with `#` |
| `html out.html ID ... \| all` | swatch sheet to look at (open it, screenshot it) |

Tests: `python3 -m unittest discover -s ~/.claude/skills/wada-colors/tests` (CIEDE2000 checked against Sharma 2005 reference pairs).

## Procedure

1. **Start from what is fixed.** Brand colours exist -> `match` them. One key colour (logo, product) -> `with`. Nothing fixed -> `mood` from the subject (a bakery: warm light; a law firm: muted dark contrast), shortlist 3-5.
2. **Look before deciding.** `html` the shortlist, screenshot it, pick one. Numbers do not judge harmony; eyes do.
3. **Stay inside one combination** for the categorical set (chart series, tags, clubs). Two combinations at most, and then they should share a colour.
4. **Assign roles** with `roles ID` and `roles ID --dark`. The ground can be neutral (script falls back to #f7f5f0 / #151311 when no colour is light or dark enough); the combination then supplies accents.
5. **Contrast is non-negotiable.** Body text >= 4.5:1, large text and UI marks >= 3:1. An accent that fails 4.5 stays a fill (bars, blocks, backgrounds of large type) and gets a darker sibling for text, e.g. CSS `color-mix(in oklab, ACCENT 75%, black)`.
6. **Proportion:** first colour of a combination as the large field, last one as the small sharp accent, unless roles say otherwise. Roughly 60 / 30 / 10.
7. **Record the choice** in the page's style comment: `COLOUR: Wada #298 (Raw Sienna, Lemon Yellow, Peach Red, Black)`. Next session can reproduce it.

## Platform fit

| where | how |
|---|---|
| HTML artifact / landing | CSS vars from `roles`, `light-dark()` pair from `roles` and `roles --dark` |
| Charts (dataviz skill, ECharts, SVG) | categorical = colours of one combination in book order; `tokens` gives the CSS vars and `echarts.registerTheme` JSON for both themes |
| Lovable / Tailwind | put the hexes in `tailwind.config` `theme.extend.colors` (brand.*), never hardcode in components |
| Slides (pptx, prezka-ultra) | 1 ground + 1 ink + max 2 accents from one combination |
| Print (canvas-design, wizytowki) | use the CMYK from `palette --json` (`cmyk` field) for the printer, hex only for screen |
| Client brand docs (brand-guidelines) | name the combination number and colour names; they are good vocabulary for clients |

## Pitfalls

- Hex in the dataset is a perceptual conversion from the book's CMYK. Printed swatches differ; screen is what we ship.
- Many combinations are mid-tone only: fine for fills, poor as text grounds. Let `roles` fall back to a neutral ground.
- `mood` filters are heuristics on Lab lightness/chroma/hue, not Wada's own categories. The book's own grouping is `swatch` (6 chapters).
