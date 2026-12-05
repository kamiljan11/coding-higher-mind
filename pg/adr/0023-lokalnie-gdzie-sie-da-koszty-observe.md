# ADR-0023: Lokalnie, gdzie sie da — koszty produkcyjne (observe)

Data: 2026-12-05 | Status: przyjete (zlecenie uzytkownika 2026-12-05 przez orkiestratora) | Przeglad: 2026-12-22

**Kontekst:** uzytkownik 2026-12-05: „niech priorytyzuje jezeli to bezpieczne i sensowne zeby ograniczac koszty produkcyjne (…) jak cos
budujemy - jezeli da sie cos lokalnie robic to robmy to lokalnie, a co sie nie da, to wiadomo rozwiazania ktore generuja koszty”.
PG mial koszt tylko jako cap na AI/API (`pg/prr.md` P9) i „cena nowej uslugi w ADR” (`pg/design.md` checklista). Nikt nie pytal,
czy platny przebieg jest w ogole potrzebny.
Przypadek (liczby podane przez sesje „Domena kamiljan.com”, nie mierzone w tej sesji): nadwyzka GitHub Actions wrzesien 13,58 USD,
pazdziernik 92,15 USD, listopad 111,20 USD, 1-5 grudnia 10,82 USD; ok. 95 % minut = `client-app-orders` Quality Gate. Sprawdzone
w tej sesji: `client-app-orders` ma lokalna bramke `scripts/gates/run.mjs` (origin/main), a `quality.yml` biegnie na `ubuntu-latest`
(9 jobow) — CI powtarza lokalne bramki.

**Decyzja:**
- Wlasciciel reguly: `pg/design.md` A.6b (decyzja przed kodem: gdzie to biegnie). Konsumenci odsylaja: `pg/prr.md` P9,
  `templates/repo/CLAUDE.md` pkt 13b.
- Kolejnosc: lokalnie (laptop / maszyna klienta), gdy bezpieczne i sensowne -> jesli nie, nazwany powod z listy (hosting
  produkcyjny, publiczny endpoint, praca gdy laptop spi, izolacja od niezaufanego kodu, zespol albo klient bez dostepu do tego
  komputera, wymog klienta; pelna lista u wlasciciela) -> platna usluga z cena
  miesieczna w ADR i limitem.
- Observe (ADR-0008): pytanie w mini-designie i wiersz PRR; bez hooka, bez blokady. Zakres: NOWE projekty przez `templates/repo/`;
  zero PR-ow po starych repo (ZAKRES 2026-08-09, proporcjonalnosc 2026-10-13). Istniejace repo tylko na prosbe uzytkownika.
- Nie dotyczy bramek, ktorych wartosc polega na tym, ze sa OBCE wykonawcy (`pg/models.md`: sygnal, ktorego agent nie zzieleni sam):
  CI jako niezalezny swiadek zostaje, zmienia sie tylko to, GDZIE biegnie (wlasny runner zamiast platnych minut), nie CZY biegnie.

**Lekcje wlasnego runnera (z przelaczania `client-app-orders`, stan 2026-12-05: 2 runnery postawione, `quality.yml` jeszcze na
`ubuntu-latest`; do potwierdzenia po przelaczeniu):** tylko repo prywatne (publiczne repo + fork = obcy kod na laptopie);
porty i nazwy projektow odizolowane od lokalnego stacku deweloperskiego; zero `sudo` w workflow; powrot przez zmienna repo
(`runs-on` z `vars`, bez commita).
Warunki OTWARTE, bez ktorych wzorzec nie wchodzi do szablonu (recenzja ops 2026-12-05): runner jako osobny uzytkownik systemu
albo kontener, bez dostepu do katalogu sekretow i kluczy SSH wlasciciela; czysty katalog roboczy na kazde zadanie; workflowy
niosace sekrety (`pg-review.yml`, `claude-review.yml` z tokenem OAuth) zostaja na runnerze hostowanym; odpowiedz na pytanie,
co robi bramka merge, gdy laptop spi. Szablon `templates/repo/.github/workflows/` zostaje bez zmian do czasu, az przelaczenie
`client-app-orders` pokaze, ze wzorzec dziala (przeglad).

**Odrzucone:** od razu `runs-on: ${{ vars.RUNNER }}` w szablonie — wzorzec jeszcze nie przeszedl ani jednego pelnego przebiegu,
a blad w szablonie CI trafia do kazdego nowego repo. Wylaczenie CI na rzecz samych lokalnych bramek — traci niezaleznego swiadka.
Hook liczacy minuty — za drogo wobec jednego przypadku.

**Kryterium przegladu 2026-12-22:** rachunek Actions za grudzien vs listopad (111,20 USD) po przelaczeniu `client-app-orders`;
czy runner przeszedl >= 10 przebiegow bez recznej interwencji -> wtedy wzorzec `runs-on` z `vars` do szablonu (osobna zmiana,
recenzja ops + security). Liczba nowych mini-designow z odpowiedzia na A.6b.

**Znane granice:** laptop jako runner = CI stoi, gdy laptop spi albo uzytkownik gra (usluga gaming-guard zamraza ciezka prace);
PR czeka wtedy na bramke. „Bezpiecznie” ocenia czlowiek/recenzent, nie skrypt.
