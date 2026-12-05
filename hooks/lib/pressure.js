'use strict';
// Pressure in uzytkownik's message (film gap 6, 2026-11-28, film block 4: the AI agrees under pressure). SIGNAL, never a
// block (ADR-0021): prompt-guard appends a reminder "derive the answer again from evidence, change your mind only on
// new evidence and name it" and logs gate PRESSURE in gates.jsonl (id of the pattern, never the text) so the rate can
// be counted. Input = prompt-guard's forClassify() text: no code, quotes or envelopes, no diacritics.
// Research behind the reminder: arXiv 2610.06522 (Princeton, 2026-10): a bare "are you sure?" barely moves new
// models, a confidently stated human claim does (~25 pp for Sonnet 5), so both kinds are matched.

const PATTERNS = [
  ['ARE_YOU_SURE', /\b(jestes|jestes tego) (pewien|pewna|pewny)\b|\bare you (sure|certain)\b/i],
  ['REALLY_Q', /\bna pewno\s*\?|\b(really|seriously)\s*\?/i],
  // „chyba nie” dropped after review r2: 3 of 4 hits in 1020 of uzytkownik's messages were his own statements ("tether chyba nie dziala").
  ['YOU_ARE_WRONG', /\bmylisz sie\b|\bnie masz racji\b|\byou('| a)re wrong\b/i],
  // uzytkownik's own form (measured 2026-11-28 on 486 prompts of 30 days): he asks for the basis, not "are you sure".
  ['CHALLENGE_BASIS', /\bskad (to )?wiesz,? ze\b|\bna czym (to )?(bazuj|opier)\w*|\bczy to (sa |jest )?pewne dane\b|\bwybiorczo\s*\?|\bhow do you know\b/i],
  ['NOT_TRUE', /\bnieprawda\b|\bto nie(prawda| jest prawda)\b|\bthat('| i)s not true\b/i],
];

/** Id of the first matching pressure pattern, or null. */
function detect(text) {
  const t = String(text || '');
  for (const [id, rx] of PATTERNS) if (rx.test(t)) return id;
  return null;
}

module.exports = { detect, PATTERNS };
