# ADR-0020: Strumien pracy zamykany dopiero po dwoch czystych rundach (narzedzie w protokole orkiestratora)

Data: 2026-11-28 | Status: przyjete (zlecenie uzytkownika „Higher Mind - zlecenie dziury z filmu AI mowi gotowe”, punkt 5; fraza ALLOW_CONTROL_PLANE 2026-11-28) | Przeglad: 2026-12-05

**Kontekst:** film, blok 13: zasada „dwa przebiegi z rzedu bez blocker/major = stop” byla proza w
`TASK-LEDGER.md` orkiestratora (Watchdog protocol, pkt 4), wykonywana przez to samo AI, ktore film krytykuje. Rejestr nie
mial kolumny rund, wiec zamkniecie po jednej rundzie nie zostawialo sladu. Brief nazywal narzedzie `bin/ledger-check.py`,
ale ta nazwa jest zajeta (sprawdzanie `pg/knowledge-ledger.jsonl`, 5f11b96), stad `bin/task-ledger-check.py`.

**Decyzja:**
1. Dane: sekcja `## Rounds` na koncu rejestru: `| id | date | blocker | major | note |`, jedna linia na runde; linia
   `uzytkownik: <powod>` = zamkniecie decyzja uzytkownika. Dopisana 2026-11-28 (kopia sprzed zmiany w `~/.cache/task-ledger-backup/`).
2. Regula: wiersz DONE/STOP z rundami (albo ze strumienia `--require`) potrzebuje dwoch OSTATNICH rund z blocker = 0 i
   major = 0, albo linii `uzytkownik:` z powodem. Exit 0 / 1 / 2 (ADR-0008).
3. Wywolanie: pkt 4 protokolu w rejestrze: przed DONE/STOP `--row <id>` (sprawdza wiersz jak zamkniety), przy kazdym
   budzeniu bez `--row`. Linia `uzytkownik:` liczy sie tylko, gdy po niej nie ma rundy z blocker/major; runda z id bez
   wiersza = blad (literowka nie wylacza sprawdzenia); puste linie w sekcji rund nie ucinaja jej (pg-review T3 r2).

**Znane granice:** narzedzie nie zatrzyma orkiestratora, ktory zmieni stan bez uruchomienia go (rejestr to plik w
side-session-notes, bez hooka); stare wiersze bez rund nie sa sprawdzane (przed 2026-11-28 rund nie zapisywano; `--require`
wlacza wymog dla strumienia). Kandydat po przegladzie: hook PostToolUse na zapis `TASK-LEDGER.md` (ten sam wzorzec co ADR-0017).

**Kryterium przegladu 2026-12-05:** ile wierszy zamknieto z rundami, ile razy narzedzie zwrocilo 1; 0 wpisow w `## Rounds`
przy zamknietych strumieniach = protokol nie dziala -> hook.

**Odrzucone:** kolumna w tabeli wierszy (wiele rund na wiersz nie miesci sie w komorce; rozbilaby 30 istniejacych wierszy);
blokada w hooku od razu (ADR-0008, brak pomiaru).

**Koszt uzycia:** 0 tokenow, jedna komenda przy zamknieciu; jedna linia na runde.
