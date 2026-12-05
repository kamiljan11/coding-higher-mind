'use strict';
// Router ryzyka (deterministyczny, 0 tokenow). Klasyfikuje zmiane do tieru T0..T3 na podstawie
// SCIEZEK i ROZMIARU diffu — nie slow w prompcie (regexy na prompt byly kruche: PL/EN, odmiana).
// Tier decyduje, ktore "dzialy" (recenzenci) sa obowiazkowe, zanim sesja moze sie zakonczyc.
// Uzasadnienie: audyt 2026-09-05 — te same reguly dla landing page'a i dla RLS w multi-tenancie
// = paraliz albo ignorowanie; senior dozuje proces proporcjonalnie do blast radius.
// 2026-09-12 (slownik SH, gap L1/L4): FAZA projektu z CLAUDE.md (`pg.phase`) — prototyp/poc = sufit T1
// („prototyp nie jest produktem"); dzial opcjonalny qa-reviewer (`optional_reviewers`) przy UI na T2+.
const fs = require('fs');
const path = require('path');

const TIER_ORDER = ['T0', 'T1', 'T2', 'T3'];
// Cykl zycia systemu (slownik SH sekcja 2): etapu nie da sie przeskoczyc — mozna go swiadomie pominac i przyjac ryzyko.
const PHASES = ['prototype', 'poc', 'mvp', 'production', 'maintenance', 'handoff'];
const PROTOTYPE_PHASES = new Set(['prototype', 'poc']);
const PROTOTYPE_TIER_CAP = 'T1';

// T3: pieniadze, tozsamosc, izolacja tenantow, sekrety, DDL, kod uruchamiany bez czlowieka (cron/edge).
// `.env`, `.env.local`, `.env.production`, `.env.<x>.local` = sekrety (T3). Szablon bez wartosci = basename konczy sie na
// `.example/.sample/.template/.dist` (takze `.env.local.example`, konwencja Next.js) = dokumentacja, NIE T3.
// False positive zgloszony przez agenta demo-site 2026-09-05 (docs/CI-only PR dostal T3 przez `.env.example`);
// we flocie 24x `.env.example` + 2x `.env.local.example`. Nieznana kolejnosc sufiksow (`.env.example.local`) = strona bezpieczna (T3).
const T3_PATH_RX = /supabase[\/\\](migrations|functions)|\.sql$|[\/\\](auth|rls|billing|payments?|checkout|payment-gateway|stripe|invoice|wallet|secrets?|middleware|polic(y|ies)|webhooks?|cron|scheduled)[\/\\.]|[\/\\](admin|super)[\/\\]|(^|[\/\\])\.env(?![\w.-]*\.(example|sample|template|dist)s?$)(\.[\w.-]+)?$|infisical/i;
// T2: wspolna logika, API, dane, zaleznosci, konfiguracja buildu/CI.
const T2_PATH_RX = /[\/\\](api|routes?|server|services?|lib|hooks|store|db|data|models?|schema|integrations?)[\/\\]|package(-lock)?\.json$|pnpm-lock\.yaml$|tsconfig.*\.json$|vite\.config|next\.config|\.github[\/\\]workflows|Dockerfile|docker-compose/i;
// T0: nic nie wykonuje sie na prod inaczej niz jako tekst/styl.
const T0_PATH_RX = /\.(md|mdx|txt|css|scss|svg|png|jpe?g|webp|ico)$|[\/\\]docs?[\/\\]|CHANGELOG|README|LICENSE/i;
const UI_PATH_RX = /\.(tsx|jsx|vue|svelte)$|[\/\\](components?|pages|app|routes)[\/\\].*\.(ts|js)$/i;

const T2_LINE_THRESHOLD = 150;   // duzy diff = duzy blast radius nawet w "bezpiecznym" katalogu
const T3_LINE_THRESHOLD = 600;

// Dzialy per tier. Nazwy = subagenty w ~/.claude/agents/. Kolejnosc = priorytet, gdy budzet tnie.
const REVIEWERS_BY_TIER = {
  T0: [],
  T1: ['code-reviewer'],
  T2: ['code-reviewer', 'ops-reviewer'],
  T3: ['code-reviewer', 'security-reviewer', 'data-reviewer', 'ops-reviewer'],
};
// Dodatkowi recenzenci wg TRESCI zmiany (niezaleznie od tieru, gdy tier >= T1).
const CONTENT_REVIEWERS = [
  { rx: UI_PATH_RX, reviewer: 'ux-reviewer', why: 'UI' },
  { rx: /\.sql$|[\/\\](migrations|models?|schema|db)[\/\\]/i, reviewer: 'data-reviewer', why: 'schemat/dane' },
];
// Dzialy OPCJONALNE (na zadanie, nie blokuja stop-gate): QA potrzebuje DZIALAJACEJ apki i URL, wiec orkiestrator
// (pg-review krok 1b) decyduje, czy jest sens. Zglaszane, gdy diff dotyka UI / route / edge fn przy T2+.
const OPTIONAL_REVIEWERS = [
  { rx: /\.(tsx|jsx|vue|svelte)$|[\/\\](routes?|pages|app)[\/\\]|supabase[\/\\]functions/i, reviewer: 'qa-reviewer', minTier: 'T2', why: 'UI/route/edge fn — sciezki krytyczne na instancjach (docs/CRITICAL-PATHS.md), na zadanie' },
  // 2026-10-26 (uzytkownik: „zabezpieczenie przed niepotrzebnym kodem"): rubryka 9 product-reviewera (gold-plating, abstrakcja
  // na zapas, refaktor bez powodu) od T2. OBSERVE: optional = pg-review go odpala, stop-gate nie blokuje bez niego (ADR-0008).
  { rx: /./, reviewer: 'product-reviewer', minTier: 'T2', why: 'koszt vs wartosc / gold-plating (rubryka 9), observe' },
];

const maxTier = (a, b) => (TIER_ORDER.indexOf(a) >= TIER_ORDER.indexOf(b) ? a : b);
const rel = (root, file) => (root ? path.relative(root, file) : file).replace(/\\/g, '/');
// Bloki ```...``` wyciete: przyklad `pg.phase: prototype` w bloku kodu CLAUDE.md nie jest deklaracja (security-reviewer 2026-09-12).
const stripFences = (text) => text.replace(/```[\s\S]*?```/g, '');
const readClaudeMd = (root) => { try { return stripFences(fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf8')); } catch (e) { return ''; } };

// Repo moze podniesc podloge tieru w CLAUDE.md: `pg.tier_floor: T2` (nigdy nie obniza wyniku z diffu).
function tierFloor(root) {
  if (!root) return 'T0';
  const m = readClaudeMd(root).match(/pg\.tier_floor:\s*(T[0-3])/);
  return m ? m[1] : 'T0';
}

// QA warunkowo obowiazkowe (narada D-2026-09-12-qa-mandatory, opcja C, majority ops+ux; sprzeciw code->D, product->B):
// qa-reviewer wchodzi do WYMAGANYCH tylko na T3 z UI/route/edge fn I tylko gdy repo jest na to gotowe —
// `docs/CRITICAL-PATHS.md` z blokiem ```json ORAZ osobna linia `pg.qa_url: http(s)://...` w CLAUDE.md.
// Bramka niespelnialna (brak apki/URL) uczy obchodzenia (GATE-FALSE-POSITIVE-TEACHES-BYPASS), wiec bez opt-in = tylko ostrzezenie.
const QA_URL_LINE_RX = /^\s*(?:-\s*)?`?pg\.qa_url:\s*(https?:\/\/\S+?)`?\s*(?:<!--.*)?$/m;
const QA_JSON_FENCE_RX = /```json\s*\n[\s\S]*?"paths"[\s\S]*?\n```/;
function qaGateReady(root) {
  if (!root) return null;
  const m = readClaudeMd(root).match(QA_URL_LINE_RX);
  if (!m) return null;
  let doc = '';
  try { doc = fs.readFileSync(path.join(root, 'docs', 'CRITICAL-PATHS.md'), 'utf8'); } catch (e) { return null; }
  return QA_JSON_FENCE_RX.test(doc) ? m[1] : null;
}

// Faza projektu z CLAUDE.md: `pg.phase: prototype|poc|mvp|production|maintenance|handoff`. Brak/nieznana = null.
// Deklaracja liczy sie TYLKO jako osobna linia (`- \`pg.phase: x\``, opcjonalny komentarz HTML) — nie w prozie,
// negacji ani bloku kodu (security-reviewer 2026-09-12: TIER-DOWNGRADE-FROM-REPO-DATA).
const PHASE_LINE_RX = /^\s*(?:-\s*)?`?pg\.phase:\s*([a-z]+)`?\s*(?:<!--.*)?$/m;
function phaseOf(root) {
  if (!root) return null;
  const m = readClaudeMd(root).match(PHASE_LINE_RX);
  return m && PHASES.includes(m[1]) ? m[1] : null;
}

// files: sciezki absolutne zmienionych plikow; changedLines: suma dodanych+usunietych linii (moze byc 0/undefined)
// Zwraca { tier, phase, reasons: [...], reviewers: [...], optional_reviewers: [...] }
function classify(files, changedLines, root) {
  let tier = 'T0';
  const reasons = [];
  let hasT3Path = false;
  const floor = tierFloor(root);
  if (floor !== 'T0' && files.length) { tier = floor; reasons.push(`${floor}: pg.tier_floor w CLAUDE.md`); }
  for (const file of files) {
    const r = rel(root, file);
    if (T3_PATH_RX.test(r)) { tier = maxTier(tier, 'T3'); hasT3Path = true; reasons.push(`T3: ${r}`); }
    else if (T2_PATH_RX.test(r)) { tier = maxTier(tier, 'T2'); reasons.push(`T2: ${r}`); }
    else if (!T0_PATH_RX.test(r)) { tier = maxTier(tier, 'T1'); }
  }
  const lines = Number(changedLines) || 0;
  if (lines > T3_LINE_THRESHOLD) { tier = maxTier(tier, 'T3'); reasons.push(`T3: ${lines} linii > ${T3_LINE_THRESHOLD}`); }
  else if (lines > T2_LINE_THRESHOLD) { tier = maxTier(tier, 'T2'); reasons.push(`T2: ${lines} linii > ${T2_LINE_THRESHOLD}`); }

  // Sufit dla prototypu: review dzialowy prototypu = ceremonia, ktora uczy omijania bramek. Sekrety i lint/tsc/testy
  // (bramki 0-tokenowe) obowiazuja niezaleznie od tieru — to jest tylko o RECENZENTACH.
  // NIGDY dla sciezek T3 (migracje, auth, RLS, platnosci, sekrety, cron): jedno zdanie w CLAUDE.md repo nie moze
  // zdjac security/data-reviewera z RLS (security-reviewer 2026-09-12). Sufit tnie tylko tier z rozmiaru/lib.
  const phase = phaseOf(root);
  let phaseCapped = false;
  if (phase && PROTOTYPE_PHASES.has(phase) && !hasT3Path && TIER_ORDER.indexOf(tier) > TIER_ORDER.indexOf(PROTOTYPE_TIER_CAP)) {
    reasons.push(`${PROTOTYPE_TIER_CAP} (sufit): pg.phase ${phase} — prototyp nie jest produktem; promocja do production = PRR (bin/phase-gate.js)`);
    tier = PROTOTYPE_TIER_CAP;
    phaseCapped = true;
  } else if (phase && PROTOTYPE_PHASES.has(phase) && hasT3Path) {
    reasons.push(`pg.phase ${phase} NIE zdejmuje tieru: sciezki T3 (migracje/auth/RLS/sekrety) zawsze z security/data`);
  }

  const reviewers = new Set(REVIEWERS_BY_TIER[tier]);
  const optional = new Set();
  if (tier !== 'T0') {
    for (const { rx, reviewer, why } of CONTENT_REVIEWERS) {
      if (files.some((f) => rx.test(rel(root, f)))) { reviewers.add(reviewer); reasons.push(`+${reviewer} (${why})`); }
    }
    for (const { rx, reviewer, minTier, why } of OPTIONAL_REVIEWERS) {
      if (TIER_ORDER.indexOf(tier) >= TIER_ORDER.indexOf(minTier) && files.some((f) => rx.test(rel(root, f)))) {
        optional.add(reviewer); reasons.push(`?${reviewer} (${why})`);
      }
    }
  }
  let qaUrl = null;
  if (tier === 'T3' && optional.has('qa-reviewer')) {
    qaUrl = qaGateReady(root);
    if (qaUrl) { optional.delete('qa-reviewer'); reviewers.add('qa-reviewer'); reasons.push(`+qa-reviewer (T3 UI, repo gotowe: docs/CRITICAL-PATHS.md + pg.qa_url — narada D-2026-09-12 opcja C)`); }
  }
  // OBSERVE (2026-11-24, pg/cases.md VERIFIER-EXISTENCE-AS-AGREEMENT, client-app #78): diff z samych sciezek T0 (docs/plan), ktory
  // tylko pg.tier_floor podniosl do T2+ -> code/data/ops recenzuja plan (puste wycinki, 13 rund). Bez zmiany recenzentow;
  // `would_reviewers` = propozycja (product + security) do decyzji uzytkownika na danych z tier.json (ADR-0008).
  // Bez progu linii: duzy plan (klasa #78) tez ma flage (pg-review r2 ops-1); podloga T2+ jak w opisie (r2 code-1).
  const floorOnlyDocs = TIER_ORDER.indexOf(floor) >= TIER_ORDER.indexOf('T2') && files.length > 0 && !hasT3Path && files.every((f) => T0_PATH_RX.test(rel(root, f)));
  const observe = floorOnlyDocs ? { floor_only_docs: true, would_reviewers: ['product-reviewer', 'security-reviewer'] } : {};
  return { tier, phase, phaseCapped, qaUrl, reasons: reasons.slice(0, 10), reviewers: [...reviewers], optional_reviewers: [...optional], ...observe };
}

// N1 (landscape, tryb OBSERVE w stop-gate): tier z TRESCI dodanych linii. `src/lib/pay.ts` z wywolaniem platnosci nie
// pasuje do T3_PATH_RX i przy 700 liniach + pg.phase prototype schodzilo do T1 (krytyk R1). Bez `createClient(` —
// jest w kazdym froncie Supabase i zrobiloby T3 z kazdej zmiany UI. Zwraca pierwsze trafienie albo null.
// `service[_-]?role` (nie `\bservice_role\b`): lapie tez SUPABASE_SERVICE_ROLE_KEY / service-role — wczesniej luka byla latana
// kopia w pg-merge-bezpieczny.py (konsument), regula zyje tu (wlasciciel; 2026-10-19). Bez granicy slowa ani lookbehindu:
// `supabaseServiceRoleKey` (camelCase) musi eskalowac (r7 code: lookbehind go gubil). `microservice_roles` = T3 tez —
// swiadomie, przy kluczach bezpieczniej za wysoko niz za nisko.
const T3_CONTENT_RX = /service[_-]?role|\bstripe\.(charges|paymentIntents|refunds|checkout|subscriptions)\b|\bpayment-gateway\b|\bDROP\s+(TABLE|COLUMN|SCHEMA|POLICY)\b|^\+\s*(GRANT|REVOKE)\s|\bSECURITY\s+DEFINER\b|\bauth\.admin\./im;
function contentEscalation(addedText) {
  const m = T3_CONTENT_RX.exec(String(addedText || ''));
  return m ? m[0].replace(/^\+\s*/, '').slice(0, 40) : null;
}

// Diff „bazodanowy" = SQL / migracje / polityki RLS. Tylko wtedy data-reviewer potrzebuje opusa (audyt PG 2026-10-06 #9:
// r27 = 0 plikow .sql, a data poszedl na opus; zapytania supabase-js w src/server sonnet ocenia wg rubryki + pg-prechecks).
const DATA_HEAVY_RX = /\.sql$|(^|[\/\\])migrations?[\/\\]|(^|[\/\\])(rls|polic(y|ies))([\/\\.\-_]|$)/i;
const isDataHeavy = (files, root) => (files || []).some((f) => DATA_HEAVY_RX.test(rel(root, f)));

// Ktory model dla recenzenta w danym tierze (regula uzytkownika: Sonnet do roboty narzedziowej, Opus do trudnego rozumowania).
// files (opcjonalne): zmienione pliki. Bez nich (wywolania sprzed 2026-10-06, np. komunikat stop-gate) data na T3 = opus
// (strona bezpieczna); z nimi data = opus tylko przy SQL/migracjach/RLS. security na T3 = zawsze opus.
function modelFor(reviewer, tier, files, root) {
  if (tier !== 'T3') return 'sonnet';
  if (/security/.test(reviewer)) return 'opus';
  if (/data/.test(reviewer)) return Array.isArray(files) && !isDataHeavy(files, root) ? 'sonnet' : 'opus';
  return 'sonnet';
}

module.exports = { classify, modelFor, isDataHeavy, phaseOf, qaGateReady, stripFences, contentEscalation, T3_PATH_RX, REVIEWERS_BY_TIER, TIER_ORDER, PHASES, PROTOTYPE_PHASES, T2_LINE_THRESHOLD, T3_LINE_THRESHOLD };

// CLI: node risk-tier.js <root> <plik>... [--lines N|auto]
// `--lines auto` = niezacommitowane linie podanych plikow liczone jak `git numstat` po commicie (lib/changed-lines.js,
// ten sam licznik co stop-gate; pg-review krok 0). Pliki wzgledne rozwiazywane wzgledem root.
if (require.main === module) {
  const args = process.argv.slice(2);
  const linesIdx = args.indexOf('--lines');
  const linesArg = linesIdx >= 0 ? args[linesIdx + 1] : '0';
  // linesIdx -1 => bez filtra po indeksie (wczesniej `i !== 0` wycinalo root, gdy brak --lines).
  const positional = args.filter((a, i) => a !== '--lines' && (linesIdx < 0 || i !== linesIdx + 1));
  const [root, ...files] = positional;
  // Literowka (`--lines atuo`) dawala cicho 0 linii i zanizony tier -> blad narzedzia, exit 2 (code-review 2026-10-27).
  if (linesArg !== 'auto' && !/^\d+$/.test(String(linesArg))) {
    process.stderr.write(`risk-tier: --lines oczekuje liczby albo "auto", dostal: ${linesArg}\n`);
    process.exit(2);
  }
  const lines = linesArg === 'auto'
    ? require('./changed-lines').uncommittedLines(root, files.map((f) => path.resolve(root, f)), {
      onError: (what) => { process.stderr.write(`risk-tier: --lines auto: ${what}\n`); process.exit(2); },
    })
    : Number(linesArg);
  const result = classify(files, lines, root);
  result.changedLines = lines;
  result.models = Object.fromEntries(result.reviewers.map((r) => [r, modelFor(r, result.tier, files, root)]));
  result.optional_models = Object.fromEntries(result.optional_reviewers.map((r) => [r, modelFor(r, result.tier, files, root)]));
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}
