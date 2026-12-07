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

**Decyzja 2026-12-05 (uzytkownik wybral „Jednorazowa VM”, sesja <id>):** wzorzec runnera w VM wszedl do `client-app-orders`
(PR #117) jako jednorazowa VM na job: JIT runner (jednorazowa konfiguracja z GitHub API, token tylko na hoscie przez most
Infisical) + qemu `-snapshot` (zapisy goscia znikaja po jobie) + nftables poza gosciem. Zrodlo prawdy: `tools/ci-vm/`
(README = model zagrozen, instalacja, incydent, odbudowa od zera), skill `ci-vm`, testy `bin/test_ci_vm.py`.
Stan warunkow z listy wyzej:
- repo prywatne + guard na forki: tak, dwie warstwy (`runs-on` w workflow + odmowa w `gen_jit.py` na hoscie, bo PR moze
  zmienic workflow; recenzja security `~/.cache/pg-review-20261205-072237-civm`);
- tylko `pull_request`, galaz domyslna na hostowanym: tak; tylko joby bez sekretow: tak (`pg-review.yml`, `claude-review.yml`
  na hostowanym); przelacznik w `vars`: tak; rozni klienci: kazdy job = swieza VM z czystego obrazu;
- **check wymagany do scalenia: OTWARTE.** W `client-app-orders` joby Quality Gate z PR biegna w VM. Decyzja uzytkownika per repo,
  czy to wystarcza, czy wymagany check zostaje na hostowanym (wtedy oszczednosc mniejsza);
- laptop spi: joby czekaja w kolejce GitHuba do 24 h, `resume_jobs.py` co 15 min ponawia zgubione.
Szablon `templates/repo` nadal BEZ przelacznika `runs-on` (kryterium przegladu wyzej: >= 10 przebiegow bez recznej
interwencji; 2026-12-05 byly interwencje: brak `psql` w obrazie, zepsuty kontener po zabiciu qemu). Wyrazenie do recznego
wklejenia: `tools/ci-vm/README.md` › Connect a repository.
Koszt (GitHub Billing API, nie z pamieci): listopad 2026 110,94 USD, w tym `client-app-orders` 69,86 USD, `workshop-app`
24,65 USD. Pomiar efektu = rachunek grudnia przy przegladzie 2026-12-22.

**Decyzja 2026-12-06 (uzytkownik: „jak pracujemy nad jakims projektem to nie chcemy ponosic niepotrzebnych kosztow, wiec PG tego
powinien pilnowac”):** bramka pre-push `CI_MINUTES` BLOKUJE od razu, bez fazy observe, bo incydent kosztowy juz byl (listopad
110,94 USD). Blok dostaje push do PRYWATNEGO repo GitHub z workflowami Actions, ktore nie jest w `tools/ci-vm/repos.conf` ani w
`tools/project-start/hosted-ok.conf` (wpisy z powodem dodaje tylko uzytkownik). Przechodza: repo publiczne (darmowe minuty),
remote spoza GitHuba, repo bez workflowow. Prywatnosc sprawdza anonimowe `GET /repos/X` (404 = prywatne). Blad API albo sieci
to blad narzedzia: push idzie, a w gates.jsonl zostaje `skipped` (ADR-0008). Wyjatek na jeden push to ALLOW_CI_MINUTES,
poziom C (tylko fraza uzytkownika), z wpisem `bypass`. Zrodlo: `bin/project-start.py` › `push_check`, wpiecie w `git-hooks/pre-push`
PRZED wyjatkiem ALLOW_MAIN. Start sesji w repo z workflowami i bez remote'a daje ostrzezenie przed pierwszym pushem.
Kryterium przegladu 2026-12-22 dochodzi: liczba `blocked` CI_MINUTES i bypassow w gates.jsonl. Wiecej niz 3 bypassy
w tygodniu dla jednego repo = podpiac je do VM albo wpisac do hosted-ok.
Granice: bramka nie widzi jobow z harmonogramu (`schedule`), recznych uruchomien w UI GitHuba ani commitow z UI.
Werdykt prywatnosci trzyma cache `logs/ci-minutes-privacy.json` (swiezy werdykt 1 dzien; starszy tylko przy bledzie API). Przy bledzie API (limit, brak sieci) bramka bierze
starszy werdykt z cache, a zmienne proxy z srodowiska sa ignorowane (recenzja 2026-12-06, SEC-4). Listy `repos.conf` i
`hosted-ok.conf`, cache oraz wylacznik `pg/ci-minutes.off` sa w `hooks/lib/protected-paths.js`, bez nadpisywania przez env.
Push, ktory tylko kasuje refy, nie jest sprawdzany. Aliasy hosta SSH rozwiazuje `ssh -G`.
Sprawdzenie biegnie w `env -i` (PATH, HOME, LANG) i `python3 -I`, wiec zmienne sesji (proxy, SSL_CERT_*, OPENSSL_CONF)
nie wymuszaja bledu narzedzia. Bramka nadal przepuszcza (swiadomie, bo blad narzedzia != blok) pierwszy push repo nieobecnego
w cache przy bledzie API oraz remote po surowym IP. `HOME=<inny>` omija wszystkie git-hooki PG (granica ogolna, nie tej bramki). Workflowy liczone sa z drzewa roboczego, nie z pushowanych commitow. Wpis w `repos.conf` nie
dowodzi, ze workflow ma `runs-on` VM: repo bez zmiennych `CI_RUNS_ON_*` dalej placi (OPS-5, do sprawdzenia przy podpinaniu).
Niezweryfikowane: czy `$2` w pre-push to URL juz po przepisaniu `url.*.insteadOf`. Test na zywo wymagal zmiany core.hooksPath,
ktora blokuje bash-guard. Jesli nie, alias `insteadOf` jest kolejna droga obejscia (SEC-3).
