#!/usr/bin/env node
// Stop hook: what this session left behind (orphaned processes, working files) — observe, never blocks (ADR-0024).
// Rule owner: pg/dod.md › Sprzatanie po sobie. Limits: pg/known-limits.md › leftovers-observe.
// Counts ONLY what can be tied to this session: orphaned processes (parent = init/systemd) started after the session began
// with cwd inside the session folder or its scratchpad; the session scratchpad; pg-review run folders named in the transcript.
// Signal = `hookSpecificOutput.additionalContext` (the model gets it as feedback) when something new is left; every result
// goes to gates.jsonl with gate `LEFTOVERS` (`would_block` = a reminder was sent, `ran` = clean or already reported). Exit 0 always. CLI: `--report --sid <id> --cwd <dir>
// [--transcript <file>]` prints the list (exit 0 clean, 1 leftovers, 2 tool error or a measurement that failed).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { log, noteInputKeys } = require('./lib/gate-log');
const { cleanSid } = require('./lib/overrides');

const HOME = os.homedir();
const FILES_MIN_MB = 500; // below this, working files alone are not a signal
const REMIND_GAP_MS = 30 * 60 * 1000;
const TAIL_BYTES = 8 * 1024 * 1024;
const MAX_REVIEW_DIRS = 30;
const DU_TIMEOUT_MS = 3000;
const DU_BUDGET_MS = 10000; // all `du` calls together; the hook timeout in settings is 20 s
const CLK_TCK = 100; // USER_HZ on Linux x86/arm64; starttime in /proc/<pid>/stat is counted in these ticks
// Test-only overrides, honoured only inside the temp dir (same rule as PG_GATE_LOG): an environment variable must not point the
// production hook at a fake /proc, another state folder or another binary.
const TMP_PREFIX = path.resolve(os.tmpdir()) + path.sep;
const testPath = (name) => { const v = process.env[name] ? path.resolve(process.env[name]) : ''; return v.startsWith(TMP_PREFIX) ? v : ''; };
const PROC = testPath('PG_LEFTOVERS_PROC') || '/proc';
const CACHE_DIR = testPath('PG_LEFTOVERS_CACHE_DIR') || path.join(HOME, '.cache');
const TMP_ROOT = testPath('PG_LEFTOVERS_TMP_ROOT') || '/tmp';
const STATE_DIR = testPath('PG_LEFTOVERS_STATE_DIR') || path.join(HOME, '.claude', 'logs', 'leftovers-observe');
const DU_BIN = testPath('PG_LEFTOVERS_DU') || 'du';
const REVIEW_DIR_RX = /pg-review-\d{8}(?:-[A-Za-z0-9]+){1,7}/g;
const ORPHAN_PARENTS = new Set(['systemd', 'init']);

function readStdin() {
  try { return JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch (e) { return {}; }
}

const inside = (p, root) => p === root || p.startsWith(root + path.sep);
// A root that is too shallow (/, $HOME) would claim every process on the machine.
const usableRoot = (root) => Boolean(root) && path.isAbsolute(root) && root !== HOME && root.split(path.sep).filter(Boolean).length >= 3;

function scratchpadOf(sid, cwd) {
  const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
  return path.join(TMP_ROOT, `claude-${uid}`, String(cwd || '').replace(/[^a-zA-Z0-9]/g, '-'), sid);
}

// Session start in ms: timestamp of the first transcript line, else file birth time, else 0 (= no time filter).
function sessionStart(transcript) {
  try {
    const fd = fs.openSync(transcript, 'r');
    try {
      const buf = Buffer.alloc(8192);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      const m = /"timestamp"\s*:\s*"([^"]+)"/.exec(buf.toString('utf8', 0, n));
      const t = m ? Date.parse(m[1]) : NaN;
      if (Number.isFinite(t)) return t;
      return fs.fstatSync(fd).birthtimeMs || 0;
    } finally { fs.closeSync(fd); }
  } catch (e) { return 0; }
}

// Command line reduced to what is safe to show and log: program name, plus the script path or `-m module` right after it.
// Everything else is dropped — options and their values, `KEY=value` words and bare positional words may carry secrets.
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } };
function safeCmd(cmdline) {
  const words = String(cmdline || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  const plain = (w) => /^[\w.@/+-]+$/.test(w) && !w.startsWith('-');
  const out = [plain(words[0]) ? path.basename(words[0]) : '?'];
  if (words[1] === '-m' && words[2] && plain(words[2])) out.push('-m', words[2]);
  // Second word only when it is plainly a script: a known script extension, or an absolute path of a file that exists
  // (a random string with slashes — a base64 token — is neither).
  else if (words[1] && plain(words[1]) && (/\.(?:js|mjs|cjs|ts|py|sh|rb|pl)$/.test(words[1]) || (words[1].startsWith('/') && isFile(words[1])))) out.push(words[1]);
  return out.join(' ').slice(0, 80);
}

// /proc/<pid>/stat: "pid (comm) state ppid ... — comm may contain spaces and parentheses, so split at the LAST ')'.
// -> { ppid, startTicks } (field 4 and field 22); zeros when unreadable.
function statOf(pid) {
  try {
    const stat = fs.readFileSync(path.join(PROC, String(pid), 'stat'), 'utf8');
    const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return { ppid: Number(rest[1]) || 0, startTicks: Number(rest[19]) || 0 };
  } catch (e) { return { ppid: 0, startTicks: 0 }; }
}
// Boot time in ms from /proc/stat (`btime <epoch seconds>`), 0 when unreadable.
function bootTimeMs() {
  try {
    const m = /^btime\s+(\d+)/m.exec(fs.readFileSync(path.join(PROC, 'stat'), 'utf8'));
    return m ? Number(m[1]) * 1000 : 0;
  } catch (e) { return 0; }
}
const commOf = (pid) => { try { return fs.readFileSync(path.join(PROC, String(pid), 'comm'), 'utf8').trim(); } catch (e) { return ''; } };

// Orphaned processes of this session: parent is init/systemd, started after the session began, cwd inside a session root.
function orphans(roots, startedAfter) {
  let pids;
  try { pids = fs.readdirSync(PROC).filter((d) => /^\d+$/.test(d)); } catch (e) { return null; } // no /proc = not measured
  const found = [];
  const boot = bootTimeMs();
  for (const pid of pids) {
    const dir = path.join(PROC, pid);
    let cwd;
    try { cwd = fs.readlinkSync(path.join(dir, 'cwd')); } catch (e) { continue; } // gone or not ours
    if (!roots.some((r) => inside(cwd, r))) continue;
    const { ppid, startTicks } = statOf(pid);
    if (ppid !== 1 && !ORPHAN_PARENTS.has(commOf(ppid))) continue;
    // Start = boot time + starttime ticks. The mtime/ctime of /proc/<pid> is the moment the kernel built the inode, not the start.
    // Unknown start (no btime or no field 22) = not claimed: a process older than the session must not be attributed to it.
    if (startedAfter) {
      if (!boot || !startTicks) continue;
      if (boot + (startTicks / CLK_TCK) * 1000 < startedAfter) continue;
    }
    let cmd = '';
    try { cmd = fs.readFileSync(path.join(dir, 'cmdline'), 'utf8').replace(/\0/g, ' ').trim(); } catch (e) { /* zombie has none */ }
    // The kernel command name can be set by the process itself: keep only harmless characters before it reaches the model.
    found.push({ pid: Number(pid), cmd: safeCmd(cmd) || commOf(pid).replace(/[^\w.+-]/g, '_').slice(0, 20), cwd });
  }
  return found.sort((a, b) => a.pid - b.pid);
}

function sizeMb(dir) {
  try {
    const out = execFileSync(DU_BIN, ['-sk', '--', dir], { encoding: 'utf8', timeout: DU_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] });
    return Math.round(Number(out.split('\t')[0]) / 1024);
  } catch (e) { return null; } // timeout or unreadable = not measured, never a guess
}

// pg-review run folders named in the tail of the transcript (older ones come from saved state).
function reviewDirsIn(transcript) {
  try {
    const fd = fs.openSync(transcript, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const len = Math.min(size, TAIL_BYTES);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      // Only the shape pg-review really uses (date, then short parts of letters and digits joined by dashes): the transcript
      // carries outside text, and a looser pattern would let it put arbitrary words into the reminder shown to the model.
      return [...new Set(buf.toString('utf8').match(REVIEW_DIR_RX) || [])];
    } finally { fs.closeSync(fd); }
  } catch (e) { return []; }
}

const stateFile = (sid) => path.join(STATE_DIR, sid + '.json');
function readState(sid) {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(stateFile(sid), 'utf8')); } catch (e) { /* none or bad JSON */ }
  const ok = raw && typeof raw === 'object';
  return {
    reviewDirs: ok && Array.isArray(raw.reviewDirs) ? raw.reviewDirs.filter((d) => typeof d === 'string' && new RegExp('^' + REVIEW_DIR_RX.source + '$').test(d)).slice(0, MAX_REVIEW_DIRS) : [],
    pids: ok && Array.isArray(raw.pids) ? raw.pids.filter(Number.isInteger) : [],
    filesMb: ok && Number.isFinite(raw.filesMb) ? raw.filesMb : 0,
    slowDirs: ok && Array.isArray(raw.slowDirs) ? raw.slowDirs.filter((d) => typeof d === 'string').slice(0, MAX_REVIEW_DIRS + 1) : [],
    remindedAt: ok && Number.isFinite(raw.remindedAt) ? raw.remindedAt : 0,
  };
}
function writeState(sid, st) {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const tmp = stateFile(sid) + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(st), { mode: 0o600 });
  fs.renameSync(tmp, stateFile(sid));
}

// -> { procs: [...]|null, files: [{ path, mb }], filesMb, reviewDirs, unmeasured: [...] }
function scan(input, knownReviewDirs = []) {
  const sid = cleanSid(input.session_id);
  const cwd = input.cwd || '';
  const scratch = scratchpadOf(sid, cwd);
  const roots = [cwd, scratch].filter(usableRoot);
  const unmeasured = [];
  // Unknown session start = no time filter possible = no process is claimed (same rule as an unknown process start).
  const started = sessionStart(input.transcript_path);
  const procs = roots.length && started ? orphans(roots, started) : [];
  if (procs === null) unmeasured.push('procesy (brak /proc)');
  else if (roots.length && !started) unmeasured.push('procesy (nieznany start sesji: brak transkryptu)');
  const reviewDirs = [...new Set([...knownReviewDirs, ...reviewDirsIn(input.transcript_path)])].slice(0, MAX_REVIEW_DIRS);
  const candidates = [scratch, ...reviewDirs.map((d) => path.join(CACHE_DIR, d))];
  const files = [];
  const slowDirs = []; // `du` did not finish in time: size unknown, most likely large — a leftover, not silence
  const deadline = Date.now() + DU_BUDGET_MS;
  for (const dir of candidates) {
    let isDir = false;
    try { isDir = fs.statSync(dir).isDirectory(); } catch (e) { /* not there */ }
    if (!isDir) continue;
    const mb = Date.now() < deadline ? sizeMb(dir) : null; // budget spent = not measured
    if (mb === null) { unmeasured.push(dir); slowDirs.push(dir); } else if (mb > 0) files.push({ path: dir, mb });
  }
  return { procs, files, filesMb: files.reduce((s, f) => s + f.mb, 0), reviewDirs, unmeasured, slowDirs };
}

const hasLeftovers = (r) => (r.procs || []).length > 0 || r.filesMb >= FILES_MIN_MB || (r.slowDirs || []).length > 0;

function summary(r) {
  const gb = (r.filesMb / 1024).toFixed(1);
  const slow = (r.slowDirs || []).length;
  return `zostawione: ${(r.procs || []).length} procesow osieroconych, ${gb} GB w plikach roboczych` + (slow ? `, ${slow} katalogow za duzych do zmierzenia` : '');
}

function message(r) {
  const procs = (r.procs || []).slice(0, 8).map((p) => `pid ${p.pid} ${p.cmd}`).join('; ');
  const files = r.files.slice().sort((a, b) => b.mb - a.mb).slice(0, 5).map((f) => `${f.path} (${f.mb} MB)`).join('; ');
  const slow = (r.slowDirs || []).slice(0, 5).join('; ');
  return `[PG sprzatanie, observe] ${summary(r)}.` + (procs ? ` Procesy: ${procs}.` : '') + (files ? ` Pliki: ${files}.` : '') +
    (slow ? ` Niezmierzone w limicie czasu: ${slow}.` : '') +
    ' To pomiar po katalogu, nie dowod wlasnosci: na koncu zadania posprzataj TYLKO to, co ta sesja sama uruchomila albo utworzyla ' +
    '(pg/dod.md › Sprzatanie po sobie): najpierw lista co i ile; proces konczysz tylko wtedy, gdy komenda, ktora go uruchomila, jest ' +
    'w tej sesji; pliki w katalogu domowym do kosza (`gio trash`), nie `rm`; katalog pg-review dopiero po scaleniu zmiany, ktorej ' +
    'dotyczy. Jeszcze tego uzywasz albo nie masz pewnosci, czyje to = zostaw i wymien w raporcie.';
}

// Short detail for gates.jsonl so a signal can be judged later: pid + command NAME only (arguments may carry secrets), folder names.
function detail(r) {
  const procs = (r.procs || []).slice(0, 5).map((p) => `${p.pid}:${path.basename(p.cmd.split(' ')[0] || '?')}`).join(',');
  const dirs = r.files.slice().sort((a, b) => b.mb - a.mb).slice(0, 3).map((f) => `${path.basename(f.path)}:${f.mb}MB`).join(',');
  const slow = (r.slowDirs || []).slice(0, 3).map((d) => path.basename(d)).join(',');
  return [procs && `procesy=${procs}`, dirs && `pliki=${dirs}`, slow && `niezmierzone=${slow}`].filter(Boolean).join(' ').slice(0, 220);
}

// -> { event, reason, output? }
function decide(input, now = Date.now()) {
  const sid = cleanSid(input.session_id);
  if (input.stop_hook_active) return { event: 'skipped', reason: `stop_hook_active · sid=${sid}` };
  if (!sid) return { event: 'skipped', reason: 'brak session_id' };
  const st = readState(sid);
  const r = scan(input, st.reviewDirs);
  const pids = (r.procs || []).map((p) => p.pid);
  const note = r.unmeasured.length ? ` · niezmierzone: ${r.unmeasured.length}` : '';
  if (!hasLeftovers(r)) {
    // Clean again: the next leftover is a new one, so the reminder gap starts from zero.
    writeState(sid, { reviewDirs: r.reviewDirs, pids: [], filesMb: r.filesMb, slowDirs: [], remindedAt: 0 });
    return { event: 'ran', reason: `czysto: ${summary(r)}${note} · sid=${sid}` };
  }
  // Remind only about something new: a pid not reported before, or working files doubled since the last reminder.
  const newPid = pids.some((p) => !st.pids.includes(p));
  const grown = r.filesMb >= FILES_MIN_MB && r.filesMb >= Math.max(1, st.filesMb) * 2;
  const newSlow = (r.slowDirs || []).some((d) => !st.slowDirs.includes(d));
  const first = !st.remindedAt;
  const remind = (first || newPid || grown || newSlow) && now - st.remindedAt >= REMIND_GAP_MS;
  const next = { reviewDirs: r.reviewDirs, pids: remind ? pids : st.pids, filesMb: remind ? r.filesMb : st.filesMb,
    slowDirs: remind ? (r.slowDirs || []).slice(0, MAX_REVIEW_DIRS + 1) : st.slowDirs, remindedAt: remind ? now : st.remindedAt };
  writeState(sid, next);
  // The reason starts with a stable text and the session id goes last: readers of gates.jsonl group entries by the start of
  // the reason (usage_loop, guard_health). `would_block` = a signal was sent; the same leftovers seen again = `ran`.
  const result = remind
    ? { event: 'would_block', reason: `przypomnienie: ${summary(r)}${note} · ${detail(r)} · sid=${sid}` }
    : { event: 'ran', reason: `juz zgloszone: ${summary(r)}${note} · ${detail(r)} · sid=${sid}` };
  if (remind) result.output = { hookSpecificOutput: { hookEventName: 'Stop', additionalContext: message(r) } };
  return result;
}

function report(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : ''; };
  const input = { session_id: arg('--sid'), cwd: arg('--cwd') || process.cwd(), transcript_path: arg('--transcript') };
  if (!cleanSid(input.session_id)) { process.stderr.write('leftovers-observe: --report wymaga --sid <id sesji>\n'); return 2; }
  const r = scan(input, readState(cleanSid(input.session_id)).reviewDirs);
  process.stdout.write(summary(r) + '\n');
  for (const p of r.procs || []) process.stdout.write(`  proces pid ${p.pid}  ${p.cmd}  (cwd ${p.cwd})\n`);
  for (const f of r.files) process.stdout.write(`  pliki  ${f.mb} MB  ${f.path}\n`);
  for (const u of r.unmeasured) process.stdout.write(`  niezmierzone: ${u}\n`);
  if (hasLeftovers(r)) return 1;
  return r.unmeasured.length ? 2 : 0; // "nothing found" with a failed measurement is not "clean"
}

module.exports = { decide, scan, orphans, safeCmd, scratchpadOf, sessionStart, reviewDirsIn, usableRoot, summary, FILES_MIN_MB, REMIND_GAP_MS };

if (require.main === module) {
  if (process.argv.includes('--report')) {
    let code = 2;
    try { code = report(process.argv.slice(2)); } catch (e) { process.stderr.write('leftovers-observe: ' + String(e && e.message || e) + '\n'); }
    process.exit(code);
  }
  let out = null;
  try {
    const input = readStdin();
    noteInputKeys('leftovers-observe', input);
    const r = decide(input);
    log({ hook: 'leftovers-observe', event: r.event, reason: r.reason, target: input.cwd || process.cwd(), gate: 'LEFTOVERS' });
    out = r.output || null;
  } catch (e) {
    try { log({ hook: 'leftovers-observe', event: 'skipped', reason: 'internal error: ' + String(e && e.message || e).slice(0, 120), target: process.cwd(), gate: 'LEFTOVERS' }); } catch (e2) { /* telemetry must not block */ }
  }
  if (out) process.stdout.write(JSON.stringify(out));
  process.exit(0);
}
