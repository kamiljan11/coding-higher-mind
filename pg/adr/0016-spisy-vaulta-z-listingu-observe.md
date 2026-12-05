# ADR-0016: Spisy vaulta tylko z listingu folderu; bramka spadku pozycji w observe

Data: 2026-11-28 | Status: przyjete (zlecenie uzytkownika „Higher Mind - zlecenie dziury z filmu AI mowi gotowe”, punkt 1; fraza ALLOW_CONTROL_PLANE 2026-11-28) | Przeglad: 2026-12-05

**Kontekst:** 2026-08-24 archiwizator zbudowal `Claude Chats/_Index.md` z pozycji jednego przebiegu (357 -> 16 wierszy,
317 notatek bez linku), a ten sam przebieg raportowal „0 orphans” (Self-Evolution Log, cykl 29). Zasada proza
w Notes for Claude („indeksy z os.listdir, nigdy z delty”) nie zadzialala. Pomiar 2026-11-28 (laptop): `hooks/memory-guard.js`
od przeprowadzki (2026-10-04) nie chronil zadnego pliku vaulta — wzorzec znal tylko `memory-vault/main` (Windows); rewrite
`Claude Memory/Projects.md` -> exit 0, 0 wpisow w gates.jsonl na 59 389. Automaty vaultu to zadania Cowork; czy uruchamiaja
hooki `~/.claude`, nie jest potwierdzone.

**Decyzja:**
1. `bin/rebuild-index.py` = jedyna sankcjonowana droga budowy katalogu folderu (`_Index.md`): wiersze z listingu, istniejace
   wiersze zostaja, duplikaty i usuniete notatki raportowane; sam odmawia utraty KAZDEGO opisanego wiersza (i spadku > 10%) bez `--allow-shrink "<powod>"`
   (pusty listing = ta sama klasa awarii); `--check` = 0/1/2. Liczy wiersze UTRACONE (opis, ktorego notatki juz
   nie ma; duplikat z inna trescia), nie sama liczbe: zmiana nazw notatek zachowuje liczbe, a gubi opisy. Tabela konczy
   sie na nastepnym naglowku (druga tabela zostaje bez zmian); `\|` w komorce = tekst. Linki jak w Obsidianie:
   `[[X]]`, `[[X.md]]`, `[[dir/X|alias]]`, `[[X\|alias]]` = ta sama notatka. Przed zapisem kopia w
   `~/.cache/rebuild-index/` (vault bez gita i bez historii synchronizacji); tryb pliku i CRLF zostaja.
   **Uzycie:** `python3 ~/.claude/bin/rebuild-index.py "<folder>" --check` (0 zgodny / 1 luka / 2 blad narzedzia),
   potem bez `--check` = przebudowa; swiadome usuniecie notatek: `--allow-shrink "<powod>"`; `--out F` = proba na kopii.
2. `hooks/lib/index-guard.js` (wolany z `edit-guard.js`, wszystkie narzedzia zapisu): `would_block` (gate `INDEX_SHRINK`),
   gdy pozycji ubywa > 10% wobec dysku albo `_Index.md` ma < 90% notatek folderu. Wyjatek: pierwsza linia
   `ALLOW_SHRINK=<powod>` (powod w logu). Regula pokrycia tylko dla `_Index.md`: 17 z 33 plikow *Index* to huby kuratorskie.
3. `hooks/guard_health.py` 6c3: tygodniowo `rebuild-index --check` na `~/Obsidian/MAIN/*/_Index.md` — lapie zapisy, ktorych
   hook nie widzi (Cowork, Bash). WARN, nie RED.
4. `memory-guard`: wzorzec `(?:memory-vault|obsidian)` + `Claude Chats` + log (`MEMORY_REWRITE`). Nowe pokrycie startuje w observe
   (would_block, exit 0); stare (Windows, `~/.claude` memory/logs) blokuje jak dotad.

**Dwie bramki na `Claude Chats/_Index.md`:** `INDEX_SHRINK` (edit-guard, kazde narzedzie zapisu, wyjatek `ALLOW_SHRINK=`)
ocenia tresc; `MEMORY_REWRITE` (memory-guard, tylko desktop-commander `write_file` rewrite, wyjatek `ALLOW_REWRITE=1`) ocenia
tryb zapisu. `rebuild-index.py` pisze z Basha, wiec zadna z nich go nie widzi (zgodnie z celem: to sankcjonowana droga).
Przy przelaczeniu na enforce kompletny rewrite spisu narzedziem MCP dalej wymaga `ALLOW_REWRITE=1`; zakres enforce
memory-guard (caly `Claude Chats/` czy tylko `_Index.md`) = decyzja przy przegladzie. pg/INDEX.md odswieza `bin/pg-map.py` po merge.

**Kryterium observe -> enforce (przeglad 2026-12-05):** z `gates.jsonl` za 7 dni: `INDEX_SHRINK` i `MEMORY_REWRITE`
would_block policzone i kazdy opisany (prawdziwy / falszywy). Enforce, gdy falszywych <= 1 i kazdy poprawiony regula;
przelaczenie = osobna zmiana z liczbami.

**Znane granice:** (a) archiwizator w `~/D/claude-task-prompts/linux/` nie jest przepiety na `rebuild-index.py`
(`~/D` = tylko odczyt, notatki maszyn (prywatne)) — do zrobienia za zgoda uzytkownika; do tego czasu dziala detektor, nie jedyna droga.
(b) WARN 6c3 od pierwszego dnia: `Claude Code Sessions/_Index.md` 88 linkow / 316 notatek — decyzja uzytkownika, czy to spis
kompletny (przebudowac), czy hub (zmienic nazwe pliku). (c) zapis spisu skryptem przez Bash poza rebuild-index widzi
dopiero 6c3, z opoznieniem do tygodnia. (d) `move_file` na spis nie jest oceniany (brak tresci przed/po) — hook loguje
`skipped`, nie milczy. (e) 6c3 od pierwszego dnia WARN tez dla `Job Drafts/_index.md` (21 notatek, format listy).
(f) Czy zadania Cowork uruchamiaja hooki `~/.claude`, nie jest zmierzone; do pomiaru jedynym detektorem ich zapisow jest 6c3.
Zamkniete 2026-11-28 (uwagi data-4/data-5 z recenzji r1): spis bedacy dowiazaniem jest zapisywany PRZEZ dowiazanie
(dowiazanie zostaje, zmienia sie plik docelowy); wiersz tabeli bez linku zostaje w tabeli za wierszami notatek, a jego
stary numer jest czyszczony (nie powtarza numeru notatki; tylko liczba, inny tekst w tej komorce zostaje). Dotyczy
wylacznie bloku wierszy tabeli spisu: linie z `|` w bloku kodu albo w innej sekcji bez linku zostaja na miejscu.
Zepsute dowiazanie, petla dowiazan albo spis tylko do odczytu = exit 2, nic nie zapisane; `--out` podmienia sama
sciezke, nigdy cel dowiazania. Testy w `bin/test_rebuild_index.py`.

**Odrzucone:** blokada od razu (brak pomiaru falszywych, ADR-0008); regula pokrycia dla kazdego *Index*.md (17/33 falszywych).

**Koszt uzycia:** 0 tokenow; jedna linia WARN w raporcie tygodniowym. Koszt cykliczny: prog 90% i `VAULT_RX` w jednym pliku
(`hooks/lib/index-guard.js`), `SHRINK_RATIO` w rebuild-index odsyla do niego; utrzymuje sesja PG przy przegladzie.
