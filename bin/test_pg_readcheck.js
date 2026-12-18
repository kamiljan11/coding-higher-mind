// Tests of bin/pg-readcheck.js (ADR-0028): files_read vs the finder's transcript (tool inputs, patches read whole or
// in part, cd dir && cat f), the findings-writing call never counts as a read, verifier transcripts are ignored.
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
let failures = 0;
const check = (name, cond, detail) => { if (cond) console.log('ok  ', name); else { failures++; console.log('FAIL', name, detail || ''); } };
const TOOL = path.join(__dirname, 'pg-readcheck.js');
const { traced, patchFiles } = require(TOOL);
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-readcheck-'));
const run = path.join(home, '.cache', 'pg-review-x');
fs.mkdirSync(run, { recursive: true });
const patch = path.join(run, 'diff.patch');
fs.writeFileSync(patch, ['diff --git a/src/a.ts b/src/a.ts', '+a', '+a', 'diff --git a/src/b.ts b/src/b.ts', '+b', 'diff --git a/lib/c.sh b/lib/c.sh', '+c'].join('\n'));
const sub = path.join(home, '.claude-x', 'projects', 'p', 'sess', 'subagents');
fs.mkdirSync(sub, { recursive: true });
const agent = (name, task, uses) => fs.writeFileSync(path.join(sub, `agent-${name}.jsonl`), [
  JSON.stringify({ type: 'user', message: { content: task } }),
  JSON.stringify({ type: 'assistant', message: { content: uses.map((u) => ({ type: 'tool_use', name: u[0], input: u[1] })) } })].join('\n'));
agent('code', `Run ${run} write findings.code.json`, [['Read', { file_path: patch, offset: 1, limit: 3 }], ['Bash', { command: 'cd /r/lib && cat c.sh' }]]);
agent('data', `Run ${run} write findings.data.json`, [['Bash', { command: `grep -c '' ${patch}` }], ['Bash', { command: `echo '{"files_read":["src/a.ts","src/b.ts"]}' > ${run}/findings.data.json` }]]);
agent('verifier', `Run ${run}/aggregated.json write verdicts.json`, [['Read', { file_path: patch }]]);
fs.writeFileSync(path.join(run, 'findings.code.json'), JSON.stringify({ findings: [], files_read: ['src/a.ts', 'src/b.ts', 'lib/c.sh'] }));
fs.writeFileSync(path.join(run, 'findings.data.json'), JSON.stringify({ findings: [], files_read: ['src/a.ts', 'src/b.ts'] }));
fs.writeFileSync(path.join(run, 'findings.ops.json'), JSON.stringify({ findings: [], files_read: ['src/a.ts'] }));
const r = spawnSync('node', [TOOL, '--run', run, '--json'], { env: { ...process.env, PG_READCHECK_HOME: home }, encoding: 'utf8' });
let res = [];
try { res = JSON.parse(r.stdout); } catch { /* checked below */ }
const by = Object.fromEntries(res.map((x) => [x.role, x]));
check('exit 0 (observe)', r.status === 0, r.stderr);
check('code: patch lines 1-3 cover a.ts only; b.ts has no trace; cd+cat traces c.sh', JSON.stringify((by.code || {}).claimed_not_seen) === '["src/b.ts"]', JSON.stringify(by.code));
check('data: writing files_read is not reading', JSON.stringify((by.data || {}).claimed_not_seen) === '["src/a.ts","src/b.ts"]', JSON.stringify(by.data));
check('ops: no transcript -> error, not a verdict', (by.ops || {}).error === 'no finder transcript found for this run');
check('verifier transcript is not a finder', !by.verifier);
check('patchFiles range', JSON.stringify(patchFiles(patch, 4, 5)) === '["src/b.ts"]');
check('traced needs folder and name', traced('cd /r/lib && cat c.sh', 'lib/c.sh') && !traced('cat c.sh', 'lib/c.sh') && !traced('cd /r/lib && cat c.shx', 'lib/c.sh'));
check('bad run folder -> exit 2', spawnSync('node', [TOOL, '--run', path.join(home, 'nope')]).status === 2);
fs.rmSync(home, { recursive: true, force: true });
console.log(failures ? `pg-readcheck tests: ${failures} FAILED` : 'pg-readcheck tests: all ok');
process.exitCode = failures ? 1 : 0;
