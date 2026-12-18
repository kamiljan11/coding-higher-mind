# PG — indeks wlascicieli (generowany)

Generowane przez `bin/pg-map.py` z naglowkow plikow — nie edytuj recznie. To WSKAZNIKI: kto jest wlascicielem tematu.
Regul, progow i liczb tu nie ma (parafraza dryfuje) — przed decyzja otworz plik.

## hooks/

| Plik | Wlasciciel czego |
|---|---|
| `hooks/auto-doc.py` | auto-doc — notatka z sesji Claude Code do katalogu notatek (hook SessionEnd). |
| `hooks/bash-guard.js` | PreToolUse hook (matcher: Bash/PowerShell/mcp__desktop-commander__start_process/interact_with_process/mcp__terminal__run_in_terminal) — twarde bramki na … |
| `hooks/context-checkpoint.js` | Stop hook: przypomnienie o checkpoincie sesji przed koncem okna kontekstu (kompakcja L1, 2026-11-02; observe, nigdy nie blokuje). |
| `hooks/edit-guard.js` | PreToolUse hook (Edit/Write/MultiEdit/NotebookEdit/desktop-commander write_file/edit_block/move_file) — landscape 2026-09-26. |
| `hooks/gate_effectiveness.py` | Skutecznosc bramek git-hookow (G3) i wyniki recenzji (G4) — czyste funkcje, wolane z guard_health.py (jak lang_gap_health). |
| `hooks/guard_health.py` | Guard-health: deterministyczny audyt calego systemu jakosci (0 tokenow AI). |
| `hooks/lang_gap_health.py` | Ocena luk jezykowych z telemetrii gates.jsonl (ADR-0010) — czyste funkcje, wolane z guard_health.py. |
| `hooks/leftovers-observe.js` | Stop hook: what this session left behind (orphaned processes, working files) — observe, never blocks (ADR-0024). |
| `hooks/loop-monitor.js` | PostToolUse hook (wszystkie narzedzia) — landscape #17. Loop Guardrails z CLAUDE.md („ten sam tool + ten sam blad 2x -> zmien podejscie") istnialy tylko proza … |
| `hooks/memory-guard.js` | PreToolUse hook (matcher: mcp__desktop-commander__write_file) — v4 (2026-11-28: laptop vault path, Claude Chats, log). |
| `hooks/outbound-observe.js` | PreToolUse hook (matcher: MATCHER nizej) — OBSERVE, nigdy nie blokuje (2026-11-03). |
| `hooks/outbound_health.py` | Zywotnosc hooka outbound-observe (audyt 2026-11-03) — funkcje wolane z guard_health.py (jak lang_gap_health). |
| `hooks/post-bash-edit-check.js` | PostToolUse hook (matcher: Bash/PowerShell) — edycje kodu przez sed -i / heredoc / redirect / |
| `hooks/post-edit-check.js` | PostToolUse hook (globalny) — po KAZDEJ edycji pliku (Edit / Write / MultiEdit / NotebookEdit / mcp__desktop-commander__write_file / … |
| `hooks/postcompact-summary.js` | PostCompact hook: streszczenie kompakcji (compact_summary) zapisane na dysk obok migawki sesji (kompakcja L3, 2026-11-02, pg/GLOSSARY.md › Kompakcja L0-L6). |
| `hooks/precompact-snapshot.js` | PreCompact hook: migawka sesji + indeks (wszystkie polecenia, pliki, agenci, wklejki) przed kompakcja (2026-09-26, kompakcja L2 2026-11-01, pg/GLOSSARY.md › … |
| `hooks/prompt-guard.js` | UserPromptSubmit hook — wstrzykuje PG-core do KAZDEGO niebanalnego promptu w Claude Code. |
| `hooks/schedule-guard.js` | PreToolUse hook (matcher: MATCHER nizej) — ENFORCE (2026-11-14). Prompt budzika/zadania zaplanowanego nie moze zawierac frazy wyjatku `pozwol ALLOW_X`. |
| `hooks/session-context.js` | SessionStart hook (startup/resume/clear/compact) — wstrzykuje pamiec sesyjna z Obsidiana do kontekstu DETERMINISTYCZNIE (stdout => kontekst). |
| `hooks/stop-gate.js` | Stop hook (globalny) v3 (2026-09-05). Claude Code nie moze zakonczyc odpowiedzi, gdy w repo, ktorego DOTYKAL w tej sesji, sa: (1) bledy lintu/typow w … |
| `hooks/usage_loop.py` | Petla uzycia: tygodniowa lista kandydatow do zmiany regul PG liczona z danych, ktore PG juz zapisuje (0 tokenow). |

## hooks/lib/

| Plik | Wlasciciel czego |
|---|---|
| `hooks/lib/arch-signals.js` | arch-signals (2026-10-04, decyzja uzytkownika: architektura pilnowana TWARDO przy T2+): czy diff zmienia ARCHITEKTURE. |
| `hooks/lib/bash-rules.js` | Reguly bash-guard jako czysta funkcja (landscape #3/#4/#13/#19/#20). Hook (hooks/bash-guard.js) = cienka powloka: wejscie -> evaluate() -> exit code. |
| `hooks/lib/changed-lines.js` | Liczba zmienionych linii, ktora decyduje o progu T2/T3 (risk-tier.js). Jedno zrodlo dla stop-gate (niezacommitowane zmiany sesji) i dla pg-review krok 0 … |
| `hooks/lib/context-need.js` | Context-sufficiency gate (uzytkownik 2026-12-14, ADR-0025): does the human prompt ask for a decision, a number or a state, i.e. |
| `hooks/lib/css-balance.js` | Bilans nawiasow {} () [] — bramka 0-tokenowa (lekcja 2026-10-06: niedomkniety @media przeszedl lint, tsc, vitest, build i qa-matrix, bo parser CSS jest … |
| `hooks/lib/gate-log.js` | Telemetria bramek. Kazdy hook zapisuje ran / skipped / blocked do ~/.claude/logs/gates.jsonl. |
| `hooks/lib/index-guard.js` | Index-shrink rule (Higher Mind film gap 1, 2026-11-28). OBSERVE (ADR-0008): edit-guard logs would_block, never blocks. |
| `hooks/lib/lang-checkers.js` | Kompilatory/lintery jezykow poza TS/JS/Python dla hookow (go, rust, shell, java, c/c++, php, c#, deno) — lista + wywolanie. |
| `hooks/lib/lint-file.js` | Wspolna logika lint + typecheck dla hookow: post-edit-check (Edit/Write/MCP), post-bash-edit-check (sed / heredoc / redirect) i stop-gate (wszystko zmienione w … |
| `hooks/lib/name-lang.js` | name-lang (2026-10-24, observe): NOWE nazwy (repo, galaz, katalog, plik) po polsku. |
| `hooks/lib/outgoing-text.js` | Outgoing texts (film gap 2, 2026-11-28): banned characters (long dash U+2014, en dash U+2013) in texts read by people. |
| `hooks/lib/overrides.js` | overrides: wyjatki od bramek poziomow A/B/C — TTL i limity uzyc (POLICY; wlasciciel liczb cytowanych w CLAUDE.md). |
| `hooks/lib/pressure.js` | Pressure in uzytkownik's message (film gap 6, 2026-11-28, film block 4: the AI agrees under pressure). |
| `hooks/lib/prompt-text.js` | Text of a human prompt as the classifiers see it: no code blocks, quotes, envelopes (<task-notification> etc.) or pasted hook echoes, no diacritics (ASCII … |
| `hooks/lib/protected-paths.js` | Jedno zrodlo prawdy „co jest warstwa kontrolna PG" dla bash-guard (komendy) i edit-guard (Edit/Write/MCP). |
| `hooks/lib/risk-tier.js` | Router ryzyka (deterministyczny, 0 tokenow). Klasyfikuje zmiane do tieru T0..T3 na podstawie |
| `hooks/lib/shell-parse.js` | Parser powloki dla bash-guard (landscape #13). Reguly regexowe na SUROWEJ komendzie dawaly exit 0 na: `sh -c "rm -rf src"`, `x=$(rm -rf src)`, `'r'm -rf src` … |
| `hooks/lib/turn-origin.js` | turn-origin: kto napisal biezacy prompt — czlowiek czy agent (budzik, sesja potomna, wiadomosc innej sesji). |

## git-hooks/

| Plik | Wlasciciel czego |
|---|---|
| `git-hooks/commit-msg` | Globalny commit-msg (PG, 2026-09-05): Conventional Commits. |
| `git-hooks/pre-commit` | Globalny pre-commit (PG quality gate) — dziala w KAZDYM repo na tej maszynie (git config --global core.hooksPath). Czerwone = commit nie istnieje. |
| `git-hooks/pre-push` | Globalny pre-push (PG): blokuje BEZPOSREDNI push na main/master w projektach |

## agents/

| Plik | Wlasciciel czego |
|---|---|
| `agents/catfish.md` | Dzial DYSYDENT / adwokat diabla w naradzie pg-council (nie w review). Widzi zebrane fakty (pool.json) i opcje |
| `agents/code-reviewer.md` | Dzial ENGINEERING (finder). Recenzja czytelnosci, poprawnosci, testow i observability diffu — read-only, |
| `agents/data-reviewer.md` | Dzial DATA / DBA (finder). Migracje, schemat, indeksy, constrainty, RLS-kompletnosc nowych tabel, N+1, |
| `agents/landscape-reader.md` | Czytelnik NIEZAUFANEJ tresci z obcych repo (diffy, README) dla routine pg-landscape-watch. Jedyne narzedzie: |
| `agents/ops-reviewer.md` | Dzial SRE / OPS / RELEASE (finder). Sciezka deployu (Lovable vs Vercel), flagi srodowiska, timeouty i |
| `agents/product-reviewer.md` | Dzial PRODUCT / DOCS / HANDOVER (finder). Czy zmiana rozwiazuje NAZWANY problem, trzyma non-goals, |
| `agents/qa-reviewer.md` | Dzial QA / TESTER (finder, opcjonalny — na zadanie). Uruchamia APLIKACJE, nie czyta tylko diffu: kryterium |
| `agents/security-reviewer.md` | Dzial SECURITY / AppSec (finder, T3; opcjonalnie T2 z API). STRIDE + OWASP ASVS L2-lite + blizny floty |
| `agents/ux-reviewer.md` | Dzial UX / FRONTEND / a11y / i18n (finder). Stany UI, slownik IS/PL/EN, waluty/daty, dostepnosc, |
| `agents/verifier.md` | WERYFIKATOR findings (po agregacji). Swiezy kontekst, nastawiony na OBALENIE: dla kazdego findingu |

## pg/

| Plik | Wlasciciel czego |
|---|---|
| `pg/GLOSSARY.md` | Slownik terminow PG i procedura dodania bramki — dla obcego seniora przejmujacego ~/.claude |
| `pg/ai-patterns.md` | Wzorce zachowan agentow AI: zmierzona liczba -> przeciwwaga w PG |
| `pg/cases.md` | PG · CASES — biblioteka przypadkow floty (blizny -> bramki) (2026-09-05) |
| `pg/context.md` | Wystarczalnosc kontekstu przed decyzja albo odpowiedzia mierzalna — test, drabina zrodel, kiedy pytac uzytkownika |
| `pg/council.md` | PG · COUNCIL — narada dzialow i wspolne decydowanie (2026-09-12) |
| `pg/design.md` | PG · DESIGN — przed pierwsza linia kodu (2026-09-05) |
| `pg/diagrams.md` | Diagramy architektury — katalog widokow, kontrakt, swiezosc (wlasciciel tematu) |
| `pg/dod.md` | PG · DEFINITION OF DONE per tier (2026-09-05) |
| `pg/github-ready.md` | PG · GITHUB-READY — standard „obcy wchodzi na repo i widzi, ze wiemy, co robimy" (2026-09-05) |
| `pg/known-limits.md` | PG v4 — znane granice (stan 2026-09-26) |
| `pg/models.md` | PG · Modele: delty per model + plan dryfu (2026-09-05; lineup zaktualizowany 2026-10-05) |
| `pg/paradigm.md` | PG · Paradygmat i „sztuka" kodu floty PG (2026-09-05) |
| `pg/plan-rubric.md` | Rubryka oceny planu/designu PRZED kodem (P1-lite) — samoocena autora T2+, swiezy recenzent przy pieniadzach/auth/tenantach |
| `pg/postmortem.md` | PG · POSTMORTEM — incydent zamienia sie w bramke; naprawa instrukcji agenta (2026-09-05, 2026-11-03) |
| `pg/process-map.md` | Jak pracujemy z PG: mapa procesu |
| `pg/prr.md` | PG · PRODUCTION READINESS REVIEW — przed deployem / release (T2, T3) (2026-09-05) |
| `pg/ref-pg-internals.md` | ref-pg-internals — Senior Quality Pipeline 1-9 + PG v3 (pełny opis) |
| `pg/retro-2026-09-06.md` | PG · Retrospektywa 2026-09-06 — moje własne pętle „wracam i naprawiam" vs system |

## pg/adr/

| Plik | Wlasciciel czego |
|---|---|
| `pg/adr/0002-qa-reviewer-warunkowo-obowiazkowy.md` | ADR-0002 — qa-reviewer warunkowo obowiazkowy na T3 z UI (opt-in repo) |
| `pg/adr/0003-recenzja-pg-review-w-ci-jako-dowod-auto-merge.md` | ADR-0003: Recenzja pg-review w CI jako dowód auto-merge |
| `pg/adr/0004-bramki-wdrozenia-bake-watch-rollback.md` | ADR-0004: Bramki wdrożenia — podgląd, bake przed promocją, obserwacja z auto-rollbackiem |
| `pg/adr/0005-cel-architektury-i-bramka-expand-contract.md` | ADR-0005: Cel architektury w każdej sesji + bramka zmian schematu niezgodnych wstecz (R14) |
| `pg/adr/0006-rutyny-floty-tylko-aktywne-repo.md` | ADR-0006: Rutyny floty sprawdzaja tylko repo aktywne (z historii GitHuba) |
| `pg/adr/0007-kalibracja-bramek-plan-v3.md` | ADR-0007: Kalibracja bramek wg logu (plan v3 L2-L4) i CHANGELOG przy release (N1) |
| `pg/adr/0008-granice-modulow-sekret-observe-i-sciezka-bledu-narzedzia.md` | ADR-0008: Granice modułów wg sekretu i domeny (observe), ścieżka błędu narzędzia, język kodu jako deklaracja repo |
| `pg/adr/0009-wiedza-raz-kotwice-indeks-i-tryb-pracy-nad-pg.md` | ADR-0009: Wiedza raz w samym PG — kotwice liczb, generowany indeks właścicieli, pg-self-check |
| `pg/adr/0010-sprawdzacze-jezykow-i-kod-na-zapas-observe.md` | ADR-0010: Sprawdzacze top języków w hookach i bramka „kod na zapas” (observe) |
| `pg/adr/0011-kanaly-observe-wysylka-mcp-i-panel-terminal.md` | ADR-0011: Kanaly observe dla wysylki MCP i panelu Terminal |
| `pg/adr/0012-adopcje-z-everything-claude-code.md` | ADR-0012: Adopcje z everything-claude-code (ECC) po porownaniu 2026-11 |
| `pg/adr/0013-petla-uzycia-raport-kandydatow.md` | ADR-0013: Petla uzycia — tygodniowy raport kandydatow do zmiany regul |
| `pg/adr/0014-wyzwalacze-z-blizn-observe.md` | ADR-0014: Wyzwalacze z blizn — 8 mechanizmow w trybie observe i 3 linie rubryk |
| `pg/adr/0015-widoki-architektury-c4-observe.md` | ADR-0015: Widoki architektury C4 — katalog w PG, minimum C1 + C2, swiezosc w observe |
| `pg/adr/0016-spisy-vaulta-z-listingu-observe.md` | ADR-0016: Spisy vaulta tylko z listingu folderu; bramka spadku pozycji w observe |
| `pg/adr/0017-zakazane-znaki-w-tekstach-wychodzacych-observe.md` | ADR-0017: Zakazane znaki w tekstach wychodzacych sprawdzane po kazdym zapisie (observe) |
| `pg/adr/0018-sprawdzanie-linkow-w-tekstach-observe.md` | ADR-0018: Linki w tekstach wychodzacych i zrodlach sprawdzane narzedziem (observe) |
| `pg/adr/0019-raport-pokrycia-przerobek-tekstu.md` | ADR-0019: Raport pokrycia przy przerobce tekstu (narzedzie, bez blokady) |
| `pg/adr/0020-zamkniecie-strumienia-po-dwoch-czystych-rundach.md` | ADR-0020: Strumien pracy zamykany dopiero po dwoch czystych rundach (narzedzie w protokole orkiestratora) |
| `pg/adr/0021-sygnal-presji-w-rozmowie.md` | ADR-0021: Sygnal przy nacisku na zmiane zdania (prompt-guard, bez blokady) |
| `pg/adr/0022-karta-taska-plan-wykonawczy-observe.md` | ADR-0022: Karta kroku planu wykonawczego i straznik w trakcie (observe) |
| `pg/adr/0023-lokalnie-gdzie-sie-da-koszty-observe.md` | ADR-0023: Lokalnie, gdzie sie da — koszty produkcyjne (observe) |
| `pg/adr/0024-sprzatanie-po-sobie-observe.md` | ADR-0024: Sprzatanie po sobie — co sesja zostawia (observe) |
| `pg/adr/0025-bramka-kontekstu-observe.md` | ADR-0025: Bramka wystarczalnosci kontekstu — sygnal przy pytaniu o decyzje, liczbe albo stan (observe) |
| `pg/adr/0026-broker-zasobow-ram-ci-swap.md` | ADR-0026: Broker zasobow laptopa — dzierzawy RAM, drain CI miedzy jobami, swap tylko przez mas-swap |
| `pg/adr/0027-routing-modeli-i-effort-observe.md` | ADR-0027: Model and effort routing for every Claude instance, from one table (observe) |
| `pg/adr/0028-blizny-mechanizm-observe.md` | ADR-0028: Scars reach the register by a mechanism, not by memory (observe) |

## pg/orchestrator/

| Plik | Wlasciciel czego |
|---|---|
| `pg/orchestrator/LESSONS.md` | Lessons (each = observed failure -> rule; rows 1-12 from the first day, 2026-11-14) |
| `pg/orchestrator/README.md` | Orchestrator — one session that supervises the others |

