#!/usr/bin/env node
'use strict';
// diagram-check — widoki architektury (Mermaid) w repo: typ, swiezosc vs zmiany strukturalne, brak C1/C2. Observe, 0 tokenow.
//
// Co liczy (skill diagrams › Katalog): kazdy blok ```mermaid w docs/**/*.md, ARCHITECTURE.md i *.mmd. Dla pliku z widokiem:
// ile commitow STRUKTURALNYCH (zaleznosci, konfiguracja deployu, edge functions, adaptery integracji, docker) weszlo po
// ostatniej zmianie tego pliku. To przyblizenie dryfu C1/C2 (nowy kontener/integracja), nie dowod: commit moze nic nie zmieniac
// w strukturze. Prog STALE_AFTER = ile takich commitow bez potwierdzenia widoku daje sygnal.
// Potwierdzenie bez zmiany rysunku = podbicie `confirmed:` w znaczniku <!-- view: ... --> (commit pliku resetuje licznik).
//
// Uzycie: diagram-check.js --repo <dir> [--json|--brief]
// Exit: 0 = brak sygnalow, 1 = sa sygnaly (observe: nikt nie blokuje na tym exit), 2 = blad narzedzia (ADR-0008).
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const STALE_AFTER = 3; // kalibracja 2026-11-22 na flocie (raport sesji): 3 commity strukturalne bez dotkniecia widoku
const STRUCTURAL = [
  ':(glob)**/package.json', ':(glob)**/vercel.json', ':(glob)**/netlify.toml', ':(glob)**/wrangler.toml',
  ':(glob)**/Dockerfile', ':(glob)**/docker-compose*.y*ml', ':(glob)**/compose*.y*ml', ':(glob)supabase/config.toml',
  ':(glob)supabase/functions/**', ':(glob)**/src/integrations/**', ':(glob).github/workflows/*deploy*',
  ':(glob)**/pyproject.toml', ':(glob)**/requirements*.txt', ':(glob)setup.py', ':(glob)install*.sh', ':(glob)**/go.mod', ':(glob)**/Cargo.toml',
  ':(glob)**/*.service', ':(glob)**/*.timer',
];
const VIEW_FILE_RX = /^(?:(?:.+\/)?docs\/.+\.(?:md|mdx|mmd)|(?:.+\/)?ARCHITECTURE\.md|.+\.mmd)$/;
const SKIP_RX = /(^|\/)(node_modules|dist|build|\.next|vendor|templates?)\//;
const MAX_BYTES = 1024 * 1024;
// Typ widoku = pierwsze slowo bloku (Mermaid). Klucz -> kod z katalogu skilla diagrams.
const KINDS = [
  [/^C4Context\b/, 'c1-context'], [/^C4Container\b/, 'c2-container'], [/^C4Component\b/, 'c3-component'],
  [/^C4Dynamic\b/, 'dynamic'], [/^C4Deployment\b/, 'deployment'], [/^architecture(?:-beta)?\b/, 'deployment'],
  [/^sequenceDiagram\b/, 'sequence'], [/^erDiagram\b/, 'er'], [/^stateDiagram(?:-v2)?\b/, 'state'],
  [/^(?:flowchart|graph)\b/, 'flowchart'], [/^journey\b/, 'journey'], [/^classDiagram\b/, 'class'], [/^mindmap\b/, 'mindmap'],
];

// Nazwy plikow i znaczniki to dane z repo: w briefie trafiaja do kontekstu sesji (SessionStart), wiec tylko bezpieczne znaki
// i jawny podpis „dane z repo” (ta sama zasada co repoText w arch-check.js; repo nie podrobi tagu [PG-...]).
const safe = (s, n) => { const c = String(s).normalize('NFKC').replace(/[^\p{L}\p{N} ._\/:|-]/gu, ' ').replace(/\s+/g, ' ').trim(); return c.length > n ? c.slice(0, n - 1) + '…' : c; };

// Wspolny budzet czasu CALEGO pomiaru (nie per wywolanie): session-context daje arch-check 4000 ms, a cel architektury
// musi przetrwac wolnego gita. Brief: 1500 ms lacznie; pelny raport: 20 s. Po przekroczeniu = wyjatek (stan NIEZNANY).
const BUDGET_MS = { brief: 1500, full: 20000 };
let deadline = Infinity;

function git(root, args) {
  const left = deadline - Date.now();
  if (left <= 0) throw new Error('budzet czasu pomiaru wyczerpany');
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: Math.min(1500, left), windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  return { ok: r.status === 0, out: r.stdout || '', errText: r.stderr || '', err: r.error ? r.error.code : `exit ${r.status}` };
}

// „To nie repo git” (legalny tryb bez gita) vs awaria gita (timeout, brak binarki, zepsuty config) = wyjatek, nie „swiezy”.
function isGitRepo(root) {
  const r = git(root, ['rev-parse', '--is-inside-work-tree']);
  if (r.ok) return r.out.trim() === 'true';
  if (r.err === 'exit 128' && /not a git repository/i.test(r.errText)) return false;
  throw new Error(`git rev-parse: ${r.err}`);
}

function kindOf(firstLine) {
  for (const [rx, k] of KINDS) if (rx.test(firstLine)) return k;
  return 'other';
}

// Bloki mermaid z pliku: typ, linia, znacznik <!-- view: ... --> z linii nad blokiem (do 3 linii wyzej).
function viewsIn(text, rel) {
  if (rel.endsWith('.mmd')) {
    const first = text.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('%%') && l !== '---') || '';
    return [{ kind: kindOf(first), line: 1, marker: null }];
  }
  const lines = text.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*```mermaid\s*$/.test(lines[i])) continue;
    let j = i + 1;
    while (j < lines.length && (!lines[j].trim() || /^\s*(%%|---|title:|config:)/.test(lines[j]))) j++;
    let marker = null;
    for (let k = i - 1; k >= Math.max(0, i - 3); k--) {
      const m = /<!--\s*view:\s*([^>]*?)-->/.exec(lines[k]);
      if (m) { marker = m[1]; break; }
    }
    out.push({ kind: kindOf((lines[j] || '').trim()), line: i + 1, marker: marker ? marker.replace(/\s+/g, ' ').trim().slice(0, 160) : null });
  }
  return out;
}

function listFiles(root, isGit) {
  if (isGit) {
    const r = git(root, ['ls-files', '-z']);
    if (!r.ok) throw new Error(`git ls-files: ${r.err}`);
    return r.out.split('\0').filter(Boolean);
  }
  const acc = [];
  const walk = (rel, depth) => {
    if (depth > 6) return;
    let ents = [];
    try { ents = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory() && !e.name.startsWith('.')) walk(r, depth + 1);
      else if (e.isFile()) acc.push(r);
    }
  };
  walk('', 0);
  return acc;
}

function readSafe(root, rel) {
  const f = path.join(root, rel);
  try {
    const st = fs.lstatSync(f);
    if (!st.isFile() || st.size > MAX_BYTES) return null; // symlink/FIFO/duzy plik = pomijamy, nie zawieszamy briefu
    return fs.readFileSync(f, 'utf8');
  } catch { return null; }
}

function freshness(root, rel) {
  // Blad/timeout gita = wyjatek (stan NIEZNANY, w briefie jawna linia), nigdy „swiezy” (ops-review 20261122).
  const lg = git(root, ['log', '-1', '--format=%H %cs', '--', rel]);
  if (!lg.ok) throw new Error(`git log ${safe(rel, 60)}: ${lg.err}`);
  const last = lg.out.trim();
  if (!last) return { date: null, structural: 0, sample: [] }; // nowy, niezacommitowany widok = swiezy
  const [sha, date] = last.split(' ');
  const rl = git(root, ['rev-list', '--count', `${sha}..HEAD`, '--', ...STRUCTURAL]);
  if (!rl.ok) throw new Error(`git rev-list: ${rl.err}`);
  const n = Number(rl.out.trim()) || 0;
  const log = n ? git(root, ['log', '-3', '--format=%h %cs %s', `${sha}..HEAD`, '--', ...STRUCTURAL]).out.trim() : '';
  return { date, structural: n, sample: log ? log.split('\n').map((c) => c.slice(0, 90)) : [] };
}

function scan(root) {
  const isGit = isGitRepo(root);
  const files = listFiles(root, isGit).filter((f) => VIEW_FILE_RX.test(f) && !SKIP_RX.test(f));
  const views = [];
  for (const rel of files) {
    const text = readSafe(root, rel);
    if (text === null) continue;
    const vs = viewsIn(text, rel);
    if (!vs.length) continue;
    const fr = isGit ? freshness(root, rel) : { date: null, structural: 0, sample: [] };
    views.push({ file: rel, views: vs, ...fr, stale: fr.structural >= STALE_AFTER });
  }
  const arch = views.find((v) => /^(docs\/)?ARCHITECTURE\.md$/.test(v.file));
  const kinds = new Set(views.flatMap((v) => v.views.map((x) => x.kind)));
  const missing = ['c1-context', 'c2-container'].filter((k) => !kinds.has(k));
  const hasArch = files.some((f) => /^(docs\/)?ARCHITECTURE\.md$/.test(f));
  return { isGit, views, missing: hasArch ? missing : [], hasArch, archHasDiagram: Boolean(arch) };
}

function signalsOf(res) {
  const s = res.views.filter((v) => v.stale).map((v) => ({ kind: 'stale', file: v.file, msg: `${v.file}: ${v.structural} commit(ow) strukturalnych po ostatniej zmianie widoku (${v.date})` }));
  if (res.hasArch && !res.archHasDiagram) s.push({ kind: 'no-view', file: 'ARCHITECTURE.md', msg: 'ARCHITECTURE.md bez zadnego widoku Mermaid' });
  else if (res.missing.length) s.push({ kind: 'no-c4', file: 'ARCHITECTURE.md', msg: `brak widoku ${res.missing.join(' i ')} (minimum C1 + C2, skill diagrams › Katalog)` });
  return s;
}

function parseArgs(argv) {
  const o = { repo: process.cwd(), mode: 'text' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') o.repo = argv[++i];
    else if (a === '--json') o.mode = 'json';
    else if (a === '--brief') o.mode = 'brief';
    else throw new Error(`nieznana opcja: ${a}`);
  }
  if (!o.repo) throw new Error('--repo bez sciezki');
  return o;
}

function run(argv, write = (t) => process.stdout.write(t)) {
  const o = parseArgs(argv);
  const envBudget = Number(process.env.PG_DIAGRAM_BUDGET_MS); // tylko testy: wymuszenie malego budzetu
  deadline = Date.now() + (envBudget > 0 ? envBudget : (o.mode === 'brief' ? BUDGET_MS.brief : BUDGET_MS.full));
  const asked = path.resolve(o.repo);
  const top = git(asked, ['rev-parse', '--show-toplevel']).out.trim();
  const root = top ? path.resolve(top) : asked;
  const res = scan(root);
  const sig = signalsOf(res);
  const name = path.basename(root);
  if (o.mode === 'json') write(JSON.stringify({ repo: root, stale_after: STALE_AFTER, views: res.views, missing: res.missing, signals: sig }, null, 2) + '\n');
  else if (o.mode === 'brief') {
    // Tylko nieaktualne widoki: brak C1/C2 w starym repo nie wchodzi do kontekstu kazdej sesji (szum; ZAKRES: stare repo na prosbe).
    const stale = sig.filter((x) => x.kind === 'stale');
    if (stale.length) write(`[ARCH-DIAGRAM] ${safe(name, 40)}: ${stale.length} widok(i) do potwierdzenia (pliki z repo: ${stale.slice(0, 2).map((x) => safe(x.file, 60)).join(', ')}; >= ${STALE_AFTER} commity strukturalne po rysunku) — przy zmianie struktury w tej sesji zaktualizuj widok albo podbij confirmed:. Szczegoly: node ~/.claude/bin/diagram-check.js --repo . Bez blokady.\n`);
  } else {
    if (!res.views.length) write(`diagram-check ${name}: brak widokow Mermaid w docs/ i ARCHITECTURE.md.\n`);
    for (const v of res.views) {
      write(`${v.stale ? 'STARY ' : 'ok    '} ${v.file} — ${v.views.map((x) => `${x.kind}@${x.line}${x.marker ? ' [' + safe(x.marker, 120) + ']' : ''}`).join(', ')}` +
        `${v.date ? ` · zmieniony ${v.date}, po nim ${v.structural} commit(ow) strukturalnych` : ' · niezacommitowany'}\n`);
      if (v.stale) v.sample.forEach((c) => write(`         ${c}\n`));
    }
    sig.filter((x) => x.kind !== 'stale').forEach((x) => write(`[${x.kind}] ${x.msg}\n`));
    if (sig.length) write(`Propozycja: zaktualizuj widok wg skill diagrams (katalog + kontrakt widoku) albo, gdy rysunek jest dalej prawdziwy, podbij confirmed: w <!-- view: ... -->. Observe — bez blokady.\n`);
  }
  return sig.length ? 1 : 0;
}

if (require.main === module) {
  try { process.exit(run(process.argv.slice(2))); } catch (e) { process.stderr.write(`diagram-check: ${e.message}\n`); process.exit(2); }
}

module.exports = { run, safe, isGitRepo, BUDGET_MS, scan, viewsIn, kindOf, signalsOf, STALE_AFTER, STRUCTURAL };
