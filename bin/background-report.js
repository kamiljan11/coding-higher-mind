#!/usr/bin/env node
// What keeps running in the background on this machine and what it costs (RAM / CPU / GPU) — observe, changes nothing (ADR-0024).
// Rule owner: pg/dod.md › Sprzatanie po sobie. Lists (1) container stacks (compose projects) up longer than --hours, with RAM and
// CPU summed per stack and the folder they were started from; (2) user processes up longer than --hours that run from a folder
// or binary inside $HOME (project servers, model servers — not desktop apps, not children of a live Claude session) and hold at least --min-mb of RAM or --min-cpu % CPU;
// (3) GPU memory per process when `nvidia-smi` exists. It does not know which project is paused: the reader decides.
// Usage: node background-report.js [--hours 6] [--min-mb 200] [--min-cpu 5] [--json]
// Exit: 0 nothing above the thresholds, 1 something listed, 2 tool error (a failed measurement is printed as "niezmierzone").
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { safeCmd } = require('../hooks/leftovers-observe.js');

const HOME = os.homedir();
const CMD_TIMEOUT_MS = 20000;
const UNITS = { b: 1 / (1024 * 1024), kb: 1 / 1024, kib: 1 / 1024, mb: 1, mib: 1, gb: 1024, gib: 1024 };

function run(bin, args) {
  return execFileSync(bin, args, { encoding: 'utf8', timeout: CMD_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] });
}

// "123.4MiB / 30.2GiB" -> 123 (MB used); unparsable -> null.
function memMb(text) {
  const m = /^\s*([\d.]+)\s*([a-zA-Z]+)/.exec(String(text || ''));
  const unit = m && UNITS[m[2].toLowerCase()];
  return m && unit ? Math.round(Number(m[1]) * unit) : null;
}

// `docker ps` lines "id\tname\tproject\tworking_dir\tcreated" + `docker stats` lines "id\tmem\tcpu" -> stacks older than minHours.
function containerStacks(psText, statsText, minHours, now = Date.now()) {
  const stats = new Map();
  for (const line of String(statsText || '').split('\n').filter(Boolean)) {
    const [id, mem, cpu] = line.split('\t');
    stats.set(id, { mb: memMb(mem), cpu: Number(String(cpu || '').replace('%', '')) });
  }
  const stacks = new Map();
  for (const line of String(psText || '').split('\n').filter(Boolean)) {
    const [id, name, project, dir, created] = line.split('\t');
    const started = Date.parse(String(created || '').replace(/ ([+-]\d{4}) .*$/, ' $1')); // "2026-12-04 12:01:02 +0000 UTC"
    const key = project || name;
    const s = stacks.get(key) || { stack: key, compose: Boolean(project), dir: dir || '', containers: 0, mb: 0, cpu: 0, unmeasured: 0, oldest: now, undated: false };
    const st = stats.get(id);
    s.containers += 1;
    if (st && st.mb !== null) s.mb += st.mb; else s.unmeasured += 1;
    if (st && Number.isFinite(st.cpu)) s.cpu += st.cpu;
    if (Number.isFinite(started)) s.oldest = Math.min(s.oldest, started); else s.undated = true;
    stacks.set(key, s);
  }
  return [...stacks.values()]
    // Threshold on the exact age (rounding first let a 23.5 h stack pass `--hours 24`); a stack whose start could not be read
    // stays on the list with an unknown age — dropping it would make the machine look cleaner than measured.
    .filter((s) => s.undated || now - s.oldest >= minHours * 3600000)
    .map((s) => Object.assign(s, { hours: s.undated ? null : Math.round((now - s.oldest) / 3600000), cpu: Math.round(s.cpu * 10) / 10 }))
    .sort((a, b) => b.mb - a.mb);
}

// Folders inside $HOME that hold desktop apps or the agent itself, not project work.
const APP_DIRS = ['.local/share/Steam', '.config/Claude', 'snap', '.steam', '.var/app'].map((d) => path.join(HOME, d) + path.sep);
const SESSION_NAMES = new Set(['claude', 'claude-desktop']); // a live Claude session above the process = it has an owner

// `ps -eo pid,ppid,etimes,rss,pcpu,comm` lines + cwd/exe lookup -> long-running project processes without a session above them.
function projectProcesses(psText, lookup, opts) {
  const out = [];
  const rows = [];
  const parents = new Map(); // pid -> { ppid, name }
  for (const line of String(psText || '').split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    parents.set(Number(m[1]), { ppid: Number(m[2]), name: m[6] });
    rows.push(m);
  }
  const ownedBySession = (pid) => {
    for (let p = parents.get(pid), hops = 0; p && hops < 64; p = parents.get(p.ppid), hops++) if (SESSION_NAMES.has(p.name)) return true;
    return false;
  };
  for (const m of rows) {
    const [pid, secs, rssKb, cpu] = [Number(m[1]), Number(m[3]), Number(m[4]), Number(m[5])];
    const mb = Math.round(rssKb / 1024);
    if (secs < opts.hours * 3600 || (mb < opts.minMb && cpu < opts.minCpu)) continue;
    const { cwd, exe, cmd } = lookup(pid);
    // Desktop apps and system services live outside $HOME; a process whose cwd is exactly $HOME says nothing about a project.
    const inHome = (p) => Boolean(p) && p.startsWith(HOME + path.sep);
    if (!inHome(cwd) && !inHome(exe)) continue;
    if (APP_DIRS.some((d) => (exe || '').startsWith(d) || (cwd || '').startsWith(d))) continue;
    if (ownedBySession(pid)) continue;
    out.push({ pid, hours: Math.round(secs / 3600), mb, cpu, name: m[6], cmd: safeCmd(cmd) || m[6], where: inHome(cwd) ? cwd : exe });
  }
  return out.sort((a, b) => b.mb - a.mb);
}

function procLookup(pid) {
  const read = (f) => { try { return fs.readlinkSync(`/proc/${pid}/${f}`); } catch (e) { return ''; } };
  let cmd = '';
  try { cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ').trim(); } catch (e) { /* gone */ }
  return { cwd: read('cwd'), exe: read('exe'), cmd };
}

// `nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv,noheader,nounits` -> [{ pid, name, mb }]
function gpuApps(text) {
  return String(text || '').split('\n').map((l) => l.split(',').map((x) => x.trim())).filter((p) => p.length >= 3 && /^\d+$/.test(p[0]))
    .map((p) => ({ pid: Number(p[0]), name: p[1], mb: Number(p[2]) || 0 }));
}

function collect(opts) {
  const unmeasured = [];
  let stacks = [];
  try {
    const ps = run('docker', ['ps', '--no-trunc', '--format', '{{.ID}}\t{{.Names}}\t{{.Label "com.docker.compose.project"}}\t{{.Label "com.docker.compose.project.working_dir"}}\t{{.CreatedAt}}']);
    let stats = '';
    try { stats = run('docker', ['stats', '--no-stream', '--no-trunc', '--format', '{{.ID}}\t{{.MemUsage}}\t{{.CPUPerc}}']); } catch (e) { unmeasured.push('RAM/CPU kontenerow (docker stats)'); }
    stacks = containerStacks(ps, stats, opts.hours);
  } catch (e) { unmeasured.push('kontenery (docker ps)'); }
  let procs = [];
  try { procs = projectProcesses(run('ps', ['-eo', 'pid,ppid,etimes,rss,pcpu,comm', '--no-headers']), procLookup, opts); } catch (e) { unmeasured.push('procesy (ps)'); }
  let gpu = null; // null = no tool to measure with
  try { gpu = gpuApps(run('nvidia-smi', ['--query-compute-apps=pid,process_name,used_memory', '--format=csv,noheader,nounits'])); } catch (e) { /* no nvidia-smi */ }
  return { stacks, procs, gpu, unmeasured };
}

function render(r, opts) {
  const lines = [];
  const mb = r.stacks.reduce((s, x) => s + x.mb, 0) + r.procs.reduce((s, x) => s + x.mb, 0);
  const partial = r.unmeasured.length ? 'NIEPELNY POMIAR — ' : ''; // a failed measurement must not read as a clean machine
  lines.push(`${partial}w tle dluzej niz ${opts.hours} h: ${r.stacks.length} stosow kontenerow, ${r.procs.length} procesow projektowych, razem ~${(mb / 1024).toFixed(1)} GB RAM`);
  for (const s of r.stacks) lines.push(`  kontenery  ${s.stack}  ${s.containers} szt.  ${s.hours === null ? 'wiek nieznany' : s.hours + ' h'}  ${s.mb} MB  CPU ${s.cpu} %  ${s.dir || (s.compose ? '(katalog nieznany)' : '(bez compose)')}${s.unmeasured ? `  (niezmierzone: ${s.unmeasured})` : ''}`);
  for (const p of r.procs) lines.push(`  proces  pid ${p.pid}  ${p.hours} h  ${p.mb} MB  CPU ${p.cpu} %  ${p.cmd}  (${p.where})`);
  if (r.gpu === null) lines.push('  GPU: niezmierzone (brak nvidia-smi)');
  else for (const g of r.gpu) lines.push(`  GPU  pid ${g.pid}  ${g.mb} MB  ${g.name}`);
  for (const u of r.unmeasured) lines.push(`  niezmierzone: ${u}`);
  lines.push('  To lista, nie werdykt: czesc pozycji to uslugi stale (sekrety, automatyzacje, bazy). Nic nie zatrzymuj bez zgody uzytkownika.');
  return lines.join('\n') + '\n';
}

function parseArgs(argv) {
  const num = (name, def) => { const i = argv.indexOf(name); const v = i >= 0 ? Number(argv[i + 1]) : def; return Number.isFinite(v) && v >= 0 ? v : NaN; };
  return { hours: num('--hours', 6), minMb: num('--min-mb', 200), minCpu: num('--min-cpu', 5), json: argv.includes('--json') };
}

module.exports = { memMb, containerStacks, projectProcesses, gpuApps, render, parseArgs };

if (require.main === module) {
  let code = 2;
  try {
    const opts = parseArgs(process.argv.slice(2));
    if ([opts.hours, opts.minMb, opts.minCpu].some(Number.isNaN)) throw new Error('--hours / --min-mb / --min-cpu wymagaja liczby >= 0');
    const r = collect(opts);
    process.stdout.write(opts.json ? JSON.stringify(r) + '\n' : render(r, opts));
    const found = r.stacks.length + r.procs.length + (r.gpu || []).length > 0;
    code = found ? 1 : (r.unmeasured.length ? 2 : 0);
  } catch (e) { process.stderr.write('background-report: ' + String(e && e.message || e) + '\n'); }
  process.exit(code);
}
