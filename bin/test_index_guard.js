#!/usr/bin/env node
// Tests of film gap 1 (2026-11-28): hooks/lib/index-guard.js through hooks/edit-guard.js (observe: would_block, exit 0)
// and the memory-guard path fix (1c: ~/Obsidian/MAIN was never matched on Linux; Claude Chats added).
// Replays the incident: an index of 357 notes rewritten with 16 rows.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const EDIT_GUARD = path.join(ROOT, 'hooks', 'edit-guard.js');
const MEMORY_GUARD = path.join(ROOT, 'hooks', 'memory-guard.js');
const ig = require(path.join(ROOT, 'hooks', 'lib', 'index-guard.js'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-index-guard-'));
const GATE_LOG = path.join(tmp, 'gates.jsonl');
const fails = [];
function check(name, ok, detail = '') {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ` :: ${String(detail).slice(-500)}`));
  if (!ok) fails.push(name);
}
function run(hook, input) {
  try { fs.unlinkSync(GATE_LOG); } catch (e) { /* first run */ }
  const r = spawnSync('node', [hook], { input: JSON.stringify(input), encoding: 'utf8', env: Object.assign({}, process.env, { PG_GATE_LOG: GATE_LOG }) });
  let entries = [];
  try { entries = fs.readFileSync(GATE_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (e) { /* no entry */ }
  return { r, entries, mine: entries.filter((e) => e.gate === 'INDEX_SHRINK') };
}
const rows = (names) => '# Claude Chats Index\n\n| # | Note |\n|---|---|\n' + names.map((n, i) => `| ${i + 1} | [[Claude Chats/${n}|${n}]] |`).join('\n') + '\n';
const notes = Array.from({ length: 357 }, (_, i) => `2026-08-${String(1 + (i % 28)).padStart(2, '0')} - chat ${i}`);

// Folder like the real one: 357 notes + the index on disk.
const chats = path.join(tmp, 'Obsidian', 'MAIN', 'Claude Chats');
fs.mkdirSync(chats, { recursive: true });
for (const n of notes) fs.writeFileSync(path.join(chats, n + '.md'), 'x');
const index = path.join(chats, '_Index.md');
fs.writeFileSync(index, rows(notes));

// --- unit: entries counts distinct targets, alias/heading ignored, md links counted
check('entries: wiki alias + heading + md link, distinct', ig.entries('[[a|A]] [[a#h]] [[b]] [x](c.md) [y](c.md)') === 3);
check('isIndexFile: vault _Index.md yes, code file no, outside vault no',
  ig.isIndexFile(index) && !ig.isIndexFile(path.join(tmp, 'Obsidian', 'MAIN', 'x', 'index.js')) && !ig.isIndexFile(path.join(tmp, 'docs', '_Index.md')));

// --- positive: the incident (357 -> 16 rows) through the real hook
let x = run(EDIT_GUARD, { tool_name: 'Write', session_id: 'ig', cwd: tmp, tool_input: { file_path: index, content: rows(notes.slice(-16)) } });
check('incident 357 -> 16 via Write = would_block, exit 0 (observe), both reasons named',
  x.r.status === 0 && x.mine.length === 1 && x.mine[0].event === 'would_block' && /357 -> 16/.test(x.mine[0].reason) && /< 90% of 357 notes/.test(x.mine[0].reason), JSON.stringify(x.entries) + x.r.stderr);

// desktop-commander write_file (the archiver's tool) sees the same
x = run(EDIT_GUARD, { tool_name: 'mcp__desktop-commander__write_file', session_id: 'ig', cwd: tmp, tool_input: { path: index, content: rows(notes.slice(0, 16)), mode: 'rewrite' } });
check('incident via desktop-commander write_file = would_block', x.r.status === 0 && x.mine.length === 1 && x.mine[0].event === 'would_block', JSON.stringify(x.entries));

// coverage alone: index on disk already partial, rewrite keeps it partial -> still would_block (catalogue below 90% of notes)
fs.writeFileSync(index, rows(notes.slice(0, 200)));
x = run(EDIT_GUARD, { tool_name: 'Write', session_id: 'ig', cwd: tmp, tool_input: { file_path: index, content: rows(notes.slice(0, 201)) } });
check('catalogue covering 201/357 notes = would_block (coverage), no shrink reason', x.mine.length === 1 && x.mine[0].event === 'would_block' && !/->/.test(x.mine[0].reason) && /201 < 90% of 357/.test(x.mine[0].reason), JSON.stringify(x.mine));
fs.writeFileSync(index, rows(notes));

// --- negative: full rewrite and an Edit that adds one row pass
x = run(EDIT_GUARD, { tool_name: 'Write', session_id: 'ig', cwd: tmp, tool_input: { file_path: index, content: rows(notes) } });
check('rewrite with all 357 entries = ran', x.r.status === 0 && x.mine.length === 1 && x.mine[0].event === 'ran', JSON.stringify(x.mine));
x = run(EDIT_GUARD, { tool_name: 'Edit', session_id: 'ig', cwd: tmp, tool_input: { file_path: index, old_string: '|---|---|\n', new_string: '|---|---|\n| 0 | [[Claude Chats/new note|new note]] |\n' } });
check('Edit adding a row = ran', x.mine.length === 1 && x.mine[0].event === 'ran', JSON.stringify(x.mine));

// hand-curated hub (not _Index.md): far fewer links than notes, no shrink -> ran (coverage only for catalogues)
const hub = path.join(tmp, 'Obsidian', 'MAIN', 'Claude Chats', 'Chats Index.md');
x = run(EDIT_GUARD, { tool_name: 'Write', session_id: 'ig', cwd: tmp, tool_input: { file_path: hub, content: '[[a]] [[b]]' } });
check('new hub *Index*.md with 2 links in a folder of 357 = ran (not a catalogue)', x.mine.length === 1 && x.mine[0].event === 'ran', JSON.stringify(x.mine));

// non-index file and code file: no INDEX_SHRINK entry at all
x = run(EDIT_GUARD, { tool_name: 'Write', session_id: 'ig', cwd: tmp, tool_input: { file_path: path.join(chats, 'note.md'), content: 'x' } });
check('ordinary note = no INDEX_SHRINK entry', x.r.status === 0 && x.mine.length === 0, JSON.stringify(x.entries));

// --- conscious exception: ALLOW_SHRINK=<reason> on the FIRST line, reason logged; not on a later line
x = run(EDIT_GUARD, { tool_name: 'Write', session_id: 'ig', cwd: tmp, tool_input: { file_path: index, content: 'ALLOW_SHRINK=archived 341 chats to Archive/\n' + rows(notes.slice(-16)) } });
check('ALLOW_SHRINK=<reason> first line = bypass with reason in log', x.mine.length === 1 && x.mine[0].event === 'bypass' && /archived 341 chats/.test(x.mine[0].reason), JSON.stringify(x.mine));
x = run(EDIT_GUARD, { tool_name: 'Write', session_id: 'ig', cwd: tmp, tool_input: { file_path: index, content: rows(notes.slice(-16)) + '\nALLOW_SHRINK=late\n' } });
check('ALLOW_SHRINK not on the first line = still would_block', x.mine.length === 1 && x.mine[0].event === 'would_block', JSON.stringify(x.mine));
x = run(EDIT_GUARD, { tool_name: 'Write', session_id: 'ig', cwd: tmp, tool_input: { file_path: index, content: 'ALLOW_SHRINK=\n' + rows(notes.slice(-16)) } });
check('ALLOW_SHRINK= with empty reason = still would_block', x.mine.length === 1 && x.mine[0].event === 'would_block', JSON.stringify(x.mine));

// --- tool error is logged as skipped, not silent (HOOK-FAIL-OPEN-SILENT)
const ghost = path.join(tmp, 'Obsidian', 'MAIN', 'Gone', '_Index.md');
x = run(EDIT_GUARD, { tool_name: 'Write', session_id: 'ig', cwd: tmp, tool_input: { file_path: ghost, content: '[[a]]' } });
check('catalogue in a missing folder = skipped with reason, exit 0', x.r.status === 0 && x.mine.length === 1 && x.mine[0].event === 'skipped' && /index-guard:/.test(x.mine[0].reason), JSON.stringify(x.mine));

// --- 1c memory-guard on the LIVE laptop path shape (~/Obsidian/MAIN), the case that passed with exit 0 before
const mem = path.join(tmp, 'Obsidian', 'MAIN', 'Claude Memory');
fs.mkdirSync(mem, { recursive: true });
fs.writeFileSync(path.join(mem, 'Projects.md'), 'old');
const live = path.join(os.homedir(), 'Obsidian', 'MAIN', 'Claude Memory', 'Projects.md');
x = run(MEMORY_GUARD, { tool_name: 'mcp__desktop-commander__write_file', tool_input: { path: path.join(mem, 'Projects.md'), content: 'x', mode: 'rewrite' } });
check('memory-guard: rewrite of Obsidian/MAIN/Claude Memory/Projects.md = would_block in log, exit 0 (new coverage = observe)', x.r.status === 0 && x.entries.some((e) => e.hook === 'memory-guard' && e.event === 'would_block' && e.gate === 'MEMORY_REWRITE'), x.r.status + JSON.stringify(x.entries));
if (fs.existsSync(live)) {
  // Live path, never written: the hook only reads existence; exit 2 means the real file is protected.
  x = run(MEMORY_GUARD, { tool_name: 'mcp__desktop-commander__write_file', tool_input: { path: live, content: 'x', mode: 'rewrite' } });
  check('memory-guard: LIVE ~/Obsidian/MAIN/Claude Memory/Projects.md rewrite = would_block (main: no entry, exit 0)', x.r.status === 0 && x.entries.some((e) => e.event === 'would_block'), x.r.status + JSON.stringify(x.entries));
} else console.log('skip memory-guard live path (no vault on this machine)');
fs.writeFileSync(index, rows(notes));
x = run(MEMORY_GUARD, { tool_name: 'mcp__desktop-commander__write_file', tool_input: { path: index, content: 'x', mode: 'rewrite' } });
check('memory-guard: rewrite of Claude Chats/_Index.md = would_block', x.r.status === 0 && x.entries.some((e) => e.event === 'would_block'), x.r.status + x.r.stderr);
// old (Windows) coverage still enforces: ~/.claude/memory
const win = path.join(tmp, 'memory-vault', 'MAIN', 'Claude Memory');
fs.mkdirSync(win, { recursive: true });
fs.writeFileSync(path.join(win, 'Notes.md'), 'old');
x = run(MEMORY_GUARD, { tool_name: 'mcp__desktop-commander__write_file', tool_input: { path: path.join(win, 'Notes.md'), content: 'x', mode: 'rewrite' } });
check('memory-guard: old coverage (memory-vault/MAIN) still blocks, exit 2 + blocked', x.r.status === 2 && x.entries.some((e) => e.event === 'blocked'), x.r.status + JSON.stringify(x.entries));
// relative / ~ path to an index is resolved once (code review 2026-11-28)
x = run(EDIT_GUARD, { tool_name: 'Write', session_id: 'ig', cwd: path.join(tmp, 'Obsidian', 'MAIN'), tool_input: { file_path: 'Claude Chats/_Index.md', content: rows(notes.slice(-16)) } });
check('relative path to the index = would_block (same file read as checked)', x.mine.length === 1 && x.mine[0].event === 'would_block', JSON.stringify(x.mine));
x = run(MEMORY_GUARD, { tool_name: 'mcp__desktop-commander__write_file', tool_input: { path: index, content: 'x', mode: 'append' } });
check('memory-guard: append = exit 0', x.r.status === 0, x.r.status);
x = run(MEMORY_GUARD, { tool_name: 'mcp__desktop-commander__write_file', tool_input: { path: path.join(tmp, 'Obsidian', 'MAIN', 'Projects', 'p.md'), content: 'x', mode: 'rewrite' } });
check('memory-guard: rewrite outside protected folders = exit 0', x.r.status === 0, x.r.status);
x = run(MEMORY_GUARD, { tool_name: 'mcp__desktop-commander__write_file', tool_input: { path: path.join(mem, 'Projects.md'), content: 'ALLOW_REWRITE=1\nx', mode: 'rewrite' } });
check('memory-guard: ALLOW_REWRITE=1 = exit 0 + bypass in log', x.r.status === 0 && x.entries.some((e) => e.event === 'bypass'), JSON.stringify(x.entries));

// review r2: move_file of an index is logged as skipped (not a silent pass); link spellings of one note = one entry;
// pathological content stays linear (200 KB of '[' took 27 s before, hook timeout 15 s)
x = run(EDIT_GUARD, { tool_name: 'mcp__desktop-commander__move_file', session_id: 'ig', cwd: tmp, tool_input: { source: path.join(chats, 'tmp.md'), destination: index } });
check('move_file onto an index = skipped entry in the log, exit 0', x.r.status === 0 && x.mine.some((e) => e.event === 'skipped' && /not evaluated/.test(e.reason)), JSON.stringify(x.entries));
check('entries: [[X.md]], [[dir/X\\|alias]], [[X]] and [t](X.md) are one note', ig.entries('[[X.md]] [[dir/X\\|a]] [[X]] [t](X.md)') === 1, ig.entries('[[X.md]] [[dir/X\\|a]] [[X]] [t](X.md)'));
let t0 = Date.now();
ig.entries('['.repeat(200000)); ig.entries('](a'.repeat(70000)); ig.entries('[x](%E0%A4%A.md)');
check('entries: 200 KB of "[" / "](" in < 1 s, malformed %-escape does not throw', Date.now() - t0 < 1000, Date.now() - t0);

// review r3: the builder and the hook share the threshold; only a comment kept them in step
const py = fs.readFileSync(path.join(ROOT, 'bin', 'rebuild-index.py'), 'utf8');
const pyRatio = Number((py.match(/^SHRINK_RATIO = ([0-9.]+)/m) || [])[1]);
check('threshold parity: rebuild-index SHRINK_RATIO == index-guard RATIO', pyRatio === ig.RATIO, `${pyRatio} vs ${ig.RATIO}`);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails.length ? `\n${fails.length} FAIL` : '\nall ok');
process.exit(fails.length ? 1 : 0);
