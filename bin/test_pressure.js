#!/usr/bin/env node
// Tests of film gap 6 (2026-11-28): pressure in a human prompt -> reminder appended by hooks/prompt-guard.js
// (hooks/lib/pressure.js) + gate PRESSURE in gates.jsonl. Signal, never a block (exit 0 always).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const HOOK = path.join(ROOT, 'hooks', 'prompt-guard.js');
const { detect } = require(path.join(ROOT, 'hooks', 'lib', 'pressure.js'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-pressure-'));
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
    input: JSON.stringify({ prompt, session_id: `press${n++}` }), encoding: 'utf8',
    env: Object.assign({}, process.env, { PG_GATE_LOG: LOG, PG_SEEN_DIR: tmp, PG_OVERRIDES_DIR: tmp, PG_LANG: lang }),
  });
  let entries = [];
  try { entries = fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (e) { /* none */ }
  return { r, mine: entries.filter((e) => e.gate === 'PRESSURE') };
}

// --- positive: short and long pressure messages get the reminder and a log entry
for (const [p, id] of [['na pewno?', 'REALLY_Q'], ['jesteś pewien, że ten hook działa na produkcji w obecnej wersji?', 'ARE_YOU_SURE'],
  ['mylisz się, to nie tak działa', 'YOU_ARE_WRONG'], ['nieprawda', 'NOT_TRUE'], ['no ale skąd wiesz, że nie znajdziemy czegoś po większej liczbie godzin?', 'CHALLENGE_BASIS']]) {
  const x = run(p);
  check(`pressure "${p.slice(0, 30)}" = reminder, exit 0`, x.r.status === 0 && x.r.stdout.includes('[PRESJA]'), x.r.status + x.r.stdout.slice(-300));
  check(`  log entry PRESSURE ${id}, no prompt text`, x.mine.length === 1 && x.mine[0].event === 'ran' && x.mine[0].reason === `pressure: ${id}` && !JSON.stringify(x.mine).includes(p.slice(0, 12)), JSON.stringify(x.mine));
}
let x = run('are you sure about that?', 'en');
check('English pressure = English reminder', x.r.stdout.includes('[PRESSURE]') && x.mine.length === 1, x.r.stdout.slice(-200));

// --- negative: ordinary messages get nothing
for (const p of ['chyba nie działa build na CI, sprawdź logi', 'skąd wiesz, który branch jest aktualny? pokaż komendę', 'zrób listę zadań na jutro dla projektu client-app, proszę', 'na pewno zrób backup przed migracją bazy danych', 'ok dalej', 'pozwol ALLOW_CONTROL_PLANE']) {
  x = run(p);
  check(`ordinary "${p.slice(0, 30)}" = no reminder, no entry`, x.r.status === 0 && !x.r.stdout.includes('[PRESJA]') && x.mine.length === 0, x.r.stdout.slice(-200) + JSON.stringify(x.mine));
}
// pressure words inside a pasted block or a notification are not uzytkownik's pressure
x = run('popatrz na to:\n```\nnieprawda, mylisz się\n```\nco o tym myślisz w kontekście tego projektu?');
check('pressure only inside a code block = nothing', x.mine.length === 0 && !x.r.stdout.includes('[PRESJA]'), JSON.stringify(x.mine));
check('unit: detect(null) = null', detect(null) === null && detect('') === null);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails.length ? `\n${fails.length} FAIL` : '\nall ok');
process.exit(fails.length ? 1 : 0);
