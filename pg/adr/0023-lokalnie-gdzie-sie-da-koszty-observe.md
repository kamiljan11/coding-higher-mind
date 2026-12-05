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

**Wlasny runner — korekta 2026-12-05 (po recenzji security `client-app-orders#117`, `~/.cache/pg-review-20261205-041253`,
finding `SELF-HOSTED-RUNNER-UNSANDBOXED`):** runner self-hosted postawiony wprost na laptopie jako glowny uzytkownik to
BLOKER, nie wzorzec. Kod PR (`npm ci` ze skryptami instalacyjnymi zaleznosci, testy, build) dostaje wtedy odczyt mostu
sekretow, `~/.claude`, kluczy i roota przez grupe docker, a runner jest trwaly (zatruty przebieg zostaje dla kolejnych PR).
Stan wg sesji „Domena kamiljan.com” (nie sprawdzany w tej sesji): runnery wylaczone, zmienna repo usunieta.
Regula: **zadnego runnera na hoscie z sekretami.** Wzorzec ROZWAZANY (decyzja uzytkownika jeszcze nie zapadla, zero przebiegow):
runner w maszynie wirtualnej na laptopie (KVM) z wlasnym Dockerem, bez folderow hosta, z zapora na interfejsie VM — wyjscie
tylko do internetu, zablokowany localhost hosta (most sekretow, n8n), siec lokalna i Tailscale.
Warunki, bez ktorych wzorzec nie wchodzi do zadnego repo ani do szablonu:
- tylko repo prywatne, guard na forki; tylko zdarzenie `pull_request`; galaz domyslna zawsze na runnerze hostowanym;
- tylko joby bez sekretow; workflowy niosace sekrety (`pg-review.yml`, `claude-review.yml` z tokenem OAuth) zostaja na hostowanym;
- `runs-on` z przelacznika w zmiennej repo (powrot bez commita; brak zmiennej = `ubuntu-latest`);
- rozni klienci = osobna VM albo reset do migawki miedzy klientami;
- przekazanie repo klientowi = wyrejestrowanie runnera (bez zmiennej workflow sam wraca na `ubuntu-latest`);
- check WYMAGANY do scalenia zostaje na runnerze hostowanym: VM stoi na komputerze, na ktorym agent ma roota (grupy docker,
  kvm), wiec przebieg w VM nie jest swiadkiem obcym wykonawcy (`pg/models.md`). Runner w VM moze dawac tylko wczesny, niewymagany
  sygnal — to ogranicza oszczednosc i jest czescia decyzji uzytkownika (recenzja security 2026-12-05);
- odpowiedz na pytanie, co robi bramka merge, gdy laptop spi.
Tansze od runnera i bez ryzyka (wchodzi do szablonu ta zmiana): `concurrency` z `cancel-in-progress` dla PR w
`quality.yml` — nowy push na PR przerywa poprzedni przebieg. `mutation.yml` celowo BEZ tego bloku: reaguje tez na etykiety,
a job ma warunek na poziomie joba — przebieg wywolany inna etykieta anulowalby pomiar i zakonczyl wymagany check jako pominiety
(recenzja ops 2026-12-05, niesprawdzone na zywym GitHubie). Przypadek wg tej samej sesji (niemierzone tutaj): `client-app-orders`
202 przebiegi w 7 dni, ok. 6 na PR.
Koszt runnera wlasnego: GitHub zapowiedzial oplate 0,002 USD/min za runnery self-hosted od 2026-03-01 i ja odroczyl bez
nowej daty (zrodla: changelog GitHuba 2025-12-16, The Register 2025-12-17; stan na 2026-12-05 niepotwierdzony w dokumentacji
cennika) — przeliczyc oplacalnosc, gdy wroci.

**Odrzucone:** runner na hoscie (blad tej decyzji w wersji z rana 2026-12-05: 2 runnery staly juz na laptopie, zanim recenzja
security je zatrzymala). Od razu `runs-on: ${{ vars.RUNNER }}` w szablonie — wzorzec nie przeszedl ani jednego przebiegu,
a blad w szablonie CI trafia do kazdego nowego repo. Wylaczenie CI na rzecz samych lokalnych bramek — traci niezaleznego swiadka.
Hook liczacy minuty — za drogo wobec jednego przypadku.

**Kryterium przegladu 2026-12-22:** rachunek Actions za grudzien vs listopad (111,20 USD) po przelaczeniu `client-app-orders`;
decyzja uzytkownika o runnerze w VM; jesli zapadnie i VM przejdzie >= 10 przebiegow bez recznej interwencji -> wzorzec `runs-on`
z `vars` do szablonu (osobna zmiana, recenzja ops + security). Ile przebiegow oszczedzilo `cancel-in-progress`. Liczba nowych mini-designow z odpowiedzia na A.6b.

**Znane granice:** runner w VM na laptopie (jesli decyzja zapadnie) = CI dla PR stoi, gdy laptop spi albo uzytkownik gra (usluga
gaming-guard zamraza ciezka prace); PR czeka wtedy na bramke. „Bezpiecznie” ocenia czlowiek/recenzent, nie skrypt.
