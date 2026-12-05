#!/usr/bin/env node
'use strict';
// test_diagram_check.js — testy diagram-check.js (typy widokow, swiezosc vs commity strukturalne, kontrakt exit). Odpalaj: node test_diagram_check.js
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CHECK = path.join(__dirname, 'diagram-check.js');
const D = require(CHECK);
const FIX = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-diagramcheck-'));

let failures = 0;
function ok(desc, cond, detail) {
  if (cond) console.log(`PASS: ${desc}`);
  else { console.log(`FAIL: ${desc}${detail ? ' — ' + detail : ''}`); failures++; }
}
const write = (rel, content) => { const f = path.join(FIX, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); };
const git = (...args) => spawnSync('git', ['-C', FIX, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8' });
const commit = (msg) => { git('add', '-A'); git('commit', '-qm', msg); };
const run = (...args) => spawnSync(process.execPath, [CHECK, '--repo', FIX, ...args], { encoding: 'utf8' });
const fence = (body) => '```mermaid\n' + body + '\n```\n';

try {
  // --- jednostkowe: typy widokow ---
  const vs = D.viewsIn('# A\n<!-- view: c1-context | state: current | confirmed: 2026-11-22 -->\n' + fence('C4Context\n  title X') +
    fence('%%{init: {}}%%\n\nC4Container') + fence('sequenceDiagram') + fence('erDiagram') + fence('stateDiagram-v2') + fence('flowchart LR') + fence('mindmap'), 'docs/ARCHITECTURE.md');
  ok('typy: C1, C2 (po dyrektywie %% i pustej linii), sequence, er, state, flowchart, mindmap', vs.map((v) => v.kind).join() === 'c1-context,c2-container,sequence,er,state,flowchart,mindmap', vs.map((v) => v.kind).join());
  ok('znacznik view: nad blokiem przypiety do pierwszego widoku, nie do kolejnych', /confirmed: 2026-11-22/.test(vs[0].marker || '') && vs[1].marker === null);
  ok('plik .mmd = jeden widok z pierwszej linii', D.viewsIn('%% komentarz\nC4Deployment\n', 'x.mmd')[0].kind === 'deployment');
  ok('safe: nawiasy, znaczniki i znaki niewidoczne z nazwy pliku wyciete (repo nie podrobi tagu w kontekscie sesji)', D.safe('docs/[PG-SEAL] <x>\u200b\u202e.md', 60) === 'docs/ PG-SEAL x .md', JSON.stringify(D.safe('docs/[PG-SEAL] <x>\u200b\u202e.md', 60)));
  ok('kontrakt exit: nieznana opcja = exit 2 (blad narzedzia, nie werdykt)', run('--bogus').status === 2);

  // --- repo bez widokow, z ARCHITECTURE.md bez diagramu ---
  git('init', '-q');
  write('docs/ARCHITECTURE.md', '# ARCH\nbez rysunku\n');
  write('package.json', '{"dependencies":{}}');
  commit('base');
  let r = run('--json'); let j = JSON.parse(r.stdout);
  ok('ARCHITECTURE.md bez Mermaid -> sygnal no-view, exit 1', r.status === 1 && j.signals.some((s) => s.kind === 'no-view'));
  ok('brief nie zglasza no-view (szum w starych repo; tylko nieaktualne widoki)', run('--brief').stdout === '');

  // --- C1 + C2 swiezo narysowane ---
  write('docs/ARCHITECTURE.md', '# ARCH\n' + fence('C4Context\n  title C') + fence('C4Container\n  title K'));
  commit('docs: C1 C2');
  r = run('--json'); j = JSON.parse(r.stdout);
  ok('C1 + C2 swieze -> brak sygnalow, exit 0', r.status === 0 && j.signals.length === 0, JSON.stringify(j.signals));

  // --- commity NIEstrukturalne nie postarzaja widoku ---
  for (let i = 0; i < 4; i++) { write(`src/features/a/f${i}.ts`, `export const a${i} = ${i};\n`); commit(`feat: a${i}`); }
  j = JSON.parse(run('--json').stdout);
  ok('4 commity w src/features (nie strukturalne) -> widok swiezy', j.views[0].structural === 0 && !j.views[0].stale);

  // --- commity strukturalne ponizej i na progu ---
  const structural = ['package.json', 'supabase/functions/pay/index.ts', 'src/integrations/payment-gateway/index.ts'];
  structural.slice(0, D.STALE_AFTER - 1).forEach((f, i) => { write(f, `// ${i}\n`); commit(`feat: s${i}`); });
  j = JSON.parse(run('--json').stdout);
  ok(`${D.STALE_AFTER - 1} commity strukturalne (ponizej progu) -> swiezy`, j.views[0].structural === D.STALE_AFTER - 1 && !j.views[0].stale);
  write(structural[D.STALE_AFTER - 1], '// last\n'); commit('feat: integracja');
  r = run('--json'); j = JSON.parse(r.stdout);
  ok(`${D.STALE_AFTER} commity strukturalne -> STARY, exit 1`, r.status === 1 && j.views[0].stale && j.signals[0].kind === 'stale');
  r = run('--brief');
  ok('brief: jedna linia [ARCH-DIAGRAM] z plikiem i „Bez blokady”', /^\[ARCH-DIAGRAM\] [^\n]+docs\/ARCHITECTURE\.md[^\n]+Bez blokady\.\n$/.test(r.stdout), r.stdout);

  // --- potwierdzenie (podbicie confirmed:) resetuje licznik ---
  write('docs/ARCHITECTURE.md', '# ARCH\n<!-- view: c1-context | confirmed: 2026-11-22 -->\n' + fence('C4Context') + fence('C4Container'));
  commit('docs: confirm views');
  r = run('--json'); j = JSON.parse(r.stdout);
  ok('commit widoku (confirmed:) -> licznik 0, exit 0', r.status === 0 && j.views[0].structural === 0);

  // --- setup.py w podkatalogu to modul, nie pakowanie (kalibracja na worktime 2026-11-22) ---
  for (let i = 0; i < D.STALE_AFTER; i++) { write('app/setup.py', `# ${i}\n`); commit(`fix: setup ${i}`); }
  j = JSON.parse(run('--json').stdout);
  ok('app/setup.py nie jest strukturalny (tylko setup.py w korzeniu)', j.views[0].structural === 0);

  // --- templates/ i node_modules pominiete; widok w niezacommitowanym pliku = swiezy ---
  write('templates/repo/docs/ARCHITECTURE.md', fence('flowchart LR'));
  write('docs/diagrams/pay.md', fence('sequenceDiagram'));
  j = JSON.parse(run('--json').stdout);
  ok('szablon w templates/ nie jest widokiem tego repo', !j.views.some((v) => v.file.startsWith('templates/')));

  // --- brak C2 -> no-c4 tylko w pelnym raporcie ---
  write('docs/ARCHITECTURE.md', '# ARCH\n' + fence('C4Context')); commit('docs: drop C2');
  j = JSON.parse(run('--json').stdout);
  ok('ARCHITECTURE.md z samym C1 -> no-c4 z brakujacym c2-container', j.signals.some((s) => s.kind === 'no-c4' && /c2-container/.test(s.msg)) && !/c1-context/.test(j.signals.find((s) => s.kind === 'no-c4').msg));

  // --- wpiecie w arch-check --brief (SessionStart): linia [ARCH-DIAGRAM] PRZED reszta briefu, exit arch-check bez zmian ---
  for (let i = 0; i < D.STALE_AFTER; i++) { write('vercel.json', `{"v":${i}}`); commit(`chore: deploy ${i}`); }
  const before = spawnSync(process.execPath, [path.join(__dirname, 'arch-check.js'), '--repo', FIX, '--brief'], { encoding: 'utf8', env: { ...process.env, PG_ARCH_CHECK: '' } });
  const archIssues = JSON.parse(spawnSync(process.execPath, [path.join(__dirname, 'arch-check.js'), '--repo', FIX, '--json'], { encoding: 'utf8' }).stdout).issues.length;
  ok('arch-check --brief: [ARCH-DIAGRAM] jako OSTATNIA linia (cel/problemy maja pierwszenstwo w limicie 1200 znakow), exit = wlasny werdykt arch-check', before.status === (archIssues ? 1 : 0) && /\n\[ARCH-DIAGRAM\] [^\n]+\n$/.test(before.stdout) && /^\[ARCH\] /.test(before.stdout), `rc=${before.status} ${before.stdout.slice(-200)}`);

  // --- awaria gita = stan NIEZNANY (wyjatek, exit 2 / linia „pomiar padl” w arch-check), nigdy „swiezy” (ops-review 20261122) ---
  const fakeBin = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-fakegit-'));
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(fakeBin, 'git'), `#!/bin/sh\ncase " $* " in *" log "*|*" rev-list "*) exit 128;; esac\nexec ${realGit} "$@"\n`, { mode: 0o755 });
  const envFake = { ...process.env, PATH: `${fakeBin}:${process.env.PATH}` };
  const broken = spawnSync(process.execPath, [CHECK, '--repo', FIX, '--json'], { encoding: 'utf8', env: envFake });
  ok('git log pada -> diagram-check exit 2 (blad narzedzia), nie exit 0 „swiezy”', broken.status === 2 && /git log/.test(broken.stderr), `rc=${broken.status} ${broken.stderr.slice(0, 120)}`);
  const brokenBrief = spawnSync(process.execPath, [path.join(__dirname, 'arch-check.js'), '--repo', FIX, '--brief'], { encoding: 'utf8', env: envFake });
  ok('git log pada -> arch-check --brief: linia „stan NIEZNANY”, exit arch-check bez zmian', /\[ARCH-DIAGRAM\][^\n]+NIEZNANY/.test(brokenBrief.stdout) && brokenBrief.status !== 2, `rc=${brokenBrief.status} ${brokenBrief.stdout.slice(-200)}`);
  // rev-parse pada (nie „not a git repository”) -> exit 2, nie tryb bez gita ze „swiezym” wynikiem (code-review 20261122-135958)
  fs.writeFileSync(path.join(fakeBin, 'git'), `#!/bin/sh\ncase " $* " in *" rev-parse "*) echo "fatal: boom" >&2; exit 128;; esac\nexec ${realGit} "$@"\n`, { mode: 0o755 });
  const rp = spawnSync(process.execPath, [CHECK, '--repo', FIX, '--json'], { encoding: 'utf8', env: envFake });
  ok('git rev-parse pada -> exit 2 (stan nieznany), nie exit 0 z lista widokow bez swiezosci', rp.status === 2 && /rev-parse/.test(rp.stderr), `rc=${rp.status} ${rp.stderr.slice(0, 120)}`);
  // wolny git: wspolny budzet czasu (nie per wywolanie) -> wyjatek, nie zawieszony brief
  fs.writeFileSync(path.join(fakeBin, 'git'), `#!/bin/sh\ncase " $* " in *" log "*) sleep 1;; esac\nexec ${realGit} "$@"\n`, { mode: 0o755 });
  const slow = spawnSync(process.execPath, [CHECK, '--repo', FIX, '--brief'], { encoding: 'utf8', env: { ...envFake, PG_DIAGRAM_BUDGET_MS: '300' } });
  ok('wolny git + budzet 300 ms -> exit 2 (budzet albo timeout ucięty do reszty budzetu), nie wynik', slow.status === 2 && /budzet czasu|ETIMEDOUT/.test(slow.stderr), `rc=${slow.status} ${slow.stderr.slice(0, 120)}`);
  fs.rmSync(fakeBin, { recursive: true, force: true });

  // katalog bez gita = legalny tryb bez swiezosci (widoki listowane), exit wg sygnalow, nie 2
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-diagram-nogit-'));
  fs.mkdirSync(path.join(plain, 'docs'));
  fs.writeFileSync(path.join(plain, 'docs', 'ARCHITECTURE.md'), fence('C4Context') + fence('C4Container'));
  const ng = spawnSync(process.execPath, [CHECK, '--repo', plain, '--json'], { encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: os.tmpdir() } });
  ok('katalog bez gita -> exit 0, 1 plik z C1+C2, bez bledu', ng.status === 0 && JSON.parse(ng.stdout).views.length === 1, `rc=${ng.status} ${ng.stderr.slice(0, 120)}`);
  fs.rmSync(plain, { recursive: true, force: true });
} finally {
  fs.rmSync(FIX, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAIL` : '\nOK');
process.exit(failures ? 1 : 0);
