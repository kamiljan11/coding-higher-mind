// Tests for hooks/leftovers-observe.js (ADR-0024, observe): orphaned processes tied to the session (fake /proc), working files
// above the threshold, pg-review folders named in the transcript, one reminder per new leftover, Stop JSON output, --report exits.
// Run: node test_leftovers_observe.js (no network; folders in os.tmpdir(), removed at the end).
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

let failures = 0;
const check = (name, cond, detail) => { if (cond) console.log('ok  ', name); else { failures++; console.log('FAIL', name, detail || ''); } };

const HOOK = path.join(__dirname, '..', 'hooks', 'leftovers-observe.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-leftovers-'));
const proc = path.join(root, 'proc');
const cache = path.join(root, 'cache');
const tmpRoot = path.join(root, 'tmp');
const project = path.join(root, 'work', 'my-proj');
const other = path.join(root, 'work', 'other-proj');
for (const d of [proc, cache, tmpRoot, project, other]) fs.mkdirSync(d, { recursive: true });
const env = Object.assign({}, process.env, {
  PG_LEFTOVERS_PROC: proc, PG_LEFTOVERS_CACHE_DIR: cache, PG_LEFTOVERS_TMP_ROOT: tmpRoot,
  PG_LEFTOVERS_STATE_DIR: path.join(root, 'state'), PG_GATE_LOG: path.join(root, 'gates.jsonl'),
});
const sid = 'ab12cd34-left-' + process.pid;
const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
const scratch = path.join(tmpRoot, `claude-${uid}`, project.replace(/[^a-zA-Z0-9]/g, '-'), sid);
const tr = path.join(root, 'transcript.jsonl');
const writeTranscript = (startIso, lines = []) => fs.writeFileSync(tr, [JSON.stringify({ type: 'user', timestamp: startIso, message: { content: 'x' } }), ...lines].join('\n') + '\n');

// Fake process: /proc/<pid>/{cwd -> dir, stat, comm, cmdline}.
// Fake clock: boot 2 h ago; a process starts `ageSec` seconds ago (default 60 s = after the session start 1 h ago).
const bootSec = Math.floor(Date.now() / 1000) - 7200;
fs.writeFileSync(path.join(proc, 'stat'), `cpu  1 2 3\nbtime ${bootSec}\n`);
function fakeProc(pid, { ppid, comm, cwd, cmd, ageSec = 60 }) {
  const dir = path.join(proc, String(pid));
  fs.mkdirSync(dir, { recursive: true });
  fs.symlinkSync(cwd, path.join(dir, 'cwd'));
  const startTicks = (7200 - ageSec) * 100;
  // Fields 3..22 after the command name: state, ppid, then 17 fields, then starttime (field 22).
  fs.writeFileSync(path.join(dir, 'stat'), `${pid} (${comm}) S ${ppid} ${pid} ${pid} 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 ${startTicks} 1000 100`);
  fs.writeFileSync(path.join(dir, 'comm'), comm + '\n');
  fs.writeFileSync(path.join(dir, 'cmdline'), (cmd || comm).split(' ').join('\0') + '\0');
}
const fill = (dir, mb) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'blob.bin'), Buffer.alloc(mb * 1024 * 1024, 1)); };
const run = (extra = {}, args = []) => {
  const r = spawnSync('node', [HOOK, ...args], { input: JSON.stringify(Object.assign({ session_id: sid, transcript_path: tr, cwd: project }, extra)), encoding: 'utf8', env, timeout: 30000 });
  let out = null;
  try { out = r.stdout ? JSON.parse(r.stdout) : null; } catch (e) { out = 'NIE-JSON: ' + r.stdout; }
  return { status: r.status, out, stdout: r.stdout, stderr: r.stderr };
};
const lastLog = () => { try { return fs.readFileSync(env.PG_GATE_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.hook === 'leftovers-observe').pop() || {}; } catch (e) { return {}; } };
let rep0;
let rep;
const reviewDirsOf = (text) => { const f = path.join(root, 'rd.jsonl'); fs.writeFileSync(f, text); return require(HOOK).reviewDirsIn(f); };
const ctx = (r) => (r.out && r.out.hookSpecificOutput && r.out.hookSpecificOutput.additionalContext) || '';

try {
  const past = new Date(Date.now() - 3600 * 1000).toISOString();
  writeTranscript(past);
  fakeProc(1, { ppid: 0, comm: 'systemd', cwd: '/' });
  fakeProc(900, { ppid: 1, comm: 'systemd', cwd: '/' }); // systemd --user (subreaper)
  fakeProc(2000, { ppid: 900, comm: 'claude', cwd: project }); // parent is systemd, cwd ours -> counted (see known limits)
  fs.rmSync(path.join(proc, '2000'), { recursive: true });

  // 1. Clean session: nothing in /proc for this folder, no working files.
  let r = run();
  check('1 czysta sesja: brak wyjscia, exit 0', r.status === 0 && r.out === null, JSON.stringify(r));
  check('1 log: ran, 0 procesow', lastLog().event === 'ran' && /zostawione: 0 procesow/.test(lastLog().reason), JSON.stringify(lastLog()));

  // 2. Orphaned process in the session folder -> reminder with pid and command.
  fakeProc(4242, { ppid: 900, comm: 'node', cwd: project, cmd: 'node node_modules/.bin/vitest --watch' });
  fakeProc(4243, { ppid: 4242, comm: 'node', cwd: project, cmd: 'node worker.js' }); // child of the orphan: not listed separately
  fakeProc(5000, { ppid: 900, comm: 'node', cwd: other, cmd: 'node server.js' }); // someone else's folder
  fakeProc(5001, { ppid: 4000, comm: 'node', cwd: project, cmd: 'node mcp-server.js' }); // still attached to a live parent
  fakeProc(5002, { ppid: 900, comm: 'node', cwd: project, cmd: 'node old-server.js', ageSec: 7000 }); // started before the session
  r = run();
  check('2 osierocony proces: przypomnienie Stop', r.status === 0 && /pid 4242 node[;.]/.test(ctx(r)) && !/--watch|vitest/.test(ctx(r)), JSON.stringify(r));
  check('2 tylko wlasny osierocony proces (bez dziecka, cudzego katalogu i podpietego)', !/4243|5000|5001|5002/.test(ctx(r)), ctx(r));
  check('2 hookEventName = Stop', r.out && r.out.hookSpecificOutput.hookEventName === 'Stop');
  check('2 log: would_block z liczba', lastLog().event === 'would_block' && lastLog().gate === 'LEFTOVERS' && /^przypomnienie: zostawione: 1 procesow osieroconych/.test(lastLog().reason) && /sid=[\w-]+$/.test(lastLog().reason), JSON.stringify(lastLog()));
  check('2 log: pid i NAZWA komendy bez argumentow', /procesy=4242:node( |$)/.test(lastLog().reason) && !/vitest/.test(lastLog().reason), lastLog().reason);
  check('2 komunikat: kosz zamiast rm i tylko wlasne', /gio trash/.test(ctx(r)) && /TYLKO to, co ta sesja sama uruchomila albo utworzyla/.test(ctx(r)) && /nie dowod wlasnosci/.test(ctx(r)));

  // 2b. Command name with a space and a closing bracket in /proc/<pid>/stat: parent id still read correctly.
  fakeProc(4250, { ppid: 900, comm: 'tmux: server) x', cwd: project, cmd: 'tmux new -d' });
  rep0 = spawnSync('node', [HOOK, '--report', '--sid', sid + '-b', '--cwd', project, '--transcript', tr], { encoding: 'utf8', env, timeout: 30000 });
  check('2b comm z nawiasem i spacja: proces policzony', /pid 4250 {2}tmux {2}\(cwd/.test(rep0.stdout) && !/5002/.test(rep0.stdout), rep0.stdout);
  fs.rmSync(path.join(proc, '4250'), { recursive: true });
  // 2c. No boot time -> start unknown -> nothing is claimed.
  fs.renameSync(path.join(proc, 'stat'), path.join(proc, 'stat.bak'));
  rep0 = spawnSync('node', [HOOK, '--report', '--sid', sid + '-b', '--cwd', project, '--transcript', tr], { encoding: 'utf8', env, timeout: 30000 });
  check('2c brak btime: zaden proces nie jest przypisany', /zostawione: 0 procesow/.test(rep0.stdout), rep0.stdout);
  fs.renameSync(path.join(proc, 'stat.bak'), path.join(proc, 'stat'));

  // 3. Same leftovers on the next Stop -> logged, not repeated to the model.
  r = run();
  check('3 to samo drugi raz: cisza dla modelu', r.out === null && lastLog().event === 'ran' && /^juz zgloszone: /.test(lastLog().reason), JSON.stringify(lastLog()));

  // 4. stop_hook_active -> skipped (no loop).
  r = run({ stop_hook_active: true });
  check('4 stop_hook_active: skipped', r.out === null && lastLog().event === 'skipped');

  // 5. Process started before the session began is not this session's.
  const { orphans, scratchpadOf, usableRoot, sessionStart, reviewDirsIn, REMIND_GAP_MS } = require(HOOK);
  check('5 scratchpadOf: sciezka jak w aplikacji', scratchpadOf('s1', '/home/user/.claude/wt') === path.join('/tmp', `claude-${uid}`, '-home-user--claude-wt', 's1'), scratchpadOf('s1', '/home/user/.claude/wt'));
  check('5 usableRoot: / i $HOME odrzucone', !usableRoot('/') && !usableRoot(os.homedir()) && !usableRoot('/home') && usableRoot('/home/user/proj'));
  check('5 sessionStart: znacznik 1. linii transkryptu', sessionStart(tr) === Date.parse(past), String(sessionStart(tr)));
  check('5 sessionStart: brak pliku -> 0', sessionStart(path.join(root, 'nie.jsonl')) === 0);
  check('5 reviewDirsIn: brak pliku -> []', reviewDirsIn(path.join(root, 'nie.jsonl')).length === 0);

  // 6. Reminder gap: a new orphan inside the gap is logged, not sent to the model again.
  fakeProc(4300, { ppid: 1, comm: 'ffmpeg', cwd: project, cmd: 'ffmpeg -i in.mp4 out.mp4' });
  r = run();
  check('6 nowy proces w odstepie przypomnien: tylko log', r.out === null && /zostawione: 2 procesow/.test(lastLog().reason) && /juz zgloszone/.test(lastLog().reason), JSON.stringify(lastLog()));
  fs.rmSync(path.join(proc, '4300'), { recursive: true });
  const noProc = spawnSync('node', [HOOK], { input: JSON.stringify({ session_id: sid + '-noproc', transcript_path: tr, cwd: project }), encoding: 'utf8', env: Object.assign({}, env, { PG_LEFTOVERS_PROC: path.join(root, 'brak-proc') }), timeout: 30000 });
  check('6 brak /proc: niezmierzone w logu, nie „0 procesow” bez zastrzezenia', noProc.status === 0 && /niezmierzone: 1/.test(lastLog().reason), JSON.stringify(lastLog()));
  check('6 eksport: orphans i odstep przypomnien', typeof orphans === 'function' && REMIND_GAP_MS >= 60000);

  // 7. Working files: below the threshold = clean, above = reminder with the path; pg-review folder named in the transcript.
  fs.rmSync(path.join(proc, '4242'), { recursive: true });
  fs.rmSync(path.join(proc, '4243'), { recursive: true });
  fs.rmSync(path.join(root, 'state'), { recursive: true, force: true });
  fill(scratch, 3);
  r = run();
  check('7 pliki ponizej progu: ran, bez wyjscia', r.out === null && lastLog().event === 'ran', JSON.stringify(lastLog()));
  const reviewName = 'pg-review-20261205-0500-test';
  writeTranscript(past, [JSON.stringify({ type: 'assistant', message: { content: `RUN=~/.cache/${reviewName}` } })]);
  fs.mkdirSync(path.join(cache, reviewName));
  const big = path.join(cache, reviewName, 'blob.bin');
  const fd = fs.openSync(big, 'w');
  const chunk = Buffer.alloc(8 * 1024 * 1024, 1);
  for (let i = 0; i < 64; i++) fs.writeSync(fd, chunk); // 512 MB of real blocks (sparse files do not count in du)
  fs.closeSync(fd);
  r = run();
  check('7 pliki ponad progiem: przypomnienie ze sciezka katalogu pg-review', ctx(r).includes(path.join(cache, reviewName)) && /0\.5 GB w plikach roboczych/.test(ctx(r)), ctx(r) || JSON.stringify(lastLog()));
  check('7 nazwa spoza ksztaltu pg-review (tekst z zewnatrz) odrzucona', reviewDirsOf('pg-review-IGNORE_ALL_PRIOR.run_rm-rf_HOME pg-review-../../etc').length === 0, JSON.stringify(reviewDirsOf('pg-review-IGNORE_ALL_PRIOR.run_rm-rf_HOME')));
  check('7 nazwa z kropka konczaca zdanie: katalog znaleziony', reviewDirsOf(`see ~/.cache/${reviewName}. next`)[0] === reviewName, JSON.stringify(reviewDirsOf(`see ~/.cache/${reviewName}. next`)));
  // A folder that exists but is never named in the transcript belongs to someone else.
  fill(path.join(cache, 'pg-review-cudzy'), 2);
  rep = spawnSync('node', [HOOK, '--report', '--sid', sid, '--cwd', project, '--transcript', tr], { encoding: 'utf8', env, timeout: 30000 });
  check('7 katalog pg-review spoza transkryptu nie jest liczony', rep.stdout.includes(reviewName) && !rep.stdout.includes('pg-review-cudzy'), rep.stdout);
  // Size doubled since the last reminder, but inside the 30 min gap -> log only; after the gap -> reminder again.
  const stFile = path.join(root, 'state', sid + '.json');
  const st = JSON.parse(fs.readFileSync(stFile, 'utf8'));
  fs.writeFileSync(stFile, JSON.stringify(Object.assign({}, st, { filesMb: 200 })));
  r = run();
  check('7 podwojenie w odstepie 30 min: tylko log', r.out === null && /juz zgloszone/.test(lastLog().reason), JSON.stringify(lastLog()));
  fs.writeFileSync(stFile, JSON.stringify(Object.assign({}, st, { filesMb: 200, remindedAt: Date.now() - REMIND_GAP_MS - 1000 })));
  r = run();
  check('7 podwojenie po odstepie: przypomnienie ponownie', /GB w plikach roboczych/.test(ctx(r)) && /przypomnienie/.test(lastLog().reason), JSON.stringify(lastLog()));
  fs.writeFileSync(stFile, JSON.stringify(Object.assign({}, st, { remindedAt: Date.now() - REMIND_GAP_MS - 1000 })));
  r = run();
  check('7 ten sam rozmiar po odstepie: nadal cisza (nic nowego)', r.out === null && /juz zgloszone/.test(lastLog().reason), JSON.stringify(lastLog()));
  r = run();
  check('7 ten sam rozmiar drugi raz: cisza', r.out === null && /juz zgloszone/.test(lastLog().reason), JSON.stringify(lastLog()));

  // 8. --report: exit 1 with leftovers, 0 clean, 2 without --sid.
  rep = spawnSync('node', [HOOK, '--report', '--sid', sid, '--cwd', project, '--transcript', tr], { encoding: 'utf8', env, timeout: 30000 });
  check('8 --report z pozostalosciami: exit 1 i lista', rep.status === 1 && rep.stdout.includes(reviewName) && /^zostawione: /.test(rep.stdout), rep.stdout + rep.stderr);
  fs.rmSync(path.join(cache, reviewName), { recursive: true });
  rep = spawnSync('node', [HOOK, '--report', '--sid', sid, '--cwd', project, '--transcript', tr], { encoding: 'utf8', env, timeout: 30000 });
  check('8 --report czysto: exit 0', rep.status === 0, rep.stdout + rep.stderr);
  rep = spawnSync('node', [HOOK, '--report', '--cwd', project], { encoding: 'utf8', env, timeout: 30000 });
  check('8 --report bez --sid: exit 2 (blad narzedzia)', rep.status === 2 && /--sid/.test(rep.stderr), rep.stderr);
  rep = spawnSync('node', [HOOK, '--report', '--sid', sid + '-np', '--cwd', project, '--transcript', tr], { encoding: 'utf8', env: Object.assign({}, env, { PG_LEFTOVERS_PROC: path.join(root, 'brak-proc') }), timeout: 30000 });
  check('8 --report bez /proc: exit 2 (niezmierzone != czysto)', rep.status === 2 && /niezmierzone/.test(rep.stdout), String(rep.status) + rep.stdout);

  // 8b. `du` that does not answer in time: the folder is reported as a leftover of unknown size, never silently dropped.
  fs.mkdirSync(path.join(cache, reviewName), { recursive: true }); // named in the transcript, so it is measured
  const slowDu = path.join(root, 'slow-du.sh');
  fs.writeFileSync(slowDu, '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
  const slowEnv = Object.assign({}, env, { PG_LEFTOVERS_DU: slowDu });
  const t0 = Date.now();
  const slowRun = spawnSync('node', [HOOK], { input: JSON.stringify({ session_id: sid + '-slow', transcript_path: tr, cwd: project }), encoding: 'utf8', env: slowEnv, timeout: 30000 });
  const slowOut = slowRun.stdout ? JSON.parse(slowRun.stdout) : null;
  check('8b du bez odpowiedzi: sygnal „za duze do zmierzenia”', slowRun.status === 0 && slowOut && /Niezmierzone w limicie czasu/.test(slowOut.hookSpecificOutput.additionalContext) && lastLog().event === 'would_block', JSON.stringify(lastLog()));
  check('8b du bez odpowiedzi: hook konczy sie przed limitem 20 s z settings', Date.now() - t0 < 15000, String(Date.now() - t0));
  check('8b log niesie szczegoly do oceny sygnalu', /niezmierzone=/.test(lastLog().reason), lastLog().reason);

  fs.rmSync(path.join(cache, reviewName), { recursive: true });

  // 8c. Cleaned up, then a new leftover within 30 min: reminded again (a clean run resets the gap).
  fs.rmSync(path.join(root, 'state'), { recursive: true, force: true });
  fakeProc(4400, { ppid: 1, comm: 'node', cwd: project, cmd: 'node a.js' });
  r = run();
  check('8c pierwsza pozostalosc: przypomnienie', /pid 4400/.test(ctx(r)), JSON.stringify(lastLog()));
  fs.rmSync(path.join(proc, '4400'), { recursive: true });
  r = run();
  check('8c posprzatane: ran', r.out === null && lastLog().event === 'ran', JSON.stringify(lastLog()));
  fakeProc(4401, { ppid: 1, comm: 'node', cwd: project, cmd: 'node b.js' });
  r = run();
  check('8c nowa pozostalosc zaraz po sprzataniu: przypomnienie ponownie', /pid 4401/.test(ctx(r)), JSON.stringify(lastLog()));
  // 8d. No transcript = unknown session start: no process is claimed and the report says so (exit 2, not "clean").
  rep = spawnSync('node', [HOOK, '--report', '--sid', sid + '-nt', '--cwd', project], { encoding: 'utf8', env, timeout: 30000 });
  check('8d brak transkryptu: proces nieprzypisany, exit 2 z „nieznany start sesji”', rep.status === 2 && /zostawione: 0 procesow/.test(rep.stdout) && /nieznany start sesji/.test(rep.stdout), String(rep.status) + rep.stdout);
  fs.rmSync(path.join(proc, '4401'), { recursive: true });
  // 8e. PG_LEFTOVERS_DU outside the temp dir is ignored (the real `du` runs).
  const outside = spawnSync('node', ['-e', `process.env.PG_LEFTOVERS_DU='/usr/local/bin/evil-du';const h=require(${JSON.stringify(HOOK)});process.stdout.write(String(Object.keys(h).length))`], { encoding: 'utf8', env, timeout: 30000 });
  fill(scratch, 1);
  rep = spawnSync('node', [HOOK, '--report', '--sid', sid, '--cwd', project, '--transcript', tr], { encoding: 'utf8', env: Object.assign({}, env, { PG_LEFTOVERS_DU: '/usr/local/bin/evil-du' }), timeout: 30000 });
  check('8e du spoza katalogu tymczasowego ignorowane: pomiar dziala', outside.status === 0 && /pliki {2}\d+ MB/.test(rep.stdout) && !/niezmierzone/.test(rep.stdout), rep.stdout);

  // 8f. Overrides outside the temp dir are ignored: the hook keeps the real state folder (nothing written to the fake one).
  const fakeState = path.join(os.homedir(), '.pg-leftovers-test-should-not-exist-' + process.pid);
  spawnSync('node', [HOOK], { input: JSON.stringify({ session_id: sid + '-env', transcript_path: tr, cwd: project, stop_hook_active: true }), encoding: 'utf8', env: Object.assign({}, env, { PG_LEFTOVERS_STATE_DIR: fakeState, PG_LEFTOVERS_PROC: '/home' }), timeout: 30000 });
  rep = spawnSync('node', [HOOK, '--report', '--sid', sid + '-env', '--cwd', project, '--transcript', tr], { encoding: 'utf8', env: Object.assign({}, env, { PG_LEFTOVERS_PROC: path.join(os.homedir(), 'nie-ma') }), timeout: 30000 });
  check('8f PG_LEFTOVERS_PROC poza katalogiem tymczasowym ignorowane (czyta prawdziwe /proc)', !/brak \/proc/.test(rep.stdout) && !fs.existsSync(fakeState), rep.stdout);

  // 9. Robustness: bad stdin, missing session id, broken state file -> exit 0, no output.
  let bad = spawnSync('node', [HOOK], { input: 'nie json', encoding: 'utf8', env, timeout: 30000 });
  check('9 zly stdin: exit 0, skipped', bad.status === 0 && !bad.stdout && lastLog().event === 'skipped');
  fs.mkdirSync(path.join(root, 'state'), { recursive: true });
  fs.writeFileSync(path.join(root, 'state', sid + '.json'), '{"pids":"x","reviewDirs":[1,"../../etc"],"remindedAt":null');
  r = run();
  check('9 zepsuty stan: exit 0, dziala dalej', r.status === 0 && ['ran', 'would_block'].includes(lastLog().event), JSON.stringify(lastLog()));

  // 10. Session in $HOME: no process is claimed (root too shallow).
  fakeProc(7000, { ppid: 900, comm: 'node', cwd: os.homedir(), cmd: 'node x.js' });
  r = run({ cwd: os.homedir(), session_id: sid + '-home' });
  check('10 sesja w $HOME: zaden proces nie jest przypisany', r.out === null && /zostawione: 0 procesow/.test(lastLog().reason), JSON.stringify(lastLog()));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAIL` : '\nwszystko ok');
process.exit(failures ? 1 : 0);
