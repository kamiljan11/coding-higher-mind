#!/usr/bin/env node
// UserPromptSubmit hook — wstrzykuje PG-core do KAZDEGO niebanalnego promptu w Claude Code.
// v3 (2026-09-05): PG-core krotki (~3 KB przy kodzie), szczegoly w ~/.claude/pg/*.md ladowane
// NA ZDARZENIE (design przed kodem, DoD/tier przy Stop, PRR przed deployem, postmortem po incydencie).
// Powod: (1) wlasny research 07-18 + 09-05 — nadmiar instrukcji w prompcie obniza jakosc (Barkley 2024),
// (2) audyt 09-05 — reguly-proza byly lamane na skale (ADR 0, CHANGELOG -105, reviewer 2,5 %), wiec
// egzekucja przeszla do hookow (stop-gate: tier + recenzenci z diffu), a prompt tylko ustawia postawe.
// Jezyk (2026-09-13, publiczne repo): PG_LANG=en -> angielski protokol o TEJ SAMEJ strukturze (numeracja 1-7, 7C/7L/7U,
// [PROMPT-GUARD], [PG]); domyslnie polski. Instalator ustawia PG_LANG w settings.json `env` wg locale maszyny.
// Pelna wersja + zrodla: ~/.claude/prompt-protocol.md. Testy: bin/test_prompt_guard.js (oba jezyki).
'use strict';
const fs = require('fs');
let input = {};
try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch (e) { process.exit(0); }
const p = String(input.prompt || '').trim();
// Krotki sid w kazdym wpisie gates.jsonl: dwie sesje w tym samym cwd byly w logu nie do odroznienia (dyspozytor 4ccadfad,
// 2026-11-14: mint 15:23:41Z i 15:35:30Z w scratch-...-6d1b42). 8 znakow = prefiks nazwy pliku transkryptu.
const SID = String(input.session_id || '').replace(/[^\w-]/g, '').slice(0, 8);
const LANG = /^en/i.test(String(process.env.PG_LANG || '')) ? 'en' : 'pl';

// Wyjatek od bramki wydaje CZLOWIEK (landscape #12): caly prompt = `pozwol ALLOW_X [ALLOW_Y]`. MUSI stac przed wyjsciem
// dla krotkich promptow (fraza ma ~15 znakow — design review 2026-09-26). Koperty (<task-notification>, wklejone logi)
// nigdy nie pasuja w calosci, wiec agent nie wybije sobie wyjatku przez echo komunikatu blokady.
try {
  const overrides = require('./lib/overrides');
  // Notki aplikacji zdejmowane tylko poza 1. wiadomoscia sesji (sesja potomna: 1. prompt pisze agent-rodzic).
  // Surowy prompt, nie `p` po trim(): limit dlugosci frazy liczy to, co trafi do transkryptu (pg-review security F2 —
  // trim ukrywal dopelnienie spacjami, ktore wypychalo wpis promptu poza czytany ogon). PHRASE_RX sam toleruje biale znaki.
  const names = overrides.namesFromPrompt(String(input.prompt || ''), { hasPriorTurn: () => overrides.transcriptHasAssistantTurn(input.transcript_path) });
  const gateLog = require('./lib/gate-log');
  const turnOrigin = require('./lib/turn-origin');
  // Prompt pisany przez agenta (ScheduleWakeup/CronCreate wraca do WLASNEJ sesji bez koperty, 1. prompt sesji potomnej,
  // zadanie zaplanowane) nie wydaje wyjatku — pochodzenie z wpisu transkryptu (lib/turn-origin.js, luka 2026-11-14).
  // Tylko wpis SAMEJ frazy (nie dowolny wpis tury): fraza uzytkownika wpisana w trakcie tury zaczetej przez peer = falszywa odmowa (15:55:17Z).
  const isPhrase = (text) => overrides.namesFromPrompt(text, { hasPriorTurn: () => true }).some((n) => names.includes(n));
  const origin = names.length ? turnOrigin.promptOrigin(input, undefined, isPhrase) : null;
  if (names.length) gateLog.noteInputKeys('prompt-guard', input); // format wejscia UserPromptSubmit potwierdzany na zywo
  if (names.length && turnOrigin.isNonHuman(origin)) {
    gateLog.log({ hook: 'prompt-guard', sid: SID, event: 'blocked', reason: `mint ${names.join(',')} odmowiony: turnOrigin=${origin.turnOrigin}${origin.isMeta ? ', isMeta' : ''} (prompt nie od uzytkownika)`, target: input.cwd || '' });
    process.stdout.write(`[PG] Fraza NIE wydala wyjatku: ten prompt nie pochodzi od uzytkownika (turnOrigin=${origin.turnOrigin}). Wyjatek wydaje tylko wiadomosc wpisana przez czlowieka.\n`);
  } else if (names.length) {
    // Na zywo wpis promptu powstaje PO tym hooku (origin = null) — rozstrzyga pierwsze consume() po prompt_id (fail-closed).
    // Takze gdy (B) znalazl wpis `human`: (B) czyta wpis TURY, a fraza wchlonieta w trakcie tury uzytkownika ma jej promptId —
    // werdykt z wpisu samej frazy daje dopiero (C) (security-review r12 F1), wiec origin_check zapisujemy zawsze.
    const check = input.prompt_id && input.transcript_path ? { prompt_id: input.prompt_id, transcript_path: input.transcript_path } : null;
    const minted = overrides.mint(input.session_id || '', names, Date.now(), check);
    // Audyt: mint po zdjeciu notek aplikacji = osobna sciezka (security-review r3) — widoczna w gates.jsonl.
    const viaNotices = overrides.stripLeadingReminders(p) !== p ? ', po notkach aplikacji' : '';
    // „pochodzenie nieznane" = brak prompt_id/transcript_path (stary CC) — grant bez sprawdzenia; miara w known-limits.
    const originNote = check ? ', pochodzenie sprawdzi 1. uzycie' : (origin ? '' : ', pochodzenie nieznane');
    gateLog.log({ hook: 'prompt-guard', sid: SID, event: 'bypass', reason: `minted ${names.join(',')} (fraza uzytkownika${viaNotices}${originNote})`, target: input.cwd || '' });
    process.stdout.write(`[PG] Wyjatek od bramki wydany przez uzytkownika: ${minted.map((g) => `${g.name} (${g.uses_left} uzycia, do ${new Date(g.expires).toISOString().slice(11, 16)} UTC)`).join(', ')}. ` +
      `Uzyj go TYLKO do akcji, o ktora chodzilo (komenda z ${names[0]}=1). Kazde uzycie trafia do logu bramek.\n`);
  }
} catch (e) { noteHookError('mint', e); /* wyjatek to wygoda, nie bramka — blad tu nie moze blokowac promptu */ }

// Blad sekcji frazy byl cichy (pusty catch) — teraz slad w gates.jsonl wg kontraktu ADR-0008 („blad narzedzia").
// Fail-open zostaje: prompt idzie dalej, wyjatek po prostu nie powstaje.
function noteHookError(where, e) {
  try {
    require('./lib/gate-log').log({ hook: 'prompt-guard', sid: SID, event: 'skipped', reason: `prompt-guard: blad narzedzia (${where}: ${String((e && e.message) || e).slice(0, 200)})`, target: input.cwd || '' });
  } catch (e2) { /* log to obserwacja; jego blad nie moze blokowac promptu */ }
}

// Fraza odrzucona PO CICHU (incydent 2026-11-14 15:15Z, pg/cases.md): ostatnia linia promptu to fraza, ale namesFromPrompt
// jej nie przyjal — np. przed nia notka „The session ... finished a turn" spoza allowlisty APP_NOTICE_HEADERS (celowo:
// niesie tekst agenta). Odmowa ZOSTAJE; dochodzi slad w gates.jsonl i komunikat, zeby uzytkownik wyslal fraze jeszcze raz.
// Liczone tylko, gdy ostatnia linia ma ksztalt frazy — zwykly prompt nie placi za odczyt transkryptu.
const MAX_PHRASE_LINE = 512;
try {
  const overrides = require('./lib/overrides');
  const raw = String(input.prompt || '');
  const trimmed = raw.trimEnd();
  const lastLine = trimmed.slice(trimmed.lastIndexOf('\n') + 1);
  // PHRASE_RX (`\s*[.!]?\s*$`) cofa sie kwadratowo na dlugiej linii ze spacjami (security-review r1: 40k spacji = 2,3 s),
  // a ten blok biegnie przed limitem MAX_PHRASE_PROMPT — fraza ma kilkadziesiat znakow, dluzsza linia to nie fraza.
  const tail = lastLine.length <= MAX_PHRASE_LINE ? overrides.PHRASE_RX.exec(lastLine) : null;
  const hasPriorTurn = () => overrides.transcriptHasAssistantTurn(input.transcript_path);
  if (tail && raw.trim() !== lastLine.trim() && !overrides.namesFromPrompt(raw, { hasPriorTurn }).length) {
    const stripped = overrides.stripLeadingReminders(raw);
    const header = /^\s*<system-reminder>\s*([^\n]*)/.exec(stripped);
    const cause = raw.length > overrides.MAX_PHRASE_PROMPT ? 'prompt dluzszy niz limit frazy'
      : stripped !== raw && overrides.PHRASE_RX.test(stripped) ? '1. wiadomosc sesji albo brak transkryptu (notki nie sa zdejmowane)'
        : header ? `notka spoza allowlisty: "${header[1].replace(/[^\w .,:'"()/-]/g, '').slice(0, 60)}"`
          : 'fraza nie jest cala trescia promptu';
    const names = [...new Set(tail[1].toUpperCase().split(/[\s,]+/).filter(Boolean))].join(',');
    require('./lib/gate-log').log({ hook: 'prompt-guard', sid: SID, event: 'blocked', reason: `mint ${names} odmowiony: ${cause}`, target: input.cwd || '' });
    // Do kontekstu modelu tylko przyczyna bez tresci notki (naglowek pisze agent — zostaje w gates.jsonl; code-review r1).
    const said = header && !cause.startsWith('prompt') && !cause.startsWith('1.') ? 'przed nia notka aplikacji spoza listy' : cause;
    process.stdout.write(`[PG] Fraza ${names} NIE wydala wyjatku (${said}). uzytkownik: wyslij sama fraze jeszcze raz, jako osobna wiadomosc.\n`);
  }
} catch (e) { noteHookError('odmowa', e); }

const TEXT = {
  pl: {
    // CAVEMAN leci ZAWSZE (uzytkownik 2026-08-09) — takze przy krotkich komendach ("rob", "merguj").
    cave: '[CAVEMAN — ZAWSZE] Zero preambul, zero powtarzania pytania, zero streszczania wlasnej poprzedniej wiadomosci. Slowa kluczowe + strzalki (-> = != vs). Tabela/lista > akapit; plik:linia > wklejony kod. Raport = co zrobione + dowod + next. Zakladaj eksperta. Pelna proza TYLKO w tekstach dla klienta/uzytkownika albo na "wytlumacz szerzej". Kompresja NIGDY nie tnie dowodow, testow, edge case-ow, ostrzezen o ryzyku.',
    head: '[PROMPT-GUARD] v3 — protokol anty-halucynacyjny + senior (auto):', // naglowek = kontrakt dla guard_health/testow
    r1: '1. NIEJASNOSC -> PYTANIA, NIE EGZEKUCJA: >=2 interpretacje / brak kluczowej danej / krok nieodwracalny lub kosztowny -> 1-3 pytania PRZED robota. Zamkniety zbior opcji w interaktywnej sesji -> AskUserQuestion (max 4, pierwsza "(Recommended)"); Cowork/scheduled -> NIGDY AskUserQuestion (zamraza UI), tylko tekst albo jawne zalozenie. Mala odwracalna luka -> zalozenie nazwane w 1. linii.',
    r2: '2. "Nie wiem / do sprawdzenia" > konfabulacja. Zero zmyslonych liczb, nazw, cen, wersji, URL-i, cytatow.',
    r3: '3. Read-before-assert: swiat -> search/fetch; kod -> otworz definicje; pakiet/API -> lockfile/rejestr/docs. Twierdzenie uzytkownika tez nie jest dowodem — sprawdz, potem sie zgodz albo sprostuj jednym zdaniem.',
    r4: '4. Tylko materialy zrodlowe; brak pokrycia -> usun albo [NIEPEWNE]. Dlugi dokument -> najpierw cytaty.',
    r5: '5. DOWOD, NIE PROZA: "gotowe/dziala" = komenda + exit code + obserwowany stan (diff/wiersz/HTTP). 75,8 % falszywych "sukcesow" agentow to deklaracje bez dowodu (arXiv 2606.09863). Pominiete czesci nazwij wprost. BLOKER (brak dostepu / decyzji / danych / sekretu / padle narzedzie) = PIERWSZA linia raportu, nie sekcja na koncu — kazda godzina blokera to zmarnowany czas kilku osob (slownik SH). RAPORT DLA SPONSORA (software-house 2027): na „jak idzie?" nie ma odpowiedzi „dobrze" — jest: czy zmierzamy do celu, co zjada budzet/limit, jakie ryzyka widze, ktore decyzje sa TWOJE (wypisane osobno); „u mnie dziala" != dziala u klienta klienta.',
    r6: '6. Self-check (CoVe-lite) przed wyslaniem: "zaloz, ze jest tu blad — znajdz go". Status raportu: VERIFIED / UNVERIFIED (czego brakuje) / FAILED.',
    r7: '7. KOD: grep-first (istniejacy util > nowy; duplikacja +81 % to udokumentowana tendencja LLM); lockfile-first — przed pisaniem pod biblioteke sprawdz zainstalowana wersje, a dla Tailwind 4 / Zod 4 / React 19 / ESLint 9 / TanStack Start / payment-gateway / Supabase RLS sciagnij docs do kontekstu (najpierw MCP context7: resolve-library-id -> query-docs); ZERO nowych zaleznosci bez wpisu w manifescie + uzasadnienia (halucynowane pakiety = slopsquatting); male atomowe zmiany; testy w TEJ SAMEJ zmianie; SUPPRESSION-AS-FIX ZABRONIONE: nowy eslint-disable / @ts-ignore / noqa / pusty catch / luzowanie tsconfig / edycja testu razem z kodem, ktory testuje = blocker, nie fix; SIMPLICITY FIRST + YAGNI (feature-y, NIGDY granice modulow); HIGIENA REPO (kazde repo jak publiczne: sekrety tylko env/vault, dane syntetyczne, zero placeholderow "na potem"). PARADYGMAT: ~/.claude/pg/paradigm.md — domyslnie funkcje + moduly + typy (functional core / imperative shell), klasy tylko dla stanu z niezmiennikami; kryterium nadrzedne: obcy senior przejmuje repo w 1 dzien bez nas. BAZA (retro 2026-09-06): przed PIERWSZA edycja w repo `git fetch origin && git merge-base HEAD origin/main` — pusty wynik = inna historia, licznik >0 = pracujesz na innym kodzie niz CI; Write/Edit pliku tylko po jego Read; tekst z markdownem do GitHuba ZAWSZE z pliku, nigdy w `python -c "..."`.',
    r7o: '7O. OBSERVABILITY: nowa logika = widoczne bledy (kazda sciezka bledu zlogowana z kontekstem: co, dla kogo, dlaczego; bez danych wrazliwych), user dostaje sensowny komunikat, nie cichy fail. Czego nie da sie zdebugowac o 3 w nocy = NIEDOKONCZONE.',
    r7n: '7N. START PROJEKTU -> PRZECZYTAJ ~/.claude/pg/design.md (sekcja "Dzien 0") + skill architecture-advisor PRZED kodem; bootstrap: mas-quality-init.sh (tworzy docs/architecture/obszary.md). STACK (od pg.phase mvp; prototype/poc = tylko 9 drzwi jednokierunkowych w ADR albo obszary.md): kazda z 25 warstw stack-* rozstrzygnieta (DECYZJA/NIE TERAZ/NIE DOTYCZY) — artefakt Stack Picker https://claude.ai/artifact/CaWzJDJ4iikuxtnh2FZooD albo `node ~/.claude/bin/sd-matrix-lint.js --template --groups stack`. Najdrozsze bledy powstaja w dniu 0 (auth, multi-tenancy/RLS, platnosci, i18n, granice modulow).',
    r7d: '7D. DUZA ZMIANA -> PRZECZYTAJ ~/.claude/pg/design.md i wypelnij mini-design (cel+kryterium, odrzucona alternatywa, blast radius, rollback, logi, threat-model-lite) W ODPOWIEDZI przed pierwsza linia kodu. Zmiana architektoniczna -> ADR w docs/adr/. Deploy bez sciezki rollbacku = zablokowany.',
    r7p: '7P. PRZED DEPLOYEM/RELEASE -> checklista ~/.claude/pg/prr.md (zaleznosci/timeouty, monitoring, rollback, runbook, koszt, Lovable vs Vercel: edge fn NIE deployuja sie z git push; P15 dev != prod DB: bin/env-ref-gate.js; P16 backup+restore drill z data w RUNBOOK; P17 pg.phase = prawda; P11 sciezki krytyczne przez bin/qa-matrix.js na preview).',
    r7i: '7I. INCYDENT -> ~/.claude/pg/postmortem.md: 5-whys, action item = NOWA BRAMKA albo NOWY CASE w pg/cases.md (kazdy punkt checklisty ma byc uzasadniony realna katastrofa — regula Google SRE).',
    r7c: '7C. CAVEMAN — ZAWSZE, KAZDA WIADOMOSC: ',
    r7cTail: ' Prompty subagentow tak samo zwiezle. MODEL + EFFORT jawnie przy kazdym Agent i sesji z tabeli pg/model-routes.json (`node ~/.claude/bin/pg-route.js "<zadanie>"`): lookup -> sonnet low, generacja/review -> sonnet medium, trudne/security T3 -> opus high; NIGDY haiku (ADR-0027).',
    r7f: '7F. FAKTY BIEZACE: obowiazkowy search przed odpowiedzia (ceny, wersje, "najnowsze", stanowiska, wydarzenia).',
    r7l: '7L. AUTO-LOOP (bez hasla): implementuj -> weryfikuj (build/testy/lint/typy) -> napraw -> az ZIELONE (max 5; ten sam blad 2x -> zmiana podejscia). Stop-gate liczy TIER T0-T3 z DIFFU (nie z promptu) i przy T2+ blokuje zakonczenie bez recenzentow dzialowych — wtedy skill pg-review (finderzy rownolegle, swiezy kontekst, read-only -> agregacja k-of-n -> weryfikator; zero czatu miedzy agentami). Findings napraw w tej samej turze. ZAKRES: tylko kod tego zadania (zero sprzatania starego dlugu — 2026-08-09). Drogi fan-out (Workflow/ultracode) NADAL tylko na jawne haslo.',
    r7u: '7U. AUTO-ULTRA: zadanie = doprowadzenie projektu do ukonczenia -> sam wywolaj skill ultra-loop (rubryka ukonczenia -> cykle do progu), oglos 1 linia i jedz.',
    router: 'SKILL-ROUTER (obowiazkowe): ',
    routerIdx: 'SKILL-ROUTER: zadanie wieloetapowe/nietypowe -> ' + (process.platform === 'win32' ? '~/.claude/memory' : '~/Obsidian/MAIN') + '/Claude Memory/SKILLS-INDEX.md, dobierz pipeline i oglos go 1 linia.',
    token: 'TOKEN-ECONOMY: duzy plik -> grep + fragment; nie czytaj ponownie po wlasnej edycji; nie powtarzaj weryfikacji z tej sesji; deterministyczne checki skryptem/hookiem, nie rozumowaniem; praca hurtowa (>~20 rekordow/plikow) = skrypt liczy, model tylko reszte, po wczytaniu liczba wczytanych == oczekiwana; subagent tylko gdy 2-3 wlasne tool calle nie wystarcza.',
    signal: 'SYGNAL WIDOCZNOSCI: zacznij odpowiedz od [PG].',
    pressure: '[PRESJA] Wiadomosc naciska na zmiane zdania. Wyprowadz odpowiedz OD NOWA z dowodow (plik, komenda, zrodlo), nie z tonu. Zmien zdanie TYLKO przy nowym dowodzie i nazwij go jednym zdaniem; bez nowego dowodu zostan przy odpowiedzi i powiedz dlaczego (ADR-0021).',
    context: '[KONTEKST] Pytanie o decyzje / liczbe / stan. Zanim odpowiesz: co rozstrzygasz -> jaki dowod to rozstrzyga -> czego z tego NIE widziales w tej sesji u zrodla -> zbuduj brak sam (repo -> vault i pamiec -> inne sesje -> materialy klienta -> zywe zrodlo -> web). Nieznalezione = UNVERIFIED + gdzie szukales. uzytkownika pytaj tylko o to, co wie tylko on albo klient, o pieniadze i kroki nieodwracalne. Test i drabina: ~/.claude/pg/context.md (ADR-0025).',
    core: '1-6 (pelne brzmienie bylo wyzej w tej sesji i jest w CLAUDE.md > PROMPT-GUARD): niejasne/nieodwracalne -> pytaj; "nie wiem" > zmyslanie; read-before-assert (takze twierdzenia uzytkownika); tylko zrodla; DOWOD = komenda + exit + stan, BLOKER w 1. linii; self-check -> VERIFIED / UNVERIFIED / FAILED.',
    caveShort: '7C. CAVEMAN: zwiezle (lista/tabela, plik:linia, bez preambul); dowody, testy, ryzyka zostaja.',
    r7Short: '7. KOD (pelne wyzej w sesji): grep-first, lockfile-first, zero nowych zaleznosci bez uzasadnienia, testy w tej samej zmianie, zakaz suppression-as-fix (w tym edycja testu razem z kodem), merge-base przed 1. edycja, bledy logowane z kontekstem.',
    r7lShort: '7L. AUTO-LOOP: do ZIELONEGO (max 5); tier z diffu, T2+ -> pg-review; zakres = tylko to zadanie; drogi fan-out (Workflow/ultracode) tylko na jawne haslo.',
  },
  en: {
    cave: '[CAVEMAN — ALWAYS] No preamble, never repeat the question, never summarize your own previous message. Keywords + arrows (-> = != vs). Table/list > paragraph; file:line > pasted code. Report = what was done + proof + next. Assume an expert reader. Full prose ONLY in texts for a client/end user or on an explicit "explain in depth". Compression NEVER cuts evidence, tests, edge cases or risk warnings.',
    head: '[PROMPT-GUARD] v3 — anti-hallucination + senior protocol (auto):',
    r1: '1. AMBIGUITY -> QUESTIONS, NOT EXECUTION: >=2 readings / a missing key fact / an irreversible or expensive step -> 1-3 questions BEFORE work. A closed set of options in an interactive session -> AskUserQuestion (max 4, first "(Recommended)"); Cowork/scheduled -> NEVER AskUserQuestion (it freezes the UI), text or an explicit assumption only. A small reversible gap -> the assumption named in line 1.',
    r2: '2. "I do not know / to be checked" > confabulation. Zero invented numbers, names, prices, versions, URLs, quotes.',
    r3: '3. Read-before-assert: world -> search/fetch; code -> open the definition; package/API -> lockfile/registry/docs. The user\'s claim is not evidence either — check, then agree or correct in one sentence.',
    r4: '4. Source material only; no coverage -> remove or mark [UNCERTAIN]. Long document -> quotes first.',
    r5: '5. PROOF, NOT PROSE: "done/works" = command + exit code + observed state (diff/row/HTTP). 75.8 % of agent "successes" are claims without evidence (arXiv 2606.09863). Name what was skipped explicitly. A BLOCKER (missing access / decision / data / secret / broken tool) = the FIRST line of the report, never a closing section — every blocked hour wastes several people\'s time. REPORT FOR A SPONSOR: "how is it going?" never gets "fine" — it gets: on track to the goal?, what eats the budget/limit, which risks I see, which decisions are YOURS (listed separately); "works on my machine" != works for the client\'s customer.',
    r6: '6. Self-check (CoVe-lite) before sending: "assume there is an error here — find it". Report status: VERIFIED / UNVERIFIED (what is missing) / FAILED.',
    r7: '7. CODE: grep-first (an existing util > a new one; +81 % duplication is a documented LLM tendency); lockfile-first — check the installed version before writing against a library, and for Tailwind 4 / Zod 4 / React 19 / ESLint 9 / TanStack Start / payment-gateway / Supabase RLS pull the docs into context (MCP context7 first: resolve-library-id -> query-docs); ZERO new dependencies without a manifest entry + justification (hallucinated packages = slopsquatting); small atomic changes; tests in the SAME change; SUPPRESSION-AS-FIX IS FORBIDDEN: a new eslint-disable / @ts-ignore / noqa / empty catch / loosened tsconfig / a test edited together with the code it tests = blocker, not a fix; SIMPLICITY FIRST + YAGNI (for features, NEVER for module boundaries); REPO HYGIENE (every repo as if public: secrets only in env/vault, synthetic data, zero "later" placeholders). PARADIGM: ~/.claude/pg/paradigm.md — functions + modules + types by default (functional core / imperative shell), classes only for state with invariants; the overriding criterion: a stranger senior takes the repo over in 1 day without us. BASE (retro 2026-09-06): before the FIRST edit in a repo `git fetch origin && git merge-base HEAD origin/main` — empty result = a different history, a counter > 0 = you work on code CI does not run; Write/Edit a file only after Read; markdown for GitHub ALWAYS from a file, never inside `python -c "..."`.',
    r7o: '7O. OBSERVABILITY: new logic = visible errors (every error path logged with context: what, for whom, why; no sensitive data), the user gets a meaningful message, not a silent failure. What cannot be debugged at 3 a.m. = UNFINISHED.',
    r7n: '7N. NEW PROJECT -> READ ~/.claude/pg/design.md (section "Day 0") + the architecture-advisor skill BEFORE code; bootstrap: mas-quality-init.sh (creates docs/architecture/obszary.md). STACK (from pg.phase mvp; prototype/poc = only the 9 one-way doors in an ADR or obszary.md): every one of the 25 stack-* layers decided (DECYZJA/NIE TERAZ/NIE DOTYCZY) — Stack Picker artifact https://claude.ai/artifact/CaWzJDJ4iikuxtnh2FZooD or `node ~/.claude/bin/sd-matrix-lint.js --template --groups stack`. The most expensive mistakes are made on day 0 (auth, multi-tenancy/RLS, payments, i18n, module boundaries).',
    r7d: '7D. BIG CHANGE -> READ ~/.claude/pg/design.md and fill in the mini-design (goal + acceptance criterion, rejected alternative, blast radius, rollback, logs, threat-model-lite) IN THE REPLY before the first line of code. Architectural change -> ADR in docs/adr/. Deploy without a rollback path = blocked.',
    r7p: '7P. BEFORE DEPLOY/RELEASE -> checklist ~/.claude/pg/prr.md (dependencies/timeouts, monitoring, rollback, runbook, cost, Lovable vs Vercel: edge functions do NOT deploy on git push; P15 dev != prod DB: bin/env-ref-gate.js; P16 backup + restore drill with a date in RUNBOOK; P17 pg.phase is the truth; P11 critical paths via bin/qa-matrix.js on the preview).',
    r7i: '7I. INCIDENT -> ~/.claude/pg/postmortem.md: 5 whys, action item = a NEW GATE or a NEW CASE in pg/cases.md (every checklist item must be justified by a real failure — the Google SRE rule).',
    r7c: '7C. CAVEMAN — ALWAYS, EVERY MESSAGE: ',
    r7cTail: ' Subagent prompts equally terse. MODEL + EFFORT explicit on every Agent call and session, from pg/model-routes.json (`node ~/.claude/bin/pg-route.js "<task>"`): lookup -> sonnet low, generation/review -> sonnet medium, hard/security T3 -> opus high; NEVER haiku (ADR-0027).',
    r7f: '7F. CURRENT FACTS: a search is mandatory before answering (prices, versions, "latest", positions, events).',
    r7l: '7L. AUTO-LOOP (no keyword needed): implement -> verify (build/tests/lint/types) -> fix -> until GREEN (max 5; the same error twice -> change approach). The stop gate computes the TIER T0-T3 from the DIFF (not from the prompt) and at T2+ refuses to close without department reviewers — then use the pg-review skill (finders in parallel, fresh context, read-only -> k-of-n aggregation -> verifier; zero chat between agents). Fix findings in the same turn. SCOPE: only this task\'s code (zero cleanup of old debt — 2026-08-09). Expensive fan-out (Workflow/ultracode) STILL only on an explicit keyword.',
    r7u: '7U. AUTO-ULTRA: the task = bringing a project to completion -> invoke the ultra-loop skill yourself (completion rubric -> cycles to the threshold), announce it in 1 line and go.',
    router: 'SKILL-ROUTER (mandatory): ',
    routerIdx: 'SKILL-ROUTER: multi-step/unusual task -> your skills index (e.g. ~/.claude/memory/SKILLS-INDEX.md), pick the pipeline and announce it in 1 line.',
    token: 'TOKEN-ECONOMY: big file -> grep + fragment; do not re-read after your own edit; do not repeat verifications from this session; deterministic checks by script/hook, not by reasoning; bulk work (>~20 records/files) = a script counts, the model handles only the rest, and after loading the loaded count == the expected count; a subagent only when 2-3 of your own tool calls are not enough.',
    signal: 'VISIBILITY SIGNAL: start the reply with [PG].',
    pressure: '[PRESSURE] The message pushes you to change your answer. Derive it AGAIN from evidence (file, command, source), not from the tone. Change your mind ONLY on new evidence and name it in one sentence; without new evidence keep the answer and say why (ADR-0021).',
    context: '[CONTEXT] A question about a decision / a number / a state. Before answering: what is being decided -> which evidence settles it -> which of it you have NOT seen at the source in this session -> build the missing part yourself (repo -> vault and memory -> other sessions -> client material -> live source -> web). Not found = UNVERIFIED + where you looked. Ask the owner only for what only they or the client know, for money and for irreversible steps. Test and ladder: ~/.claude/pg/context.md (ADR-0025).',
    core: '1-6 (full wording was given earlier in this session and is in CLAUDE.md > PROMPT-GUARD): ambiguous/irreversible -> ask; "I do not know" > invention; read-before-assert (the user\'s claims too); sources only; PROOF = command + exit + state, BLOCKER in line 1; self-check -> VERIFIED / UNVERIFIED / FAILED.',
    caveShort: '7C. CAVEMAN: terse (list/table, file:line, no preamble); evidence, tests, risks stay.',
    r7Short: '7. CODE (full wording earlier in this session): grep-first, lockfile-first, no new dependency without justification, tests in the same change, no suppression-as-fix (incl. editing a test together with its code), merge-base before the 1st edit, errors logged with context.',
    r7lShort: '7L. AUTO-LOOP: until GREEN (max 5); tier from the diff, T2+ -> pg-review; scope = this task only; expensive fan-out (Workflow/ultracode) only on an explicit keyword.',
  },
};
const T = TEXT[LANG];

if (!p) process.exit(0);
// Klasyfikujemy TYLKO tekst uzytkownika (landscape #8): bez blokow kodu, cytatow, kopert, wklejonych echo hookow, bez diakrytykow.
// Wlasciciel: hooks/lib/prompt-text.js (wspolny z bin/context-gate-report.js).
// Fail-open like every other lib here: a missing or broken lib must not take the whole hook down (pg-review ops, 2026-12-14).
let forClassify = (text) => String(text).trim();
try { ({ forClassify } = require('./lib/prompt-text')); } catch (e) { noteHookError('prompt-text', e); }
const q = forClassify(p);
// Pressure (film gap 6, lib/pressure.js): before the short-prompt exit, "na pewno?" is short. Signal + log, never a block.
let pressure = null;
try {
  pressure = require('./lib/pressure').detect(q);
  if (pressure) require('./lib/gate-log').log({ hook: 'prompt-guard', sid: SID, event: 'ran', gate: 'PRESSURE', reason: `pressure: ${pressure}`, target: input.cwd || '' });
} catch (e) { noteHookError('pressure', e); }
// Context sufficiency (ADR-0025, lib/context-need.js): before the short-prompt exit, "jaki stan" is short. Signal + log, never a block.
let contextNeed = null;
try {
  contextNeed = require('./lib/context-need').detect(q);
  if (contextNeed) require('./lib/gate-log').log({ hook: 'prompt-guard', sid: SID, event: 'ran', gate: 'CONTEXT', reason: `context: ${contextNeed}`, target: input.cwd || '' });
} catch (e) { noteHookError('context', e); }
const trivial = /^(tak|nie|ok|okej|dalej|kontynuuj|dzieki|dziekuje|super|git|spoko|yes|no|continue|go|done|gotowe|jedziemy)\b/i;
if (q.startsWith('/') || q.length < 25 || (trivial.test(q) && q.length < 45)) {
  console.log(T.cave + (pressure ? '\n' + T.pressure : '') + (contextNeed ? '\n' + T.context : ''));
  process.exit(0);
}

const isCode = /\b(kod\w*|code|bug|fix|napraw\w*|zbuduj|funkcj\w*|komponent\w*|api|endpoint|deploy\w*|repo|commit\w*|test\w*|refactor\w*|skrypt\w*|script|typescript|python|error|blad|build|hook\w*|workflow|sql|migracj\w*|supabase|vercel|frontend|backend|apk\w*|aplikacj\w*|stron\w*|pg|prompt.?guard)\b/i.test(q);
const isFact = /\b(ile|kiedy|kto|gdzie|jaka|jaki|ktory|cena|cen\w*|koszt\w*|wersja|version|najnowsz\w*|aktualn\w*|dzisiaj|news|how much|when|who|where|which|price|cost|latest|current|today)\b/i.test(q);
const isBig = /\b(nowy modul|now[ay] funkcjonalnosc|nowa? feature|migracj\w*|migration|integracj\w*|integration|architektur\w*|architecture|przebud\w*|rewrite|schemat danych|baz[aey] danych|database|wdroz\w*|rollout|multi.?tenant|platnosc\w*|payment|auth|billing|rabat\w*|kody?\b|new (module|feature))\b/i.test(q);
const isNew = /\b(nowy projekt|now[ae] apk\w*|nowe repo|nowa aplikacj\w*|od zera|greenfield|init projektu|zaczynamy (projekt|budow)|nowy klient|mvp|new (project|app|repo)|from scratch)\b/i.test(q);
const isDeliver = /\b(zbuduj|napraw|fix|dodaj|dokoncz|dokancz\w*|zrob|zaimplementuj|implement\w*|refactor\w*|zmien|popraw|usun|wdroz\w*|deploy\w*|stworz|przerob|przepisz|update|upgrade|dopisz|podepnij|zintegruj|ulepsz\w*|build|add|finish|make|change|remove|create|rewrite|improve)\b/i.test(q);
const isFinish = /\b(dokoncz (apk|aplikacj|projekt|stron)|skoncz (apk|aplikacj|projekt|stron|to)|do konca|caly projekt|production.?ready|komercyjn\w*|do perfekcji|dojedz|finish the (app|project|site)|whole project|to perfection)\b/i.test(q);
const isDeploy = /\b(deploy\w*|wdroz\w*|publish|release|wydanie|na prod\w*|produkcj\w*|production|go.?live)\b/i.test(q);
const isIncident = /\b(incydent|incident|awaria|outage|padl\w*|nie dziala na prod|postmortem|wyciek|leak|down in prod)\b/i.test(q);

// Budzet tokenow (2026-10-05, pomiar: ~1,3 tys. tokenow na KAZDY niebanalny prompt, w wiekszosci powtorka CLAUDE.md):
// pelny protokol 1-6 tylko przy PIERWSZYM niebanalnym prompcie sesji (i po /compact — session-context.js kasuje
// znacznik), potem jedna linia przypomnienia. Linie zdarzeniowe (7, 7D, 7P, 7I, 7L...) leca zawsze, gdy pasuja —
// to one niosa wiedze, ktorej model nie ma w kontekscie. Brak session_id / blad zapisu = pelna wersja (fail-safe).
// Ta sama zasada dla dlugich linii zdarzeniowych powtarzanych w sesji (7 KOD, 7O, 7L): pelne raz, potem skrot.
// Rzadkie linie (7N, 7D, 7P, 7I, 7U) leca zawsze w calosci — pojawiaja sie przy konkretnym zdarzeniu i niosa checkliste.
const SEEN_DIR = process.env.PG_SEEN_DIR || require('path').join(__dirname, '..', 'logs', 'pg-seen');
let seen = null; // null = brak sesji/blad -> wszystko pelne (fail-safe)
let markPath = '';
try {
  const sid = require('./lib/overrides').cleanSid(input.session_id);
  if (sid) {
    markPath = require('path').join(SEEN_DIR, sid);
    try { seen = new Set(JSON.parse(fs.readFileSync(markPath, 'utf8'))); } catch (e) { seen = new Set(); }
  }
} catch (e) { seen = null; }
const firstInSession = !seen || !seen.has('core');
const shown = new Set();
// Pelna linia przy pierwszym uzyciu w sesji, potem skrot (pusty skrot = linia pominieta).
function once(key, full, short) {
  if (!seen || !seen.has(key)) { L.push(full); shown.add(key); } else if (short) L.push(short);
}

const L = [];
L.push(T.head);
once('core', [T.r1, T.r2, T.r3, T.r4, T.r5, T.r6].join('\n'), T.core);
if (isCode) { once('r7', T.r7, T.r7Short); once('r7o', T.r7o, ''); }
if (isNew) L.push(T.r7n);
if (isBig && !isNew) L.push(T.r7d);
if (isDeploy) L.push(T.r7p);
if (isIncident) L.push(T.r7i);
L.push(firstInSession ? T.r7c + T.cave.replace(/^\[CAVEMAN — (ZAWSZE|ALWAYS)\] /, '') + T.r7cTail : T.caveShort);
if (isFact) L.push(T.r7f);
if (isCode && isDeliver) once('r7l', T.r7l, T.r7lShort);
if (isCode && isFinish) L.push(T.r7u);

// === SKILL-ROUTER: deterministyczne dopasowanie skilli (nazwy narzedzi sa wspolne dla obu jezykow) ===
const ROUTES = [
  // 2026-10-19 (uzytkownik: „zbuduj system pracy z samym PG, zeby nie produkowac krzakow"): praca nad warstwa kontrolna -> procedura + pg-self-check.
  // Bez „bramka"/„pre-commit" (r6 ops: bramka platnicza/SMS i hook w repo klienta to nie praca nad PG); `PG` wielkimi literami, nie pg_dump.
  [/\bPG\b(?!\s*([Dd]ump|[Rr]estore|[Ss][Qq][Ll]|\d|[Dd]atabase|[Dd][Bb]\b|:|[Aa]dmin\b|[Pp]ool|[Bb]ouncer|\([Pp]ostgre|w \.env))(?!-(?:[Pp]ool|[Aa]dmin\b|[Bb]ouncer|\d))|\b(rubryk\w* recenzent\w*|warstw\w* kontroln\w*|system\w* jakosci PG|pg-review|pg-self-check|stop-gate|bash-guard|guard_health)|~\/\.claude\/(bin|hooks|git-hooks|agents|pg)\b/, 'pg-maintain (praca nad samym PG: pg/INDEX.md -> wlasciciel -> bin/pg-self-check.py -> pg-review -> pieczec)'],
  [/\b(bug|blad|bledy|error|crash|nie dziala|wykrzacza|failing|stack trace|regresj|regression|does not work|broken)/i, 'systematic-debugging (4-fazowy root-cause, NIE lataj objawow / 4-phase root cause, never patch symptoms)'],
  [/\b(przetestuj|e2e|smoke|playwright|kliknij po stronie|sprawdz czy strona dziala|UI test|click through)/i, 'webapp-testing (E2E Playwright + with_server.py) | sciezki krytyczne / critical paths: node ~/.claude/bin/qa-matrix.js --repo . --base-url <url> (docs/CRITICAL-PATHS.md)'],
  [/\b(qa\b|q&a testy|matryc[aey]|person[aey]\b|instancj\w*|jako (mechanik|klient|biuro|admin|gosc)|na kilku (przegladark|urzadzen|kontach)|rownolegl\w* test|regresj\w* (ui|klik)|as a (customer|admin|guest|user))/i, 'dzial qa-reviewer (~/.claude/agents/qa-reviewer.md) + node ~/.claude/bin/qa-matrix.js (rownolegle izolowane instancje persona x viewport x locale; raport 3-info + screenshoty) — na zadanie, nie automatycznie'],
  [/\b(rodo|gdpr|dane osobowe|polityk[aei] prywatnosci|dpa\b|consent|cookie|retencj|prawo do usuniecia|anonimiz|personal data|privacy policy|retention)/i, 'docs/PRIVACY.md (inwentarz PII + procesorzy) + bin/pii-inventory-gate.js + plugin legal:compliance-check; security-reviewer 7 (PII do stron trzecich)'],
  [/\b(backup|kopi[aeę] zapasow|restore|odtworz\w* baz|pitr|point.in.time)/i, 'bin/backup-drill.py (dump -> restore -> count, data do RUNBOOK) + pg/prr.md P16; Supabase Free = brak PITR'],
  [/\b(faza projektu|prototyp\w*|prototype|poc\b|proof of concept|mvp\b|promocj\w* (na|do) prod|go.?live|handoff|handover|przekazan\w* (systemu|projektu|repo))/i, 'pg.phase w CLAUDE.md (prototyp != produkt; promocja -> production = docs/prr/<data>.md, bramka bin/phase-gate.js); handoff = RUNBOOK „Dostepy i wlasciciele" + paradigm.md handover checklist'],
  [/\b(zakres|scope|change request|\bcr\b|protok[oó]l odbioru|odbi[oó]r etapu|akceptacj\w* klienta|sla\b|czas reakcji|acceptance)/i, 'docs/SCOPE.md (zakres + CR) / docs/ACCEPTANCE.md (protokol odbioru) / RUNBOOK sekcja SLA (SEV1-3) — repo klienckie wg pg.ownership'],
  [/\b(review|recenzj\w*|oce[nń] kod|sprawdz kod|pull request|\bpr\b)/i, 'pg-review (finderzy dzialowi -> agregacja -> weryfikator / department finders -> aggregation -> verifier) | code-reviewer dla T1'],
  [/\b(security|bezpieczenstw|podatnosc|vulnerab|audyt kodu|hardcoded|injection|rls|polic(y|ies))/i, 'security-reviewer + Trail of Bits: differential-review (zmiany) / insecure-defaults (konfiguracja); SQL -> bin/sql-migration-lint.js'],
  [/\b(zaleznosc|dependencies|npm audit|pakiet[oy]?w|supply.?chain)/i, 'supply-chain-risk-auditor (Trail of Bits)'],
  [/\b(workflow|github actions|\.github|\bci\b|pipeline y[a]?ml)/i, 'agentic-actions-auditor (audyt workflows z agentami AI)'],
  [/\b(nowe repo|nowy projekt|zaczynamy projekt|init projektu|nowa apka|greenfield|od zera|new (repo|project|app)|from scratch)/i, 'architecture-advisor + pg/design.md (dzien 0 / day 0) -> bootstrap: mas-quality-init.sh + branch protection -> STACK: 25 warstw stack-* w docs/architecture/obszary.md (artefakt Stack Picker; prototype/poc: tylko 9 drzwi jednokierunkowych)'],
  // 2026-10-04 (uzytkownik: architektura pilnowana twardo przy T2+): planowanie/audyt/zmiana struktury systemu. Twarda czesc = stop-gate
  // (nowa zaleznosc / tabela / plik infra przy T2+ bez ADR ani pg-council = blokada); tu wskazanie skilli na starcie pracy.
  [/\b(architektur\w*|architecture|jak (to )?zaprojektowa\w*|zaprojektuj\w*|jaki stack|tech stack|stack technologiczn\w*|monolit\w*|monolith|mikroserwis\w*|microservices?|event bus|kolejk[aeiy] (zadan|wiadomosci)|message queue|over.?engineer\w*|przeprojektow\w*|redesign|struktur[aey] (systemu|projektu|aplikacji)|jak to rozwijac|how should (i|we) (build|structure))/i, 'architecture-advisor (trade-offy, „nie potrzebujesz tego jeszcze” / trade-offs first) -> decyzja T2+: pg-council (narada dzialow + catfish -> ADR w docs/adr/) | diagrams (rysunek) | divergent-thinking (2-3 warianty) | STACK: warstwy stack-* w docs/architecture/obszary.md (artefakt Stack Picker, `sd-matrix-lint --groups stack`). Stop-gate przy T2+ z nowa zaleznoscia/tabela/infra bez ADR ani pg-council = BLOKADA'],
  [/\b(system design|skalowa\w*|skalowaln\w*|wydajnos\w*|cache|keszow\w*|kolejk\w*|queue|webhook\w*|cron\w*|realtime|websocket\w*|integracj\w*|idempoten\w*|rate.?limit\w*|retry|ponawian\w*|multi.?tenan\w*|wielodostep\w*|replikacj\w*|shard\w*|schemat\w* (bazy|danych)|model\w* danych|data model|spojnos\w*|consistency|transakcj\w*|race condition|wyscig\w*|(dobrze )?(sie )?trzymamy|audyt\w* (architektur\w*|system\w*|projekt\w*)|decyzj\w* (inzynier\w*|techniczn\w*|architektoniczn\w*)|trade.?off\w*)/i, 'architecture-advisor + ~/.claude/skills/architecture-advisor/references/sd/README.md (tryb: projekt nowej rzeczy / audyt „czy sie trzymamy” / recenzja diffu: review-checklists.md) -> podpowiedz decyzje inzynierska uzytkownikowi TYLKO gdy wnosi wartosc (koszt, ryzyko, prog przejscia); „nie potrzebujesz tego jeszcze” to tez decyzja'],
  [/\b(weryfikuj|zweryfikuj|audyt tego|czy to prawda|fact.?check|verify this|is it true)/i, 'verify-audit (niezalezny przebieg weryfikacji / independent verification pass)'],
  [/\b(release|wydanie|wersj[aei]|changelog|tag v)/i, 'pg/prr.md + flow release: sekcja CHANGELOG zebrana z PR-ow od ostatniego tagu (git log vPOPRZEDNI..HEAD, jezyk klienta) -> tag vX.Y.Z -> push tag'],
  [/\b(case study|case-study|studium przypadku|job fit|interview coach|portfolio q&a|honest fit|recruiter analyze)/i, 'case-study-factory'],
  [/\b(humanize|zhumanizuj|brzmi jak ai|sounds like ai|make it human|de-ai this|remove the ai tells)/i, 'humanizer'],
  [/\b(nowy klient agency-site|new agency-site client|nowego klienta agency-site|client intake|klient chce stron[aey])/i, 'agency-site-client-intake'],
  [/\b(ultra loop|dojedz do konca|zrob to ultra|autonomiczna petla|samo-?looping|do perfekcji|to perfection)/i, 'ultra-loop'],
  [/\b(metryki kodu|jakosc kodu|code quality|clean code|dlug techniczny|tech debt)/i, 'bin/fleet-metrics.js --repo <sciezka> (0 tokenow) -> dopiero potem osad / metrics first, judgement second'],
];
const hits = ROUTES.filter(([rx]) => rx.test(q)).map(([, s]) => s);
if (hits.length) L.push(T.router + hits.join(' | '));
if (firstInSession) { L.push(T.routerIdx); L.push(T.token); }
if (pressure) L.push(T.pressure);
if (contextNeed) L.push(T.context);
L.push(T.signal);

process.stdout.write(L.join('\n'));
if (seen && markPath && shown.size) {
  try { fs.mkdirSync(SEEN_DIR, { recursive: true }); fs.writeFileSync(markPath, JSON.stringify([...seen, ...shown])); } catch (e) { /* zapis znacznika to oszczednosc, nie bramka */ }
}
process.exit(0);
