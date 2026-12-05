# Reguly pracy w tym repo (obowiazuja kazdego agenta AI i czlowieka)

## Zanim napiszesz JAKIKOLWIEK nowy kod
1. **Grep first.** Przeszukaj repo czy istniejaca funkcja/util/komponent robi to samo. Jesli tak — uzyj albo rozszerz. Duplikacja logiki = odrzucona zmiana. Wyjatek: podobny kod z ROZNYCH kontekstow (np. walidacja zamowienia vs faktury) to nie duplikacja — scalenie wiaze dwa powody zmiany.
2. Przeczytaj sasiednie pliki modulu, ktory zmieniasz. Trzymaj sie ich konwencji, nie swoich preferencji.
3. Zmiana architektoniczna (nowy modul, zaleznosc, wzorzec, schemat danych) -> najpierw ADR w `docs/adr/`, potem implementacja.

## Podczas pisania
4. **Male atomowe zmiany + Simplicity First.** Jedna logiczna zmiana naraz. Nie mieszaj refaktoru z feature. Nie przepisuj plikow spoza zadania. Najprostsze rozwiazanie, ktore przechodzi testy — zero abstrakcji i zaleznosci "na zapas" (YAGNI).
5. **Testy sa czescia zadania.** Nowa logika = testy w tej samej zmianie (happy path + najgrozniejsze edge case'y).
6. Bezpieczenstwo zawsze: parametryzowane zapytania, walidacja kazdego inputu, authz na poziomie rekordu, zadnych sekretow w kodzie — tylko env.
7. Nie wylaczaj lintera i nie uzywaj `any` / `@ts-ignore` / `eslint-disable` zeby "przeszlo". Napraw przyczyne.
- **Jezyk:** kod, identyfikatory, tabele/kolumny, nazwy plikow, komentarze w kodzie i commity po angielsku, takze gdy rozmowa jest po polsku. Teksty UI przez i18n, dokumentacja dla klienta w jego jezyku. Slowa domeny bez dobrego tlumaczenia (np. `kennitala`) zostaja w oryginale i trafiaja do `docs/GLOSSARY.md`.

## Zanim powiesz "gotowe" (Definition of Done)
8. Uruchom lint + typecheck + testy. Czerwone = nie jest gotowe.
9. Self-review diffa oczami wrogiego recenzenta: co tu sie wysypie o 3 w nocy?
10. Nie commituj z `--no-verify`. Czerwone CI to nie sugestia, to sciana.
11. **Dokumentacja rowna sie kod:** kazda zmiana funkcjonalna -> tytul PR w Conventional Commits (NIE dopisuj `CHANGELOG.md` w kazdym PR — wspolny plik = konflikty rownoleglych PR; CHANGELOG powstaje przy release, pkt 13); zmiana setup/komend/env -> aktualizacja `README.md`; zmiana deploy/ops -> `docs/RUNBOOK.md`.
12. **Flow galezi:** feature branch -> PR -> zielone CI + review -> merge. Nie pushuj prosto na main (wyjatek: stare projekty Lovable, gdzie push do main = deploy). Ten sam temat -> push do istniejacej galezi/PR, nie nowy PR; PR na niezmergowanym PR tylko za zgoda wlasciciela; PR zastapiony innym -> zamknij z linkiem; po merge (squash) galaz jest martwa — dalej od aktualnej galezi domyslnej.
13. **Release:** wersje SemVer; przy wydaniu dopisz sekcje `CHANGELOG.md` z numerem i data, zebrana z PR-ow od ostatniego tagu (`git log vPOPRZEDNI..HEAD --oneline`), tagnij `vX.Y.Z`, push tag (Release robi sie sam).
13b. **Lokalnie, gdzie sie da (koszty):** to, co moze biec lokalnie bezpiecznie i sensownie (bramki, skrypty wsadowe, kopie, srodowisko testowe), biegnie lokalnie; platna usluga dopiero z nazwanym powodem (hosting produkcyjny, publiczny endpoint, praca gdy komputer spi, izolacja od niezaufanego kodu, zespol albo klient bez dostepu do tego komputera, wymog klienta) i cena miesieczna w ADR. CI nie znika: jest niezaleznym swiadkiem i „czerwone CI = sciana” (pkt 10) obowiazuje — zmienic mozna tylko to, gdzie biegnie, nie czy biegnie. Wlasny runner CI nigdy na komputerze z sekretami (tylko odizolowana maszyna wirtualna, na warunkach z reguly). Pelna regula: PG `pg/design.md` A.6b.

## PG v3 (2026-09-05): tier, paradygmat, dzialy
- `pg.tier_floor: T1` <!-- T2/T3 dla repo z pieniedzmi/PII/multi-tenant; stop-gate podnosi tier z diffu, nigdy nie obniza -->
- `pg.phase: production` <!-- prototype | poc | mvp | production | maintenance | handoff. Prototyp NIE jest produktem: prototype/poc = sufit T1 (bez review dzialowego); zmiana na production = wypelniona ~/.claude/pg/prr.md w docs/prr/<data>.md w tym samym commicie (bramka bin/phase-gate.js) -->
- `pg.code_lang: en` <!-- kod, identyfikatory, tabele, komentarze i commity po angielsku (UI przez i18n, slowa domeny bez tlumaczenia w docs/GLOSSARY.md); precheck CODE-LANG daje recenzentowi kandydatow, nic nie blokuje. Repo w innej konwencji = usun linie -->
- `pg.ownership: mas-saas` <!-- mas-saas (licencja, kod nasz) | client-transferred (prawa przeniesione, LICENSE z nazwa klienta) | client-licensed (klient korzysta, kod nasz) | oss. Repo klienckie => docs/SCOPE.md + docs/ACCEPTANCE.md obowiazkowe -->
- `pg.sla: internal` <!-- none | internal | contract — klasy SEV i czasy reakcji w docs/RUNBOOK.md; contract = link do umowy -->
- Srodowiska: `.env.local`/preview NIGDY na produkcyjny ref Supabase (`SUPABASE_PROJECT_REF_PROD` w `.env.example`; bramka `node ~/.claude/bin/env-ref-gate.js --repo .`). Brak stagingu = jawne `pg.single_env: true` z powodem.
- QA na zadanie: `docs/CRITICAL-PATHS.md` + `node ~/.claude/bin/qa-matrix.js --repo . --base-url <url>` (rownolegle izolowane instancje persona x viewport x locale) albo dzial `qa-reviewer` (pg-review krok 1b).
- `pg.qa_url: http://localhost:5173` <!-- OPT-IN (narada D-2026-09-12, opcja C): gdy ta linia istnieje I docs/CRITICAL-PATHS.md ma blok json, qa-reviewer jest WYMAGANY na T3 z UI/route/edge fn (stop-gate blokuje). Bez tej linii = tylko ostrzezenie. Wpisz dev server albo staly preview; Lovable bez stalego URL = zostaw zakomentowane -->
- `pg.sd_matrix: required` <!-- nowe repo (decyzja uzytkownika 2026-10-11): macierz obszarow docs/architecture/obszary.md obowiazkowa przy T2+ (bramka [obszary]); drift od niej zrobiony w sesji blokuje Stop (bramka [arch-drift], bin/arch-check.js). Stare repo bez tej linii = tylko podpowiedzi. Proporcjonalnie do fazy (2026-10-14): przy pg.phase prototype/poc USUN te linie (opt-in od mvp) — bramka da wtedy tylko podpowiedz; rozstrzygnij 9 drzwi jednokierunkowych (baza, ID, pliki, auth, API, region/DR, DNS, chmura, monolit vs uslugi) w ADR albo w obszary.md. Przejscie na mvp/production = przywroc te linie (~/.claude/pg/prr.md P12a). -->
- Supabase: klient typowany (Supabase+Vercel: `supabase gen types typescript --linked > src/types/database.ts`; Lovable: typy generuje Lovable w `src/integrations/supabase/types.ts`, bez CLI), `createClient<Database>`, regeneracja po kazdej migracji; przy dwoch relacjach do tej samej tabeli jawne `tabela!fk(...)` w `select` (blizna PGRST201: tsc i vitest z mockiem zielone, blad dopiero w przegladarce — `~/.claude/pg/cases.md:298`).
- Dane osobowe: kazda kolumna PII ma wiersz w `docs/PRIVACY.md` (bramka `pii-inventory-gate.js`); dane klienta do AI/API zewnetrznego tylko z wpisanym procesorem.
- Dlug: nowy `TODO|FIXME|HACK` w kodzie = wiersz w `docs/quality/BACKLOG.md` w tym samym commicie (bramka `todo-ledger-gate.js`).
- Paradygmat: `~/.claude/pg/paradigm.md` — functional core / imperative shell; klasy tylko dla stanu z niezmiennikami; **obcy senior przejmuje repo w 1 dzien** (README 15 min, `docs/ARCHITECTURE.md`, `docs/GLOSSARY.md`, ADR, RUNBOOK).
- Przed planem zmiany przeczytaj `docs/ARCHITECTURE.md` › Niezmienniki; plan, ktory lamie niezmiennik = design + ADR.
- Definition of Done per tier: `~/.claude/pg/dod.md`. Przed deployem: `~/.claude/pg/prr.md`. Incydent: `~/.claude/pg/postmortem.md` (action item = bramka/case).
- Review T2+: skill `pg-review` (finderzy dzialowi -> agregacja -> weryfikator). SQL: `node ~/.claude/bin/sql-migration-lint.js --repo . --strict --since origin/main`. Metryki: `node ~/.claude/bin/fleet-metrics.js --repo .`.
- Lint/TS baseline: `eslint.config.mjs` + `tsconfig.base.json` z szablonu (strict-type-checked, complexity 10, fn <= 60 linii, plik <= 400, switch-exhaustiveness, no-floating-promises).
- Commity: Conventional Commits (hook `commit-msg`); PR wg `.github/pull_request_template.md`.

## Kontekst projektu
<!-- UZUPELNIJ per repo: stack, komendy, pliki wzorcowe -->
- Stack:
- Komendy: `npm run dev` / `npm run build` / `npm run lint` / `npm test`
- Plik wzorcowy komponentu:
- Plik wzorcowy API/serwisu:
