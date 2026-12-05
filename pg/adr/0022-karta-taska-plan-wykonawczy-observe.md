# ADR-0022: Karta kroku planu wykonawczego i straznik w trakcie (observe)

Data: 2026-12-05 | Status: przyjete (zlecenie uzytkownika 2026-12-04 przez orkiestratora; fraza ALLOW_CONTROL_PLANE 2026-12-05) | Przeglad: 2026-12-22

**Kontekst:** uzytkownik 2026-12-04: „chodzi o to zeby cos pilnowalo czy wgl te taski sa dobrze prowadzone i co to znacza”.
PG ocenia kod (rubryki recenzentow) i design przed kodem (`pg/plan-rubric.md`, `bin/plan-refs-check.js`, P1-lite). Planu
**wykonawczego** (checklista przepiecia, runbook, lista krokow na zywej maszynie) nie sprawdzalo nic: `pg/prr.md` mial tylko
P8 (RUNBOOK ma 4 sekcje) i P16 (backup). Bledy takiego planu wychodza na maszynie klienta i czesto sa nieodwracalne.
Przypadek: client-app-orders #116 `docs/cutover/CHECKLIST.md` (2026-12-05): 30 krokow, 20 w klasie ryzyka; pola `Po co` i
`Gotowe gdy` 0/30, `Kontrola` 2/30, `Stop` 23/30, `Powrót` 25/30; kroki 7.1, 7.3, 7.4 bez stopu i powrotu (odsylacz „jak 2.1–2.5”).

**Decyzja:**
- Wlasciciel reguly: `pg/prr.md` P19 (plan wykonawczy = czesc gotowosci do wdrozenia). Konsumenci odsylaja: rubryka
  `agents/ops-reviewer.md` pkt 11, `bin/task-card-check.js`, `bin/pg-slice.js` (`cutover/`, `CHECKLIST.md`, `CHECKLIST-*.md` -> rola ops).
- Karta kroku: `Po co:`, `Gotowe gdy:`, `Kontrola:` (komenda + oczekiwany wynik + co = FAIL), `Stop:`, `Powrót:`; opcjonalnie
  `Zależy od:` (domyslnie kolejnosc = numeracja).
- Krok w klasie ryzyka (siec na zewnatrz, dane, dostep, sekrety, DNS, pierwsze polaczenie, wysylka do ludzi; jawne regexy
  w skrypcie) ma komende,
  a bez konkretnego powrotu znacznik `BEZ POWROTU` (punkt bez powrotu nazwany przed jego przekroczeniem).
- Straznik w trakcie: `--progress` — krok zrobiony (`[x]`, `Status: ZROBIONE|DONE`) bez `Dowód:` z data i komenda,
  albo zrobiony przed niezrobionym bez `Pominięty:` = sygnal. Uruchamia sesja wykonujaca albo orkiestrator przy raporcie
  postepu (0 tokenow). Bez hooka: proporcjonalnosc (blokada dopiero po incydencie, CLAUDE.md › ZAKRES).
- Exit: 0 karta kompletna, 1 braki albo `PARTIAL-PARSE` (lista numerowana/checkbox poza rozpoznanymi krokami = czesc planu
  nieoceniona), 2 blad narzedzia albo 0 rozpoznanych krokow (nie umiem zmierzyc != plan dobry).

**Odrzucone:** sekcja w `pg/plan-rubric.md` — ta rubryka dotyczy designu przed kodem i ocenia ja autor; plan wykonawczy
ma inny cykl (wykonanie krok po kroku na zywej maszynie) i inne ryzyko (nieodwracalnosc), wiec inny wlasciciel.
Hook na kazdy zapis planu — za drogo wobec jednego przypadku (proporcjonalnosc).

**Kryterium przegladu 2026-12-22:** liczba planow ocenionych w recenzjach (bez nowego logu: `rg -l '"rule_id": ?"(PLAN-STEP-NO-CARD|NO-RETURN-NOT-MARKED|RISKY-STEP-NO-COMMAND|DONE-WITHOUT-EVIDENCE|ORDER-SKIP)"'
~/.cache/pg-review-*/findings.ops.json` — tylko findings o planach, nie recenzje samego narzedzia; + wiersze w `logs/review-outcomes.jsonl`) i reczna ocena trafien `NO-RETURN-NOT-MARKED` (pierwszy
przypadek: 3 trafne, 1 falszywy — tabela bramki 7.6, nie akcja). Falszywe > 50 % -> zawezic klasy ryzyka. Pola `Po co`
i `Gotowe gdy` w nowych planach < 50 % po przegladzie -> szablon planu w `templates/repo/docs/`.

**Znane granice:** skrypt widzi obecnosc pol, nie ich jakosc (czy `Powrót` naprawde cofa rekord DNS, czy „tylko do przodu”
to punkt bez powrotu) — to recenzent ops pkt 11. Format kroku: `**N.N Tytul**` albo `## Krok N`; inny format = exit 2. Pola: etykieta na poczatku linii (wciecie,
`- `, `- [x] `, `1. `, komorka tabeli), po `**` albo po koncu zdania; CRLF normalizowany; linia przycinana do 2000 znakow.
Dowód = data pelna (ISO albo DD.MM.RRRR) i komenda w samym polu. `PARTIAL-PARSE` liczy tez listy niebedace krokami
(np. wymagania wstepne) — ocenic odsetek na przegladzie.
Klasy ryzyka to slowa kluczowe: wzmianka bez akcji (tabela bramki) daje falszywy sygnal. Pole po koncu zdania jest polem
(karta w jednej linii `Po co: a. Stop: b.` to obslugiwany format), wiec proza z tymi slowami po kropce moze udawac karte.
Pole z sama etykieta albo `?`/`TODO`/`…` = brak (skopiowany szablon). Krok bez `[x]`/`Status: ZROBIONE` nie jest
"zrobiony" dla `--progress` — linia wyniku podaje, ile krokow uznano za zrobione.
