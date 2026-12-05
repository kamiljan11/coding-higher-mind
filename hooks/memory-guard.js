#!/usr/bin/env node
// PreToolUse hook (matcher: mcp__desktop-commander__write_file) — v4 (2026-11-28: laptop vault path, Claude Chats, log).
// Sygnal S01 z pamieci (7 niezaleznych zrodel, najczestszy obok RLS): `write_file` w trybie rewrite
// (domyslnym) kasowal pliki pamieci Obsidiana (Agent Action Log, Notes for Claude, SYSTEM-MAP...).
// Regula CLAUDE.md „never destroy a file you were asked to add to" byla PROZA -> tu staje sie bramka:
// zapis do katalogow pamieci/logow bez `mode: "append"` = zablokowany. Swiadomy rewrite = Edit/Write
// (czytaja plik przed zapisem) albo ALLOW_REWRITE=1 w pierwszej linii tresci.
'use strict';
const fs = require('fs');
const { log } = require('./lib/gate-log');
const HOOK = 'memory-guard';

// Katalogi, w ktorych rewrite = utrata historii. Sciezki porownujemy po normalizacji separatorow i wielkosci liter.
// 2026-11-28 (film gap 1c): the pattern only knew the Windows vault `~/.claude/memory`; on the laptop the vault is
// ~/Obsidian/MAIN, so the hook passed every rewrite there (exit 0, no log entry) since the move 2026-10-04.
// Both spellings now, plus `Claude Chats` (its _Index.md lost 341 of 357 rows on 2026-08-24).
const PROTECTED_DIR_RX = /(^|[\\/])((?:memory-vault|obsidian)[\\/]main[\\/](claude memory|log|claude code sessions|claude chats|agent memory)|\.claude[\\/](projects[\\/][^\\/]+[\\/]memory|logs))([\\/]|$)/i;
// Coverage that never blocked before (laptop spelling, Claude Chats) starts in OBSERVE (ADR-0008, ADR-0016): log
// would_block, exit 0. Enforce after the 7-day review (2026-12-05) on the numbers in gates.jsonl. The old pattern
// (Windows `memory-vault`, ~/.claude memory/logs) keeps enforcing as before.
const ENFORCED_DIR_RX = /(^|[\\/])(memory-vault[\\/]main[\\/](claude memory|log|claude code sessions|agent memory)|\.claude[\\/](projects[\\/][^\\/]+[\\/]memory|logs))([\\/]|$)/i;
const ESCAPE_MARKER = /^ALLOW_REWRITE=1\b/m;

let input = {};
try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch (e) { log({ hook: HOOK, event: 'skipped', reason: 'unparseable hook input', target: '' }); process.exit(0); }
if (input.tool_name !== 'mcp__desktop-commander__write_file') process.exit(0);
const toolInput = input.tool_input || {};
const target = String(toolInput.path || '');
const mode = String(toolInput.mode || 'rewrite');
const content = String(toolInput.content || '');

if (!target || mode === 'append' || !PROTECTED_DIR_RX.test(target)) process.exit(0);
if (ESCAPE_MARKER.test(content.slice(0, 200))) { log({ hook: HOOK, event: 'bypass', reason: 'ALLOW_REWRITE=1 in content', target }); process.exit(0); }
if (!fs.existsSync(target)) { log({ hook: HOOK, event: 'ran', reason: 'new file in protected dir', target }); process.exit(0); } // nowy plik nie kasuje niczego
if (!ENFORCED_DIR_RX.test(target)) {
  log({ hook: HOOK, event: 'would_block', reason: `write_file ${mode} on existing memory file (new coverage, observe)`, target, gate: 'MEMORY_REWRITE' });
  process.exit(0);
}
log({ hook: HOOK, event: 'blocked', reason: `write_file ${mode} on existing memory file`, target, gate: 'MEMORY_REWRITE' });

process.stderr.write(
  `[memory-guard] ZABLOKOWANE: write_file w trybie "${mode}" na istniejacy plik pamieci: ${target}\n` +
  'Rewrite kasuje historie (sygnal S01, 7 incydentow). Uzyj mode: "append" (dopisz), edit_block (zmiana w miejscu) ' +
  'albo narzedzia Edit/Write (czytaja plik przed zapisem). Swiadoma decyzja uzytkownika: pierwsza linia tresci `ALLOW_REWRITE=1`.\n'
);
process.exit(2);
