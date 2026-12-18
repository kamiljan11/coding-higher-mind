// Tests of bin/pg-scars.js (ADR-0028): recurring fixed blocker/major rules absent from cases.md, lessons without a
// case/gate link after LESSON_DAYS, judgement-only cases, exit contract 0/2. Run: node test_pg_scars.js (temp root).
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

let failures = 0;
const check = (name, cond, detail) => { if (cond) console.log('ok  ', name); else { failures++; console.log('FAIL', name, detail || ''); } };
const TOOL = path.join(__dirname, 'pg-scars.js');
const { registered } = require(TOOL);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-scars-'));
fs.mkdirSync(path.join(root, 'pg', 'orchestrator'), { recursive: true });
fs.mkdirSync(path.join(root, 'logs'));
fs.writeFileSync(path.join(root, 'pg', 'cases.md'), [
  '| rule_id | Wzorzec | Wystapien | Detekcja | Status |', '|---|---|---|---|---|',
  '| KNOWN-RULE | x | 1 | lint | G |', '| ONLY-JUDGED | y | 1 | rubryka | — |', '| PART-GATED | z | 1 | test | P · dept:data |'].join('\n'));
const old = '2026-01-01';
fs.writeFileSync(path.join(root, 'pg', 'orchestrator', 'LESSONS.md'), [
  `## Added ${old}`, '| # | Failure | Rule |', '|---|---|---|',
  '| 1 | sessions collided | one writer per checkout |',
  '| 2 | gate missed X | gate:bin/x.js catches it |',
  '| 3 | review loop | cases:REVIEW-LOOP |',
  '| 7 | ledger by hand | rule:README#Ledger |',
  '| 5 | mentions bin/x.js and pg-review only | no link |',
  '## Undated heading', '| 6 | under an undated heading | no link |',
  `| 4 | fresh lesson ${new Date().toISOString().slice(0, 10)} | not yet linked |`].join('\n'));
const now = new Date().toISOString();
const row = (rule, run, sev = 'major', outcome = 'fixed', ts = now) => JSON.stringify({ ts, run_key: run, repo: 'r' + run, roles: ['code'], rule_id: rule, severity: sev, outcome });
fs.writeFileSync(path.join(root, 'logs', 'review-outcomes.jsonl'), [
  row('NEW-RULE', 'a'), row('NEW-RULE', 'b'),           // two runs: candidate
  row('ONE-OFF', 'a'),                                  // one run: not yet
  row('KNOWN-RULE', 'a'), row('KNOWN-RULE', 'b'),       // already a scar
  row('MINOR-ONLY', 'a', 'minor'), row('MINOR-ONLY', 'b', 'minor'),
  row('DROPPED', 'a', 'major', 'dropped:false_positive'), row('DROPPED', 'b', 'major', 'dropped:false_positive'),
  row('OLD', 'a', 'major', 'fixed', '2020-01-01T00:00:00Z'), row('OLD', 'b', 'major', 'fixed', '2020-01-01T00:00:00Z'),
  '{broken'].join('\n'));
const env = { ...process.env, PG_SCARS_ROOT: root };
const r = spawnSync('node', [TOOL, '--json'], { env, encoding: 'utf8' });
let rep = {};
try { rep = JSON.parse(r.stdout); } catch { /* checked below */ }
check('exit 0 with candidates (observe)', r.status === 0, r.stderr);
const ids = (rep.recurring_not_in_cases || []).map((x) => x.rule_id);
check('rule fixed in 2 runs and not in cases.md -> candidate', ids.includes('NEW-RULE'));
check('one run, a known scar, minor, dropped, old -> not candidates', ids.length === 1, JSON.stringify(ids));
const ls = (rep.lessons_not_promoted || []).map((x) => x.lesson);
check('old unlinked lesson listed', ls.includes('1'));
check('lessons with gate:/cases:/rule: links are not listed', !ls.includes('2') && !ls.includes('3') && !ls.includes('7'));
check('a lesson younger than LESSON_DAYS is not listed yet', !ls.includes('4'));
check('a mention of a file is not a link', ls.includes('5'));
check('a row under an undated heading does not inherit the old date', !ls.includes('6'));
check('registered: whole id only', registered('| NO-TEST-NEW-LOGIC | x |', 'NO-TEST-NEW-LOGIC') && !registered('| NO-TEST-NEW-LOGIC | x |', 'TEST') && !registered('| NO-TEST-NEW-LOGIC |', 'NO-TEST'));
check('judgement-only cases (status —)', JSON.stringify(rep.cases_judgement_only) === '["ONLY-JUDGED"]', JSON.stringify(rep.cases_judgement_only));
check('bad --days -> exit 2', spawnSync('node', [TOOL, '--days', '0'], { env }).status === 2);
check('missing cases.md -> exit 2', spawnSync('node', [TOOL], { env: { ...process.env, PG_SCARS_ROOT: path.join(root, 'nope') } }).status === 2);
fs.renameSync(path.join(root, 'logs', 'review-outcomes.jsonl'), path.join(root, 'logs', 'moved'));
const nolog = spawnSync('node', [TOOL, '--json'], { env, encoding: 'utf8' });
check('no review log yet -> exit 0, no rule candidates', nolog.status === 0 && JSON.parse(nolog.stdout).recurring_not_in_cases.length === 0, nolog.stderr);
fs.renameSync(path.join(root, 'logs', 'moved'), path.join(root, 'logs', 'review-outcomes.jsonl'));
const txt = spawnSync('node', [TOOL], { env, encoding: 'utf8' }).stdout;
check('text report names the candidate', /RULE\s+NEW-RULE \(2 runs/.test(txt), txt);
fs.rmSync(root, { recursive: true, force: true });
console.log(failures ? `pg-scars tests: ${failures} FAILED` : 'pg-scars tests: all ok');
process.exitCode = failures ? 1 : 0;
