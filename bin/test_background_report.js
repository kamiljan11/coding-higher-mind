// Tests for bin/background-report.js (ADR-0024, observe): container stacks grouped per compose project with RAM/CPU and age,
// long-running project processes (not desktop apps, not children of a live session), GPU rows, thresholds, argument errors.
// Run: node test_background_report.js (pure functions on canned `docker` / `ps` / `nvidia-smi` output; no docker needed).
'use strict';
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { memMb, containerStacks, projectProcesses, gpuApps, render, parseArgs } = require('./background-report.js');

let failures = 0;
const check = (name, cond, detail) => { if (cond) console.log('ok  ', name); else { failures++; console.log('FAIL', name, detail || ''); } };
const HOME = os.homedir();
const now = Date.parse('2026-12-05T04:30:00Z');

check('memMb: MiB, GiB, kB, smiec', memMb('123.4MiB / 30GiB') === 123 && memMb('1.5GiB / 30GiB') === 1536 && memMb('512kB / 1GiB') === 1 && memMb('--') === null);

const ps = [
  'a1\tshop-db\tshop-orders\t\t2026-12-04 12:00:00 +0000 UTC',
  'a2\tshop-kong\tshop-orders\t\t2026-12-04 12:30:00 +0000 UTC',
  'b1\tinfisical\tinfisical-standby\t/home/user/infisical\t2026-10-02 08:00:00 +0000 UTC',
  'c1\tfresh\tjust-started\t/home/user/x\t2026-12-05 04:00:00 +0000 UTC',
  'd1\tloose-container\t\t\t2026-12-01 00:00:00 +0000 UTC',
].join('\n');
const stats = ['a1\t200MiB / 30GiB\t0.50%', 'a2\t50MiB / 30GiB\t1.25%', 'b1\t0.9GiB / 30GiB\t0.80%', 'c1\t10MiB / 30GiB\t0.00%'].join('\n');
const stacks = containerStacks(ps, stats, 6, now);
const orders = stacks.find((s) => s.stack === 'shop-orders');
check('stosy: grupowanie po projekcie compose, suma RAM i CPU, wiek najstarszego', orders && orders.containers === 2 && orders.mb === 250 && orders.cpu === 1.8 && orders.hours === 17, JSON.stringify(orders));
check('stosy: mlodszy niz prog pominiety', !stacks.some((s) => s.stack === 'just-started'));
check('stosy: kontener bez compose pod wlasna nazwa, brak statystyk = niezmierzone', stacks.some((s) => s.stack === 'loose-container' && !s.compose && s.unmeasured === 1));
check('stosy: sortowanie po RAM malejaco', stacks[0].stack === 'infisical-standby', stacks.map((s) => s.stack).join(','));
check('stosy: puste wejscie -> []', containerStacks('', '', 6, now).length === 0);
check('stosy: 23,5 h nie przechodzi progu 24 h (prog na dokladnym wieku)', containerStacks('x\tweb\tp\t/d\t2026-12-04 05:00:00 +0000 UTC', '', 24, now).length === 0 && containerStacks('x\tweb\tp\t/d\t2026-12-04 04:30:00 +0000 UTC', '', 24, now).length === 1);
const undated = containerStacks('x\tweb\tp\t/d\tgarbage', 'x\t1GiB / 2GiB\t1%', 6, now);
check('stosy: nieczytelna data -> zostaje na liscie z wiekiem nieznanym', undated.length === 1 && undated[0].hours === null && /wiek nieznany/.test(render({ stacks: undated, procs: [], gpu: [], unmeasured: [] }, { hours: 6 })), JSON.stringify(undated));

const psProc = [
  '   1      0 900000   12000  0.0 systemd',
  ' 100      1 900000  700000  4.4 python',          // project server, 250 h, 683 MB
  ' 200      1 900000  900000  1.0 brave',           // desktop app outside $HOME
  ' 300      1 900000  400000  0.0 steamwebhelper',  // app folder inside $HOME
  ' 400      1 900000  500000  0.5 claude',          // a live session
  ' 401    400 900000  260000  0.0 node',            // child of the session (MCP server)
  ' 500      1   3000  800000  0.0 node',            // too young
  ' 600      1 900000   50000  0.1 node',            // below RAM and CPU thresholds
  ' 700      1 900000   50000 45.0 ffmpeg',          // small RAM, burns CPU
  ' 800      1 900000  300000  0.0 bash',            // cwd is exactly $HOME
  'garbage line',
].join('\n');
const where = {
  100: { cwd: path.join(HOME, 'laptop-setup', 'voice'), exe: '/usr/bin/python3', cmd: '.venv/bin/python -m voice.server --token=SECRET1 --port 8765' },
  200: { cwd: '/', exe: '/snap/brave/1/brave', cmd: 'brave' },
  300: { cwd: path.join(HOME, '.local/share/Steam/steamrt64'), exe: path.join(HOME, '.local/share/Steam/steamrt64/steamwebhelper'), cmd: './steamwebhelper' },
  400: { cwd: path.join(HOME, 'src', 'proj'), exe: path.join(HOME, '.config/Claude/claude-code/claude'), cmd: 'claude' },
  401: { cwd: path.join(HOME, 'src', 'proj'), exe: path.join(HOME, '.nvm/bin/node'), cmd: 'node mcp.js' },
  500: { cwd: path.join(HOME, 'src', 'proj'), exe: '/usr/bin/node', cmd: 'node young.js' },
  600: { cwd: path.join(HOME, 'src', 'proj'), exe: '/usr/bin/node', cmd: 'node small.js' },
  700: { cwd: path.join(HOME, 'Videos', 'render'), exe: '/usr/bin/ffmpeg', cmd: 'env API_KEY=SECRET2 ffmpeg -i in.mp4 out.mp4' },
  800: { cwd: HOME, exe: '/usr/bin/bash', cmd: 'bash' },
};
const procs = projectProcesses(psProc, (pid) => where[pid] || { cwd: '', exe: '', cmd: '' }, { hours: 6, minMb: 200, minCpu: 5 });
check('procesy: serwer projektu i proces palacy CPU, nic wiecej', procs.map((p) => p.pid).join(',') === '100,700', procs.map((p) => p.pid).join(','));
check('procesy: wiek, RAM, katalog', procs[0].hours === 250 && procs[0].mb === 684 && procs[0].where === where[100].cwd, JSON.stringify(procs[0]));
check('procesy: komenda = program + modul, bez opcji i KEY=wartosc', procs[0].cmd === 'python -m voice.server' && procs[1].cmd === 'env' && !/SECRET/.test(JSON.stringify(procs)), JSON.stringify(procs.map((p) => p.cmd)));
const { safeCmd } = require('../hooks/leftovers-observe.js');
const cases = [
  ['python server.py --token=SECRET', 'python server.py'], ['env API_KEY=SECRET node s.js', 'env'], ['mysql -pSECRET db', 'mysql'],
  ['curl -H Authorization:SECRET https://x', 'curl'], ['node /home/user/app/dist/main.mjs --key SECRET', 'node /home/user/app/dist/main.mjs'], ['ssh deploy@10.0.0.5', 'ssh'], ['curl api.example.com', 'curl'],
  ['redis-cli hunter2.txt', 'redis-cli'], ['node ./server.js', 'node ./server.js'], ['mytool Ab3dE/fG7hIjK/LmN0pQrS+tUv', 'mytool'],
  ['mytool /Ab3dE/fG7hIjK/LmN0pQrS', 'mytool'], ['node /usr/bin/env --x', 'node /usr/bin/env'], ['helper XyZsecretvalue12.abc12', 'helper'], ['node node_modules/.bin/vitest --watch', 'node'],
  ['n8n start', 'n8n'], ['psql postgres://u:SECRET@h/db', 'psql'], ['/usr/bin/python3 -m bsm_bot.dashboard', 'python3 -m bsm_bot.dashboard'], ['', ''],
];
for (const [input, want] of cases) check(`safeCmd: ${JSON.stringify(input)} -> ${JSON.stringify(want)}`, safeCmd(input) === want, safeCmd(input));

const gpu = gpuApps('1234, python, 2048\n5678, ffmpeg, 512\nNo running processes found\n');
check('gpu: wiersze csv, smiec pominiety', gpu.length === 2 && gpu[0].pid === 1234 && gpu[0].mb === 2048);

const text = render({ stacks, procs, gpu: null, unmeasured: ['RAM/CPU kontenerow (docker stats)'] }, { hours: 6 });
check('render: nieudany pomiar widac juz w naglowku', /^NIEPELNY POMIAR — w tle dluzej niz 6 h: 3 stosow kontenerow, 2 procesow projektowych, razem ~/.test(text), text.split('\n')[0]);
check('render: pelny pomiar bez ostrzezenia, stopka „lista, nie werdykt”', /^w tle dluzej niz 6 h/.test(render({ stacks, procs, gpu: [], unmeasured: [] }, { hours: 6 })) && /Nic nie zatrzymuj bez zgody uzytkownika/.test(text));
check('render: stos compose bez katalogu != „bez compose”', /shop-orders .*\(katalog nieznany\)/.test(text) && /loose-container .*\(bez compose\)/.test(text));
check('render: brak narzedzia GPU i nieudany pomiar nazwane wprost', /GPU: niezmierzone \(brak nvidia-smi\)/.test(text) && /niezmierzone: RAM\/CPU kontenerow/.test(text));

check('parseArgs: domyslne i wlasne progi', parseArgs([]).hours === 6 && parseArgs(['--hours', '12', '--min-mb', '50']).minMb === 50 && parseArgs(['--json']).json === true);
check('parseArgs: zla liczba -> NaN', Number.isNaN(parseArgs(['--hours', 'x']).hours) && Number.isNaN(parseArgs(['--min-cpu', '-1']).minCpu));
const bad = spawnSync('node', [path.join(__dirname, 'background-report.js'), '--hours', 'x'], { encoding: 'utf8', timeout: 30000 });
check('CLI: zly argument -> exit 2 z komunikatem', bad.status === 2 && /wymagaja liczby/.test(bad.stderr), String(bad.status) + bad.stderr);

console.log(failures ? `\n${failures} FAIL` : '\nwszystko ok');
process.exit(failures ? 1 : 0);
