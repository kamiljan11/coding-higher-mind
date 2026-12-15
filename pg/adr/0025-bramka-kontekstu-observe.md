# ADR-0025: Bramka wystarczalnosci kontekstu — sygnal przy pytaniu o decyzje, liczbe albo stan (observe)

Data: 2026-12-14 | Status: przyjete w trybie observe (zlecenie uzytkownika 2026-12-14; fraza ALLOW_CONTROL_PLANE 2026-12-14) | Przeglad: 2027-01-13

**Kontekst:** read-before-assert (PG-core 3) i „Verify Before Asserting” byly proza bez wyzwalacza i bez pomiaru. Pomiar
2026-12-14 (laptop, 3215 promptow czlowieka z 30 dni): 47 pytan o decyzje / liczbe / stan (1,5 %), po 8 z nich (17 %)
odpowiedz padla bez zadnego odczytu. Incydenty klasy „teza albo decyzja bez zbudowania kontekstu”: 6
(`pg/cases.md` CONTEXT-NOT-BUILT), z czego 5 powstalo w trakcie pracy agenta, nie po pytaniu. Pelne dane i alternatywy:
`pg/designs/2026-12-14-bramka-kontekstu.md`.

**Decyzja:** `hooks/lib/context-need.js` (wzorce z id: DECISION, MEASURE, STATE; tekst po `forClassify`, prompt <= 600
znakow) wolany z `hooks/prompt-guard.js` przed wyjsciem dla krotkich promptow. Trafienie = linia `[KONTEKST]` (co
rozstrzygam -> jaki dowod -> czego brak -> zbuduj sam wg drabiny) + wpis `gates.jsonl` gate `CONTEXT`, event `ran`,
reason = id wzorca (nigdy tresc). Drabina zrodel i regula „kiedy pytac uzytkownika” maja jednego wlasciciela: `pg/context.md`.
Pomiar: `bin/context-gate-report.js` (ten sam modul wzorcow na transkryptach). Blad = `skipped`, prompt idzie dalej.
Sygnal, nigdy blokada.

**Sciezka ADR-0008:** deklaracja = ten ADR + `pg/context.md`; pomiar = raport (baza 17 %); observe = sygnal + `ran`;
telemetria = `gates.jsonl` gate `CONTEXT`; awans do czegokolwiek twardszego dopiero po incydencie w klasie z promptu.

**Kryterium przegladu 2027-01-13:** `node ~/.claude/bin/context-gate-report.js --days 30`: (1) udzial trafien z odpowiedzia
bez odczytu < 10 % przy n >= 30 (baza 17 %, 8/47); (2) szum w probie 20 trafien <= 30 % (baza 18 %, 8/45 w prototypie); (3) trafien < 10 / 30 d
= regula martwa -> usun. Brak spadku w (1) przy n >= 30 -> linia nie dziala: usun ja albo przenies tresc do rubryki
recenzenta, nie dokladaj blokady.

**Znane granice:** metryka liczy „czy siegnal po zrodlo”, nie „czy odpowiedz byla prawdziwa”; brak odczytu bywa poprawny
(kontekst juz w rozmowie), a kazde wywolanie Bash / MCP liczy sie jako odczyt, takze niezwiazane z pytaniem. Dlatego werdykt
przegladu = kryterium (1) ORAZ reczna proba 10 trafien z odczytem („czy odczyt dotyczyl pytania”). Tezy agenta w trakcie pracy („czekamy na…”, „nie ma…”) nie maja wyzwalacza: pomiar strony
wyjscia dal 3 tury / 30 d, w tym 2 uczciwe. Prompt > 600 znakow i pytania bez slow-kluczy nie trafiaja. Wzorce sa polskie
i angielskie; angielskich promptow w probie bylo 0.

**Odrzucone:** stala linia w kazdym prompcie (koszt x ok. 100 promptow dziennie, 98,5 % zbednie); skill `context-builder`
(opis w stalym kontekscie kazdej sesji); hook Stop skanujacy odpowiedz (3 tury / 30 d); model oceniajacy wystarczalnosc
(koszt na prompt); blokada (brak incydentu w klasie z promptu).

**Sygnal powrotu:** incydent, w ktorym odpowiedz na pytanie trafione przez `CONTEXT` byla bledna, bo agent nie siegnal po
zrodlo lezace na dysku -> wpis w `pg/cases.md` i rozwazenie twardszej formy (np. Stop-gate dla tur `CONTEXT` bez odczytu).

**Koszt uzycia:** 0 tokenow bez trafienia; ok. 140 tokenow linii przy trafieniu (445 znakow, szacunek); przy ok. 1,6 trafienia
dziennie ok. 220 tokenow dziennie. Koszt cykliczny: lista wzorcow w jednym pliku, 1 komenda raz na 30 dni.
