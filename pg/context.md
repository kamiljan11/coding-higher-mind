---
description: Wystarczalnosc kontekstu przed decyzja albo odpowiedzia mierzalna — test, drabina zrodel, kiedy pytac uzytkownika
---

# PG · CONTEXT — czy mam dosc kontekstu i jak go zbudowac (2026-12-14)

Kiedy czytac: linia `[KONTEKST]` z prompt-guard (pytanie o decyzje, liczbe albo stan) ORAZ zanim sam napiszesz teze
„czekamy na…”, „nie ma…”, „nie da sie…”, rekomendacje dla klienta albo pytanie do uzytkownika. Decyzja i pomiar: `pg/adr/0025`.

## 1. Test wystarczalnosci (30 sekund, w glowie)

1. **Co rozstrzygam?** Jedno zdanie: decyzja (X czy Y), liczba (ile, kiedy) albo stan (dziala / jest / zostalo).
2. **Jaki dowod to rozstrzyga?** Wypisz 1-3 fakty, od ktorych zalezy odpowiedz (np. cennik, wynik komendy, plik planu).
3. **Co z tego widzialem W TEJ sesji u zrodla?** Notatka, pamiec, streszczenie kompakcji i raport innej sesji to tropy, nie dowody.
4. Kazdy fakt z pkt 2 ma zrodlo z pkt 3 -> odpowiadaj. Brakuje choc jednego -> drabina nizej, nie zgadywanie i nie pytanie.

## 2. Drabina zrodel (od najtanszego; zejdz tylko tak nisko, jak trzeba)

| szczebel | gdzie | jak |
|---|---|---|
| 1. Repo i pliki projektu | kod, `docs/`, `docs/adr/`, `CLAUDE.md`, plan, `git log` | Grep / Read; stan = komenda, nie pamiec |
| 2. Pamiec i vault | katalog pamieci sesji (`MEMORY.md`), `~/Obsidian/MAIN` (`Claude Memory/`, `Knowledge/`, `Hubs/`, `Checkpoints/`) | `grep -ril` po nazwie klienta, projektu, pliku |
| 3. Inne sesje | folder notatek sesji siostrzanych, notatki w `~/Obsidian/MAIN/Claude Sessions/`, wyszukiwarka transkryptow aplikacji | grep po temacie; czytaj fragment, nie caly transkrypt |
| 4. Materialy klienta | folder wskazany w pamieci projektu (maile, arkusze, PDF), skrzynka (odczyt) | zanim napiszesz „czekamy na klienta” |
| 5. Zywe zrodlo | komenda, API, baza, wyrenderowana strona, panel dostawcy | skill `verify-audit`; strona JS = przegladarka, nie surowy fetch |
| 6. Swiat | wyszukiwarka, dokumentacja (context7 dla bibliotek) | ceny, wersje, rankingi, „najnowsze” zawsze stad, nigdy z pamieci modelu |

Narzedzie „nie istnieje / nie jest podlaczone” to tez teza: najpierw sprawdz liste narzedzi (takze odroczonych).

## 3. Kiedy przestac szukac

- Budzet: ok. 5 odczytow albo 2 szczeble bez nowego faktu. Potem odpowiedz z tym, co jest: teza z dowodem, a brak jako
  `UNVERIFIED: <czego brakuje> — szukalem: <gdzie>` plus jedno zdanie, co by to rozstrzyglo.
- Decyzja odwracalna -> podejmij ja i zapisz `Decyzja: X, bo Y (zrodlo)`; zalozenie nazwij w 1. linii.
- **uzytkownika pytaj tylko o:** fakt, ktory zna tylko on albo klient; pieniadze; krok nieodwracalny; fraze wyjatku. Pytanie
  niesie to, co juz sprawdziles („w A i B nie ma; czy jest gdzies indziej?”), nigdy gole „gdzie to jest?”.

## 4. Forma odpowiedzi

- Liczba: wartosc + zrodlo + data pomiaru („22 GB wolne, `df -h /` 14.12”). Szacunek bez pomiaru = „orientacyjnie”, nie obietnica.
- Decyzja / rekomendacja: opcje, kryterium, dowod per opcja, czego nie sprawdzono. Dla klienta dodatkowo skill `client-requirements`.
- Stan: komenda i jej wynik z tej tury; „wg notatki z <data>” gdy zrodla nie dalo sie odpytac.
