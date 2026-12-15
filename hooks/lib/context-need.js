'use strict';
// Context-sufficiency gate (uzytkownik 2026-12-14, ADR-0025): does the human prompt ask for a decision, a number or a state,
// i.e. an answer that can be checked? SIGNAL, never a block: prompt-guard appends the [KONTEKST] line (what is decided ->
// which evidence settles it -> what is missing -> build it yourself, ladder in pg/context.md) and logs gate CONTEXT in
// gates.jsonl (id of the pattern, never the text). bin/context-gate-report.js counts, with the same patterns, how often
// such a prompt was answered with no lookup at all.
// Input = forClassify() text (hooks/lib/prompt-text.js). Patterns come from a measurement on human prompts of 30 days
// (2026-12-14); bare „ile jest" and „jak duzo" were dropped after it (statements, not questions). The numbers have one
// owner: pg/designs/2026-12-14-bramka-kontekstu.md (baseline, noise, review criteria).

// A longer prompt is a brief or a paste that carries its own context (first run without the cap: 136 hits, ~90 of them
// compaction summaries and pasted reports). The cap also bounds regex work.
const MAX_LEN = 600;

const PATTERNS = [
  ['DECISION', /\b(ktor\w+ (opcj|wariant|wersj|podejsc|model|narzedzi|rozwiazan)\w*|co (wybrac|lepsze|lepiej|polecasz|rekomendujesz|radzisz|proponujesz|bys (wybral|zrobil))|czy (warto|oplaca sie|lepiej|powinnismy|powinienem|ma to sens)|zdecyduj\w*|rekomend\w*|doradz\w*|which (option|one|approach)|should (we|i)\b|recommend\w*|is it worth)/i],
  ['MEASURE', /\b(ile (to |nas |mnie |nam |tego |jeszcze )?(kosztuje|kosztowal\w*|zajmie|zajelo|trwa|wazy|zuzywa|zuzyl\w*|mamy|bylo|wyszlo|zostalo|wydal\w*|placimy)|jak (dlugo|czesto|szybko)\b|jaki (jest |byl |mamy )?(koszt|czas|rozmiar|limit|wynik|budzet)|how (much|many|long|often)\b|what(?:'s| is) the (cost|size|limit))/i],
  ['STATE', /\b(czy (to |on[ao]? |juz |nadal |wszystko |ten \w+ |ta \w+ )?(dziala|jest (wdrozon|zmergowan|gotow|wlaczon|podlaczon|skonfigurowan|wyslan|opublikowan)\w*|mamy\b|istnieje|przeszlo|poszlo|zostalo wyslan\w*)|na czym stoimy|jaki (jest )?(stan|status)\b|co (jest|zostalo) (do zrobienia|zrobione)|co nam zostalo|is (it|this) (working|deployed|merged|done|live)|do we have\b|what(?:'s| is) the status)/i],
];

/** Id of the first matching pattern, or null (empty, a slash command, or longer than MAX_LEN = null). */
function detect(text) {
  const t = String(text || '');
  if (!t || t.length > MAX_LEN || t.startsWith('/')) return null;
  for (const [id, rx] of PATTERNS) if (rx.test(t)) return id;
  return null;
}

module.exports = { detect, PATTERNS, MAX_LEN };
