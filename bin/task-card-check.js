#!/usr/bin/env node
// task-card-check: czy plan wykonawczy (checklista przepiecia, runbook, lista taskow) ma karte kazdego kroku
// (0 tokenow, observe od 2026-12-05; regula: pg/prr.md P19, rubryka ops-reviewer pkt 11).
// Powod: PG sprawdzal jakosc KODU i designu (pg/design.md, pg/plan-rubric.md), a planu operacyjnego nic. uzytkownik 2026-12-04:
// „chodzi o to zeby cos pilnowalo czy wgl te taski sa dobrze prowadzone i co to znacza”. Pierwszy przypadek:
// client-app-orders #116 docs/cutover/CHECKLIST.md.
// Karta kroku (pola rozpoznawane po etykiecie `Etykieta:`, pogrubienie opcjonalne):
//   Po co      (`Po co:` / `Cel:` / `Why:`)                         — 1 zdanie zrozumiale dla uzytkownika
//   Gotowe gdy (`Gotowe gdy:` / `Done:` / `Kryterium:`)             — kryterium done
//   Kontrola   (`Kontrola:` / `Weryfikacja:` / `Verify:`)           — komenda + oczekiwany wynik + co = FAIL
//   Stop       (`Stop:`)                                            — warunek zatrzymania
//   Powrot     (`Powrót:` / `Powrot:` / `Rollback:`)                — jak cofnac; „—”, „brak”, „nic” = brak powrotu
//   Zalezy od  (`Zależy od:` / `Po kroku:` / `Depends on:`)         — opcjonalne (kolejnosc = numeracja)
// Krok nieodwracalny: tresc kroku pasuje do klasy ryzyka (siec na zewnatrz, dane, dostep, sekrety, DNS, pierwsze
// polaczenie, wysylka do ludzi) -> wymaga komendy w `backtickach` albo bloku kodu, a bez konkretnego powrotu takze znacznika
// `BEZ POWROTU` (punkt bez powrotu nazwany wprost, zanim ktos go przekroczy).
// Tryb --progress (straznik w trakcie): krok oznaczony jako zrobiony (`[x]` przed numerem, `Status: ZROBIONE|DONE`)
// musi miec `Dowód:` z data, a wczesniejszy krok niezrobiony bez `Pominięty:` = zmiana kolejnosci.
// Kroki: akapit zaczynajacy sie od `**N.N Tytul**` albo naglowek `## Krok N …` (sam numer `## 1. Zrodla` = sekcja
// dokumentu, nie krok); naglowek z krokami
// pod spodem jest tylko kontenerem. 0 rozpoznanych krokow = exit 2 (nie umiem zmierzyc != plan dobry).
// Uzycie: node task-card-check.js <plan.md> [--progress] [--json]
// Lista numerowana / checkbox poza rozpoznanymi krokami = PARTIAL-PARSE (exit 1): czesc planu nieoceniona.
// Exit: 0 = karta kompletna, 1 = braki (lista), 2 = blad narzedzia (brak pliku, 0 krokow).
'use strict';
const fs = require('node:fs');

// Kwantyfikatory ograniczone: `\s+([^*\n]*?)\*\*` bez zamkniecia `**` backtrackowal kwadratowo (pg-review r2 code-1,
// 200k spacji = 6,4 s). Do tego kazda linia jest przycinana do MAX_LINE przed dopasowaniem (parseSteps).
const BOLD_STEP_RX = /^[ \t]{0,8}(?:[-*][ \t]{1,3})?(\[[ xX]\][ \t]{1,3})?\*\*(\d{1,5}(?:\.\d{1,4}){0,3})\.?[ \t]{1,4}([^*\n]{0,200}?)\*\*/;
const HEADING_RX = /^(#{2,4})[ \t]{1,4}(?:Krok|Step|Etap)[ \t]{1,4}(\d{1,5}(?:\.\d{1,4}){0,3})\.?[ \t]{0,4}(.*)$/i;
const MAX_LINE = 2000;
const MAX_VALUE = 500;
const ANY_HEADING_RX = /^(#{1,6})\s/;

// Etykieta pola = slowo z wielkiej litery na poczatku linii (wciecie do 8, punkt listy `- `, `- [x] `, `1. `, komorka
// tabeli `| `), po `**` albo po koncu zdania, zaraz za nim `:` (opcjonalnie `**` przed dwukropkiem). Bez `\s*` miedzy
// slowem a dwukropkiem: `\s*\**\s*:` backtrackowal kwadratowo (pg-review 2026-12-05 code-1). Wielka litera: „ostateczny
// cel:” w prozie to nie pole. Punkty listy i wciecia: pg-review r2 (code LABEL-ANCHOR, ops TOOL-FIELDS-INDENTED).
const LABEL_LEAD = '(?:^[ \\t]{0,8}(?:[-*] (?:\\[[ xX]\\] )?|\\d{1,3}[.)] |\\| ?)?(?:\\*\\* ?)?|\\*\\* ?|[.;)!?|] )';
const label = (words) => new RegExp(`${LABEL_LEAD}(?:${words})(?:\\*\\*)?:`, 'm');
const FIELDS = {
  po_co: label('Po co|Cel|Why'),
  gotowe: label('Gotowe gdy|Done|Kryterium(?: done)?'),
  kontrola: label('Kontrola|Weryfikacja|Verify'),
  stop: label('Stop'),
  powrot: label('Powr[oó]t|Rollback'),
};
const REQUIRED = ['po_co', 'gotowe', 'kontrola', 'stop', 'powrot'];
// Linia zaczynajaca kolejne pole (konczy wartosc wielolinijkowa poprzedniego).
const ANY_LABEL_RX = label('Po co|Cel|Why|Gotowe gdy|Done|Kryterium(?: done)?|Kontrola|Weryfikacja|Verify|Stop|Powr[oó]t|Rollback|Dow[oó]d|Evidence|Pomini[eę]ty|Skip(?:ped)?|Zale[zż]y od|Depends on');
// Pole obecne = etykieta z trescia. Skopiowany szablon (`Po co:` bez tresci, `?`, `TODO`, `…`) = brak (pg-review r3 code-2).
// Wyjatek: `Powrót: —` to swiadoma deklaracja braku powrotu (ocenia ja NO-RETURN-NOT-MARKED), nie pusty szablon.
const PLACEHOLDER_RX = /^(?:—|–|-|\?+|TODO|TBD|\.\.\.|…|_+)?[.;,]?$/i;
function hasField(body, f) {
  const v = fieldValue(body, FIELDS[f]);
  if (v === null) return false;
  return f === 'powrot' ? v !== '' : !PLACEHOLDER_RX.test(v);
}
const NO_RETURN_RX = /BEZ POWROTU|POINT OF NO RETURN/;
// Wartosc juz przycieta (cleanValue, max MAX_VALUE): pusta, myslnik, „brak (powrotu)”, „brak, …”, „nic (do cofniecia)”,
// „nic nie trzeba …”, „nie da sie …”, „nie dotyczy”, „tylko (poprawki) do przodu”. „brak potrzeby, rekord mozna zmienic”
// = zdanie z trescia, nie brak powrotu. `[\s\S]*` do konca wartosci (bez `.*` + `$`: kwadratowe na wartosci
// wielolinijkowej, pg-review r2 code-2).
const EMPTY_RETURN_RX = /^(?:(?:—|–|-|none|n\/a|brak(?: powrotu)?|nic(?: do cofni[eę]cia)?|nie dotyczy)(?:[.;,(][\s\S]*)?|(?:tylko (?:poprawki )?do przodu|nic nie trzeba|nie da si[eę]|nie dotyczy)(?![a-ząćęłńóśźż])[\s\S]*)$/i;
const COMMAND_RX = /`[^`\n]{2,}`|^(?:```|~~~)/m;
const FENCE_RX = /^\s*(?:```|~~~)/;
const DONE_RX = /(?:^|[ \t])Status(?:\*\*)?:(?:\*\*)?[ \t]{0,3}(?:zrobione|done)\b/im;
const EVIDENCE_RX = label('Dow[oó]d|Evidence');
// Data pelna: ISO albo DD.MM.RRRR. Samo `24.04` / `1.20` to rownie dobrze numer wersji (pg-review r2 code-7).
const DATE_RX = /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\.\d{1,2}\.\d{4}\b/;
const SKIPPED_RX = label('Pomini[eę]ty|Skip(?:ped)?');
// Linie wygladajace na krok poza rozpoznanymi krokami: lista numerowana albo checkbox. Ich obecnosc obok rozpoznanych
// krokow = plan czesciowo nieczytelny dla narzedzia (pg-review 2026-12-05 ops-1: 1 z 9 krokow i exit 0).
const CANDIDATE_RX = /^\s{0,3}(?:\d{1,3}[.)] |[-*] \[[ xX]\] )/;

// Klasy ryzyka (krok, po ktorym zwykle nie ma latwego powrotu). Jawna lista; observe = liczymy trafnosc przed blokada.
const RISK = [
  ['siec-na-zewnatrz', /otwarc\w*|interfejs\w* publiczn|adres\w* publiczn|go-live|\bNAT\b|port forward|open to (the )?internet/i],
  ['dane', /\bmigrac\w*|\bimport(?!an)\w*|\brestore\b|pg_restore|down -v|\bDROP\s|\bTRUNCATE\b|bilans otwarcia/i],
  ['dostep', /\bsshd\b|PermitRootLogin|PasswordAuthentication|\bufw\b|iptables|\bzapor(?!ow)\w*|firewall|daemon\.json|sudoers/i],
  ['sekrety', /\bsekret\w*|\bsecrets?\b|ssh-keygen|PRIVATE_KEY/i],
  ['dns', /\bDNS\b|rekord\w* (?:A|TXT|CNAME)\b|_acme-challenge/i],
  ['pierwsze-polaczenie', /pierwsze (?:logowanie|po[lł][aą]czenie)|ssh-copy-id|ssh-keyscan|known_hosts/i],
  ['wysylka', /wysy[lł]\w* (?:maila|maili|wiadomo\w*|zaprosze\w*)|send (?:the )?(?:e?mail|invitation)/i],
];

// Przyciecie bez regexu (spacje i `*` z obu stron): `[\s*]+$` na dlugiej serii spacji tez backtrackuje.
function cleanValue(s) {
  let a = 0;
  let b = s.length;
  const junk = (c) => c === '*' || c === ' ' || c === '\t' || c === '\n' || c === '\r';
  while (a < b && junk(s[a])) a++;
  while (b > a && junk(s[b - 1])) b--;
  return s.slice(a, b);
}

// Wartosc pola: reszta linii z etykieta; gdy pusta (`**Powrót:**` w osobnej linii), kolejne linie do pustej linii.
function fieldValue(body, rx) {
  const m = rx.exec(body);
  if (!m) return null;
  const rest = body.slice(m.index + m[0].length).split('\n');
  // Karta w jednej linii (`Po co: a. Stop: b.`): wartosc konczy sie przed nastepna etykieta.
  const next = ANY_LABEL_RX.exec(rest[0]);
  const first = cleanValue(next ? rest[0].slice(0, next.index + 1) : rest[0]);
  if (first) return first.slice(0, MAX_VALUE);
  const more = [];
  // Do 2 pustych linii miedzy sama etykieta a trescia (`Kontrola:`, pusta linia, blok kodu; pg-review r4 code-1).
  let skipped = 0;
  for (const l of rest.slice(1)) {
    if (!l.trim()) { if (!more.length && skipped < 2) { skipped++; continue; } break; }
    if (ANY_LABEL_RX.test(l)) break;
    more.push(l);
  }
  return cleanValue(more.join('\n')).slice(0, MAX_VALUE);
}

function parseSteps(text) {
  // CRLF (plan z Windows) -> LF; linia przycieta do MAX_LINE (granica kosztu dopasowan).
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => (l.length > MAX_LINE ? l.slice(0, MAX_LINE) : l));
  const marks = [];
  const fenced = new Set();
  let inFence = false;
  lines.forEach((line, i) => {
    if (FENCE_RX.test(line)) { inFence = !inFence; fenced.add(i); return; }
    if (inFence) { fenced.add(i); return; }
    const b = BOLD_STEP_RX.exec(line);
    if (b) { marks.push({ kind: 'bold', line: i, id: b[2], title: b[3].trim(), checked: /x/i.test(b[1] || '') }); return; }
    const h = HEADING_RX.exec(line);
    if (h) { marks.push({ kind: 'heading', level: h[1].length, line: i, id: h[2], title: h[3].trim(), checked: false }); return; }
    const a = ANY_HEADING_RX.exec(line);
    if (a) marks.push({ kind: 'other', level: a[1].length, line: i });
  });
  const steps = [];
  const covered = new Set();
  marks.forEach((m, k) => {
    if (m.kind === 'other') return;
    let end = lines.length;
    let hasChild = false;
    for (let j = k + 1; j < marks.length; j++) {
      const n = marks[j];
      if (m.kind === 'heading') {
        if (n.kind !== 'bold' && n.level <= m.level) { end = n.line; break; }
        if (n.kind === 'bold' || (n.kind === 'heading' && n.level > m.level)) hasChild = true;
      } else if (n.kind === 'bold' || n.kind === 'heading' || n.kind === 'other') { end = n.line; break; }
    }
    if (m.kind === 'heading' && hasChild) return; // kontener
    // Krok-akapit konczy sie tez przed lista po pustej linii (lista nalezy do dokumentu, nie do kroku), chyba ze ta lista
    // niesie pola karty (`1. Po co: …`; pg-review r2 code STEP-CUT-AT-LIST); krok-naglowek (`## Krok 5`) obejmuje swoje listy.
    // Jedno przejscie: ciac wolno dopiero za ostatnia linia z polem karty (bez sklejania ogona przy kazdej liscie:
    // O(n^2), pg-review r3 code-1, 20k list = 10 s).
    if (m.kind === 'bold') {
      let lastField = m.line;
      for (let i = m.line + 1; i < end; i++) if (!fenced.has(i) && REQUIRED.some((f) => FIELDS[f].test(lines[i]))) lastField = i;
      for (let i = Math.max(m.line + 2, lastField + 1); i < end; i++) {
        if (!fenced.has(i) && !lines[i - 1].trim() && CANDIDATE_RX.test(lines[i])) { end = i; break; }
      }
    }
    for (let i = m.line; i < end; i++) covered.add(i);
    steps.push({ id: m.id, title: m.title, line: m.line + 1, checked: m.checked, body: lines.slice(m.line, end).join('\n') });
  });
  steps.unrecognized = lines.map((l, i) => i).filter((i) => !covered.has(i) && !fenced.has(i) && CANDIDATE_RX.test(lines[i])).map((i) => i + 1);
  return steps;
}

function checkStep(step) {
  const findings = [];
  const missing = REQUIRED.filter((f) => !hasField(step.body, f));
  if (missing.length) findings.push({ rule: 'CARD-FIELD-MISSING', detail: `brak pol: ${missing.join(', ')}` });
  const risks = RISK.filter(([, rx]) => rx.test(step.body)).map(([name]) => name);
  const ret = fieldValue(step.body, FIELDS.powrot);
  const noReturn = ret === null || EMPTY_RETURN_RX.test(ret);
  const marked = NO_RETURN_RX.test(step.body);
  if (risks.length) {
    if (!COMMAND_RX.test(step.body)) findings.push({ rule: 'RISKY-STEP-NO-COMMAND', detail: `klasa ${risks.join('+')}: brak komendy w kroku` });
    if (noReturn && !marked) findings.push({ rule: 'NO-RETURN-NOT-MARKED', detail: `klasa ${risks.join('+')}: brak konkretnego powrotu i brak znacznika BEZ POWROTU` });
  }
  return { risks, marked, findings };
}

function checkProgress(steps) {
  const out = [];
  const done = steps.map((s) => s.checked || DONE_RX.test(s.body));
  steps.forEach((s, i) => {
    if (!done[i]) return;
    const ev = fieldValue(s.body, EVIDENCE_RX);
    // Data i komenda w SAMYM `Dowód:` (backtick z pola Kontrola nie jest dowodem wykonania; pg-review 2026-12-05 ops-2).
    if (ev === null || !DATE_RX.test(ev) || !COMMAND_RX.test(ev)) {
      out.push({ id: s.id, line: s.line, rule: 'DONE-WITHOUT-EVIDENCE', detail: 'krok zrobiony bez `Dowód:` z data i komenda (w samym polu)' });
    }
    const gap = steps.slice(0, i).find((p, j) => !done[j] && !SKIPPED_RX.test(p.body));
    if (gap) out.push({ id: s.id, line: s.line, rule: 'ORDER-SKIP', detail: `zrobiony przed niezrobionym ${gap.id} (bez \`Pominięty:\` z powodem)` });
  });
  return out;
}

function check(text, { progress = false } = {}) {
  const steps = parseSteps(text);
  const result = steps.map((s) => ({ id: s.id, title: s.title, line: s.line, body: s.body, ...checkStep(s) }));
  const progressFindings = progress ? checkProgress(steps) : [];
  const done = steps.filter((s) => s.checked || DONE_RX.test(s.body)).length;
  return { steps: result, progress: progressFindings, done, unrecognized: steps.unrecognized || [] };
}

function main(argv) {
  const args = argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  const json = args.includes('--json');
  const progress = args.includes('--progress');
  if (!file) { process.stderr.write('uzycie: task-card-check.js <plan.md> [--progress] [--json]\n'); return 2; }
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { process.stderr.write(`task-card-check: nie moge czytac ${file}: ${e.code || e.message}\n`); return 2; }
  const r = check(text, { progress });
  if (!r.steps.length) { process.stderr.write(`task-card-check: 0 krokow rozpoznanych w ${file} (format: **N.N Tytul** albo ## Krok N) — nie umiem ocenic\n`); return 2; }
  const bad = r.steps.filter((s) => s.findings.length);
  const risky = r.steps.filter((s) => s.risks.length);
  const unrec = r.unrecognized;
  if (json) {
    process.stdout.write(JSON.stringify({ file, steps: r.steps.length, incomplete: bad.length, risky: risky.length, done: r.done, unrecognized_lines: unrec, details: r.steps.map(({ body, ...rest }) => rest), progress: r.progress }, null, 2) + '\n');
  } else {
    process.stdout.write(`task-card-check ${file}: krokow ${r.steps.length}, z brakami ${bad.length}, w klasie ryzyka ${risky.length}${progress ? `, zrobionych ${r.done} (znacznik [x] albo Status: ZROBIONE), sygnaly w trakcie ${r.progress.length}` : ''}\n`);
    const perField = REQUIRED.map((f) => `${f} ${r.steps.filter((s) => hasField(s.body, f)).length}/${r.steps.length}`);
    process.stdout.write(`  pola: ${perField.join(', ')}\n`);
    for (const s of bad) for (const f of s.findings) process.stdout.write(`  ${s.id} (linia ${s.line}) ${f.rule}: ${f.detail}\n`);
    for (const f of r.progress) process.stdout.write(`  ${f.id} (linia ${f.line}) ${f.rule}: ${f.detail}\n`);
    if (unrec.length) process.stdout.write(`  PARTIAL-PARSE: ${unrec.length} linii wyglada na krok, ale nie ma formatu kroku (linie ${unrec.slice(0, 10).join(', ')}${unrec.length > 10 ? ', …' : ''})\n`);
  }
  return bad.length || r.progress.length || unrec.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv);
module.exports = { REQUIRED, FIELDS, hasField, parseSteps, checkStep, checkProgress, check, main };
