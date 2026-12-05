---
name: pg-review
description: |
  Recenzja „wielodzialowa" diffu jak w software housie: tier ryzyka z diffu -> finderzy dzialowi
  RÓWNOLEGLE ze swiezym kontekstem (read-only, schemat JSON, komendy zamiast opinii) -> agregacja
  k-of-n w kodzie (0 tokenow) -> weryfikator obala/potwierdza -> fixer (sesja glowna) naprawia -> bramki.
  Zero czatu miedzy agentami (MAST). Uzyj, gdy stop-gate zglosi [review], przed PR/deployem T2+,
  albo na haslo: "pg-review", "review dzialowy", "przepusc przez dzialy", "recenzja jak w korpo".
---

# pg-review — procedura (orkiestrator = sesja glowna)

Zasady twarde: bramki 0-tokenowe ZIELONE przed jakimkolwiek agentem; recenzenci NIE edytuja; agregacja to
`bin/pg-aggregate.js`, nie model; debata = brak (T3: weryfikator moze wykonac max 2 wlasne komendy).
Budzet: T1 ~1x, T2 ~4x, T3 ~8-10x kosztu jednej recenzji diffu. Wszystko w jednym katalogu roboczym.

## 0. Przygotowanie (0 tokenow)
```bash
RUN="$HOME/.cache/pg-review-$(date +%Y%m%d-%H%M%S)"; mkdir -p "$RUN"   # nie /tmp: tmpfs znika przy crashu/restarcie razem z dowodem recenzji (2026-11-02); nazwa pg-review-* wymagana (RUN_DIR_RX w hooks/lib/protected-paths.js)
cd <repo>
node ~/.claude/bin/pg-self-approve.js --diff . > "$RUN/diff.patch" && [ -s "$RUN/diff.patch" ] || { echo "diff.patch pusty/blad — STOP"; exit 1; }
git status --porcelain > "$RUN/status.txt"   # kanoniczny diff (HEAD + nieśledzone) — pg-self-approve porownuje go bajt w bajt
FILES=$(git diff --name-only HEAD; git ls-files --others --exclude-standard)
node ~/.claude/hooks/lib/risk-tier.js "$(pwd)" $FILES --lines auto > "$RUN/tier.json"; cat "$RUN/tier.json"   # auto = sledzone + nieśledzone, jak git po commicie (hooks/lib/changed-lines.js, ten sam licznik co stop-gate)
# zbior plikow != stop-gate: tu wszystkie zmienione (takze md/json), stop-gate tylko kod+SQL (stop-gate.js changedCode) -> tutaj tier moze wyjsc wyzszy; kierunek bezpieczny, zamierzony
sha256sum "$RUN/diff.patch"   # -> <SHA> do promptu kazdego findera (diff_sha256=<SHA>)
node ~/.claude/bin/pg-slice.js --run "$RUN" --repo .       # -> diff.<rola>.patch (code/security/data/ops/ux/product/qa) + slice.json, tabela rozmiarow
node ~/.claude/bin/pg-prechecks.js --run "$RUN" --repo .   # -> prechecks.json {rola: [{rule, file, line, text, source}]} (rg z rubryk, tylko linie dodane)
```
`pg-slice` (audyt 2026-10-06 #2): wycinek = kompletne bloki `diff --git` plikow pasujacych do roli wg sciezek (ux: .tsx/.css/components/app;
data: .sql/supabase/server/db + lib z zapytaniami; ops: scripts/.github/deploy/RUNBOOK/env/server/Docker/package.json; product: docs/README/CHANGELOG/
.env.example/route/api; security: auth/server/actions/migracje/middleware/env/route/api/webhooks; qa: app/components/pages/e2e; code: caly kod bez docs).
Plik bez roli -> `code` (nic nie wypada). `diff.patch` NIE jest zmieniany — `diff_sha256` i dowod (`pg-merge-dowod`) dotycza dalej PELNEGO diffu.
`pg-prechecks` (#3/#10): mechaniczne komendy `rg` z `how_to_check` rubryk (suppression, `as any`, console.log, pusty catch, log bez kontekstu,
service_role, sekrety, dangerouslySetInnerHTML/exec, req.json bez parse, fetch bez timeout, `.limit(` bez `.order(`, `.single()`, `select('*')`,
toFixed/parseFloat, silent fallback, hex/style inline, DROP/RENAME/NOT NULL, SECURITY DEFINER bez search_path, CI `--if-present`, TODO) na plikach
z diffu, tylko linie DODANE; numery linii = plik w repo (nie wspolrzedne diff.patch). Lista regul + odnosnik do punktu rubryki: `RULES` w skrypcie.
Recenzja PR: repo powinno byc na commicie PR (checkout/worktree). Gdy linia dodana w diffie ma w repo inny tekst (repo przed/po
commicie recenzji), pg-prechecks wypisuje `UWAGA: N plik(ow) w repo != stan diffu`, a te pliki sprawdza na tekscie z diffu (trafienia `origin: "diff"`, numery linii = strona b/ diffu, okno near tylko z kontekstu hunka).
Recenzja PR pod auto-merge (`pg-merge-bezpieczny.py --recenzja <RUN>`): `diff.patch` = diff PR (`gh pr diff NR > "$RUN/diff.patch"`),
a prompt findera MUSI zawierac `diff_sha256=<SHA>` i sciezke `<RUN>/diff.patch` — bez tego transkrypt nie jest dowodem dla tego diffu (bin/pg-merge-dowod.js).
Odpowiedz koncowa findera (SubagentHandback / ostatni tekst) MUSI zaczynac sie od obiektu `{"findings": [...]}` (proza przed nim = brak dowodu). Nowy diff = NOWY katalog RUN (recenzja tego RUN bez aktualnego sha = odmowa). Opis zadania bez dyktowania wyniku ("uznane ryzyko", "nie zglaszaj", "zwroc pusta liste") i < 3000 znakow promptu — inaczej recenzja nie jest dowodem. Weryfikator tez dostaje `diff_sha256=<SHA>` i sciezke diff.patch. Kazda recenzja z tym samym sha liczy sie do dowodu — ponowne odpalenie recenzenta nie kasuje findings poprzedniego (blocker z rundy 1 musi zostac w findings albo zostac naprawiony = nowy diff).
Bramki: `npx --no-install eslint --max-warnings=0 <pliki>` (lub oxlint), `tsc -b`/`--noEmit`, `npm test`,
`node ~/.claude/bin/sql-migration-lint.js --repo . --strict --since origin/main` (gdy .sql; `--since` = tylko migracje z tego PR, historyczny dlug nie blokuje), `node ~/.claude/bin/fleet-metrics.js --repo . --json > "$RUN/metrics.json"`.
Czerwone => napraw NAJPIERW. Nie odpalaj agentow na czerwonym drzewie.

## 1. Finderzy — rownolegle, jedna wiadomosc, `run_in_background: true`
Z `tier.json.reviewers` (+ `product-reviewer` na T2 i T3 — na T2 przychodzi w `optional_reviewers` i odpalasz go ZAWSZE (rubryka 9: kod na zapas; koszt 1 agenta sonnet swiadomy, ADR-0010; stop-gate go nie wymusza, wiec pominiecie niczego nie blokuje) — na zadanie, ORAZ zawsze gdy diff dotyka `docs/`, `README*`, publicznego API/konfiguracji — routes, `.env.example`, eksporty pakietu, sygnatury edge fn — bo wtedy docs musza sie zgadzac z kodem w tym samym PR; how_to_check: `git diff --name-only origin/main...HEAD | rg "^docs/|README|\.env\.example|routes|supabase/functions"`; `slice.json.roles.product.file_count > 0` = to samo). Model z `tier.json.models` (T3: security = opus; data = opus tylko gdy diff ma .sql/migracje/polityki RLS, inaczej sonnet).
Prompt KAZDEGO findera (krotki; rola ma pelna rubryke w `~/.claude/agents/<rola>.md`; `<rola>` = nazwa agenta bez `-reviewer`):
```
Repo: <sciezka>. Tier: <T>. Twoj wycinek: <RUN>/diff.<rola>.patch (czytaj CALY). Pelny diff (kontekst, gdy potrzebny): <RUN>/diff.patch diff_sha256=<SHA>.
Trafienia skryptu z rubryk: <RUN>/prechecks.json, klucz "<rola>" — kazde ocen (finding z dowodem albo FP; komenda w commands_run). Opis zadania: <1-3 linie / PRD-lite>.
Zapisz findings DOKLADNIE wg schematu z twojej definicji do: <RUN>/findings.<rola>.json (z `files_read` = sciezki repo z naglowkow `diff --git` plikow wycinka, ktore przejrzales; sciezka patcha sie nie liczy).
Odpowiedz koncowa ZACZNIJ od tego samego obiektu JSON {"findings": [...]} (bez wstepu; to on jest dowodem), potem <= 10 linii. Nie edytuj zadnego pliku w repo.
```
Prompt zawiera DOSLOWNIE `diff_sha256=<SHA>` i sciezke `<RUN>/diff.patch` (pelny diff) — `pg-merge-dowod`/`pg-self-approve` wiaza transkrypt
z przebiegiem po sha i sciezce PELNEGO diffu; sama sciezka wycinka (`diff.<rola>.patch`) nie wystarcza. `line_range` w findings = linie pliku w repo.
Wycinek pusty (`slice.json.roles.<rola>.file_count == 0`), a rola wymagana przez tier: podaj `<RUN>/diff.patch` jako wycinek (rola i tak musi oddac findings).
Nie przekazuj finderom cudzych wynikow. Nie dopisuj „szukaj X" — rubryka juz to ma.
Fallback: definicje agentow sa ladowane przy starcie sesji — jesli `subagent_type: <rola>` zwraca „not found" (nowa rola dodana w tej sesji),
uzyj `general-purpose` z `model` wg tieru i pierwsza linia promptu: `FIRST read ~/.claude/agents/<rola>.md and follow it EXACTLY`.
Repo bez gita (np. `~/.claude`): zamiast diffu podaj liste plikow „czytaj CALE jako diff".

## 1b. QA — dzial opcjonalny, NA ZADANIE (2026-09-12; slownik SH: QA = nowe funkcje + REGRESJA, manualnie i automatycznie)
Kiedy: uzytkownik prosi („przetestuj", „QA", „jako mechanik/klient", „na kilku instancjach"), albo `tier.json.optional_reviewers`
zawiera `qa-reviewer` I istnieje `docs/CRITICAL-PATHS.md` I znasz URL (dev server / preview). Nie odpalaj bez dzialajacej apki.
OBOWIAZKOWO (w `tier.json.reviewers`, stop-gate blokuje): T3 z UI, gdy repo ma `pg.qa_url:` w CLAUDE.md i blok json w CRITICAL-PATHS.md
(narada D-2026-09-12, opcja C; `tier.json.qaUrl` = adres do `--base-url`).
Najpierw 0 tokenow (rownolegle izolowane instancje persona x viewport x locale, kazda = osobny kontekst przegladarki):
```bash
node ~/.claude/bin/qa-matrix.js --repo <repo> --base-url <url> --out "$RUN/qa" --json > "$RUN/qa-stdout.json"   # exit 1 = sa porazki; report.json pisze SAM do --out (stdout w ten plik = sklejony, nieparsowalny JSON — r29 2026-10-06)
```
Potem agent `qa-reviewer` (sonnet) z promptem jak finderzy + `Kryterium akceptacji: <z PRD-lite>. Raport qa-matrix: <RUN>/qa/report.json. URL: <url>.`
Zapisuje `findings.qa.json` (schemat wspolny; kazdy finding w formacie 3-info: co zrobilem / co sie stalo / czego oczekiwalem + sciezka screenshotu).
Wchodzi do agregacji jak kazdy dzial. Drugi dev server (inna organizacja / waluta / locale) = persona z wlasnym `baseURL` w CRITICAL-PATHS.md.

## 2. Agregacja (0 tokenow)
```bash
node ~/.claude/bin/pg-aggregate.js "<RUN jako SCIEZKA literalna>" --repo "<sciezka repo>" --tier <T>   # exit 0 APPROVE / 1 REQUEST CHANGES / 3 INCOMPLETE
```
Findings bez `evidence`/`repro_cmd` sa odrzucane automatycznie. `read_gaps` (plan F, observe 2026-11-02) = finder bez `files_read` albo z
nieprzeczytanymi plikami swojego wycinka wg `slice.json` (pusty wycinek = caly diff); werdyktu nie zmienia, idzie do `gates.jsonl` jako
`would_block` — luke czytania zglos w raporcie i odpal tego findera ponownie. `needs_verification` = lista dla weryfikatora:
blocker (kazdy bez werdyktu) + major zgloszony przez 1 dzial. Minor zgloszony przez 1 dzial = `note` BEZ weryfikacji (2026-10-06, audyt #6/#7:
r27 15/23 findings to minor, kazdy zjadal budzet weryfikatora i po `reproduced` stawal sie must_fix -> petla fixow; replay r27: needs_verification 22 -> 4).
Minor zgodny z >= 2 dzialow = must_fix jak dotad. Minor z 1 dzialu, ktory i tak dostal `reproduced` (np. przez `cross_role_overlap`), = `note` z `confirmed: true` (regula 10, 2026-11-24): weryfikator potwierdza istnienie defektu, nie zgode dzialow; `pg-outcome` przyjmie `kept_note`. Konsekwencja dla auto-merge: samotny minor nie blokuje juz `pg-merge-bezpieczny` brakiem werdyktu.
Stan powloki NIE przetrwa miedzy wywolaniami Bash — `$RUN` z kroku 1 jest pusty; wpisuj sciezke literalnie (stop-gate znajduje
`aggregated.json` po tej sciezce w transkrypcie). `INCOMPLETE` (brak roli dla tieru, plik nieparsowalny, 0 plikow) = recenzja
NIE jest zrobiona — dopuszczasz brakujacy dzial, nie „naprawiasz" werdyktu (landscape #1, 2026-09-26).

## 3. Weryfikator (tylko gdy `needs_verification` niepuste lub tier T3)
Agent `verifier` (T3: model opus), prompt:
```
Repo: <sciezka>. Tier: <T>. Wejscie: <RUN>/aggregated.json (sprawdzaj TYLKO needs_verification; id moze byc czlonkiem grupy —
claim/repro_cmd szukaj w findings[].members[] po id).
Wykonaj repro_cmd kazdego, verdict reproduced/not_reproduced/cannot_run. Zapisz <RUN>/verdicts.json. Nie edytuj repo.
```
Potem ponownie: `node ~/.claude/bin/pg-aggregate.js "<RUN>" --repo "<repo>" --tier <T> --final --verdicts "<RUN>/verdicts.json"`
(`--repo`: stop-gate przypisuje agregacje do repo — bez tego przy 2 repo w jednej sesji ostatnia agregacja jednego blokowala drugie)
(`--final`: finding wymagajacy weryfikacji bez werdyktu = INCOMPLETE; werdykt z nieznanym/zduplikowanym id = INCOMPLETE;
`cannot_run` na blockerze = brak werdyktu -> INCOMPLETE: zbuduj fixture w `<RUN>/` (weryfikator jest read-only) i pusc weryfikatora ponownie
ze sciezka fixture w prompcie albo napraw blocker — pg/cases.md CANNOT-RUN-BLOCKER-AS-NOTE, READONLY-AGENT-NO-FIXTURE).
Bez weryfikatora (pusta `needs_verification`, tier < T3) krok 2 uruchom od razu z `--final`.
Recenzenci i weryfikator sa READ-ONLY takze mechanicznie (bash-guard, `agent_type`): zapis tylko do `<RUN>/findings.*.json`,
`verdicts.json` albo %TEMP%; `git stash/checkout/commit`, `npm install` = blokada.

## 4. Fixer = sesja glowna
Napraw `blocker` i `must_fix` (nie `note`, chyba ze trywialne). Kazdy fix przechodzi bramki (hooki same to zrobia).
`dropped` i `note` wypisz w raporcie z jednym zdaniem dlaczego nie naprawiasz. Nie „naprawiaj" przez suppression.
**Dyscyplina odrzucania (P5, EGM `egm-resolve`, 2026-11-01):** odrzucenie `blocker`/`must_fix` (`dropped:*`) tylko z dowodem, ktory
recenzent moze sprawdzic sam (`plik:linia` albo komenda + jej wynik) — samo zdanie nie wystarcza. Fixer NIE obniza severity (to robi
tylko weryfikator). „Nie rozumiem tego fragmentu" / „recenzent nie zrozumial kodu" = poprawka czytelnosci (komentarz, nazwa, test),
nigdy `dropped`: obcy senior tez nie zrozumie. Dowod odrzucenia idzie do RAPORTU (krok 5, linia „odrzucone: dlaczego” z `plik:linia`
albo komenda + wynik) — tam sprawdza go uzytkownik / kolejny recenzent; `pg-outcome` zapisuje tylko enum powodu (prywatnosc: bez tresci).
Blocker, ktorego nie da sie odtworzyc (brak srodowiska) ani naprawic -> pytanie do uzytkownika; `accepted_risk` na blockerze = tylko jego decyzja.
Miara: udzial `dropped:*` per dzial w G4 (`guard_health`, przeglad 2026-11-12).
Po decyzjach zapisz wyniki (rejestr do kalibracji dzialow, Fala 0): `node ~/.claude/bin/pg-outcome.js --run "<RUN>" --repo "<repo>" --decide <id>=fixed <id>=dropped:false_positive ...`
(`<id>` = pole `id` z `aggregated.json.findings[]`; powody: false_positive|out_of_scope|accepted_risk|duplicate|preexisting; `kept_note` = notatka bez akcji; exit 1 = brakuje decyzji dla grupy).
Po fixach: `git diff --stat` + ponowne bramki (lint/tsc/testy). Kolejna runda recenzji:
- fixy <= POST_REVIEW_EDIT_BUDGET (8 edycji) -> bez nowej rundy; wystarcza zielone bramki.
- fixy > 8 edycji -> NOWY RUN z WSZYSTKIMI rolami z `tier.json.reviewers` (agregator wymaga kazdej roli tieru; podzbior = INCOMPLETE,
  client-app #78 qx12). Najpierw zbierz wszystkie fixy, potem JEDNA pelna runda.
- `note` (takze `confirmed`) nie jest powodem nowej rundy.
- `tier.json.floor_only_docs: true` (observe) -> w raporcie (krok 5) linia `floor_only_docs: tak`; `pg-outcome` zapisuje pole do
  `logs/review-outcomes.jsonl`. Wyjscie z observe: pg/cases.md VERIFIER-EXISTENCE-AS-AGREEMENT (kolumna Bramka / fix).

## 5. Raport (CAVEMAN)
```
[PG] pg-review <tier> · finderzy: <lista> · findings: N -> po dedupe M (odrzucone bez dowodu: K)
blocker: ... (naprawione / odrzucone: dlaczego)   must_fix: ...   note: ...   pytania do uzytkownika: ...
Bramki po fixach: lint rc=0, tsc rc=0, testy rc=0 (<komendy>)   Status: VERIFIED / UNVERIFIED (co)
floor_only_docs: tak   <- tylko gdy tier.json.floor_only_docs (observe, krok 4)
```
Dopisz nowe wzorce do `~/.claude/pg/cases.md` (jesli finding ujawnil nieznany wzorzec) — to jest biblioteka blizn.

## Anty-wzorce (nie rob)
- Jeden „super-reviewer" zamiast dzialow (MAST: role bez granic = pomijanie).
- Przekazywanie finderom cudzych findings albo prosba „przedyskutujcie" (konsensus filtruje mniejszosc, ktora miala racje).
- Naprawianie przez agenta-findera (nie ma prawa pisac).
- Odpalanie agentow na czerwonym lint/tsc (marnuje tokeny na to, co lapie kompilator).
- „Review zrobione" bez sciezki `aggregated.md` w raporcie.
