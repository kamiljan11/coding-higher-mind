// Testy narzedzi PG v3 (2026-09-05): risk-tier (router), pg-aggregate (k-of-n, odrzucanie bez dowodu, verdicts),
// repo-readiness R8 (.env.example: puste wartosci LF/CRLF = czyste, realny sekret w tej samej linii = wyciek).
// Uruchom: node test_pg_tools.js  (0 sieci, 0 modeli; fixture'y w %TEMP%, kasowane przez fs.rmSync)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = os.homedir();
const { classify, modelFor } = require(path.join(HOME, '.claude', 'hooks', 'lib', 'risk-tier.js'));
const { aggregate } = require(path.join(HOME, '.claude', 'bin', 'pg-aggregate.js'));

let failures = 0;
const check = (name, cond, detail) => { if (cond) console.log('ok  ', name); else { failures++; console.log('FAIL', name, detail || ''); } };

// ---------- risk-tier ----------
const root = 'C:/repo';
const t0 = classify([root + '/README.md', root + '/src/styles.css'], 5, root);
check('tier: docs+css => T0, brak recenzentow', t0.tier === 'T0' && t0.reviewers.length === 0, JSON.stringify(t0));
const t1 = classify([root + '/src/components/Badge.tsx'], 20, root);
check('tier: komponent => T1 + code-reviewer + ux', t1.tier === 'T1' && t1.reviewers.includes('code-reviewer') && t1.reviewers.includes('ux-reviewer'), JSON.stringify(t1));
const t2 = classify([root + '/src/lib/price.ts'], 40, root);
check('tier: lib => T2 + ops', t2.tier === 'T2' && t2.reviewers.includes('ops-reviewer'), JSON.stringify(t2));
const t2lines = classify([root + '/src/components/Big.tsx'], 200, root);
check('tier: >150 linii => T2', t2lines.tier === 'T2', JSON.stringify(t2lines));
const t3 = classify([root + '/supabase/migrations/001.sql'], 10, root);
check('tier: migracja => T3 + security + data', t3.tier === 'T3' && t3.reviewers.includes('security-reviewer') && t3.reviewers.includes('data-reviewer'), JSON.stringify(t3));
check('tier: T3 security = opus, code = sonnet', modelFor('security-reviewer', 'T3') === 'opus' && modelFor('code-reviewer', 'T3') === 'sonnet');
const t3pay = classify([root + '/src/features/billing/charge.ts'], 10, root);
check('tier: billing => T3', t3pay.tier === 'T3', JSON.stringify(t3pay));
// .env: szablon bez wartosci (basename konczy sie na .example/.sample/.template/.dist, takze .env.local.example) = NIE T3;
// prawdziwy plik sekretow = T3; nieznana kolejnosc sufiksow (.env.example.local) = strona bezpieczna (T3).
const envTier = (name) => classify([root + '/' + name], 3, root).tier;
for (const name of ['.env.example', '.env.sample', '.env.template', '.env.dist', '.env.local.example', 'apps/web/.env.example']) {
  check(`tier: ${name} to szablon, NIE T3`, envTier(name) !== 'T3', envTier(name));
}
for (const name of ['.env', '.env.local', '.env.production', '.env.development.local', '.env.find-part.local', '.env.example.local', 'example/.env']) {
  check(`tier: ${name} => T3`, envTier(name) === 'T3', envTier(name));
}
check('tier: .env.local.example ze sciezka Windows, NIE T3', classify(['C:\\repo\\.env.local.example'], 3, 'C:\\repo').tier !== 'T3');
check('tier: .env.production ze sciezka Windows => T3', classify(['C:\\repo\\.env.production'], 3, 'C:\\repo').tier === 'T3');
// tier_floor z CLAUDE.md
const floorRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-floor-'));
fs.writeFileSync(path.join(floorRepo, 'CLAUDE.md'), '# x\n- `pg.tier_floor: T2`\n');
const tf = classify([path.join(floorRepo, 'src/components/A.tsx')], 5, floorRepo);
check('tier_floor: CLAUDE.md T2 podnosi komponent do T2', tf.tier === 'T2', JSON.stringify(tf));
// OBSERVE floor_only_docs (client-app #78): docs-only pod podloga -> flaga + would_reviewers, recenzenci BEZ zmian
fs.writeFileSync(path.join(floorRepo, 'CLAUDE.md'), '# x\n- `pg.tier_floor: T3`\n');
const fd = classify([path.join(floorRepo, 'docs/designs/plan.md'), path.join(floorRepo, 'docs/SCOPE.md')], 0, floorRepo);
check('floor_only_docs: docs pod T3 floor -> flaga, tier i recenzenci bez zmian', fd.tier === 'T3' && fd.floor_only_docs === true && fd.reviewers.includes('data-reviewer') && fd.would_reviewers.join() === 'product-reviewer,security-reviewer', JSON.stringify(fd));
const fm = classify([path.join(floorRepo, 'docs/plan.md'), path.join(floorRepo, 'src/a.ts')], 5, floorRepo);
check('floor_only_docs: bliski negatyw docs + kod -> brak flagi', !('floor_only_docs' in fm), JSON.stringify(fm));
const fl = classify([path.join(floorRepo, 'docs/plan.md')], 400, floorRepo);
check('floor_only_docs: duzy plan (400 linii) tez z flaga', fl.floor_only_docs === true, JSON.stringify(fl));
fs.writeFileSync(path.join(floorRepo, 'CLAUDE.md'), '# x\n- `pg.tier_floor: T1`\n');
const f1 = classify([path.join(floorRepo, 'docs/plan.md')], 0, floorRepo);
check('floor_only_docs: podloga T1 -> brak flagi (tylko T2+)', !('floor_only_docs' in f1), JSON.stringify(f1));
const fn = classify([path.join(floorRepo, 'docs/plan.md')], 0, null);
check('floor_only_docs: brak podlogi -> brak flagi', !('floor_only_docs' in fn), JSON.stringify(fn));
fs.rmSync(floorRepo, { recursive: true, force: true });

// ---------- pg-aggregate ----------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-agg-'));
const finding = (over) => Object.assign({ file: 'src/a.ts', line_range: [10, 12], rule_id: 'SILENT-CATCH', severity: 'major', claim: 'catch polyka', evidence: 'rg -> 11: catch (e) {}', repro_cmd: 'rg -n "catch" src/a.ts', confidence: 0.8 }, over);
fs.writeFileSync(path.join(dir, 'findings.code.json'), JSON.stringify({ role: 'code', findings: [
  finding(),                                                     // zgodne z security (dedupe +-3)
  finding({ file: 'src/b.ts', rule_id: 'GOD-FUNCTION', line_range: [1, 90], severity: 'minor' }), // samotne -> note
  finding({ file: 'src/c.ts', rule_id: 'NO-EVIDENCE', evidence: '' }),                            // bez dowodu -> odrzucone
  finding({ file: 'src/d.ts', rule_id: 'BAD-SEV', severity: 'critical' }),                        // zla severity -> odrzucone
], questions: ['q1'] }));
fs.writeFileSync(path.join(dir, 'findings.security.json'), JSON.stringify({ role: 'security', findings: [
  finding({ line_range: [12, 14], severity: 'blocker' }),        // ten sam SILENT-CATCH, wyzsza severity
  finding({ file: 'src/e.ts', rule_id: 'TOCTOU', severity: 'blocker' }), // samotny blocker -> needs_verification
] }));
const r1 = aggregate(dir, null);
const silent = r1.findings.find((g) => g.rule_id === 'SILENT-CATCH');
check('aggregate: dedupe code+security => agreement 2', silent && silent.agreement === 2, JSON.stringify(silent && silent.roles));
check('aggregate: severity = MAX (blocker)', silent && silent.severity === 'blocker');
check('aggregate: agreement 2 + blocker => decision blocker', silent && silent.decision === 'blocker');
check('aggregate: samotny minor => note', r1.findings.find((g) => g.rule_id === 'GOD-FUNCTION').decision === 'note');
check('aggregate: bez evidence => odrzucone', r1.rejected.some((x) => x.why.includes('evidence')));
check('aggregate: zla severity => odrzucone', r1.rejected.some((x) => x.why.includes('critical')));
check('aggregate: samotny blocker => needs_verification', r1.needs_verification.includes('security-2'));
check('aggregate: pytania zebrane z rola', r1.questions[0] === '[code] q1');
check('aggregate: werdykt REQUEST CHANGES', r1.verdict === 'REQUEST CHANGES');
// verdicts: weryfikator obala TOCTOU, potwierdza nic nowego
fs.writeFileSync(path.join(dir, 'verdicts.json'), JSON.stringify({ role: 'verifier', verdicts: [
  { finding_id: 'security-2', verdict: 'not_reproduced', severity_after: 'minor', reason: 'jest FOR UPDATE' },
  { finding_id: 'code-2', verdict: 'reproduced', severity_after: 'minor', reason: '91 linii' },
] }));
const r2 = aggregate(dir, path.join(dir, 'verdicts.json'));
check('verdicts: not_reproduced => dropped', r2.findings.find((g) => g.rule_id === 'TOCTOU').decision === 'dropped');
check('verdicts: reproduced samotny minor => note confirmed (regula 10, VERIFIER-EXISTENCE-AS-AGREEMENT)', r2.findings.find((g) => g.rule_id === 'GOD-FUNCTION').decision === 'note' && r2.findings.find((g) => g.rule_id === 'GOD-FUNCTION').confirmed === true);
check('verdicts: weryfikator nie podnosi severity', r2.findings.find((g) => g.rule_id === 'GOD-FUNCTION').severity === 'minor');
// Fail-closed (landscape #1, ZMIANA SPECYFIKACJI 2026-09-26): do tej daty pusty katalog dawal APPROVE — to byla luka
// (recenzent, ktory nic nie zapisal, „zatwierdzal"). Teraz brak danych do werdyktu = INCOMPLETE, nigdy APPROVE.
const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-agg-empty-'));
const r3 = aggregate(empty, null);
check('aggregate: brak plikow findings => INCOMPLETE (nie APPROVE)', r3.verdict === 'INCOMPLETE' && r3.incomplete.length > 0);
fs.writeFileSync(path.join(empty, 'findings.security.json'), 'not json');
check('aggregate: nieparsowalny plik => INCOMPLETE', aggregate(empty, null).verdict === 'INCOMPLETE');
const clean = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-agg-clean-'));
for (const role of ['code', 'ops']) fs.writeFileSync(path.join(clean, `findings.${role}.json`), JSON.stringify({ role, findings: [] }));
check('aggregate: komplet rol T2, 0 findings => APPROVE', aggregate(clean, null, { requiredRoles: ['code', 'ops'] }).verdict === 'APPROVE');
const { requiredRolesFromArgs } = require(path.join(HOME, '.claude', 'bin', 'pg-aggregate.js'));
const rolesT3 = requiredRolesFromArgs(['--tier', 'T3']);
check('aggregate: --tier T3 => role code,security,data,ops (nazwy agentow -> nazwy plikow)', ['code', 'security', 'data', 'ops'].every((r) => rolesT3.includes(r)), rolesT3.join(','));
check('aggregate: brak roli wymaganej dla T3 => INCOMPLETE', aggregate(clean, null, { requiredRoles: rolesT3 }).verdict === 'INCOMPLETE');
fs.writeFileSync(path.join(clean, 'findings.ops.json'), JSON.stringify({ role: 'security', findings: [] }));
check('aggregate: rola z NAZWY pliku, nie z pola role (plik ops udajacy security nie zalicza security)', aggregate(clean, null, { requiredRoles: ['security'] }).verdict === 'INCOMPLETE');
check('aggregate: --final + samotny blocker bez werdyktu => INCOMPLETE', aggregate(dir, null, { final: true }).verdict === 'INCOMPLETE');
fs.writeFileSync(path.join(dir, 'verdicts-bad.json'), JSON.stringify({ verdicts: [{ finding_id: 'ghost-9', verdict: 'reproduced' }, { finding_id: 'security-2', verdict: 'not_reproduced' }, { finding_id: 'security-2', verdict: 'reproduced' }] }));
const r4 = aggregate(dir, path.join(dir, 'verdicts-bad.json'));
check('verdicts: nieznane i zduplikowane finding_id => INCOMPLETE', r4.verdict === 'INCOMPLETE' && r4.incomplete.some((x) => /ghost-9/.test(x)) && r4.incomplete.some((x) => /zduplikowany/.test(x)));
fs.rmSync(dir, { recursive: true, force: true });
fs.rmSync(empty, { recursive: true, force: true });
fs.rmSync(clean, { recursive: true, force: true });


// ---------- repo-readiness R8 (.env.example) ----------
// Regresja 2026-09-05: stary regex `/=\s*[A-Za-z0-9_-]{16,}/` przechodzil przez koniec linii i bral NAZWE nastepnej
// zmiennej za wyciek (calculator-app: "=\nSUPABASE_PUBLISHABLE_KEY" -> R8 2/5 na czystym szablonie; to samo z CRLF).
// Scorer to CLI (nie modul), wiec kazdy przypadek = fixture w %TEMP% + `node repo-readiness.js --repo <dir> --json`.
const { execFileSync } = require('child_process');
const READINESS = path.join(HOME, '.claude', 'bin', 'repo-readiness.js');
const r8 = (envExample) => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-r8-'));
  try {
    fs.writeFileSync(path.join(fixture, '.env.example'), envExample);
    const report = JSON.parse(execFileSync('node', [READINESS, '--repo', fixture, '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 }));
    return report.results.find((r) => r.id === 'R8');
  } finally { fs.rmSync(fixture, { recursive: true, force: true }); }
};
const r8Clean = (name, envExample) => { const r = r8(envExample); check(`R8 czyste: ${name}`, r && r.points === 5, JSON.stringify(r)); };
// Przykladowy klucz z dokumentacji Stripe, sklejany: literal w publicznym eksporcie wywolywal alert secret scanning (2026-10-05).
const FAKE_STRIPE = 'sk' + '_live_' + '4eC39HqLyjWDarjtT1zdp7dc';
const r8Leak = (name, envExample) => { const r = r8(envExample); check(`R8 wyciek: ${name}`, r && r.points === 2 && /realna wartosc/.test(r.why), JSON.stringify(r)); };
r8Clean('puste wartosci LF, dlugie nazwy obok siebie (calculator-app)', 'SUPABASE_PROJECT_ID=\nSUPABASE_PUBLISHABLE_KEY=\nSUPABASE_URL=\n\nVITE_SUPABASE_PROJECT_ID=\nVITE_SUPABASE_PUBLISHABLE_KEY=\nVITE_SUPABASE_URL=\n');
r8Clean('puste wartosci CRLF (rental-site)', 'FOO=\r\nBAR_BAZ_QUX_LONG_NAME=\r\nNEXT_PUBLIC_SUPABASE_ANON_KEY=\r\n');
r8Clean('komentarze + placeholdery', '# klucz z dashboardu\nAPI_KEY=your_api_key_here_replace_me_now\nTOKEN=<your-token-goes-here-xxxxxxxx>\nPASSWORD=changeme_changeme_changeme_changeme\n');
r8Leak('JWT w tej samej linii', 'SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSJ9.abc\n');  // gitleaks:allow (fikstura testu skanera, nie sekret)
r8Leak('sk_live_ w tej samej linii', 'STRIPE_KEY=' + FAKE_STRIPE + '\n');
r8Leak('hex 40 w tej samej linii', 'SECRET=3f786850e387550fdab836ed7e6dc881de23001b\n');
r8Leak('CRLF nie ukrywa JWT miedzy pustymi', 'FOO=\r\nSUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSJ9.abc\r\nBAR=\r\n');  // gitleaks:allow (fikstura testu skanera, nie sekret)
// Luki z weryfikacji peer-sesji 2026-09-06 (false negatives w tym samym bloku R8):
r8Leak('export KEY=sekret (dotenv-style)', 'export STRIPE_KEY=' + FAKE_STRIPE + '\n');
r8Leak('mala litera w nazwie zmiennej', 'api_key=' + FAKE_STRIPE + '\n');
r8Leak('sk- (OpenAI/Anthropic) z cyframi — przyklad akceptacyjny z taska', 'API_KEY=sk-abc123def456ghi789\n');
r8Clean('sk- placeholder bez cyfr', 'OPENAI_API_KEY=sk-proj-xxxxxxxxxxxxxxxxxxxx\n');
r8Clean('export + pusta wartosc', 'export API_KEY=\nexport DB_URL=\n');

// ---------- repo-readiness R7 (LICENSE + pg.ownership) — 2026-09-12 ----------
const r7 = (files) => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-r7-'));
  try {
    for (const [rel, content] of Object.entries(files)) fs.writeFileSync(path.join(fixture, rel), content);
    const report = JSON.parse(execFileSync('node', [READINESS, '--repo', fixture, '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 }));
    return report.results.find((r) => r.id === 'R7');
  } finally { fs.rmSync(fixture, { recursive: true, force: true }); }
};
check('R7: LICENSE PG + pg.ownership mas-saas = 5/5', r7({ LICENSE: 'Copyright (c) 2026 the company. All rights reserved.', 'CLAUDE.md': '- `pg.ownership: mas-saas`' }).points === 5);
check('R7: LICENSE PG + client-transferred = niespojne (3/5)', (() => { const r = r7({ LICENSE: 'Copyright the company. All rights reserved.', 'CLAUDE.md': '- `pg.ownership: client-transferred`' }); return r.points === 3 && /niespojne/.test(r.why); })());
check('R7: LICENSE klienta + client-transferred = 5/5', r7({ LICENSE: 'Copyright (c) 2026 Example Client Ltd. All rights reserved.', 'CLAUDE.md': '- `pg.ownership: client-transferred`' }).points === 5);
check('R7: MIT + oss = 5/5; MIT + mas-saas = niespojne', r7({ LICENSE: 'MIT License\nCopyright (c) 2026 <owner>', 'CLAUDE.md': '- `pg.ownership: oss`' }).points === 5 && r7({ LICENSE: 'MIT License', 'CLAUDE.md': '- `pg.ownership: mas-saas`' }).points === 3);
check('R7: brak pg.ownership = 3/5 z powodem', (() => { const r = r7({ LICENSE: 'All rights reserved the company' }); return r.points === 3 && /pg\.ownership/.test(r.why); })());
check('R7: brak LICENSE = 0', r7({ 'CLAUDE.md': '- `pg.ownership: mas-saas`' }).points === 0);

// ---------- repo-readiness R5 (CHANGELOG przy release, plan v3 N1) — 2026-10-14 ----------
// Repo git z feat-commitem nowszym niz CHANGELOG; opcjonalny tag. Brak wydania = pelne punkty; tag bez sekcji = kara.
const r5 = (changelog, tag) => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-r5-'));
  const g = (...a) => execFileSync('git', ['-C', fixture, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'core.hooksPath=/dev/null', ...a], { stdio: 'ignore' });
  try {
    g('init', '-q');
    fs.writeFileSync(path.join(fixture, 'CHANGELOG.md'), changelog);
    g('add', '-A'); g('commit', '-q', '-m', 'docs: changelog');
    fs.mkdirSync(path.join(fixture, 'src'));
    fs.writeFileSync(path.join(fixture, 'src', 'a.ts'), 'export const a = 1;\n');
    g('add', '-A'); g('commit', '-q', '-m', 'feat: a');
    if (tag) g('tag', tag);
    const report = JSON.parse(execFileSync('node', [READINESS, '--repo', fixture, '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 }));
    return report.results.find((r) => r.id === 'R5');
  } finally { fs.rmSync(fixture, { recursive: true, force: true }); }
};
check('R5: [Unreleased], feat nowszy, brak tagow = 6/6 (brak wydania to nie kara)', r5('# Changelog\n\n## [Unreleased]\n').points === 6);
check('R5: tag v1.2.0 z sekcja w CHANGELOG = 6/6', r5('# Changelog\n\n## [1.2.0] - 2026-10-14\n- feat: a\n', 'v1.2.0').points === 6);
check('R5: tag v1.2.0 bez sekcji = 4/6 z powodem', (() => { const r = r5('# Changelog\n\n## [Unreleased]\n', 'v1.2.0'); return r.points === 4 && /v1\.2\.0/.test(r.why); })());
check('R5: "1.2.0" tylko w tresci (zaleznosc 11.2.0) to nie sekcja = 4/6', r5('# Changelog\n\n## [Unreleased]\n- bump lib 11.2.0\n', 'v1.2.0').points === 4);
check('R5: tag v1.2.0-rc.1 z sekcja ## v1.2.0 = 6/6', r5('# Changelog\n\n## v1.2.0 - 2026-10-14\n', 'v1.2.0-rc.1').points === 6);
check('R5: tag bez "v" (1.3.0) bez sekcji = 4/6', r5('# Changelog\n\n## [1.2.0]\n', '1.3.0').points === 4);

console.log(failures ? `TESTY: ${failures} FAIL` : 'TESTY: wszystkie OK');
process.exit(failures ? 1 : 0);
