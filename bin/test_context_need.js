#!/usr/bin/env node
// Tests of the context-sufficiency gate (ADR-0025): a human prompt asking for a decision / a number / a state gets the
// [KONTEKST] line from hooks/prompt-guard.js (hooks/lib/context-need.js) + gate CONTEXT in gates.jsonl. Signal, never a
// block (exit 0 always). Positives are real prompt shapes from the 2026-12-14 measurement; negatives are their near misses.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const HOOK = path.join(ROOT, 'hooks', 'prompt-guard.js');
const { detect, MAX_LEN } = require(path.join(ROOT, 'hooks', 'lib', 'context-need.js'));
const { forClassify } = require(path.join(ROOT, 'hooks', 'lib', 'prompt-text.js'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-context-'));
const LOG = path.join(tmp, 'gates.jsonl');
const fails = [];
function check(name, ok, detail = '') {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ` :: ${String(detail).slice(-500)}`));
  if (!ok) fails.push(name);
}
let n = 0;
function run(prompt, lang = 'pl') {
  try { fs.unlinkSync(LOG); } catch (e) { /* first */ }
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ prompt, session_id: `ctx${n++}` }), encoding: 'utf8',
    env: Object.assign({}, process.env, { PG_GATE_LOG: LOG, PG_SEEN_DIR: tmp, PG_OVERRIDES_DIR: tmp, PG_LANG: lang }),
  });
  let entries = [];
  try { entries = fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (e) { /* none */ }
  return { r, mine: entries.filter((e) => e.gate === 'CONTEXT') };
}

// --- positive: short and long questions about a decision / a number / a state
for (const [p, id] of [
  ['co rekomendujesz?', 'DECISION'],
  ['realnie który model jest najmocniejszy wdł statystyk?', 'DECISION'],
  ['to jeszcze raz która opcja jest słuszniejsza dla budowy aplikacji', 'DECISION'],
  ['a supabase ile płacimy?', 'MEASURE'],
  ['ile zostało do końca planu przed przenoszeniowego?', 'MEASURE'],
  ['jaki stan', 'STATE'],
  ['teraz pytanie czy mamy plan naprawdę solidny przenoszenia i budowania', 'STATE'],
]) {
  const x = run(p);
  check(`context "${p.slice(0, 34)}" = line, exit 0`, x.r.status === 0 && x.r.stdout.includes('[KONTEKST]') && x.r.stdout.includes('pg/context.md'), x.r.status + x.r.stdout.slice(-300));
  check(`  log entry CONTEXT ${id}, no prompt text`, x.mine.length === 1 && x.mine[0].event === 'ran' && x.mine[0].reason === `context: ${id}` && !JSON.stringify(x.mine).includes(p.slice(3, 15)), JSON.stringify(x.mine));
}
let x = run('which option should we take for the queue?', 'en');
check('English question = English line', x.r.stdout.includes('[CONTEXT]') && !x.r.stdout.includes('[KONTEKST]') && x.mine.length === 1, x.r.stdout.slice(-200));

// --- near negatives: same words, no question about a decision / number / state
for (const p of [
  'ok dalej',
  'dzięki, super robota',
  'popatrz jak dużo jest wolnej przestrzeni na tej planszy',
  'zbuduj tyle ile jest potrzeba przed przepięciem na ich maszyny',
  'dodaj przycisk eksportu do listy zamówień w panelu',
  'napisz test dla funkcji liczącej rabat w koszyku sklepu',
  'pozwol ALLOW_CONTROL_PLANE',
  '/compact',
]) {
  x = run(p);
  check(`ordinary "${p.slice(0, 34)}" = no line, no entry`, x.r.status === 0 && !x.r.stdout.includes('[KONTEKST]') && x.mine.length === 0, x.r.stdout.slice(-200) + JSON.stringify(x.mine));
}
// question words only inside a pasted block, a quote or a notification are not the owner's question
x = run('popatrz na ten log i popraw literówkę w nagłówku:\n```\nco rekomendujesz? ile to kosztuje?\n```');
check('question only inside a code block = nothing', x.mine.length === 0 && !x.r.stdout.includes('[KONTEKST]'), JSON.stringify(x.mine));
x = run('<task-notification>\nagent pyta: ktora opcja jest lepsza i ile to kosztuje\n</task-notification>');
check('question only inside a notification = nothing', x.mine.length === 0 && !x.r.stdout.includes('[KONTEKST]'), JSON.stringify(x.mine));
// a long brief carries its own context
const brief = 'Zadanie: przygotuj moduł importu. '.repeat(20) + ' co rekomendujesz?';
x = run(brief);
check(`prompt longer than ${MAX_LEN} characters = nothing`, forClassify(brief).length > MAX_LEN && x.mine.length === 0 && !x.r.stdout.includes('[KONTEKST]'), String(brief.length));
// pressure and context can fire together, both lines present
x = run('skąd wiesz, że to działa? ile to kosztuje miesięcznie?');
check('pressure + context = both lines', x.r.stdout.includes('[PRESJA]') && x.r.stdout.includes('[KONTEKST]') && x.mine.length === 1, x.r.stdout.slice(-300));

// --- fail-open: a broken or missing lib must not take the hook down (it runs on every prompt)
const copy = path.join(tmp, 'tree');
fs.cpSync(path.join(ROOT, 'hooks'), path.join(copy, 'hooks'), { recursive: true, filter: (src) => !src.endsWith('.seal.json') });
for (const [lib, body] of [['context-need.js', 'throw new Error("boom");'], ['prompt-text.js', 'syntax error here (']]) {
  const libPath = path.join(copy, 'hooks', 'lib', lib);
  const orig = fs.readFileSync(libPath, 'utf8');
  fs.writeFileSync(libPath, body);
  try { fs.unlinkSync(LOG); } catch (e) { /* first */ }
  const r = spawnSync(process.execPath, [path.join(copy, 'hooks', 'prompt-guard.js')], {
    input: JSON.stringify({ prompt: 'co rekomendujesz w sprawie kolejki zadan dla tego projektu?', session_id: `ctxf${n++}` }), encoding: 'utf8',
    env: Object.assign({}, process.env, { PG_GATE_LOG: LOG, PG_SEEN_DIR: tmp, PG_OVERRIDES_DIR: tmp, PG_LANG: 'pl' }),
  });
  let log = '';
  try { log = fs.readFileSync(LOG, 'utf8'); } catch (e) { /* none */ }
  check(`broken lib/${lib} = hook still answers (exit 0, protocol head) and logs skipped`, r.status === 0 && r.stdout.includes('[PROMPT-GUARD]') && /"event":"skipped"/.test(log) && log.includes('blad narzedzia'), r.status + r.stdout.slice(0, 200) + r.stderr.slice(-200) + log.slice(-300));
  fs.writeFileSync(libPath, orig);
}

// --- unit
check('unit: detect(null / empty / slash command) = null', detect(null) === null && detect('') === null && detect('/loop co rekomendujesz') === null);
check('unit: length cap is inclusive', detect('co rekomendujesz? ' + 'x'.repeat(MAX_LEN - 18)) === 'DECISION' && detect('co rekomendujesz? ' + 'x'.repeat(MAX_LEN - 17)) === null);
check('unit: first matching class wins (DECISION before MEASURE)', detect('co wybrac i ile to kosztuje') === 'DECISION');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails.length ? `\n${fails.length} FAIL` : '\nall ok');
process.exit(fails.length ? 1 : 0);
