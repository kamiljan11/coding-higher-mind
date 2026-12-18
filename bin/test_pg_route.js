// Tests of bin/pg-route.js (ADR-0027): the shipped table is valid and never routes to haiku, classification order,
// agent types, telemetry mining from a fake profile (main + subagent transcript, SendMessage = fix round), eval
// suggestions, exit contract 0/2. Run: node test_pg_route.js (0 network, temp HOME files removed).
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

let failures = 0;
const check = (name, cond, detail) => { if (cond) console.log('ok  ', name); else { failures++; console.log('FAIL', name, detail || ''); } };
const TOOL = path.join(__dirname, 'pg-route.js');
const { loadTable, route, evaluate, family } = require(TOOL);
const t = loadTable();

// 1. shipped table
check('table: no class uses haiku (uzytkownik 18.12)', Object.values(t.classes).every((c) => c.model !== 'haiku'));
check('table: models_allowed has no haiku', !t.models_allowed.includes('haiku'));
check('table: every agent_classes value is a class', Object.values(t.agent_classes).every((c) => t.classes[c]));

// 2. classification
check('lookup', route(t, 'znajdz plik z konfiguracja').class === 'lookup');
check('security beats generation', route(t, 'napisz polityke RLS dla tabeli orders').class === 'security');
check('hard: debugging', route(t, 'debug crash without repro').model === 'opus');
check('agent type wins over text', route(t, 'find file', 'security-reviewer').class === 'security');
check('no substring match: author is not auth', route(t, 'explain the author flow').class !== 'security', route(t, 'explain the author flow').class);
check('stem match: recenzja -> review', route(t, 'recenzja zmian w module').class === 'review');
check('phrase match: root cause -> hard', route(t, 'find the root cause of the crash').class === 'hard');
check('diacritics: płatności -> security', route(t, 'popraw płatności w sklepie').class === 'security');
check('diacritics: znajdź -> lookup', route(t, 'znajdź plik').class === 'lookup');
check('unknown text -> default class', route(t, 'qwxzz').class === t.default_class);

// 3. bad tables -> exit 2
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-route-'));
const bad = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'pg', 'model-routes.json'), 'utf8'));
bad.classes.lookup.model = 'haiku';
fs.writeFileSync(path.join(tmp, 'bad.json'), JSON.stringify(bad));
const r1 = spawnSync('node', [TOOL, 'x'], { env: { ...process.env, PG_ROUTES_TABLE: path.join(tmp, 'bad.json') }, encoding: 'utf8' });
check('haiku in the table -> exit 2', r1.status === 2, r1.stderr);
const r2 = spawnSync('node', [TOOL, 'znajdz plik'], { encoding: 'utf8' });
check('CLI prints class model effort', r2.status === 0 && /^lookup sonnet low$/m.test(r2.stdout), r2.stdout);

// 4. mining from a fake HOME: one Agent call, its subagent transcript, one SendMessage to it
const home = path.join(tmp, 'home');
const sdir = path.join(home, '.claude-x', 'projects', 'slug');
fs.mkdirSync(path.join(sdir, 'sess', 'subagents'), { recursive: true });
fs.mkdirSync(path.join(home, '.claude', 'pg'), { recursive: true });
fs.copyFileSync(path.join(os.homedir(), '.claude', 'pg', 'model-routes.json'), path.join(home, '.claude', 'pg', 'model-routes.json'));
const rows = [
  { type: 'assistant', timestamp: '2026-12-18T10:00:00Z', message: { model: 'claude-opus-5-5', content: [
    { type: 'tool_use', id: 'tu1', name: 'Agent', input: { description: 'review swap', subagent_type: 'code-reviewer', model: 'sonnet', effort: 'medium', prompt: 'SECRET PROMPT' } }] } },
  { type: 'user', toolUseResult: { agentId: 'a1', resolvedModel: 'claude-sonnet-5-5' }, message: { content: [{ type: 'tool_result', tool_use_id: 'tu1' }] } },
  { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu2', name: 'SendMessage', input: { to: 'a1', message: 'fix' } }] } },
];
fs.writeFileSync(path.join(sdir, 'sess.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n{broken');
fs.writeFileSync(path.join(sdir, 'sess', 'subagents', 'agent-a1.jsonl'), [
  { type: 'assistant', timestamp: '2026-12-18T10:00:00Z', message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 10, cache_creation_input_tokens: 100, output_tokens: 5, cache_read_input_tokens: 50 }, content: [{ type: 'tool_use' }] } },
  { type: 'assistant', timestamp: '2026-12-18T10:00:30Z', message: { usage: { input_tokens: 1, output_tokens: 4 }, content: [] } },
].map((r) => JSON.stringify(r)).join('\n'));
const env = { ...process.env, HOME: home, PG_ROUTES_EVAL_OUT: path.join(tmp, 'eval.json') };
delete env.PG_ROUTES_TABLE;
const m = spawnSync('node', [TOOL, '--mine', '--json'], { env, encoding: 'utf8' });
let calls = [];
try { calls = JSON.parse(m.stdout); } catch { /* checked below */ }
check('mine: one call from a non-main profile', m.status === 0 && calls.length === 1, m.stdout + m.stderr);
const c = calls[0] || {};
check('mine: class from agent type, table route', c.class === 'review' && c.model === 'sonnet' && c.effort === 'medium');
check('mine: tokens = input + cache writes + output', c.tokens === 120, c.tokens);
check('mine: 30 s, 1 tool use, sonnet resolved', c.seconds === 30 && c.toolUses === 1 && family(c.resolved_model) === 'sonnet');
check('mine: SendMessage counted as a fix round', c.fix_rounds === 1);
check('mine: the prompt never leaves the transcript', !m.stdout.includes('SECRET PROMPT'));
check('mine: descriptions hidden without --desc', !m.stdout.includes('review swap'));
check('mine: descriptions shown with --desc', spawnSync('node', [TOOL, '--mine', '--json', '--desc'], { env, encoding: 'utf8' }).stdout.includes('review swap'));
const e = spawnSync('node', [TOOL, '--eval', '--json'], { env, encoding: 'utf8' });
check('eval: writes its file, compliance 1', e.status === 0 && JSON.parse(fs.readFileSync(path.join(tmp, 'eval.json'), 'utf8')).compliance === 1, e.stderr);
check('eval: unwritable output -> exit 2', spawnSync('node', [TOOL, '--eval'], { env: { ...env, PG_ROUTES_EVAL_OUT: path.join(tmp, 'no', 'such', 'dir', 'e.json') }, encoding: 'utf8' }).status === 2);
check('mine: bad --days -> exit 2', spawnSync('node', [TOOL, '--mine', '--days', 'x'], { env, encoding: 'utf8' }).status === 2);

// 5. suggestions
const mk = (n, fix, effort = 'medium') => Array.from({ length: n }, (_, i) => ({ class: 'generation', model: 'sonnet', effort: 'medium',
  asked_effort: effort, resolved_model: 'claude-sonnet-5-5', fix_rounds: i < fix ? 1 : 0, tokens: 1, seconds: 1 }));
const up = evaluate(t, mk(10, 5));
check('eval: 50 % fix rounds -> effort up', up.suggestions.some((s) => s.class === 'generation' && /medium -> high/.test(s.change)), JSON.stringify(up.suggestions));
const down = evaluate(t, mk(25, 0));
check('eval: 0 % over 25 -> effort down', down.suggestions.some((s) => /medium -> low/.test(s.change)), JSON.stringify(down.suggestions));
check('eval: under 10 calls -> no suggestion', evaluate(t, mk(5, 5)).suggestions.length === 0);
check('eval: off-table effort is not counted for the route', evaluate(t, mk(12, 12, 'high')).suggestions.length === 0);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `pg-route tests: ${failures} FAILED` : 'pg-route tests: all ok');
process.exitCode = failures ? 1 : 0;
