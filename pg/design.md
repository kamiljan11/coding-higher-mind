# PG · DESIGN — przed pierwsza linia kodu (2026-09-05)

Kiedy: PG-core 7D (duza zmiana) / 7N (nowy projekt) albo gdy diff wprowadzi nowy katalog, tabele, endpoint,
zaleznosc lub integracje. Wynik: T0-T1 = 8-15 linii W ODPOWIEDZI (nie w glowie); **T2+ = plik `docs/designs/YYYY-MM-DD-<nazwa>.md`
ze szablonu `templates/repo/docs/designs/TEMPLATE.md`** (P2+P9, 2026-11-01: czat ginie po kompakcji, plik przezywa i da sie go
zrecenzowac; sekcje „Zalozenia, ktore zmiana uniewaznia” i „Ryzyka” obowiazkowe) + ADR, gdy decyzja jest nieodwracalna.
Przed planem przeczytaj `docs/ARCHITECTURE.md` › Niezmienniki (jesli repo ja ma); plan lamiacy niezmiennik = design + ADR.
Przed projektowaniem uruchom `python3 ~/.claude/bin/ledger-search.py "<2-3 slowa kluczowe>"` (nie cale zdanie: pomiar 2026-11-15, pytanie zdaniem trafia 8/15, slowa kluczowe 8/9; tezy W z kursow, status i mechanizm; 0 tokenow).
Po zapisaniu pliku designu T2+: samoocena wg `pg/plan-rubric.md` (P1-lite; m.in. `bin/plan-refs-check.js`), wynik w jego
sekcji „Status recenzji”, PRZED kodem.
Dlaczego: „tygodnie kodowania oszczedzaja godziny planowania"; koszt bledu rosnie z faza; 7D bylo proza
i nie bylo wypelniane (ADR = 0 w 6/7 repo, audyt 2026-09-05).

## A. PRD-lite (dzial: Product) — 4 linie
1. **Problem i dla kogo** (rola uzytkownika, nie „system ma").
1b. **Target user** (2026-10-10, proces z filmu): jedna konkretna persona — rola, urządzenie (telefon w warsztacie? biurko?), kontekst (pośpiech, rękawice, słaby zasięg). Z tego wynikają viewport i scenariusze w `docs/CRITICAL-PATHS.md`. Prototyp/T0-T1: „nie dotyczy" dopuszczalne.
2. **Kryterium akceptacji** — obserwowalne: „mechanik widzi X po Y", „faktura ma Z".
2b. **Sposób sprawdzenia — ZANIM powstanie kod** (2026-10-10): komenda albo scenariusz, który udowodni kryterium (test e2e Playwright / `qa-matrix.js` / zapytanie SQL / `curl`). Bez tego „done" jest deklaracją. Prototyp/T0: „nie dotyczy" jawnie.
3. **Non-goals** — czego celowo NIE robimy teraz (prawo Zawinskiego; YAGNI feature'ow).
4. **Metryka sukcesu + event** — skad bedziemy wiedziec, ze zadzialalo (dzial: Analytics). Brak metryki = brak eventu w kodzie = OK, ale jawnie.
5. **Sponsor, budzet, ROI** (software-house „Inzynier 2027 vs Klepacz Taskow", 2026-09-12): kto placi i przed kim sie z tego rozlicza; ile budzetu/limitu zostalo; ktory modul stoi NAJBLIZEJ przychodu — ten idzie pierwszy. Zmiana, ktora nie przybliza do zwrotu, to pytanie „czy w ogole budowac?", nie task do zamkniecia.
6. **Rachunek zamiast gustu**: koszt budowy + utrzymania vs wartosc; alternatywa NIE-kodowa (instrukcja dla pracownika klienta, gotowy komponent, no-code, „nie robic") nazwana i odrzucona z powodem. Proces obslugujacy 2 przypadki brzegowe miesiecznie = kwadrans pracy czlowieka, nie 2 miesiace kodu.
6b. **Lokalnie, gdzie sie da (koszty produkcyjne; uzytkownik 2026-12-05, ADR-0023, observe)**: dla kazdej czesci, ktora ma gdzies biec (bramki jakosci/CI, cron, przetwarzanie wsadowe, generowanie, kopie, srodowisko testowe), pytanie w tej kolejnosci: (1) czy moze biec lokalnie (laptop albo maszyna klienta) BEZPIECZNIE i SENSOWNIE; (2) jesli nie — nazwij powod z listy: hosting produkcyjny, publiczny endpoint, praca gdy laptop spi (nazwij KTORY przebieg i o ktorej godzinie), izolacja od niezaufanego kodu (publiczne repo / forki), zespol albo klient bez dostepu do tego komputera, wymog klienta; (3) dopiero wtedy platna usluga, z cena miesieczna w ADR i limitem. Platny przebieg, ktory powtarza to, co juz robi lokalna bramka, wymaga powodu albo PRZENOSI SIE na wlasny runner. WYJATEK: bramka CI jako swiadek obcy wykonawcy (`pg/models.md` › sygnal obcy) nie znika nigdy — regula zmienia tylko to, GDZIE biegnie (wlasny runner zamiast platnych minut), nie CZY biegnie; „czerwone CI = nie mergujemy” obowiazuje bez zmian. Wlasny runner NIGDY wprost na komputerze z sekretami (laptop: most sekretow, `~/.claude`, klucze, grupa docker = root) — tylko w odizolowanej maszynie wirtualnej i na warunkach z ADR-0023 (repo prywatne, tylko joby bez sekretow, tylko `pull_request`, galaz domyslna zawsze na runnerze hostowanym, check wymagany do scalenia tez zostaje na hostowanym — runner w maszynie wirtualnej daje tylko wczesny, niewymagany sygnal). Powod „bo tak jest w szablonie” nie jest powodem.
7. **Rynek, gdy funkcja jest widoczna dla klienta klienta**: 1 search, 5 minut — jak ten sam problem rozwiazuje konkurencja klienta; jesli lepiej, STOP i sygnal w gore zamiast konczenia w ciemno rzeczy, o ktorej juz wiadomo, ze powstaje przestarzala.

## B.0 Cel architektury (dzial: Architecture) — 3-4 linie, RAZ na projekt, zanim powstanie macierz obszarow (2026-10-11)
Pytanie: „czy architektura ma konkretny cel i czy zespol go zna?”. PRD-lite (A) mowi, po co jest PRODUKT; B.0 mowi, czemu
podporzadkowane sa decyzje TECHNICZNE. Bez tego kazdy obszar macierzy (G) optymalizuje „wszystko”, a konflikty (cache vs spojnosc,
koszt vs region, szybkosc dostawy vs izolacja) rozstrzyga gust sesji.
1. **Cel: 1 zdanie** — co architektura ma umozliwic biznesowo, z liczba (z A.1/A.5): „mechanik zamyka zlecenie z telefonu w 2 min, faktura tego samego dnia”.
2. **Ranking 2-3 priorytetow** (atrybuty jakosci w KOLEJNOSCI, kazdy mierzalny): np. 1. izolacja danych organizacji, 2. zmiany tresci przez klienta bez deployu, 3. koszt < 200 zl/mies. Remis = brak rankingu.
3. **Swiadomie poswiecamy** — co jest gorsze, zeby 1-3 dzialaly (offline, skala > N, multi-region). To lista „nie potrzebujesz jeszcze” z uzasadnieniem.
4. **Gdzie zyje i kto go zna:** sekcja `## Cel architektury` w `docs/ARCHITECTURE.md` (szablon). `arch-check --brief` wstrzykuje ja na starcie KAZDEJ sesji (zespol = uzytkownik + agenci; takze w repo bez macierzy). ADR podaje numer priorytetu (szablon), uzasadnienie wiersza macierzy moze go wskazac (konwencja, nie egzekwowane), konflikt obszarow = wygrywa wyzszy priorytet. Brak sekcji = problem `no-goal` w arch-check: obecny juz na poczatku sesji = tylko lista (stare repo, naprawa na „napraw”); powstaly w tej sesji (nowe repo) przy `pg.sd_matrix: required` = blokada stop-gate [arch-drift]. „Z liczba” i „mierzalny” to norma recenzji (product-reviewer), nie regex.

## B. Mini-design (dzial: Architecture) — 5 linii
1. **Podejscie + jedna ODRZUCONA alternatywa z powodem** (koszt/ryzyko/boring tech: 3 zetony innowacji na projekt).
1b. **Najpierw zrob zmiane latwa, potem latwa zmiane** (Kent Beck; III prawo: adaptowalnosc > perfekcja, 2026-10-11): jesli zmiana
   wymaga dotkniecia > 3 plikow w roznych katalogach albo obejscia istniejacej struktury -> NAJPIERW refaktor przygotowawczy
   (osobny commit/PR, zero zmian zachowania, testy zielone przed i po), POTEM sama zmiana. Dozwolone przy ZAKRESIE: to kod,
   ktorego dotykasz w tym zadaniu, nie sprzatanie historii. Adaptowalnosc != abstrakcje na zapas: „puste sloty” tylko dla
   tego, co klient poprosi za 3 miesiace (B.2), reszta = NIE TERAZ z sygnalem powrotu.
2. **Model danych i granice**: ktore tabele/moduly; co jest DANE (edytowalne przez klienta) vs KOD; co klient poprosi za 3 miesiace -> puste sloty teraz.
3. **Blast radius**: kto to wola, co jeszcze czyta te dane, ktory tier wg `hooks/lib/risk-tier.js` (`node ~/.claude/hooks/lib/risk-tier.js <root> <pliki>`).
4. **Rollback**: odwracalne? feature flag? migracja DWUETAPOWA (add-nullable -> backfill -> constraint), kompatybilna z poprzednia wersja kodu przez 1 deploy.
5. **Co bedzie w logach, gdy sie wysypie**: komunikat z kontekstem (org, id, powod), correlation id, alert.
5b. **Widok**: zmiana dodaje kontener, magazyn, kolejke, integracje albo role? -> delta C2 (i C1 przy nowej integracji/roli) w designie i w `docs/ARCHITECTURE.md` w tym samym PR; nowy przeplyw integracji -> sequence, nowe tabele -> ER (`~/.claude/pg/diagrams.md` › Katalog). Nic z tego -> „widok bez zmian”.
Paradygmat wg `pg/paradigm.md`: functional core / imperative shell; klasy tylko dla stanu z niezmiennikami.

## B+. Pojemnosc i tryby awarii (dzial: Architecture; kurs system design, 2026-10) — 5 linii, T2+ albo nowa kolejka/cache/realtime/integracja
6. **Pojemnosc na serwetce** (`~/.claude/skills/architecture-advisor/references/sd/capacity.md`): uzytkownicy -> DAU -> akcje/dzien -> QPS sredni i szczytowy, storage/rok, transfer/dzien, liczba SEKWENCYJNYCH round tripow sciezki krytycznej. Zalozenia nazwane jako zalozenia; liczba bez zrodla = [NIEPEWNE]. Wynik: najwezsze gardlo + jeden sygnal „zaczyna bolec” (metryka/prog) + lista „nie potrzebujesz jeszcze”.
7. **Spojnosc per przeplyw**: kazdy przeplyw przez cache, replike, indeks wyszukiwania, Realtime lub kolejke — C (platnosci, uprawnienia, stany) czy A (katalog, feed)? Co widzi uzytkownik przy nieswiezych danych? Decyzje stanu czytaj z bazy, nie z cache (`~/.claude/skills/architecture-advisor/references/sd/02 › Spójność per przepływ`).
8. **Tryby awarii zaleznosci**: dla KAZDEJ zewnetrznej zaleznosci (payment-gateway, Twilio, Resend, LLM, Woo) — timeout, retry (tylko idempotentne, backoff+jitter, limit prob), komunikat dla uzytkownika, kill switch w RUNBOOK (`~/.claude/skills/architecture-advisor/references/sd/05 › Zależności zewnętrzne`).
9. **Powtorzenia i wyscigi**: kazdy zapis, ktory moze przyjsc 2x (webhook, zadanie, retry klienta) ma klucz idempotencji; check-then-act jest atomowy w bazie (UNIQUE / ON CONFLICT / UPDATE z warunkiem / FOR UPDATE), nie w kodzie (`~/.claude/skills/architecture-advisor/references/sd/05 › Idempotentność i deduplikacja`, `sd/05 › Współbieżność i wyścigi`). Test: to samo zdarzenie 2x -> jeden efekt.
   Pkt 8-9 przechodzisz katalogiem `docs/architecture/failure-modes.md` (FM1-FM15: siec, API, zaleznosci, ludzie, ruch, dane, czas, pieniadze, offline) — kazda obrona z testem; ops-reviewer #9 sprawdza test sciezki bledu w diffie.
10. **„Nie potrzebujesz jeszcze” jest decyzja**: kolejka, cache, realtime, silnik wyszukiwania, replika, shard, podzial na uslugi, ktorych NIE dodajemy — 1 linia w ADR z sygnalem powrotu (`architecture-advisor`, `tradeoff-catalog`); dodanie czegokolwiek z listy bez nazwanego OBECNEGO problemu = pytanie „czy w ogole budowac?”.

## C. Threat-model-lite (dzial: Security) — STRIDE w 6 pytaniach, tylko T2+
| Litera | Pytanie | Domyslna odpowiedz floty |
|---|---|---|
| S poofing | kto moze udawac kogo? (org, rola, webhook bez podpisu) | auth.uid() + org w RLS; webhook = weryfikacja podpisu |
| T ampering | co mozna zmienic, czego nie powinno (cena po stronie klienta, status zlecenia, kwota)? | ceny/kwoty liczone po stronie serwera; policy WITH CHECK |
| R epudiation | czy wiemy kto/kiedy zmienil? | audit log / `updated_by` |
| I nfo disclosure | jakie PII/ceny zakupu/tokeny moga wyciec (logi, URL, CSV, historia gita)? | brak PII w logach/URL; gitleaks; ceny zakupu nie do klienta |
| D oS | co ma limit (rate, koszt AI, rozmiar uploadu)? | rate-limit na auth/platnosci; cap kosztu AI per org |
| E levation | czy mozna dostac wiecej niz rola (DEFINER, service_role w kliencie, brak org-check)? | `bin/sql-migration-lint.js --strict`; service_role nigdy w kliencie |
Nowa tabela z FK do encji tenantowej => `org_id` albo trigger `%same_org%` + **test negatywny cross-tenant w tej samej zmianie** (przypadek S06/IDOR).

## D. Decyzje „miekkie", ktore wracaja jako reklamacje (UX / i18n / a11y / Privacy / FinOps) — checkbox
- [ ] Stany UI: empty / loading / error / offline / brak uprawnien — kazdy fetch ma 3 stany.
- [ ] Teksty przez slownik (IS/PL/EN), waluta wg `organizations.currency` (ISK bez groszy, PLN z groszami), daty w strefie klienta.
- [ ] a11y: klawiatura, label na kazdym polu, kontrast, focus — `axe` w e2e dla T2 UI.
- [ ] PII: co zbieramy, po co, jak dlugo (retencja), czy w fixture'ach sa dane syntetyczne.
- [ ] Koszt: AI/API per org ma cap i alert; nowa zaleznosc chmurowa ma cene w ADR i powod, czemu nie lokalnie (A.6b).
- [ ] Serwer MCP / narzedzia dla agenta: kilka scalonych narzedzi pod zadania uzytkownika, nie 1:1 z endpointami API. Kazda nazwa narzedzia trafia do kontekstu KAZDEJ sesji (rea: 170 narzedzi = 5 206 zn ~ 1,5k tok w kazdej sesji z podlaczonym rea, pomiar transkryptow 2026-11-04; wiersz `narzedzia mcp rea` w `bin/context-budget.py` to mediana, takze z sesji bez rea), a model gorzej wybiera z dlugiej listy. Szablon `skills/mcp-builder` (plugin konta) mowi „comprehensive API coverage” — w PG wygrywa ta regula (AI_DEVS 4, propozycja #8 w notatce vaultu `Knowledge/AI_DEVS 4/AI_DEVS 4 vs PG 2026-11-03.md`).
- [ ] Deploy path: Lovable (Publish reczny, edge fn NIE z pusha) vs Vercel (push = deploy) — zapisz w README.
- [ ] Cache: kazda mutacja ma inwalidacje (`invalidateQueries` / `revalidatePath` / `router.refresh`); „u mnie widac stare dane" = klasa bledow, nie przypadek (takze CDN/DNS resolver).
- [ ] PII: nowa kolumna/pole osobowe ma wiersz w `docs/PRIVACY.md` (dana, cel, retencja, procesor, jak usunac); dane klienta do AI/API zewnetrznego tylko z wpisanym procesorem.
- [ ] Sciezki krytyczne: nowy flow uzytkownika = wiersz w `docs/CRITICAL-PATHS.md` (persona, kroki, oczekiwany wynik) — inaczej QA nie ma czego klikac.
- [ ] „U mnie dziala" != done (software-house 2027): sciezka krytyczna przechodzi na viewporcie `mobile-budget` (360x640) z matrycy `docs/CRITICAL-PATHS.md`, a nie tylko na monitorze deva; stary Android z slabym zasiegiem to klient klienta, ktory ma zaplacic — nie edge case do olania. Brak sprawdzenia = napisz to jawnie w raporcie.

- [ ] Skala i awarie: mini-design ma szacunek QPS/storage i budzet opoznien (nie „skalowalne”); nowa zewnetrzna zaleznosc ma timeout + retry + komunikat; nowy publiczny endpoint/formularz ma limit (rate limit) i cap kosztu AI/SMS per org.

## E. ADR — kiedy obowiazkowy
Nowa zaleznosc runtime · nowa tabela/schemat · nowy modul/granica · zmiana auth/platnosci/i18n · wybor dostawcy (payment-gateway vs Stripe, Resend vs Twilio) · odejscie od `paradigm.md` · dodanie kolejki/cache/realtime/silnika wyszukiwania/repliki · swiadome „nie dodajemy” dla czegos z tej listy (1 linia).
Szablon: `templates/repo/docs/adr/0000-template.md`. Tresc w kolejnosci swiadomej decyzji: kontekst -> kryteria -> macierz (warianty z "nic nie zmieniamy", kryteria z driverow, wagi w % wg profilu kontekstu wpisane PRZED ocena, ocena 1-5 z powodem w kazdej komorce, komentarze) -> ryzyka -> decyzja -> wykonanie (spike / PoC / kontrolowane obciazenie / canary + rollback) -> przeglad skutkow w dniu z naglowka (latencja, error rate, koszt, utrzymanie) -> sygnal powrotu. Dokumenty wejsciowe i wyjsciowe decyzji: `docs/architecture/` (README = mapa: quality-attributes z profilami wag, capacity, obszary, risks, roadmap) — przed decyzja CZYTAJ, po decyzji ZAPISUJ. Bramka: stop-gate `arch` (T2+) BLOKUJE od 2026-10-04 — sygnaly (nowa zaleznosc, CREATE TABLE, nowy plik infra) i wymog trade-offu nowego ADR zyja w `hooks/lib/arch-signals.js`, granice wykrywania w `pg/known-limits.md` › 2026-10-04 (m.in. integracja bez nowej zaleznosci NIE jest wykrywana). Statusy i cykl zycia (1 ADR = 1 decyzja, odrzucone/przestarzale/zastapione z linkiem w obie strony): komentarz w szablonie.

## F. Dzien 0 (nowy projekt) — kolejnosc, nie lista zyczen
1. `architecture-advisor` (skill) -> stack boring, tier ryzyka projektu, hosting (Vercel domyslnie; Lovable tylko na zyczenie klienta).
2. Model danych + granice modulow + RLS od dnia 0 (nie doklejana). Multi-tenant? -> `org_id` wszedzie + trigger.
2b. **Widoki C1 Context + C2 Container PRZED pierwsza linia kodu** w `docs/ARCHITECTURE.md`, w kazdym nowym repo (uzytkownik 2026-11-22: „czlowiek by musial sobie narysowac zanim zacznie budowac”; T0/T1 = minimalne, kilka wezlow; szablon; `state: target`, potwierdzone po pierwszym deployu). Podpowiedz, bez blokady (observe). Katalog widokow i kontrakt: `~/.claude/pg/diagrams.md`.
3. `mas-quality-init.ps1` -> CI, CLAUDE.md (tier, paradygmat), ADR, PR template, eslint strict, tsconfig base.
4. Auth, platnosci, i18n, **audit log** (kto/co/kiedy — tak/nie z powodem; faktury/KSeF/medycyna = wymog prawny, dorobienie po fakcie = przepisanie) = decyzje jawne teraz (nie da sie ich tanio cofnac).
5. Pipeline dziala PRZED feature'ami: deploy + CI + error tracking + smoke e2e + `docs/CRITICAL-PATHS.md` (choc 1 sciezka).
6. YAGNI dla feature'ow, NIGDY dla granic — ale granica = modul ukrywajacy decyzje, ktora sie zmieni (Parnas: schemat tabeli, dostawca), a nie warstwa techniczna „na zapas": vertical slice + `api.ts` per slice + adaptery dostawcow od poczatku w fazie `mvp`/`production`; w `prototype`/`poc` tylko adaptery dostawcow, slice przy 2. realnej zmianie tej samej decyzji (`pg/paradigm.md` › Kryterium podzialu i › Kiedy NIE dzielic; karta `sd/01 › Dekompozycja wewnatrz monolitu`).
7. **Faza i wlasnosc w CLAUDE.md od dnia 0**: `pg.phase` (prototype/poc/mvp/production — prototyp NIE jest produktem; kod z Lovable/Bolta = prototyp, nie punkt startowy; promocja do production = PRR), `pg.ownership` (kto ma prawa: LICENSE + SCOPE/ACCEPTANCE dla repo klienckich), `pg.sla` (klasy SEV w RUNBOOK).
8. **Srodowiska z WLASNA baza**: prod + staging (2. projekt Supabase albo Branching) od dnia 0; `.env.local` nigdy na ref prod (`bin/env-ref-gate.js`); UAT = klient klika na preview i odbiera etap (`docs/ACCEPTANCE.md`). Prototyp bez uzytkownikow moze miec `pg.single_env: true` — jawnie.
9. **Backup zanim pojawi sie pierwszy realny rekord**: plan (Supabase Pro/PITR albo `pg_dump` cron) + pierwszy restore drill (`bin/backup-drill.py`) z data w RUNBOOK. Supabase Free = brak PITR = decyzja, nie przeoczenie.
10. **Nowy jezyk = najpierw petla weryfikacji, potem kod** (2026-10-26): ZANIM powstanie pierwszy plik w jezyku, ktorego PG jeszcze nie sprawdza, (a) kompilator/linter zainstalowany po weryfikacji bezpieczenstwa (CLAUDE.md › Instalacja), (b) wpis w `hooks/lib/lang-checkers.js` (CHECKERS + TOOLS) z testem w `bin/test_lang_checkers.js`, (c) krok w `templates/repo/.github/workflows/quality.yml`, (d) runner testow w CI. Lista obslugiwanych jezykow i narzedzi zyje TYLKO w `lang-checkers.js`. Luka jest widoczna: plik bez sprawdzacza = `skipped: no checker for .ext` w `gates.jsonl`, a `guard_health` wypisuje takie rozszerzenia i brakujace narzedzia.

## G. Macierz obszarow system design (dzial: Architecture; audyt sd-course-coverage 2026-10-06) — artefakt, nie odpowiedz w czacie
Dlaczego: bez macierzy nie da sie odroznic „swiadomie nie dotyczy" od „przeoczone" (tender-app 2026-10: rate limiting i real-time pominiete bez decyzji); B+ dziala tylko od T2, a drzwi jednokierunkowe (ID, pliki, tozsamosc, region) nie czekaja na tier.
- **Lista obszarow:** `~/.claude/pg/sd-areas.json` — 37 obszarow kursu w 12 grupach + grupa `stack`: 25 warstw narzedzi `stack-*` (frontend … wysylka; karta `stack-catalog.md`, artefakt Stack Picker https://claude.ai/artifact/CaWzJDJ4iikuxtnh2FZooD — nic nie jest wybrane z gory, rynek PL/UE/globalny/IS) = 62 wiersze (id, karta, `one_way`, warianty). `mas-quality-init.sh` tworzy pusty `docs/architecture/obszary.md` przy bootstrapie. Szablon tabeli: `node ~/.claude/bin/sd-matrix-lint.js --template > docs/architecture/obszary.md`.
- **Kiedy:**
  - nowy projekt (7N) od fazy `mvp` = wszystkie 62 wiersze (37 obszarow + 25 warstw stack); `prototype`/`poc` = bez `pg.sd_matrix: required`, tylko 9 drzwi jednokierunkowych rozstrzygnietych w ADR albo obszary.md (proporcjonalnosc, 2026-10-14);
  - wybor/zmiana narzedzia, dostawcy, platnosci, hostingu = wiersze grupy `stack` (`--groups stack`);
  - repo z macierza sprzed 2026-10-10 (37 wierszy) przy wlaczaniu `pg.sd_matrix: required`: najpierw dopisz 25 wierszy `stack-*` (`node ~/.claude/bin/sd-matrix-lint.js --template --groups stack | grep "(stack-" >> docs/architecture/obszary.md` albo eksport z artefaktu), inaczej lint = 25x brak-wiersza;
  - duza zmiana (7D), nowa tabela, endpoint, zaleznosc lub integracja = wiersze grup, ktorych dotyka diff (`--groups g1,g2`);
  - wiersze `one_way: true` (9 drzwi jednokierunkowych z `sd-areas.json`: `databases` model danych, `id-generation` ID, `object-storage` pliki/bucket, `auth` tozsamosc, `api-design` kontrakt API, `microservices-monolith` podzial na uslugi, `dns-routing` DNS/domena, `multi-region-dr` region+DR, `cloud-building-blocks` dostawca/klocki chmury) = ZAWSZE, niezaleznie od tieru.
- **Plik w repo projektu:** `docs/architecture/obszary.md`, jedna tabela:
  `| Obszar (id) | Status | Decyzja / uzasadnienie | Dowod | Sygnal powrotu |` — komorka obszaru `Nazwa (id)`.
- **Status** ∈ {`DECYZJA`, `NIE DOTYCZY`, `NIE TERAZ`}; kazdy wymaga tekstu w „Decyzja / uzasadnienie", a ponadto:
  - `DECYZJA` -> **Dowod**: plik, komenda albo liczba (`supabase/migrations/…`, `rg -n …`, „~3 QPS szczyt");
  - `NIE TERAZ` -> **Sygnal powrotu**: mierzalny prog z liczba („> 50 req/s na /api/chat", „10 tys. wierszy w orders", „p95 > 800 ms");
  - `NIE DOTYCZY` -> uzasadnienie, czemu produkt tego nie ma („brak wyszukiwania w produkcie").
- **Jak wypelniac:** narada obszarow w skill `architecture-advisor` (sekcja „Narada obszarow (mikro-agenci)") — po 1 agencie na grupe, kazdy dostaje TYLKO swoje obszary i karty, sesja skleja tabele. Proste repo / jedna grupa = sesja glowna sama, ta sama tabela.
- **Bramka 0-tokenowa:** `node ~/.claude/bin/sd-matrix-lint.js --repo . [--groups …]` (exit 0 komplet, 1 braki z lista, 2 brak pliku/blad uzycia). Stop-gate: linia `pg.sd_matrix: required` w CLAUDE.md repo => przy T2+ blok `[obszary]` do kompletu (pelna macierz); bez linii (domyslnie, decyzja uzytkownika 2026-10-10: bezpiecznie, ale lekkie ryzyko dozwolone) = przy T2+ podpowiedz BEZ blokady, tylko o brakujacym pliku albo otwartych drzwiach jednokierunkowych; reszta moze czekac jako NIE TERAZ, cisza gdy drzwi rozstrzygniete.
- Macierz nie zastepuje ADR (E): wiersz `DECYZJA` dla drzwi jednokierunkowych wskazuje ADR w kolumnie Dowod.
- **Zgodnosc z macierza (decyzja uzytkownika 2026-10-11):** `node ~/.claude/bin/arch-check.js --repo .` (0 tokenow) = luki + drift (technologia w zaleznosciach/plikach/kodzie vs wiersz: `NIE DOTYCZY`/`NIE TERAZ` albo `DECYZJA` bez wzmianki) + nieaktualne dowody (`plik:linia`, ktorego juz nie ma). Kazdy problem ma propozycje naprawy.
  - Start sesji w repo: SessionStart dopisuje 1-3 linie `[ARCH]`, tylko gdy sa problemy. Stare problemy = lista; naprawa dopiero na „napraw architekture" (ZAKRES).
  - Drift zrobiony W TEJ SESJI (`--since-shas`/`--since HEAD --new-only`): repo z `pg.sd_matrix: required` = blokada Stop `[arch-drift]` (agent cofa zmiane albo aktualizuje wiersz; zmiana decyzji = ADR); bez tej linii = podpowiedz. Szablon nowego repo ma te linie (twardo w nowych, podpowiedzi w starych).
  - Skala: `--signals` wypisuje sygnaly powrotu wierszy `NIE TERAZ` (karta 03 › Drabina skalowania). Pomiar metryk produkcji = osobna decyzja, poza tym skryptem.
