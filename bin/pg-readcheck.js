#!/usr/bin/env node
'use strict';
// pg-readcheck: did each finder open what it lists in files_read? (ADR-0028, observe, 0 tokens)
// 2026-12-18: a data-reviewer listed 12 files in files_read that it said it had not opened; pg-aggregate read_gaps
// only compares files_read with the slice, so a claimed read passed. This tool reads the finder's own transcript
// (~/.claude*/projects/*/<session>/subagents/agent-*.jsonl whose task names the run folder and findings.<role>.json)
// and lists files_read entries with no trace there: no tool call names the path, and no fully read patch
// (Read without offset/limit, or cat) carries it in a `diff --git` header.
// Usage: node pg-readcheck.js --run <pg-review run folder> [--json]   Exit: 0 report (observe), 2 tool error.
// Library: check(runDir) -> [{ role, transcripts, claimed, claimed_not_seen: [...], error? }] (used by pg-aggregate).
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = process.env.PG_READCHECK_HOME || os.homedir();
const WINDOW_MS = 48 * 3600e3;   // transcripts of finders run around the run folder's time

function subagentFiles(since) {
  const out = [];
  for (const prof of fs.readdirSync(HOME).filter((d) => /^\.claude(-[^/]+)?$/.test(d))) {
    const proj = path.join(HOME, prof, 'projects');
    let slugs = [];
    try { slugs = fs.readdirSync(proj); } catch { continue; }
    for (const slug of slugs) {
      let sessions = [];
      try { sessions = fs.readdirSync(path.join(proj, slug)); } catch { continue; }
      for (const sess of sessions) {
        const dir = path.join(proj, slug, sess, 'subagents');
        let files = [];
        try { files = fs.readdirSync(dir); } catch { continue; }
        for (const f of files) {
          if (!/^agent-.*\.jsonl$/.test(f)) continue;
          const p = path.join(dir, f);
          try { if (fs.statSync(p).mtimeMs >= since) out.push(p); } catch { /* vanished */ }
        }
      }
    }
  }
  return out;
}

const rows = (p) => fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const textOf = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => c.text || '').join('\n') : '');

// Files of a patch whose block overlaps lines [from, to] (1-based; whole file when to is Infinity).
function patchFiles(p, from = 1, to = Infinity) {
  let lines;
  try { lines = fs.readFileSync(p, 'utf8').split('\n'); } catch { return []; }
  const blocks = [];
  lines.forEach((l, k) => { const m = l.match(/^diff --git a\/(\S+) b\//); if (m) blocks.push({ file: m[1], start: k + 1 }); });
  return blocks.filter((b, k) => {
    const end = k + 1 < blocks.length ? blocks[k + 1].start - 1 : lines.length;
    return b.start <= to && end >= from;
  }).map((b) => b.file);
}

// What one transcript opened: every tool input as text, plus the files of patches it read whole.
function opened(rs) {
  const inputs = [];
  const fromPatches = [];
  for (const r of rs) {
    const m = r.message || {};
    if (r.type !== 'assistant' || !Array.isArray(m.content)) continue;
    for (const c of m.content) {
      if (c.type !== 'tool_use') continue;
      const i = c.input || {};
      const txt = JSON.stringify(i);
      if (txt.includes('files_read')) continue;   // writing the findings file is not reading the files it lists
      inputs.push(txt);
      const reads = [];   // [patch, from, to]: Read (whole or offset/limit), cat, sed -n a,bp
      if (c.name === 'Read' && /\.patch$/.test(i.file_path || '')) {
        const from = Number(i.offset) || 1;
        reads.push([i.file_path, from, i.limit ? from + Number(i.limit) - 1 : (i.offset ? from + 1999 : Infinity)]);
      }
      if (c.name === 'Bash' && typeof i.command === 'string') {
        for (const x of i.command.matchAll(/\bcat\s+(\S+\.patch)\b/g)) reads.push([x[1], 1, Infinity]);
        for (const x of i.command.matchAll(/\bsed\s+-n\s+'?(\d+),(\d+)p'?\s+(\S+\.patch)\b/g)) reads.push([x[3], Number(x[1]), Number(x[2])]);
      }
      for (const [p, from, to] of reads) fromPatches.push(...patchFiles(p.replace(/^~/, HOME), from, to));
    }
  }
  return { inputs, fromPatches: new Set(fromPatches) };
}

// A tool input traces a repo path when it names the path, or names its folder and its file name (cd dir && cat f).
function traced(input, p) {
  if (input.includes(p)) return true;
  const dir = path.posix.dirname(p), base = path.posix.basename(p);
  const esc = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return dir !== '.' && input.includes(dir) && new RegExp(`(^|[\\s/"'])${esc}([\\s"';|&]|$)`).test(input);
}

function headMentions(f, needle) {
  let fd;
  try {
    fd = fs.openSync(f, 'r');
    const buf = Buffer.alloc(65536);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return buf.toString('utf8', 0, n).includes(needle);
  } catch { return false; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

function check(runDir) {
  const run = path.resolve(runDir);
  const since = fs.statSync(run).mtimeMs - WINDOW_MS;
  const byRole = new Map();
  for (const f of subagentFiles(since)) {
    if (!headMentions(f, run)) continue;   // the task is the first line: 64 KB decide, only matches are read whole
    let rs;
    try { rs = rows(f); } catch { continue; }
    const first = rs.find((r) => r.type === 'user');
    const task = first ? textOf((first.message || {}).content) : '';
    if (!task.includes(run)) continue;
    const m = task.match(/findings\.([\w-]+)\.json/);
    if (!m) continue;   // the verifier and others write no findings file
    if (!byRole.has(m[1])) byRole.set(m[1], []);
    byRole.get(m[1]).push(opened(rs));
  }
  const out = [];
  for (const file of fs.readdirSync(run).filter((x) => /^findings\.[\w-]+\.json$/.test(x))) {
    const role = file.match(/^findings\.([\w-]+)\.json$/)[1];
    let data;
    try { data = JSON.parse(fs.readFileSync(path.join(run, file), 'utf8')); } catch (e) { out.push({ role, claimed_not_seen: [], error: `${file}: ${e.message}`.slice(0, 160) }); continue; }
    const claimed = Array.isArray(data.files_read) ? data.files_read.map(String) : [];
    const seen = byRole.get(role) || [];
    if (!seen.length) { out.push({ role, transcripts: 0, claimed: claimed.length, claimed_not_seen: [], error: 'no finder transcript found for this run' }); continue; }
    const notSeen = claimed.filter((p) => !seen.some((s) => s.fromPatches.has(p) || s.inputs.some((i) => traced(i, p))));
    out.push({ role, transcripts: seen.length, claimed: claimed.length, claimed_not_seen: notSeen });
  }
  return out;
}

function main(argv) {
  const i = argv.indexOf('--run');
  const run = i >= 0 ? argv[i + 1] : null;
  if (!run || !fs.existsSync(run)) { process.stderr.write('usage: pg-readcheck.js --run <pg-review run folder> [--json]\n'); return 2; }
  let res;
  try { res = check(run); } catch (e) { process.stderr.write(`pg-readcheck: ${e.message}\n`); return 2; }
  if (argv.includes('--json')) { process.stdout.write(JSON.stringify(res, null, 1) + '\n'); return 0; }
  for (const r of res) {
    process.stdout.write(`${r.role.padEnd(9)} ${r.error ? `? ${r.error}` : `claimed ${r.claimed}, no trace of ${r.claimed_not_seen.length}${r.claimed_not_seen.length ? ': ' + r.claimed_not_seen.slice(0, 8).join(', ') : ''}`}\n`);
  }
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { check, opened, traced, patchFiles };
