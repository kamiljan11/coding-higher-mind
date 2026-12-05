# ADR-0017: Zakazane znaki w tekstach wychodzacych sprawdzane po kazdym zapisie (observe)

Data: 2026-11-28 | Status: przyjete (zlecenie uzytkownika „Higher Mind - zlecenie dziury z filmu AI mowi gotowe”, punkt 2; fraza ALLOW_CONTROL_PLANE 2026-11-28) | Przeglad: 2026-12-05

**Kontekst:** zakaz dlugich myslnikow jest w preferencjach uzytkownika i w skillu humanizer od 2026-08; zaden automat go nie
sprawdzal, myslniki wracaly (film, blok 9). Pomiar 2026-11-28 (laptop): 26 wyslanych maili w 60 dniach: 2 z U+2014,
19 z U+2013 (glownie „ - ” jako pauza); prompter 0/23 plikow; robocze teksty w side-session-notes 19/61 z trafieniami;
`Job Drafts/` 21/22 (stare, z czerwca; hook ocenia tylko zapisy, wiec stare pliki nie halasuja).

**Decyzja:**
1. Dane = `pg/outgoing-text.json`: lista folderow (glob), wykluczenia (`~/.claude`, kod zrodlowy po rozszerzeniu) i lista
   znakow z podpowiedzia poprawki. Nowy folder albo znak = edycja JSON, bez kodu.
2. Regula = `hooks/lib/outgoing-text.js` (`isOutgoingFile`, `scan`, `evaluate`), wolana z `post-edit-check.js`
   (Edit/Write/desktop-commander) i `post-bash-edit-check.js` (zapis powloka, blizna EDIT-BYPASSES-HOOK). Bez nowego
   wpisu w `settings.json`: oba hooki juz sa w PostToolUse.
3. OBSERVE: `would_block` (gate `OUTGOING_TEXT`) + komunikat do AI z numerami linii (additionalContext, exit 0); zapis bez
   znakow = `ran`; blad = `skipped`. Log ma liczby i id znakow, nigdy tresc.

**Zalozenia do potwierdzenia (uzytkownik):** foldery postow/maili w vaulcie nie sa nazwane w `Notes for Claude.md` — na razie
`Job Drafts/` i pliki w side-session-notes z `mail|reply|odpowiedz|szkic|draft|oferta|post` w nazwie. U+2013 zakazane
jak U+2014 (brief punktu 2 wymienia oba).

**Kryterium observe -> enforce (przeglad 2026-12-05):** z `gates.jsonl` za 7 dni: `OUTGOING_TEXT` would_block policzone;
spadek po komunikacie (AI poprawia) i 0 zgloszen uzytkownika o myslniku w gotowym tekscie. Falszywe (cytat cudzego tekstu,
zakres dat) opisane; enforce tylko gdy <= 1 i poprawione regula. Przelaczenie = osobna zmiana z liczbami.

**Znane granice:** (a) mail wysylany narzedziem MCP bez pliku nie przechodzi przez ten hook (outbound-observe nie skanuje
tresci) — kandydat po przegladzie. (b) cytat cudzego maila w szkicu odpowiedzi tez trafi. (c) zapis przez Bash widziany
tylko, gdy sciezka pliku jest w komendzie i plik zmienil sie w ostatnich 3 min.

**Odrzucone:** blokada od razu (ADR-0008, brak pomiaru falszywych); osobny hook w `settings.json` (zywy plik rozni sie od
sledzonego; logika w istniejacych hookach = 0 zmian ustawien); skan calego vaulta (stare pliki = szum bez decyzji).

**Koszt uzycia:** 0 tokenow; jeden odczyt pliku po zapisie tekstu z listy. Koszt cykliczny: lista folderow w jednym JSON.
