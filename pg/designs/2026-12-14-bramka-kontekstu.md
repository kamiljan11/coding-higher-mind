# Design: bramka wystarczalnosci kontekstu (`CONTEXT`) — 2026-12-14

Zlecenie (uzytkownik 2026-12-14): „dobudujmy do naszego systemu pg highermind taka bramke ktora decyduje czy ai ma
wystarczajaco kontekstu zeby podjac realnie mierzana decyzje lub odpowiedz, jezeli nie to ona sobie sama szuka jak ten
kontekst zbudowac”. Tier z diffu: T2 (hooki). Decyzja: `pg/adr/0025-bramka-kontekstu-observe.md`. Maszyna: laptop.

## A. Cel i kryterium

- Problem: agent odpowiada na pytanie o decyzje / liczbe / stan z tego, co ma w oknie, albo pyta uzytkownika o rzecz, ktora
  lezy na dysku. Regula istnieje jako proza (PG-core 3 read-before-assert, CLAUDE.md „Verify Before Asserting”), bez
  wyzwalacza i bez pomiaru.
- Cel: przy takim pytaniu agent dostaje krotka liste „co rozstrzygam -> jaki dowod -> czego brak -> gdzie to zbudowac”
  i drabine zrodel; kazde odpalenie zostawia slad, z ktorego liczy sie metryke.
- Kryterium (przeglad 2027-01-13, 30 dni): udzial odpalen, po ktorych odpowiedz padla bez zadnego odczytu, spada z
  17 % (8/47, pomiar nizej) ponizej 10 % przy n >= 30; szum wyzwalacza <= 30 % w recznej probie 20 trafien.
- Non-goals: blokada odpowiedzi; model-klasyfikator; ocena, czy odpowiedz jest PRAWDZIWA (tego regex nie zmierzy).

## B. Pomiar przed kodem (laptop, 2026-12-14, tylko odczyt)

`node bin/context-gate-report.js --days 30` (narzedzie z tej zmiany; prototyp w Pythonie dal 45 / 8 na 3182): 246 transkryptow z 30 dni (`~/.claude*/projects`), 3215 promptow czlowieka (bez streszczen
kompakcji, bez promptow agentow). Prototyp klasyfikatora na tekscie po `forClassify` (bez kodu, cytatow, kopert), prompt <= 600 znakow:

| klasa | przyklad z danych | trafien / 30 d | odpowiedz bez zadnego odczytu |
|---|---|---|---|
| DECISION | „co rekomendujesz?”, „ktory model jest najmocniejszy wdl statystyk?” | 19 | 7 |
| MEASURE | „a supabase ile placimy?”, „ile zostalo do konca planu?” | 19 | 0 |
| STATE | „jaki stan”, „czy mamy plan naprawde solidny przenoszenia…” | 9 | 1 |
| razem | | 47 (1,5 % promptow, ok. 1,6 dziennie) | 8 (17 %) |

- Szum wyzwalacza: 8 z 45 trafien prototypu obejrzanych recznie (18 %): „ile” w poleceniu („pokaz, ile trwa video”), tytul filmu „ile kosztuje ai”.
- „Bez odczytu” = 0 wywolan Read / Grep / Glob / Bash / WebSearch / WebFetch / Agent / MCP miedzy promptem a nastepnym
  promptem czlowieka. To sygnal do obejrzenia, nie werdykt: kontekst mogl juz byc w rozmowie.
- Pierwsza wersja wzorcow bez limitu dlugosci dala 136 trafien, z czego ok. 90 to streszczenia kompakcji i wklejki.
  Stad limit 600 znakow (dlugi prompt = brief, ktory sam niesie kontekst).
- Strona WYJSCIA zmierzona tym samym przebiegiem (ostatnia wiadomosc tury): „czekamy na / zablokowane przez” 25 tur,
  bez odczytu 1; „nie mam dostepu / nie jest podlaczone” 29 tur, bez odczytu 2 (oba uczciwe: brak narzedzia). Za malo na hook.
- Czego NIE zmierzono: czy odpowiedzi bez odczytu byly bledne; kont owner-profile/client-app osobno; promptow po angielsku (0 w probie).

## C. Incydenty (proporcjonalnosc)

| data | co sie stalo | zrodlo | zlapalby wyzwalacz z promptu? |
|---|---|---|---|
| 2026-11-19 | wymagania VM dla IT client-app: IT poprawilo 5 z 10 punktow; „nasza strefa DNS” nie istniala | pamiec `client-recommendations-grounded` | nie (polecenie „przygotuj wymagania”) |
| 2026-12-01 | „5.18/12.2 czeka na Excel client-app”, a Excel lezal w `~/Desktop/client-app - maile` od 20.11 | pamiec `client-app-sources-and-red-questions` | nie (teza w raporcie agenta) |
| 2026-11-07 | karta stylow pisana z pamieci modelu, vault mial notatki 35-39 | `pg/cases.md` SAMPLE-GENERALIZED (2) | nie |
| 2026-11 | „Brave Search nie jest podlaczony” bez sprawdzenia narzedzia | `Reflect - reguly.md` › Globalne | nie |
| 2026-11-14 | orkiestrator raportowal liste PR z pamieci (2 juz zmergowane) | `pg/orchestrator/LESSONS.md` #2 | czesciowo („jaki stan”) |
| 2026-11-21 | orkiestrator pytal „czy przesunac X?” kilka razy dziennie | LESSONS #26 | nie |

Wniosek uczciwy: incydentow klasy „teza albo decyzja bez zbudowania kontekstu” jest 6, ale 5 z nich powstalo W TRAKCIE pracy
agenta, nie w odpowiedzi na pytanie. Wyzwalacz z promptu lapie inna, mierzalna czesc klasy (8 odpowiedzi bez odczytu / 30 d).
Dlatego: (1) bramka startuje jako sygnal, bez blokady; (2) drabina zrodel w `pg/context.md` jest napisana pod obie sytuacje
(agent siega po nia takze przed teza „czekamy na…” / „nie ma…”); (3) blokady nie proponuje, bo dla klasy z promptu nie ma incydentu.

## D. Alternatywy i koszt uzycia

| | opis | koszt na prompt | koszt staly | wynik |
|---|---|---|---|---|
| a | stala linia z lista w PG-core, kazdy niebanalny prompt | ok. 140 tokenow x kazdy prompt (ok. 100/dzien) | 0 | odrzucone: 98,5 % promptow jej nie potrzebuje; nadmiar instrukcji obniza jakosc (naglowek `prompt-guard.js`) |
| b | klasyfikator 0-tokenowy w `prompt-guard.js` + linia tylko przy trafieniu + wpis w `gates.jsonl` | 0 bez trafienia; ok. 140 tokenow przy trafieniu (linia 445 znakow) | 1 plik wzorcow | **wybrane** |
| c | skill `context-builder` z drabina zrodel | opis skilla w stalym kontekscie KAZDEJ sesji (ok. 80 tokenow x kazde wywolanie modelu) | utrzymanie skilla | odrzucone jako skill; drabina idzie do `pg/context.md` (0 tokenow, dopoki nieczytana), wskazuje ja linia z (b) |
| d | hook Stop: skan ostatniej wiadomosci pod „czekamy na / nie mam” bez odczytu | 0 tokenow, odczyt ogona transkryptu co ture | nowy hook + rejestracja w settings | odrzucone teraz: pomiar B = 3 tury / 30 d, w tym 2 falszywe |
| e | model ocenia wystarczalnosc (lokalny albo API) | wywolanie modelu na prompt | — | odrzucone: zakaz kosztu na prompt (zlecenie), ROZLICZENIE w CLAUDE.md |

Wybor: **b + plik `pg/context.md`** (czesc „jak zbudowac” z kandydata c bez kosztu skilla).

## E. Mini-design

- Wlasciciel wyzwalacza: `hooks/lib/context-need.js` (nowy; wzorce z id, `detect(text)` -> id albo null), wolany z
  `hooks/prompt-guard.js` obok `pressure` PRZED wyjsciem dla krotkich promptow („jaki stan” ma 9 znakow).
- Tekst do klasyfikacji: `forClassify` przeniesione bez zmian z `prompt-guard.js` do `hooks/lib/prompt-text.js` (nowy), bo
  drugi konsument (raport) musi klasyfikowac identycznie. Zachowanie hooka dla pozostalych linii bez zmian (test istniejacy).
- Wyjscie przy trafieniu: linia `[KONTEKST]` (jedna wersja, 445 znakow, z odsylaczem do `pg/context.md`; bez skrotu, bo trafien jest ok. 1,6 dziennie) + `gates.jsonl`
  `{hook: prompt-guard, gate: CONTEXT, event: ran, reason: "context: <ID>"}` — id wzorca, nigdy tresc promptu.
- Blad = `skipped` przez `noteHookError('context', e)`, prompt idzie dalej (kontrakt ADR-0008).
- Wlasciciel reguly „jak budowac kontekst”: `pg/context.md` (nowy). `prompt-protocol.md` pkt 3 dostaje odsylacz, nie kopie.
- Pomiar: `bin/context-gate-report.js` (nowy, 0 tokenow, tylko odczyt): przechodzi transkrypty z N dni, klasyfikuje TYM SAMYM
  modulem, liczy trafienia per klasa i udzial „bez odczytu”; `--sample N` wypisuje poczatki promptow do recznej oceny szumu.
  Metoda identyczna jak pomiar bazowy, wiec „przed” i „po” sa porownywalne. Nie zalezy od rotacji `gates.jsonl`.
- Testy w tej samej zmianie: `bin/test_context_need.js` (pozytywy z danych, bliskie negatywy, krotki prompt, blok kodu,
  prompt > 600 znakow, brak tresci promptu w logu, EN), `bin/test_context_gate_report.js` (transkrypt syntetyczny).
- Blast radius: kazdy prompt przechodzi przez `prompt-guard.js`. Ryzyko = wyjatek w nowym kodzie; oslona: try/catch +
  fail-open + istniejace `bin/test_prompt_guard.js` zielone. Czas: 3 regexy na <= 600 znakach.
- Rollback: `git revert` commita; brak stanu poza wpisami `CONTEXT` w `gates.jsonl` (rotuja same).
- Threat-model-lite: nowe wejscie = tekst promptu (juz dzis czytany); log bez tresci; regexy bez zagniezdzonych kwantyfikatorow
  na wejsciu ograniczonym do 600 znakow (brak ReDoS); raport czyta transkrypty lokalnie i drukuje tylko 120 znakow promptu przy `--sample`.

## F. Metryka

1. **Zachowanie (glowna):** udzial trafien `CONTEXT` z odpowiedzia bez odczytu. Baza 17 % (8/47, 30 d). Cel < 10 % przy n >= 30.
   Komenda: `node ~/.claude/bin/context-gate-report.js --days 30`.
2. **Jakosc wyzwalacza:** szum w probie 20 trafien (`--sample 20`), recznie. Baza 18 %. > 30 % -> zawezic wzorce; trafien
   < 10 / 30 d -> regula martwa, kandydat do usuniecia (petla uzycia, ADR-0013).
3. **Skutek (pomocnicza, reczna):** korekty uzytkownika klasy „to bylo do znalezienia” — nowe wpisy w `Reflect - reguly.md` i
   pamieci feedback z 30 dni; baza: 3 (19.11, 01.12, Brave). Mala liczba, wiec tylko jako kierunek.

Koszt uzycia: 0 tokenow na 98,5 % promptow; ok. 1,6 trafienia dziennie x ok. 140 tokenow (szacunek 445 znakow / 3) = ok. 220 tokenow dziennie;
raport: 10 s na 246 transkryptach. Koszt cykliczny: jeden plik wzorcow + przeglad raz na 30 dni (1 komenda).

## G. Pliki zmiany

| plik | stan | warstwa kontrolna |
|---|---|---|
| `pg/designs/2026-12-14-bramka-kontekstu.md`, `pg/adr/0025-bramka-kontekstu-observe.md`, `pg/context.md` | nowy | nie |
| `pg/cases.md` (wiersz CONTEXT-NOT-BUILT), `pg/GLOSSARY.md` (termin), `prompt-protocol.md` (odsylacz w pkt 3) | edycja | nie / tak (`prompt-protocol.md` do potwierdzenia przez guard) |
| `hooks/lib/context-need.js`, `hooks/lib/prompt-text.js`, `bin/context-gate-report.js`, 2 testy | nowy | tak |
| `hooks/prompt-guard.js` | edycja | tak |
| `pg/INDEX.md`, `bin/README.md` | generowane (`bin/pg-map.py`) | — |

## Status recenzji (plan-rubric, samoocena autora 2026-12-14)

- Parafraza: przy pytaniu o decyzje, liczbe albo stan hook dokleja agentowi liste 4 krokow i drabine zrodel oraz loguje
  odpalenie; raport liczy z transkryptow, jak czesto po takim pytaniu agent odpowiedzial bez zadnego odczytu.
- Referencje: pliki oznaczone „nowy” nie istnieja; pozostale sprawdzone odczytem w tej sesji.
- Luka swiadoma: metryka 1 mierzy „czy siegnal po zrodlo”, nie „czy odpowiedz byla dobra”. Przyjete: tania i liczona
  automatycznie; jakosc odpowiedzi zostaje w recznej probie (metryka 3).
- Swiezy recenzent planu: nie dotyczy (bez pieniedzy, wysylki, auth, tenantow). Kod przechodzi `pg-review` T2.
