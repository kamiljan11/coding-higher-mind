#!/usr/bin/env node
// Tests of film gap 2 (2026-11-28): banned characters in outgoing texts (hooks/lib/outgoing-text.js) through the real
// PostToolUse hooks post-edit-check.js (Edit/Write) and post-bash-edit-check.js (shell writes). OBSERVE: exit 0 + message.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const POST_EDIT = path.join(ROOT, 'hooks', 'post-edit-check.js');
const POST_BASH = path.join(ROOT, 'hooks', 'post-bash-edit-check.js');
const ot = require(path.join(ROOT, 'hooks', 'lib', 'outgoing-text.js'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-outgoing-'));
const HOME = path.join(tmp, 'home');
const GATE_LOG = path.join(tmp, 'gates.jsonl');
const fails = [];
function check(name, ok, detail = '') {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ` :: ${String(detail).slice(-600)}`));
  if (!ok) fails.push(name);
}
function run(hook, input) {
  try { fs.unlinkSync(GATE_LOG); } catch (e) { /* first run */ }
  const r = spawnSync('node', [hook], { input: JSON.stringify(input), encoding: 'utf8', cwd: tmp, env: Object.assign({}, process.env, { HOME, PG_GATE_LOG: GATE_LOG }) });
  let entries = [];
  try { entries = fs.readFileSync(GATE_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (e) { /* no entry */ }
  let ctx = '';
  try { ctx = JSON.parse(r.stdout || '{}').hookSpecificOutput.additionalContext || ''; } catch (e) { ctx = ''; }
  return { r, ctx, mine: entries.filter((e) => e.gate === 'OUTGOING_TEXT'), links: entries.filter((e) => e.gate === 'LINK_CHECK') };
}
const cfg = ot.load();
const scripts = path.join(HOME, 'laptop-setup', 'voice-prompter', 'scripts');
fs.mkdirSync(scripts, { recursive: true });
const DASHED = 'Pierwsza linia — z dlugim myslnikiem.\nDruga linia czysta.\nTrzecia – z polpauza.\n';

// --- unit
check('isOutgoingFile: prompter .txt yes', ot.isOutgoingFile(path.join(scripts, 'a.txt'), cfg, HOME));
check('isOutgoingFile: code file in the same folder no', !ot.isOutgoingFile(path.join(scripts, 'tool.js'), cfg, HOME));
check('isOutgoingFile: ~/.claude no (excluded even under an include glob)', !ot.isOutgoingFile(path.join(HOME, '.claude', 'pg', 'x.md'), cfg, HOME));
check('isOutgoingFile: blog article.json at any depth yes', ot.isOutgoingFile(path.join(HOME, 'Dane', 'video-pipeline', 'render', 'montaz', 'x', 'out', 'blog', 'slug', 'article.json'), cfg, HOME));
check('isOutgoingFile: side-session mail draft yes, other note no',
  ot.isOutgoingFile(path.join(HOME, '.config', 'Claude', 'side-session-notes', 's1', 'mail-do-IT.md'), cfg, HOME)
  && !ot.isOutgoingFile(path.join(HOME, '.config', 'Claude', 'side-session-notes', 's1', 'pomiar.md'), cfg, HOME));
const hits = ot.scan(DASHED, cfg);
check('scan: line numbers 1 and 3, both characters', hits.length === 2 && hits[0].line === 1 && hits[0].id === 'EM_DASH' && hits[1].line === 3 && hits[1].id === 'EN_DASH', JSON.stringify(hits));
check('scan: plain hyphen is not banned', ot.scan('2026-11-28 a - b', cfg).length === 0);

// --- positive: Write of a prompter script with dashes -> would_block + message with line numbers, exit 0
const f1 = path.join(scripts, 'film-v7.txt');
fs.writeFileSync(f1, DASHED);
let x = run(POST_EDIT, { tool_name: 'Write', tool_input: { file_path: f1, content: DASHED } });
check('Write prompter with dashes = would_block, exit 0 (observe)', x.r.status === 0 && x.mine.length === 1 && x.mine[0].event === 'would_block', x.r.status + JSON.stringify(x.mine) + x.r.stderr);
check('message to the agent names lines 1 and 3', /linie 1\b/.test(x.ctx) && /linie 3\b/.test(x.ctx) && x.ctx.includes('film-v7.txt'), x.ctx);
check('log reason carries counts, never the text', !/Pierwsza/.test(JSON.stringify(x.mine)), JSON.stringify(x.mine));

// desktop-commander write_file to a blog article.json
const blog = path.join(HOME, 'Dane', 'video-pipeline', 'render', 'montaz', 'r1', 'out', 'blog', 'slug');
fs.mkdirSync(blog, { recursive: true });
fs.writeFileSync(path.join(blog, 'article.json'), JSON.stringify({ body: 'Tekst — artykulu' }, null, 1));
x = run(POST_EDIT, { tool_name: 'mcp__desktop-commander__write_file', tool_input: { path: path.join(blog, 'article.json') } });
check('blog article.json with a dash = would_block', x.r.status === 0 && x.mine.length === 1 && x.mine[0].event === 'would_block', JSON.stringify(x.mine) + x.r.stderr);

// --- negative: the same file without dashes passes (ran, no message)
fs.writeFileSync(f1, 'Pierwsza linia, bez myslnika.\nDruga.\n');
x = run(POST_EDIT, { tool_name: 'Edit', tool_input: { file_path: f1 } });
check('prompter without dashes = ran, no message', x.r.status === 0 && x.mine.length === 1 && x.mine[0].event === 'ran' && !x.ctx, JSON.stringify(x.mine) + x.ctx);

// code file with a dash in a comment: no reaction (in the prompter folder and in a project)
const code = path.join(scripts, 'tool.js');
fs.writeFileSync(code, '// note — comment\nmodule.exports = 1;\n');
x = run(POST_EDIT, { tool_name: 'Write', tool_input: { file_path: code } });
check('code file with a dash in a comment = no OUTGOING_TEXT entry', x.mine.length === 0 && !x.ctx, JSON.stringify(x.mine));
const other = path.join(tmp, 'notes.md');
fs.writeFileSync(other, 'zwykla notatka — poza lista\n');
x = run(POST_EDIT, { tool_name: 'Write', tool_input: { file_path: other } });
check('file outside the configured folders = no entry', x.mine.length === 0, JSON.stringify(x.mine));

// --- shell write (scar EDIT-BYPASSES-HOOK): heredoc into a prompter script
const f2 = path.join(scripts, 'film-v8.txt');
fs.writeFileSync(f2, DASHED);
x = run(POST_BASH, { tool_name: 'Bash', cwd: tmp, tool_input: { command: `cat > ~/laptop-setup/voice-prompter/scripts/film-v8.txt <<'EOF'\n...\nEOF` } });
check('Bash heredoc into a prompter script with dashes = would_block, message, exit 0', x.r.status === 0 && x.mine.some((e) => e.event === 'would_block') && /linie 1\b/.test(x.ctx), x.r.status + JSON.stringify(x.mine) + x.r.stderr + x.ctx);
x = run(POST_BASH, { tool_name: 'Bash', cwd: tmp, tool_input: { command: `cat ${f2}` } });
check('read-only command (no write) = no entry', x.mine.length === 0, JSON.stringify(x.mine));

// --- broken config / unreadable file = skipped, never a crash
x = run(POST_EDIT, { tool_name: 'Write', tool_input: { file_path: path.join(scripts) } });
check('directory as target = exit 0, no crash', x.r.status === 0, x.r.status + x.r.stderr);

// --- the real current prompter script: 0 hits (brief acceptance)
const real = path.join(os.homedir(), 'laptop-setup', 'voice-prompter', 'scripts', 'ai-mowi-gotowe-v6.txt');
if (fs.existsSync(real)) {
  const n = ot.scan(fs.readFileSync(real, 'utf8'), cfg).length;
  check('real ai-mowi-gotowe-v6.txt = 0 hits', n === 0, n);
} else console.log('skip real prompter file (not on this machine)');

// --- links of an outgoing text (film gap 3, ADR-0018): lib with a fake runner, then the real hook
const linked = path.join(scripts, 'zrodla.txt');
fs.writeFileSync(linked, 'Zrodlo: http://no-such-host-pg-test.invalid/paper i tyle.\n');
const fake = (out, status = 0) => () => ({ stdout: out, status });
const J = (o) => JSON.stringify(o);
let l = ot.checkLinks(linked, cfg, HOME, fake(J({ verdict: 'ok', checked: 3, unverified: 1, results: [] })));
check('checkLinks: all links answer = ran, no message', l.event === 'ran' && l.message === null && /3 checked/.test(l.reason), J(l));
l = ot.checkLinks(linked, cfg, HOME, fake(J({ verdict: 'errors', checked: 2, results: [{ url: 'https://a.test/x', status: 'not_found' }, { url: 'https://b.test/', status: 'ok' }] }), 1));
check('checkLinks: dead link = would_block, URL in the message, only counts in the reason', l.event === 'would_block' && l.message.includes('not_found https://a.test/x') && !l.reason.includes('a.test') && /1 dead of 2/.test(l.reason), J(l));
l = ot.checkLinks(linked, cfg, HOME, fake(J({ verdict: 'unverified', checked: 2, results: [] }), 2));
check('checkLinks: nothing verified (offline) = skipped, never a verdict', l.event === 'skipped' && l.message === null, J(l));
l = ot.checkLinks(linked, cfg, HOME, fake('Traceback ...', 2));
check('checkLinks: tool error = skipped with the exit code', l.event === 'skipped' && /exit 2/.test(l.reason), J(l));
l = ot.checkLinks(linked, cfg, HOME, () => ({ stdout: '', status: null, signal: 'SIGTERM', error: { code: 'ETIMEDOUT' } }));
check('checkLinks: tool killed by the timeout = skipped (timeout)', l.event === 'skipped' && /\(timeout\)/.test(l.reason), J(l));
l = ot.checkLinks(linked, cfg, HOME, () => ({ stdout: null, status: null, error: { code: 'ENOENT' } }));
check('checkLinks: no python3 = skipped, reason says ENOENT, not timeout (ops r6)', l.event === 'skipped' && /spawn ENOENT/.test(l.reason) && !/timeout/.test(l.reason), J(l));
l = ot.checkLinks(linked, cfg, HOME, () => ({ stdout: '{"verdict":"ok","res', status: null, signal: 'SIGTERM', error: { code: 'ENOBUFS' } }));
check('checkLinks: output over the buffer = skipped, reason says ENOBUFS', l.event === 'skipped' && /spawn ENOBUFS/.test(l.reason), J(l));
l = ot.checkLinks(linked, cfg, HOME, () => ({ stdout: '', status: null, signal: 'SIGKILL' }));
check('checkLinks: tool killed by a signal = skipped, reason names the signal', l.event === 'skipped' && /signal SIGKILL/.test(l.reason), J(l));
let seenArgs = null;
ot.checkLinks(linked, cfg, HOME, (cmd, args, opts) => { seenArgs = { args, opts }; return { stdout: '{}', status: 0 }; });
check('checkLinks: tool runs with --head-only (no GET from a save) and a buffer over 1 MiB', seenArgs.args.includes('--head-only') && seenArgs.opts.maxBuffer > 64 * 1024 * 1024, J(seenArgs));
const many = path.join(scripts, 'duzo-linkow.txt');
fs.writeFileSync(many, Array.from({ length: 15000 }, (_, i) => `zob. https://h${i}.nodomain-zz.example/some/path/to/page`).join('\n') + '\n');
l = ot.checkLinks(many, cfg, HOME);
check('checkLinks: 15000 links (JSON over 1 MiB) with the real tool = answer, not skipped (security r6)', l && l.event === 'ran' && /15000 checked/.test(l.reason), J(l));
fs.rmSync(many);
let called = 0;
const counting = () => { called += 1; return { stdout: '{}', status: 0 }; };
check('checkLinks: switched off in the config = null, tool not started', ot.checkLinks(linked, Object.assign({}, cfg, { link_check: { enabled: false } }), HOME, counting) === null && called === 0);
check('checkLinks: text without a link = null, tool not started', ot.checkLinks(f1, cfg, HOME, counting) === null && called === 0);
check('checkLinks: file outside the outgoing list = null, tool not started', ot.checkLinks(path.join(tmp, 'notes.md'), cfg, HOME, counting) === null && called === 0);
x = run(POST_EDIT, { tool_name: 'Write', tool_input: { file_path: linked } });
check('hook: made-up host in a prompter text = LINK_CHECK would_block, exit 0 (observe)', x.r.status === 0 && x.links.length === 1 && x.links[0].event === 'would_block', x.r.status + JSON.stringify(x.links) + x.r.stderr);
check('hook: message names the link, the log does not', x.ctx.includes('no-such-host-pg-test.invalid') && !JSON.stringify(x.links).includes('no-such-host'), x.ctx + JSON.stringify(x.links));
x = run(POST_BASH, { tool_name: 'Bash', cwd: tmp, tool_input: { command: `printf x >> ${linked}` } });
check('hook (shell write): same text = LINK_CHECK would_block, exit 0', x.r.status === 0 && x.links.length === 1 && x.links[0].event === 'would_block', x.r.status + JSON.stringify(x.links) + x.r.stderr);
x = run(POST_EDIT, { tool_name: 'Write', tool_input: { file_path: f1 } });
check('hook: text without links = no LINK_CHECK entry', x.links.length === 0, JSON.stringify(x.links));

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails.length ? `\n${fails.length} FAIL` : '\nall ok');
process.exit(fails.length ? 1 : 0);
