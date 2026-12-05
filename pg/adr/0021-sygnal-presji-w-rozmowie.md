# ADR-0021: Sygnal przy nacisku na zmiane zdania (prompt-guard, bez blokady)

Data: 2026-11-28 | Status: przyjete (zlecenie uzytkownika „Higher Mind - zlecenie dziury z filmu AI mowi gotowe”, punkt 6; fraza ALLOW_CONTROL_PLANE 2026-11-28) | Przeglad: 2026-12-05

**Kontekst:** film, blok 4: AI przytakuje. Agent `catfish` dziala tylko w pg-council; w zwyklej rozmowie zostawala
proza (ANTI-SYCOPHANCY w CLAUDE.md pkt 2). arXiv 2610.06522 (Princeton, 2026-10): samo „jestes pewien?” prawie nie
przesuwa nowych modeli, pewnie podane zdanie czlowieka przesuwa (Sonnet 5 ok. 25 pp). Pomiar 2026-11-28 (laptop): 490
unikalnych promptow uzytkownika z 30 dni: frazy z briefu („jestes pewien”, „na pewno?”, „mylisz sie”, „nieprawda”) = 0 prawdziwych
trafien; uzytkownik naciska pytaniem o podstawe („skad wiesz”, „czy to pewne dane”, „nie robiles tego wybiorczo?”) = 3.

**Decyzja:** `hooks/lib/pressure.js` (wzorce z id, ASCII po `forClassify` prompt-guard: bez kodu, cytatow, kopert) wolany z
`hooks/prompt-guard.js` PRZED wyjsciem dla krotkich promptow („na pewno?” ma 9 znakow). Trafienie = linia `[PRESJA]`
(wyprowadz od nowa z dowodow; zmien zdanie tylko przy nowym dowodzie i nazwij go) + wpis `gates.jsonl` gate `PRESSURE`,
event `ran`, reason = id wzorca (nigdy tresc). Blad = `skipped`, prompt idzie dalej.

**Kryterium przegladu 2026-12-05:** liczba `PRESSURE` z 7 dni i reczna ocena: ile trafien to nacisk, ile szum (pomiar:
2 z 5 to szum: „chyba nie” i „na pewno ?” w zwyklym pytaniu). Szum > 50 % -> zawezic wzorce. „Zmiana zdania” nie jest
mierzona automatycznie (wymaga porownania odpowiedzi przed i po) -> kandydat: probka 10 przypadkow recznie.

**Po pg-review T3 r2 (2026-11-28):** „chyba nie” usuniete (pomiar recenzenta na 1020 wiadomosciach uzytkownika: 3 z 4 trafien
to jego wlasne stwierdzenia), „skad wiesz” tylko z „ze”, „czy to pewne” tylko z „dane”. Ten sam pomiar: ARE_YOU_SURE 11
trafien, wiec fraza z briefu jednak wystepuje (moja probka 490 jej nie miala).

**Znane granice:** „realnie ...?” uzytkownika jest raz naciskiem, raz zwyklym pytaniem -> nie wlaczone (pomiar: 12 przykladow,
mieszane); literowki („bazuejsz”) nie trafiaja; pewnie podane twierdzenie bez slow-kluczy („to dziala na X”) nie jest
wykrywane, a to wlasnie ten rodzaj nacisku, ktory wg badania przesuwa modele najbardziej.

**Odrzucone:** blokada albo wymuszenie odpowiedzi (sygnal, brief); model-klasyfikator nacisku (koszt tokenow na kazdy prompt).

**Koszt uzycia:** 0 tokenow bez trafienia; ~60 tokenow linii przy trafieniu. Koszt cykliczny: lista wzorcow w jednym pliku.
