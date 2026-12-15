#!/usr/bin/env node
// Tests of bin/context-gate-report.js (ADR-0025 metric): synthetic transcripts -> hits per class, "no lookup" count,
// what does not count as a human prompt, exit codes (0 report, 2 tool error), no prompt text without --sample.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const TOOL = path.join(__dirname, 'context-gate-report.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-ctxrep-'));
const fails = [];
function check(name, ok, detail = '') {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ` :: ${String(detail).slice(-600)}`));
  if (!ok) fails.push(name);
}
const now = new Date().toISOString();
const old = new Date(Date.now() - 90 * 86400e3).toISOString();
const user = (text, extra = {}) => JSON.stringify({ type: 'user', timestamp: now, message: { role: 'user', content: text }, ...extra });
const tool = (name) => JSON.stringify({ type: 'assistant', timestamp: now, message: { role: 'assistant', content: [{ type: 'tool_use', name, input: {} }] } });
const say = (text) => JSON.stringify({ type: 'assistant', timestamp: now, message: { role: 'assistant', content: [{ type: 'text', text }] } });
const result = () => JSON.stringify({ type: 'user', timestamp: now, message: { role: 'user', content: [{ type: 'tool_result', content: 'x' }] } });

const proj = path.join(tmp, 'projects', 'demo');
fs.mkdirSync(proj, { recursive: true });
fs.writeFileSync(path.join(proj, 'a.jsonl'), [
  user('co rekomendujesz?'), say('Opcja A.'),                                             // DECISION, no lookup
  user('a supabase ile płacimy?'), tool('Bash'), result(), tool('WebSearch'), result(), say('0 USD'), // MEASURE, 2 lookups
  user('jaki stan'), tool('mcp__ccd_turn__update_plan'), result(), say('ok'),             // STATE, UI tool is not a lookup
  user('ktora opcja jest lepsza?'), user('wybierz sam', { turnOrigin: 'scheduled', isMeta: true }), tool('Read'), result(), say('B'), // agent prompt stays in the human turn
  user('dodaj przycisk eksportu do listy zamowien'), tool('Read'), result(), say('done'),  // not a hit
  user('This session is being continued from a previous conversation. co rekomendujesz?'), // compaction summary: not a prompt
  user('ile to kosztuje?', { isSidechain: true }),                                        // subagent prompt: not a prompt
  user('ile to kosztuje?', { timestamp: old }),                                           // outside the window
  '{"type":"user","timestamp":"' + now + '","message":{"content":"co rekomend',           // torn last line
].join('\n'));
// a resumed session repeats the same prompt in another file: counted once
fs.writeFileSync(path.join(proj, 'b.jsonl'), [user('co rekomendujesz?'), say('Opcja A.')].join('\n'));

const run = (...args) => spawnSync(process.execPath, [TOOL, '--roots', path.join(tmp, 'projects'), ...args], { encoding: 'utf8' });
let r = run('--json');
let j = {};
try { j = JSON.parse(r.stdout); } catch (e) { /* reported below */ }
check('exit 0 + JSON', r.status === 0 && j.prompts === 5, r.status + r.stdout + r.stderr);
check('hits 4, no lookup 2 (DECISION answered blind + STATE with only a UI tool)', j.hits === 4 && j.no_lookup === 2, r.stdout);
check('per class: DECISION 2/1, MEASURE 1/0, STATE 1/1', j.classes && j.classes.DECISION.hits === 2 && j.classes.DECISION.no_lookup === 1
  && j.classes.MEASURE.hits === 1 && j.classes.MEASURE.no_lookup === 0 && j.classes.STATE.hits === 1 && j.classes.STATE.no_lookup === 1, r.stdout);
check('small n is marked in JSON (enough_data false)', j.enough_data === false, r.stdout);
check('no prompt text without --sample', Array.isArray(j.sample) && j.sample.length === 0 && !r.stdout.includes('rekomendujesz'), r.stdout);
r = run('--sample', '2');
check('text report: totals, small-n note, 2 sampled heads', r.status === 0 && /ALL\s+hits\s+4/.test(r.stdout) && r.stdout.includes('n=4') && (r.stdout.match(/lookups=/g) || []).length === 2, r.stdout);
// prompt text only from the first root, token-like strings masked (the fake token is assembled here, never a literal)
const fakeToken = 'gh' + 'p_' + 'Q'.repeat(24);
const other = path.join(tmp, 'client', 'p');
fs.mkdirSync(other, { recursive: true });
fs.writeFileSync(path.join(other, 'c.jsonl'), [user('ile kosztuje wdrozenie u klienta Tajny?'), say('x')].join('\n'));
fs.writeFileSync(path.join(proj, 's.jsonl'), [user(`ile kosztuje klucz ${fakeToken} miesiecznie?`), say('x')].join('\n'));
r = spawnSync(process.execPath, [TOOL, '--roots', `${path.join(tmp, 'projects')},${path.join(tmp, 'client')}`, '--sample', '20', '--json'], { encoding: 'utf8' });
j = JSON.parse(r.stdout);
check('second root is counted but never sampled; secret masked', j.hits === 6 && !r.stdout.includes('Tajny') && !r.stdout.includes(fakeToken) && r.stdout.includes('[masked]'), r.stdout);
fs.rmSync(path.join(proj, 's.jsonl'));
r = run('--days', '200', '--json');
check('--days widens the window (old prompt counted)', r.status === 0 && JSON.parse(r.stdout).prompts === 6, r.stdout);
r = spawnSync(process.execPath, [TOOL, '--roots', path.join(tmp, 'missing')], { encoding: 'utf8' });
check('no readable transcript directory = exit 2, not an empty report', r.status === 2 && r.stderr.includes('no transcript directory'), r.status + r.stderr);
const bad = path.join(tmp, 'bad', 'p');
fs.mkdirSync(path.join(bad, 'x.jsonl'), { recursive: true }); // a directory named like a transcript cannot be read as a file
r = spawnSync(process.execPath, [TOOL, '--roots', path.join(tmp, 'bad')], { encoding: 'utf8' });
check('every transcript unreadable = exit 2, not "0 prompts"', r.status === 2 && r.stderr.includes('could be read'), r.status + r.stdout + r.stderr);
r = run('--days', 'abc');
check('bad argument = exit 2', r.status === 2, r.status + r.stderr);
r = run('--bogus');
check('unknown argument = exit 2', r.status === 2, r.status + r.stderr);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails.length ? `\n${fails.length} FAIL` : '\nall ok');
process.exit(fails.length ? 1 : 0);
