#!/usr/bin/env node
// context-gate-report: metric of the context-sufficiency gate (ADR-0025) from Claude Code transcripts (0 tokens, read-only).
// Human prompts of the last N days -> the SAME classifier as the hook (hooks/lib/prompt-text.js + hooks/lib/context-need.js)
// -> per hit: number of lookup tool calls before the next human prompt. "No lookup" = the answer was given without any
// reading tool; a signal to look at, not a verdict (the context may already have been in the conversation, and any Bash /
// MCP call counts as a lookup, related to the question or not).
// Independent of gates.jsonl (it rotates after ~11 days), so "before" and "after" the gate are counted the same way.
// Usage: node ~/.claude/bin/context-gate-report.js [--days 30] [--sample 20] [--json] [--roots dir1,dir2]
//   --sample N  prints the first 120 characters of N hits (manual noise estimate) from the FIRST root only (the main
//               profile), token-like strings masked; without it no prompt text is printed.
// Exit: 0 = report printed; 2 = tool error (no transcript directory readable, bad argument).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { StringDecoder } = require('string_decoder');

const { forClassify } = require(path.join(__dirname, '..', 'hooks', 'lib', 'prompt-text.js'));
const { detect, PATTERNS } = require(path.join(__dirname, '..', 'hooks', 'lib', 'context-need.js'));

// Tools that READ something (file, command output, web, another agent, any MCP server except the app's own UI tools).
const LOOKUP_RX = /^(Read|Grep|Glob|Bash|PowerShell|WebSearch|WebFetch|Agent|Task|mcp__(?!ccd_turn__|ccd_session__|visualize__).+)$/;
// Compaction summaries are stored as user entries; they are not prompts.
const SUMMARY_RX = /^(This session is being continued from a previous conversation|<artifact-content-authored-by-others)/;
const MIN_N = 30; // review criterion of ADR-0025: below it the share is not a verdict (JSON: enough_data false)
// Token-like strings in a sampled prompt head: known key prefixes followed by 8+ characters, or any 40+ character run.
const TOKEN_RX = new RegExp('\\b(' + ['sk-', 'gh' + 'p_', 'gh' + 'o_', 'github_' + 'pat_', 'sb' + 'p_', 'xox[abp]-', 'AK' + 'IA'].join('|') + ')[\\w-]{8,}|\\b[A-Za-z0-9_-]{40,}\\b', 'g');
const DEFAULT_ROOTS = ['.claude', '.claude-kamiljan', '.claude-client-app'].map((d) => path.join(os.homedir(), d, 'projects'));

function parseArgs(argv) {
  const a = { days: 30, sample: 0, json: false, roots: DEFAULT_ROOTS };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--json') a.json = true;
    else if (k === '--days' || k === '--sample') {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 0 || (k === '--days' && n === 0)) throw new Error(`${k}: expected a positive integer`);
      a[k.slice(2)] = n;
    } else if (k === '--roots') a.roots = String(argv[++i] || '').split(',').filter(Boolean);
    else throw new Error(`unknown argument: ${k}`);
  }
  return a;
}

/** Calls onLine for every line of a file without loading it whole (transcripts reach hundreds of MB). */
function eachLine(file, onLine) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(1 << 20);
    const dec = new StringDecoder('utf8'); // a multi-byte character may be cut by the chunk boundary
    let rest = '';
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (!n) break;
      const parts = (rest + dec.write(buf.subarray(0, n))).split('\n');
      rest = parts.pop();
      for (const line of parts) onLine(line);
    }
    if (rest) onLine(rest);
  } finally { fs.closeSync(fd); }
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((b) => b && b.type === 'text').map((b) => b.text || '').join('\n');
}

/** Turns of one transcript: [{ts, cls, lookups, head}] for every human prompt. */
function turnsOf(file) {
  const turns = [];
  let cur = null;
  eachLine(file, (line) => {
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) return;
    let e;
    try { e = JSON.parse(line); } catch (err) { return; } // a torn last line of a live transcript
    if (!e || e.isSidechain) return;
    const content = e.message && e.message.content;
    if (e.type === 'user') {
      if (Array.isArray(content) && content.some((b) => b && b.type === 'tool_result')) return;
      if (e.isMeta || e.isCompactSummary || (e.turnOrigin && e.turnOrigin !== 'human')) return; // agent-written prompt: same human turn
      const raw = textOf(content).trim();
      if (!raw || SUMMARY_RX.test(raw)) return;
      const q = forClassify(raw);
      cur = { ts: String(e.timestamp || ''), cls: detect(q), lookups: 0, head: q.slice(0, 120).replace(/\s+/g, ' ') };
      turns.push(cur);
    } else if (cur && Array.isArray(content)) {
      for (const b of content) if (b && b.type === 'tool_use' && LOOKUP_RX.test(String(b.name || ''))) cur.lookups++;
    }
  });
  return turns;
}

function collect(roots, days, now = Date.now()) {
  const cutoff = now - days * 86400e3;
  const cutoffIso = new Date(cutoff).toISOString();
  let readable = 0;
  let files = 0;
  let unreadable = 0; // project directories and files that could not be read: reported; all files unreadable = tool error
  const turns = [];
  const seen = new Set(); // a resumed or forked session repeats earlier prompts in a new file
  for (const root of roots) {
    let projects;
    try { projects = fs.readdirSync(root); readable++; } catch (e) { continue; }
    for (const proj of projects) {
      let names;
      try { names = fs.readdirSync(path.join(root, proj)); } catch (e) { if (e.code !== 'ENOTDIR') unreadable++; continue; }
      for (const name of names) {
        if (!name.endsWith('.jsonl')) continue;
        const file = path.join(root, proj, name);
        try { if (fs.statSync(file).mtimeMs < cutoff) continue; } catch (e) { unreadable++; continue; }
        files++;
        let fileTurns;
        try { fileTurns = turnsOf(file); } catch (e) { unreadable++; continue; }
        for (const t of fileTurns) {
          if (t.ts < cutoffIso) continue;
          t.sampleable = root === roots[0];
          const key = t.ts + '|' + t.head;
          if (seen.has(key)) continue;
          seen.add(key);
          turns.push(t);
        }
      }
    }
  }
  return { readable, files, unreadable, turns };
}

function summarize(turns) {
  const hits = turns.filter((t) => t.cls);
  const row = (list) => ({ hits: list.length, no_lookup: list.filter((t) => t.lookups === 0).length });
  const classes = {};
  for (const [id] of PATTERNS) classes[id] = row(hits.filter((t) => t.cls === id));
  return { prompts: turns.length, ...row(hits), classes };
}

function pct(a, b) { return b ? `${(100 * a / b).toFixed(0)} %` : 'n/a'; }

function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) { console.error(`context-gate-report: ${e.message}`); return 2; }
  const { readable, files, unreadable, turns } = collect(args.roots, args.days);
  if (!readable) { console.error(`context-gate-report: no transcript directory readable (${args.roots.join(', ')})`); return 2; }
  if (files && unreadable === files) { console.error(`context-gate-report: none of ${files} transcripts could be read`); return 2; }
  const s = summarize(turns);
  const hits = turns.filter((t) => t.cls);
  // Deterministic sample: every k-th hit in time order, so two runs on the same data show the same prompts.
  // Prompt text is printed only from the first root (the owner's main profile; other profiles may be a client's account)
  // and with token-like strings masked. Counts above always cover every root.
  const mask = (text) => text.replace(TOKEN_RX, '[masked]');
  const ordered = hits.filter((t) => t.sampleable).sort((a, b) => (a.ts < b.ts ? -1 : 1));
  const step = args.sample ? Math.max(1, Math.floor(ordered.length / args.sample)) : 0;
  const sample = step ? ordered.filter((t, i) => i % step === 0).slice(0, args.sample) : [];
  if (args.json) {
    console.log(JSON.stringify({ days: args.days, files, unreadable, ...s, enough_data: s.hits >= MIN_N, sample: sample.map((t) => ({ cls: t.cls, lookups: t.lookups, head: mask(t.head) })) }));
    return 0;
  }
  console.log(`context-gate-report: ${args.days} d, ${files} transcripts${unreadable ? ` (${unreadable} unreadable, skipped)` : ''}, ${s.prompts} human prompts`);
  for (const [id, c] of Object.entries(s.classes)) console.log(`  ${id.padEnd(9)} hits ${String(c.hits).padStart(4)}   no lookup ${String(c.no_lookup).padStart(3)} (${pct(c.no_lookup, c.hits)})`);
  console.log(`  ${'ALL'.padEnd(9)} hits ${String(s.hits).padStart(4)} (${s.prompts ? (100 * s.hits / s.prompts).toFixed(1) : '0'} % of prompts)   no lookup ${String(s.no_lookup).padStart(3)} (${pct(s.no_lookup, s.hits)})`);
  if (s.hits < MIN_N) console.log(`  too little data for a verdict (n=${s.hits}, ADR-0025 needs n >= ${MIN_N})`);
  for (const t of sample) console.log(`  [${t.cls} lookups=${t.lookups}] ${mask(t.head)}`);
  return 0;
}

if (require.main === module) process.exit(main());
module.exports = { collect, summarize, turnsOf, parseArgs, LOOKUP_RX };
