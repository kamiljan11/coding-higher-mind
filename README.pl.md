**Język / Language:** [English](README.md) · **Polski**

# Coding Higher Mind — PG (PROMPT-GUARD) dla Claude Code

**Wersja v1.11.0 — ostatnia zmiana 2026-12-07.** 18 wydań publicznych od 1.0.0 (2026-09-12). Każdy system potrzebuje czasu, żeby dojrzeć: ten jest młody, szybko się zmienia i mówi wprost o swoich granicach ([znane granice](pg/known-limits.md)).

**Bramki jakości, recenzenci-agenci, rutyny i protokół anty-halucynacyjny dla [Claude Code](https://docs.anthropic.com/en/docs/claude-code) i Claude Desktop — egzekwowane przez zdarzenia, nie przez silną wolę.**

Nazwa pochodzi od drugiego długiego projektu autora, darmowego przewodnika po praktycznej duchowości ([kamiljan.com](https://kamiljan.com)): praktyka ponad przekonanie. Reguła, której *zamierzasz* przestrzegać, to przekonanie. Bramka, która odpala się na zdarzeniu, to praktyka. To repozytorium jest praktyką — „wyższym umysłem", który stoi ponad każdą sesją kodowania i nie pozwala, żeby dobre chęci były jedynym zabezpieczeniem.

PG to działający system stojący za firmą programistyczną jednej osoby: ~40 produkcyjnych repozytoriów (SaaS dla warsztatów, marketplace, sklepy, systemy wynajmu, strony klientów) pisanych niemal w całości przez agentów AI, z człowiekiem odpowiedzialnym za specyfikację, review i wdrożenie. Wyrósł z jednego wniosku audytu: **każda reguła zapisana prozą była łamana na skalę** (0 rekordów decyzji architektonicznych w 6 z 7 repo, changelog 105 commitów za, code review wywoływany w 2,5 % sesji, 79 % commitów prosto na `main`). Reguły przeszły więc z prozy do hooków, bramek gita, CI i recenzentów-agentów ze świeżym kontekstem — a każda bramka dostała test dowodzący, że blokuje swój przypadek.

To repozytorium jest tym systemem, wyeksportowanym i zsanityzowanym, żeby dało się go zainstalować na własnej maszynie w pięć minut. Długi opis z diagramami: **[kamiljan.com/claude](https://kamiljan.com/claude)**.

> **Języki.** Kod jest jeden; język wybierasz konfiguracją. Protokół wstrzykiwany w każdą sesję ma pełną wersję angielską i polską (`PG_LANG=en|pl` w `~/.claude/settings.json` → `env`; instalator ustawia go z locale maszyny, `--lang=en|pl` nadpisuje). Komunikaty blokad są dwujęzyczne: bramki gita mają linię `BLOCKED: …`, strażnik komend dopisek `(EN: …)`; w obu jest powód i wyjątek (fraza działa też jako `allow ALLOW_X`). README jest w dwóch wersjach (`README.md` / `README.pl.md`), dokumentacja w `docs/` po angielsku, protokół VERIFIED także po polsku w `docs/pl/`. Doktryna (`pg/*.md`) i rubryki recenzentów (`agents/*.md`) są po polsku — model czyta je bez problemu.

---

## Co dostajesz

| Warstwa | Odpala się na | Co robi | Gdzie |
|---|---|---|---|
| **Utwardzanie promptu** | każdy niebanalny prompt (`UserPromptSubmit`) | wstrzykuje PG-core: niejasność → pytania, nie wykonanie; read-before-assert; „gotowe" tylko z dowodem (exit code / diff / HTTP); status `VERIFIED / UNVERIFIED / FAILED`; raport dla sponsora, nie „dobrze" | `hooks/prompt-guard.js` |
| **Bramka edycji** | każda edycja pliku, także przez Bash (`PostToolUse`) | eslint / oxlint / `tsc -b` / ruff / pyright na zmienionym pliku, a dla innych języków to, co jest zainstalowane: gofmt + `go vet`, `cargo clippy`, `javac`, gcc/g++ `-fsyntax-only`, `dotnet build`, `php -l`, shellcheck, `deno check`; błędy wracają prosto do agenta. Język bez sprawdzacza (Kotlin, Swift, Ruby…) loguje `skipped: no checker for .ext` i raz na sesję mówi o tym agentowi, zamiast cicho przepuszczać. Narzędzia uruchamiające kod samego repo (cargo, dotnet, cgo, gcc, deno, javac) działają tylko w repo właściciela: zaufany korzeń bez symlinków, każdy remote gita na koncie właściciela, to samo dla każdego repo nadrzędnego. Obcy klon dostaje tylko sprawdzenia czytające edytowany plik, z limitem pamięci i zredagowanym wyjściem | `hooks/post-edit-check.js`, `hooks/post-bash-edit-check.js`, `hooks/lib/lang-checkers.js`, `pg/adr/0010-*.md` |
| **Strażnik komend** | każda komenda shellowa (`PreToolUse`) | blokuje `--no-verify`, force-push, `reset --hard`, `rm -rf` poza katalogami buildu, `gh pr merge`, sekrety w linii komendy, `curl \| sh`, niszczący SQL na bazie, która nie jest na pewno lokalna, instalację lub włączenie modów i pluginów Claude Code (usuwanie jest wolne) oraz łatki, rozpakowywanie i edycję skryptem w katalogu kontrolnym lub nad nim (blokada, gdy katalog roboczy jest niepewny; w każdym repo łatka dotykająca `.git/` albo `.claude/` jest blokowana, używaj `git apply`); wyjątki wydaje człowiek, nie agent: piszesz w czacie `pozwól ALLOW_X`, dopiero wtedy komenda z `ALLOW_X=1` przechodzi (30 min / 3 użycia; `ALLOW_CONTROL_PLANE` 60 min); każde użycie jest logowane | `hooks/bash-guard.js` |
| **Strażnik edycji, monitor pętli, migawka przed kompakcją** | edycje plików (`PreToolUse`), każde wywołanie narzędzia (`PostToolUse`), przed kompakcją (`PreCompact`) | ta sama reguła warstwy kontrolnej dla Edit/Write; 4 identyczne wywołania z rzędu = sygnał stop; migawka ostatnich poleceń i edytowanych plików przeżywa `/compact` (maskowane: sekrety, e-mail, kennitala, telefony z kierunkowym, IBAN, numery kart) | `hooks/edit-guard.js`, `hooks/loop-monitor.js`, `hooks/precompact-snapshot.js` |
| **Bramka stop** | koniec sesji (`Stop`) | liczy **tier ryzyka T0–T3 z diffu** (ścieżki + rozmiar), odpala lint/typy/testy na wszystkim, co się zmieniło, i odmawia zamknięcia sesji T2+ bez wymaganych działów recenzentów | `hooks/stop-gate.js`, `hooks/lib/risk-tier.js` |
| **Bramki gita** | commit / push (globalny `core.hooksPath`) | konwencjonalny opis commita; skan sekretów; świeżość bazy (`merge-base` — klon o niepowiązanej historii jest blokowany); powtórzone literały w nowym kodzie; nowa zależność musi istnieć w npm/PyPI i nie być typosquatem; zakomentowany kod; nowe `TODO` bez wpisu w rejestrze; kolumna PII bez wiersza w inwentarzu prywatności; lint migracji SQL (RLS `USING` + `WITH CHECK`, higiena `SECURITY DEFINER`, klucze obce tenantów); parser workflowów GitHuba na plikach workflow; diff > 1500 linii źródłowych (jeden temat zostaje razem, niezależne tematy rozdzielasz); **nowy cykl importów lub import wbrew zadeklarowanym warstwom** | `git-hooks/pre-commit`, `git-hooks/pre-push`, `git-hooks/commit-msg`, `bin/*` |
| **Działy recenzentów** | T1+ (zalecane) / T2+ (wymagane) | 9 agentów tylko-do-odczytu ze **świeżym kontekstem** i schematem JSON: code, security, data, ops, ux, product, qa, weryfikator, catfish (adwokat diabła). Finding bez wykonanej komendy w `evidence` nie istnieje. Agregacja to kod (`bin/pg-aggregate.js`, k-z-n), nie model; weryfikator próbuje findingi *obalić*; zero czatu między agentami | `agents/`, `skills/pg-review` |
| **Narada** | decyzje architektoniczne | fakty → stanowiska → obowiązkowy dysydent → agregacja → ADR; rola catfish istnieje, bo „cicha zgoda" to główny tryb awarii grup agentów | `skills/pg-council`, `bin/pg-council.js`, `pg/council.md` |
| **Orkiestrator** | kilka sesji projektowych naraz | jedna sesja nadzoruje pozostałe: kontrola żywotności z podziałem na rodzaje zastoju, każde twierdzenie sprawdzone u źródła, rejestr, w którym żadne zadanie nie zostaje bez właściciela, jedna skrzynka decyzji dla człowieka (frazy wyjątków nigdy nie są przekazywane), reguła stopu dla każdego strumienia, przegląd metody, gdy jeden etap pada dwa razy (naprawa tego, czemu błąd dochodzi do drogiego etapu, a nie kolejnego objawu), i każda poprawka zapisana jako lekcja w tej samej turze, a w pierwszym bezpiecznym momencie zamieniona w bramkę; protokół i szablony, bez demona. 48 lekcji, każda z prawdziwej porażki | [`pg/orchestrator/`](pg/orchestrator/README.md) |
| **VM CI na laptopie** | joby pull requestów w prywatnych repo | joby PR z GitHub Actions idą na jednorazową VM na własnym komputerze (świeży obraz na każdy job, reguły sieci poza gościem, token nigdy nie trafia do gościa, ochrona przed forkami na hoście); bramka pre-push `CI_MINUTES` zatrzymuje push, który zapłaciłby za minuty GitHuba | `tools/ci-vm/`, `skills/ci-vm`, `bin/project-start.py`, `pg/adr/0023-*.md` |
| **Merge z dowodem recenzji** | scalanie PR (tylko przez skrypt) | `bin/pg-merge-bezpieczny.py` scala bez wpisywanej frazy, gdy wszystkie kontrole są zielone i jest dowód: żadnego dla dokumentacji (T0), recenzja kodu dokładnie tego diffu (T1), kod + ops (T2); T3 i ścieżki wrażliwe nadal wymagają frazy człowieka. Drugi dowód to recenzja PR w CI (`pg-review.yml`) czytana przez API Actions; plik-wyłącznik wyłącza całość | `bin/pg-merge-bezpieczny.py`, `bin/pg-merge-dowod.js`, `templates/repo/.github/workflows/pg-review.yml`, `pg/adr/0003-*.md` |
| **Notatki z sesji** | koniec każdej sesji (`SessionEnd`) | dopisuje krótką notatkę (pierwsze polecenie, zmienione pliki, commity, skrót ostatniej odpowiedzi; sekrety, adresy e-mail i numery identyfikacyjne zamaskowane; telefony i nazwiska nie) do `~/.claude/session-notes` albo `AUTO_DOC_DIR`; nigdy nie blokuje | `hooks/auto-doc.py` |
| **System design** | prompt z decyzją inżynierską; krok B+ w `design.md` | karty decyzyjne per element architektury (kiedy się opłaca, domyślnie „jeszcze tego nie potrzebujesz", koszt, jak pada, pytania kontrolne z komendą do wyszukania), arkusz pojemności i listy kontrolne recenzentów; macierz 62 obszarów (37 obszarów system design + 25 warstw stacku z `assets/stack-picker.html`, każdy DECYZJA / NIE TERAZ / NIE DOTYCZY) sprawdzana przez `bin/sd-matrix-lint.js`; prompt-guard na nie wskazuje | `skills/architecture-advisor/references/sd/`, `pg/design.md` |
| **Doktryna** | ładowana na zdarzenie, które jej potrzebuje | `design.md` (przed kodem: PRD-lite ze sponsorem/ROI, mini-design, STRIDE-lite, ADR), `dod.md` (definition of done per tier), `prr.md` (przed deployem), `postmortem.md` (incydent → nowa bramka albo nowa blizna), `paradigm.md` (functional core / imperative shell; obcy senior przejmuje repo w jeden dzień), `cases.md` (**231 blizn** — każda bramka wskazuje realną awarię, z której powstała) | `pg/` |
| **Szablon repo** | nowe repozytorium | CI (`quality.yml` z jobem Polyglot dla Python/Go/Rust/C#/PHP/Java/Shell, testy mutacyjne na zmienionych plikach, release, opcjonalne review Claude, które bez tokenu *pomija się* zamiast udawać zieleń), ścisły eslint/tsconfig, szablon PR z checkboxem docs-parity, `docs/ARCHITECTURE.md` z **parsowanym blokiem granic modułów**, `GLOSSARY`, `RUNBOOK`, `PRIVACY`, matryca QA `CRITICAL-PATHS`, szablon ADR | `templates/repo/`, `bin/mas-quality-init.ps1` |
| **Narzędzia floty** | na żądanie / cyklicznie | ścisła ochrona gałęzi z nazw jobów workflow, merge PR tylko na aktualnym merge-ref, rollout pojedynczego pliku jako PR, dowód z produkcji z API Vercela (nigdy z ręcznie wpisanego URL), kopanie sesji i historii gita, cotygodniowe zdrowie strażników, miesięczna kalibracja recenzentów (ten sam defekt w dwóch opakowaniach musi dostać ten sam werdykt) | `bin/mas_*.py`, `scheduled-tasks/` |
| **Samotesty** | `node bin/pg-selftest.js` | każda bramka ma test **pozytywny** (musi zablokować), pokrycie reguła→bramka sprawdza skrypt; indeks narzędzi w README jest generowany z nagłówków samych narzędzi (narzędzie bez samoopisu pokazuje się jako dług) | `bin/test_*.js`, `bin/pg-rule-coverage.js`, `bin/pg-map.py` |

Policzone przez sam eksport, nie szacowane: 634 plików, 231 blizn, 21 skilli, 9 rutyn kodowych + 7 pulpitowych. Migawka dla 1.4.0 (2026-10-05): ~45 800 linii, 43 narzędzia, 15 zestawów testów, 11 hooków, 3 hooki gita, 9 agentów-recenzentów, 26 plików szablonu.

---

## Same skille (1 minuta)

19 skilli roboczych (trade-offy architektury, recenzja wielodziałowa, debugowanie, pętle agentów, wzorce frontendu, pisanie) jako plugin Claude Code. Bez hooków i bez zmian w ustawieniach:

```bash
claude plugin marketplace add kamiljan11/coding-higher-mind
claude plugin install higher-mind-skills@coding-higher-mind
```

W sesji działa to samo jako `/plugin marketplace add kamiljan11/coding-higher-mind`. Skille uruchamiasz jako `/higher-mind-skills:<nazwa>`, a Claude dobiera je też sam po opisach. Jeden skill: skopiuj `skills/<nazwa>/` do `~/.claude/skills/`. Pełna lista z jednozdaniowymi opisami jest w [`skills.json`](skills.json) i na [kamiljan.com/claude](https://kamiljan.com/claude).

## Instalacja całego systemu (5 minut)

**Instalacja przez asystenta AI:** powiedz mu *„Zainstaluj Coding Higher Mind na tej maszynie, według INSTALL.md z https://github.com/kamiljan11/coding-higher-mind”*. [INSTALL.md](INSTALL.md) to procedura krok po kroku z oczekiwanym wynikiem każdej komendy i warunkami zatrzymania (po angielsku).

Wymagania: **Node ≥ 20**, **git**, Claude Code. Opcjonalnie: Python 3 + `ruff` + `pyright` (repo w Pythonie), narzędzia każdego innego języka, w którym piszesz (Go, Rust, JDK, gcc, .NET, PHP, shellcheck, Deno; brak jest logowany, nie udawany), `gitleaks` (CI i tak go uruchamia), klient PostgreSQL albo Docker (drill backupu).

```bash
git clone https://github.com/kamiljan11/coding-higher-mind.git
cd coding-higher-mind
node install.mjs --dry-run     # pokazuje plan, niczego nie dotyka
node install.mjs               # kopiuje do ~/.claude, dokleja hooki do settings.json, blok PG do CLAUDE.md
node install.mjs --yes         # ...i ustawia `git config --global core.hooksPath ~/.claude/git-hooks`
node install.mjs --lang=pl     # protokół po polsku niezależnie od locale maszyny
```

Co obiecuje instalator (przeczytaj `install.mjs`, to około 210 linii):

- **Nigdy nie nadpisuje pliku, który zmieniłeś**, chyba że `--force` (wtedy backup do `~/.claude/_pg-backup-<data>/`); różniące się wersje z paczki lądują obok Twoich jako `*.pg-new`.
- `settings.json`: **scala** klucz `hooks` — Twoje inne hooki i klucze zostają; ścieżki są absolutne dla Twojej maszyny; `env.PG_LANG` z locale.
- `CLAUDE.md`: **dokleja** blok PG między `<!-- PG:BEGIN -->` / `<!-- PG:END -->`; ponowne uruchomienie podmienia tylko ten blok.
- Hooki gita są **opt-in** (`--yes`); bez tego dostajesz komendę per repo.
- Kończy się `node ~/.claude/bin/pg-selftest.js` — zielony wynik jest dowodem. Otwórz nową sesję Claude Code; pierwszy niebanalny prompt pokaże `[PROMPT-GUARD]`.

Deinstalacja: `node uninstall.mjs` (usuwa rejestracje hooków i blok w CLAUDE.md; drukuje komendę `rm` na pliki — kasowanie to Twoja decyzja).

Windows działa przez Git Bash (hooki to `sh`), macOS i Linux natywnie. Jedyny wspierany katalog to `~/.claude`, bo stamtąd czyta Claude Code.

### Gdy coś nie działa

| Widzisz | Przyczyna | Co zrobić |
|---|---|---|
| `npm install failed — workflow files will not be linted locally` | `npm` nie jest w PATH powłoki, z której uruchomiono instalator (częste przy nvm albo dowiązanym `node`) | Pominięty jest tylko lokalny lint workflowów GitHuba, reszta jest zainstalowana. Naprawa: `cd ~/.claude/tools/workflow-lint && npm install` |
| Brak `[PROMPT-GUARD]` w sesji | Claude Code czyta hooki przy starcie sesji | Otwórz **nową** sesję. Dalej nic: `node ~/.claude/bin/pg-selftest.js` sprawdza, czy hooki są w `settings.json` |
| `pg-selftest` pokazuje czerwoną linię | Test bramki nie przeszedł na tej maszynie (brak narzędzia, ścieżka, uprawnienia) | Linia podaje test; uruchom go osobno, np. `node ~/.claude/bin/test_slop_gates.js`, i przeczytaj pierwszy `FAIL` |
| Akcja `ZABLOKOWANE / BLOCKED` | Bramka zadziałała celowo | Komunikat podaje regułę i poziom wyjątku. Napraw przyczynę; `--no-verify` jest blokowane z założenia |
| Pliki `*.pg-new` | Zmieniłeś ten plik, instalator go nie nadpisał | Porównaj i scal ręcznie albo uruchom z `--force` (backup do `~/.claude/_pg-backup-<data>/`) |
| Protokół w złym języku | Wybrany z locale maszyny | `node install.mjs --lang=pl` (albo `en`); wartość to `env.PG_LANG` w `settings.json` |

Ponowne uruchomienie instalatora jest bezpieczne: niezmienione pliki są raportowane jako `identical`, hooki nie dublują się.

---

## Życie jednej zmiany

```
prompt ──▶ prompt-guard.js (protokół) ──▶ edycja ──▶ post-edit-check.js (lint/typy) ──▶ git commit ──▶ pre-commit
(sekrety · base-check · dup-literals · dep-exists · commented-code · todo-ledger · pii-inventory · sql-lint · workflow-lint · ruff/pyright)
──▶ git push ──▶ pre-push (bez main · diff-size · module-boundaries · nieużywane eksporty, observe · ostrzeżenie o cudzej gałęzi)
──▶ PR ──▶ CI z templates/ (quality · mutacje na zmienionych plikach · gitleaks · opcjonalne review Claude)
──▶ bin/mas_merge_prs.py (merge tylko, gdy checki odpaliły się na AKTUALNYM merge-ref) ──▶ bin/wait_prod_multi.py (200 z prawdziwej domeny produkcyjnej)
koniec sesji ──▶ stop-gate.js: tier z diffu; T2+ = działy recenzentów (skill pg-review) albo sesja się nie zamknie
```

Każdy czerwony wynik zatrzymuje zmianę w tym miejscu. Każdy wyjątek to nazwana zmienna (`ALLOW_MAIN=1`, `ALLOW_LARGE_DIFF=1`, `ALLOW_BOUNDARIES=1`, …). Od 1.2.0 agent nie ustawi jej sam: strażnik komend przepuszcza ją dopiero po tym, jak napiszesz w czacie samo `pozwól ALLOW_X`. Decyzja jest logowana do `~/.claude/logs/gates.jsonl` i widoczna w cotygodniowym audycie.

---

## Trzy idee, na których stoi całość

1. **Bramki, nie proza.** Reguła, którą agent może zapomnieć, nie jest regułą. Wszystko, co ważne, odpala się na zdarzeniu (prompt, edycja, komenda, stop, commit, push, CI) i ma test dowodzący, że blokuje swój przypadek. Reguły istniejące tylko w dokumencie sprawdza `bin/pg-rule-coverage.js` — reguła bez bramki oblewa audyt.
2. **Blizna → bramka.** `pg/cases.md` trzyma 170 realnych awarii floty (bramka RLS na złym stanie, fallback, który po cichu zmienił sprzedawcę na fakturze, zielone CI na nieaktualnym merge-ref, które rozwaliło `main`, hook, który dwa razy czytał stdin i nigdy nie ruszył, …). Każdy punkt checklisty i każda bramka cytuje bliznę, z której powstała — reguła Google SRE. Postmortem kończy się nową bramką albo nową blizną, nigdy „będziemy uważniejsi".
3. **Dowód, nie proza.** „Gotowe" to komenda, exit code i obejrzany stan. Raport kończy się `VERIFIED` (dowód zacytowany) / `UNVERIFIED` (czego brakuje) / `FAILED` (co się stało). To ma największe znaczenie tam, gdzie agenci zmierzalnie zawyżają sukces (w jednym benchmarku 75,8 % zgłoszonych „sukcesów" to deklaracje bez dowodu) i ustępują pod naciskiem. Patrz [docs/pl/VERIFIED-PROTOCOL.md](docs/pl/VERIFIED-PROTOCOL.md) — to jedna rzecz, którą warto wkleić do każdego promptu w Claude Cowork.

---

## Tier ryzyka (liczony z diffu, nigdy z promptu)

| Tier | Wyzwalacz (ścieżki + rozmiar) | Wymagane |
|---|---|---|
| T0 | docs, copy, style, assety | tylko bramki 0-tokenowe |
| T1 | izolowany komponent / util | code-reviewer zalecany |
| T2 | wspólna logika, trasa API, edge function, zależność, config CI/buildu, > 150 linii | code + ops (+ ux przy UI, + data przy schemacie) |
| T3 | auth, RLS / multi-tenant, płatności, sekrety, migracje SQL, cron, admin, > 600 linii | code + security + data + ops (+ ux) → weryfikator; security/data/weryfikator na najmocniejszym modelu |

Nadpisania per repo w `CLAUDE.md` repozytorium: `pg.tier_floor: T2`, `pg.phase: prototype|poc|mvp|production` (prototyp ma sufit T1 — proporcjonalność; promocja do produkcji wymaga przeglądu gotowości), `pg.qa_url:` (dział QA staje się obowiązkowy na T3 z UI).

---

## Mapa repozytorium

| Ścieżka | Co tam jest |
|---|---|
| `hooks/` | hooki Claude Code (11) + `lib/` (tier ryzyka, uruchamianie lintu, telemetria bramek, zaufane katalogi) + `guard_health.py` (audyt samego systemu) |
| `git-hooks/` | `commit-msg`, `pre-commit`, `pre-push` — instalowane raz przez `core.hooksPath`, aktywne w każdym repo |
| `bin/` | narzędzia 0-tokenowe + zestawy testów; [bin/README.md](bin/README.md) jest generowany z nagłówka każdego narzędzia |
| `agents/` | działy recenzentów (tylko odczyt, świeży kontekst, schemat JSON, `how_to_check` przy każdej regule rubryki) |
| `pg/` | doktryna: `paradigm`, `design`, `dod`, `prr`, `postmortem`, `cases`, `council`, `models`, `github-ready`, retro; `adr/`; `eval/` (golden set bramek + pary kalibracyjne recenzentów); `orchestrator/` (protokół nadzoru nad równoległymi sesjami: pętla, lekcje, szablony rejestru, briefu i przekazania) |
| `skills/` | 21 skilli, lista w `skills.json` (także jako plugin `higher-mind-skills` w `plugins/`) |
| `templates/repo/` | wszystko, co dostaje nowe repozytorium: workflowy, eslint/tsconfig, szablon PR, szkielety docs, szablon ADR |
| `scheduled-tasks/` | rutyny Claude Code: recenzent PR floty (dni robocze rano), nadzór CVE (co miesiąc, najpierw deterministycznie), zdrowie strażników (co tydzień), kalibracja recenzentów (co miesiąc) |
| `routines/` | [routines/README.md](routines/README.md) — warstwa rutyn obu runtime'ów plus `cowork/`: rutyny Claude Desktop (watchdog, backup ze skryptem restore, sesje → notatki pamięci, tygodniowy raport, opt-in cykl samodoskonalenia) |
| `tools/ci-vm/` | VM CI na laptopie dla jobów PR: pętla hosta, jednorazowa konfiguracja runnera, reguły sieci, budowa obrazu, test izolacji ([README](tools/ci-vm/README.md)) |
| `tools/workflow-lint/` | parser workflowów GitHuba (`@actions/workflow-parser`) — pre-commit lintuje pliki workflow tym samym parserem, który uruchamia GitHub |
| `CLAUDE.pg.md` | blok PG, który instalator dokleja do Twojego `~/.claude/CLAUDE.md` |
| `settings.pg-hooks.json` | rejestracje hooków, które instalator scala z `~/.claude/settings.json` |
| `docs/` | [ARCHITECTURE.md](docs/ARCHITECTURE.md) (diagramy, mapa myśli), [VERIFIED-PROTOCOL.md](docs/VERIFIED-PROTOCOL.md) ([PL](docs/pl/VERIFIED-PROTOCOL.md)), [CUSTOMIZE.md](docs/CUSTOMIZE.md) |

---

## Dopasuj do siebie

Wszystko, co było specyficzne dla maszyny autora, zostało usunięte albo stało się konfigurowalne — lista w [docs/CUSTOMIZE.md](docs/CUSTOMIZE.md). W skrócie:

- `~/.claude/CLAUDE.md` — własne reguły piszesz nad blokiem PG; sam blok jest podmieniany przy aktualizacji.
- `PG_LANG` — język protokołu (`en`/`pl`), instalator ustawia z locale.
- `MAS_MEMORY_DIR` — katalog notatek markdown wstrzykiwanych na starcie sesji przez `hooks/session-context.js` (domyślnie `~/.claude/memory`; brak plików = pominięte).
- `GITHUB_OWNER` + token w środowisku — dla narzędzi floty (`bin/mas_*.py`). Używaj menedżera sekretów, który wstrzykuje zmienne (`infisical run --`, `op run --`, `doppler run --`); PG blokuje sekrety wpisane w linię komendy.
- Per repo: `pg.tier_floor`, `pg.phase`, blok granic modułów w `docs/ARCHITECTURE.md`, matryca QA w `docs/CRITICAL-PATHS.md`, `docs/PRIVACY.md`.
- Rubryki recenzentów w `agents/*.md` — dopisz własne blizny do `pg/cases.md` i odwołuj się do ich `rule_id` z rubryki.

---

## Uczciwe granice

- Auto-merge opiera się na dowodzie probabilistycznym: jeden recenzent LLM w CI (podatny na prompt injection z diffu, bez k-z-n) plus recenzja lokalna; agent z prawem push może zmienić workflow w porzuconym PR i odczytać sekret. Przeczytaj [pg/known-limits.md](pg/known-limits.md), zanim to włączysz; wyłącznik to jeden plik.
- Zbudowane i sprawdzone w skali MŚP (dziesiątki repo, jeden właściciel, dziesiątki tysięcy linii), nie hyperscale.
- Doktryna i rubryki są po polsku; protokół i komunikaty blokad są dwujęzyczne.
- Agenci-recenzenci kosztują tokeny (T2 ≈ 4×, T3 ≈ 8–10× kosztu jednej recenzji diffu); bramki 0-tokenowe idą pierwsze, żeby agenci nigdy nie widzieli czerwonego lintu.
- Część bramek zależy od tego, czy repo ma to, co sprawdzają (`tsconfig.json`, blok w `docs/ARCHITECTURE.md`, `CRITICAL-PATHS.md`); bez tego pomijają się **i logują pominięcie**.
- Sprawdzacze języków ufają katalogowi bez gita pod zaufanym korzeniem (lokalny projekt właściciela) i forkowi na koncie właściciela bez remote `upstream`; oba przypadki są w [pg/known-limits.md](pg/known-limits.md). Obcy kod trzymaj poza zaufanymi korzeniami.
- System był pisany przez agentów AI pod tymi samymi bramkami, które opisuje. Nie jest skończony; jest obudowany inżynierią przeciw własnym trybom awarii, jawnie.

## Podziękowania

Warstwy stacku i 131 bazowych narzędzi w `skills/architecture-advisor/assets/stack-picker.html` idą za publicznym Stack Pickerem Arjaya McCandlessa (arjaythedev.com/stack-picker); nazwy narzędzi należą do ich właścicieli, opisy i opcje rynkowe są tego projektu.

## Licencja

MIT — © 2026 Kamil Jan. Źródła badań stojących za regułami są cytowane w `prompt-protocol.md`, `pg/*.md` i `hooks/prompt-guard.js`.
