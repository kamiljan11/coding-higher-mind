# ADR-0019: Raport pokrycia przy przerobce tekstu (narzedzie, bez blokady)

Data: 2026-11-28 | Status: przyjete (zlecenie uzytkownika „Higher Mind - zlecenie dziury z filmu AI mowi gotowe”, punkt 4; fraza ALLOW_CONTROL_PLANE 2026-11-28) | Przeglad: 2026-12-05

**Kontekst:** film, blok 11: AI oddaje krotsza wersje tekstu i nie mowi, co wyrzucilo; na zwykly tekst nie bylo automatu
(`bin/coverage-ledger.py` liczy pokrycie zrodel per modalnosc, nie roznice dwoch wersji). Pomiar 2026-11-28 (laptop,
`~/laptop-setup/voice-prompter/scripts`): v6.bak5 -> v6: bloki „O czym jest film” i „Kim jestem” znikly (scalone w jeden);
v7 -> v8: 4 bloki usuniete (716 slow), 16 liczb z faktami (np. 21.11.2025, 2511) zniknelo przy dlugosci 103 %.

**Decyzja:** `bin/coverage-diff.py <wejscie> <wyjscie> [--json]`: sekcje (naglowki `#`, bloki promptera `[BLOK N · tytul`,
punkty numerowane) dopasowane po tytule bez numerow i czasow; sekcja zachowana, ale < 50 % slow = „shrunk”; slowa i %
dlugosci; nazwy wlasne (wielka litera nie na poczatku zdania, bez CAPS) i liczby (bez czasow m:ss i numerow blokow), ktorych
w wyjsciu brak. Zawsze exit 0 z raportem (skracanie bywa celowe), exit 2 = blad narzedzia.

**Uzycie:** przy kazdej nowej wersji promptera wobec poprzedniej i przy przerobce dokumentu dla klienta; raport idzie do
uzytkownika razem z nowa wersja, celowe skrocenie potwierdza on. Podpiecie pod hook tekstow wychodzacych (ADR-0017) = kandydat
po przegladzie, gdy hook ma poprzednia wersje pliku (dzis nie ma: PostToolUse widzi tylko stan po zapisie).

**Znane granice:** zmiana tytulu bloku = „missing” + nowa sekcja (scalenie widac, ale bez mapowania); nazwy wlasne lapia
tez wyraz po cudzyslowie albo nawiasie (szum ~5-15 slow na film); tresc przeniesiona do innej sekcji nie jest wykrywana
jako skrocenie.

**Odrzucone:** blokada (skracanie bywa celowe, brief); diff liniowy (`diff -u` na 200 liniach promptera = szum bez
odpowiedzi „czego brakuje”); model jako porownywacz (koszt tokenow, niedeterministyczny).

**Koszt uzycia:** 0 tokenow, < 0,1 s na film. Koszt cykliczny: brak.
