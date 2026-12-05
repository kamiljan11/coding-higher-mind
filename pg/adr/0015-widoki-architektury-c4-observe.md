# ADR-0015: Widoki architektury C4 — katalog w PG, minimum C1 + C2, swiezosc w observe

Data: 2026-11-22 | Status: przyjete (uzytkownik: „usprawniaj”, fraza ALLOW_CONTROL_PLANE 2026-11-22) | Przeglad: 2026-12-20

**Kontekst:** audyt 2026-11-22 (laptop, tylko odczyt; notatka sesji `2026-11-22-pg-diagramy-audyt.md`) potwierdzil wnioski
z audytu 2026-10-24 i lekcji DevSteer M6: diagram byl SUGEROWANY (szablon z jednym ogolnym flowchartem, skill `diagrams`
z 5 typami Mermaid bez wskazania, dla kogo i na jakie pytanie), a NIC nie sprawdzalo jego aktualnosci (`arch-check`,
`stop-gate`, CI szablonu, `pg/design.md`/`dod.md`/`prr.md` — 0 odwolan do diagramu). We flocie: 0 widokow C4Context/C4Container;
dryf w repo z dluga historia (workshop-app-main root `ARCHITECTURE.md`: 91 commitow po diagramie). uzytkownik: architekt ma
wiedziec, CO rysuje i w jakiej formie pokazac ludziom; narzedzie modelowe (IcePanel) niepotrzebne.

**Decyzja:**
1. Katalog widokow (C1-C4, Landscape, Deployment, Dynamic/sequence, ER, state, proces, context map, journey), kontrakt
   widoku i regula M (ten sam alias we wszystkich widokach = model bez narzedzia) zyja w `pg/diagrams.md` (wersjonowane).
   Skill `diagrams` to plugin konta Cowork poza gitem (`bin/pg-skill-links.py`) — tylko odsyla.
2. Minimum dla KAZDEGO nowego repo, rysowane PRZED budowa: C1 + C2 w `docs/ARCHITECTURE.md` (decyzja uzytkownika 2026-11-22
   na pytanie product-reviewera o gold-plating w malych T1, przekazana przez orkiestratora <id>: „mysl jak prawdziwy
   architekt software to przeciez czlowiek by musial sobie narysowac zanim zacznie budowac”). T0/T1 = minimalne C1 + C2
   (kilka wezlow), pelny katalog tylko na pytanie. Egzekucja: podpowiedz (szablon, design.md F.2b), bez nowej blokady. Szablon `templates/repo` ma oba widoki ze znacznikiem
   `<!-- view: ... | confirmed: -->` (tylko NOWE repo; stare bez zmian — ZAKRES).
3. `pg/design.md`: F.2b (dzien 0: C1 + C2) i B.5b (delta widoku przy zmianie struktury).
4. `bin/diagram-check.js` — observe, 0 tokenow: commity strukturalne po ostatniej zmianie pliku widoku; od 3 -> linia
   `[ARCH-DIAGRAM]` w `arch-check --brief` (SessionStart). Brak C1/C2 tylko w pelnym raporcie (szum w starych repo).

**Pomiar (2026-11-22, 10 repo floty, tylko odczyt, ok. 0,15 s na repo):**

| repo | wynik | ocena |
|---|---|---|
| workshop-app-main (root `ARCHITECTURE.md`) | STARY, 25 strukturalnych | trafne (audyt 10-24: liczby migracji/edge fn nieaktualne) |
| client-app-orders `docs/architecture/domains.md` | STARY, 10 | czesciowo szum (fixy z jednego dnia w edge fn) |
| worktime | swiezy | trafne po poprawce (`worktime/setup.py` = modul, nie pakowanie: tylko `setup.py` w korzeniu) |
| claude-autoshutdown | swiezy, 2 | NIETRAFNE: port na Linuksa w plikach `.py` — heurystyka sciezek tego nie widzi |
| 9 repo z diagramem | brak C1/C2 | trafne |

**Odrzucone:** (a) Structurizr DSL / IcePanel — nowe narzedzie i format przy 1-2 maintainerach; regula M + grep daje to samo
taniej; wraca, gdy jeden system ma > 5 widokow. (b) Blokada w stop-gate — brak incydentu (ADR-0008: blokada dopiero po nim).
(c) Rozszerzenie `arch-check.js` o logike widokow — plik ma 447 linii i inny sekret (macierz obszarow); osobne narzedzie.

**Koszt uzycia:** 0 tokenow narzedzia; +1 linia w briefie sesji tylko w repo z nieaktualnym widokiem; skill zawsze
ladowany opis +~0,5 kB (dluzszy description z triggerami PL).

**Koszt cykliczny:** utrzymanie `diagram-check.js` + testu (lista sciezek STRUCTURAL rosnie z nowym stackiem); w kazdym repo z widokami: aktualizacja albo podbicie `confirmed:` po zmianie strukturalnej (minuty na zmiane, nie na sesje). Przeglad 2026-12-20: ile sygnalow `[ARCH-DIAGRAM]` bylo trafnych.

**Konsekwencje / ograniczenia:** licznik = przyblizenie (commit strukturalny nie musi zmieniac C1/C2; zmiana zwyklego pliku
kodu moze). `confirmed:` podbija czlowiek/agent po sprawdzeniu — falszywe potwierdzenie lapie tylko recenzja (product-reviewer).
Kopia skilla w pluginie moze zostac nadpisana przez aplikacje — wtedy wraca stary opis; zrodlem prawdy jest `pg/diagrams.md`.
Sygnal powrotu do blokady: incydent, w ktorym nieaktualny widok wprowadzil w blad klienta albo agenta.
