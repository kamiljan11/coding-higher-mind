# ADR-0024: Sprzatanie po sobie — co sesja zostawia (observe)

Data: 2026-12-05 | Status: przyjete (zlecenie uzytkownika 2026-12-05 przez orkiestratora) | Przeglad: 2026-12-22

**Kontekst:** uzytkownik 2026-12-05: „musimy dac zasade sprzatania po sobie jak to jest bezpieczne bo zauwazylem ze zostawiamy po sobie
czesto jakies smieci, procesy, itp”. PG nie mial ani reguly, ani pomiaru: `Definition of Done` konczyla sie na raporcie.
Przypadki podane przez orkiestratora (nie mierzone w tej sesji): `~/Dane/_to_delete` 33 GB starych renderow i dysk 100 %
(render zablokowany 2026-12-04), `~/.cache` 29 GB, osierocone `npm test` i zombie `ffmpeg` po pauzie VIDEO 2026-12-01, kosz 8,3 GB,
worktree po zakonczonych sesjach. Zmierzone w tej sesji (laptop, 2026-12-05 04:20 UTC): 1239 katalogow `~/.cache/pg-review-*`
(443 MB lacznie), kosz 4,3 GB, dysk `/` 81 %, 0 osieroconych `node`/`npm`/`ffmpeg` w chwili pomiaru.

**Decyzja:**
- Wlasciciel reguly: `pg/dod.md` › Sprzatanie po sobie (koniec zadania = czesc „done”). Konsumenci odsylaja.
- Sesja sprzata TYLKO to, co sama utworzyla; plikow uzytkownika i innych sesji nie dotyka. Najpierw lista co i ile, potem kosz
  (`gio trash`), nie `rm`; trwale usuwanie tylko za zgoda uzytkownika. Proces konczy sie dopiero po sprawdzeniu `cmdline` i `cwd`.
- Pomiar: `hooks/leftovers-observe.js` (Stop, observe, 0 tokenow gdy czysto). Liczy tylko to, co da sie przypisac sesji:
  osierocone procesy (rodzic = init/systemd) uruchomione po starcie sesji z `cwd` w katalogu sesji albo jej scratchpadzie,
  scratchpad sesji, katalogi `pg-review-*` nazwane w transkrypcie. Sygnal dla modelu raz na nowa pozostalosc (nowy pid albo
  podwojenie rozmiaru, nie czesciej niz co 30 min); prog plikow 500 MB. Kazdy wynik w `gates.jsonl` z `gate=LEFTOVERS`
  (`would_block` = wyslane przypomnienie; `ran` = czysto albo „juz zgloszone”).
- Observe (ADR-0008): bez blokady. Hook niczego nie usuwa i nie konczy procesow.

**Odrzucone:** automatyczne sprzatanie w hooku (SessionEnd kasujacy scratchpad i zabijajacy procesy) — bledne przypisanie
= utrata cudzej pracy albo serwera, ktory uzytkownik swiadomie zostawil; nieodwracalne bez czlowieka. Rejestr „co utworzylem”
prowadzony przez agenta — kosztuje tokeny w kazdej sesji i jest tak dobry jak pamiec agenta po kompakcji. Skaner calego
dysku (`~/.cache`, `~/Dane`, kosz) w hooku — to nie sa pozostalosci jednej sesji; jednorazowy przeglad dysku to osobne zadanie.

**Kryterium przegladu 2026-12-22:** liczba wpisow `leftovers-observe` `would_block` w `gates.jsonl` i ile z nich dotyczylo
realnej pozostalosci (proba 10 wpisow); falszywe > 50 % = zawezic albo wylaczyc sygnal dla modelu (zostaje log). Czy po
sygnale pozostalosc znikala (kolejny wpis tej samej sesji = `ran` z powodem `czysto:`; `ran` z powodem `juz zgloszone:` znaczy, ze
pozostalosc nadal jest). Liczyc wprost z `gates.jsonl` (`hook` = `leftovers-observe`), nie z raportu `guard_health` (tnie powod i pokazuje
tylko czolowke). Warunek proby: hook wpiety w `settings.json` (`pg-wire.js --apply` po scaleniu) — bez wpiecia 0 wpisow nie znaczy „czysto”.

Probe zebrac najpozniej 2026-12-15: `gates.jsonl` trzyma ok. 2 tygodnie (rotacja), a pliki stanu `logs/leftovers-observe/<sid>.json`
niosa tylko ostatni stan sesji.

**Rozszerzenie 2026-12-05 (uzytkownik: „sprawdzaj pod katem uzywanych zasobow RAM CPU GPU czy cos czasami nie chodzi tam w tle
bez sensownie”):** `bin/background-report.js` — raport calej maszyny, nie jednej sesji: stosy kontenerow i procesy projektowe
dzialajace dluzej niz prog (domyslnie 6 h) z wiekiem, RAM, CPU i katalogiem; GPU tylko gdy jest `nvidia-smi`. Niczego nie
zatrzymuje. Biegnie w tygodniowym `guard_health` jako wiersz informacyjny (nie RED) i na zadanie na koncu sesji.
Pomiar 2026-12-05 04:35 UTC (laptop): 10 stosow kontenerow starszych niz 6 h (48 kontenerow; m.in. `tender-app` 11 szt.
1,8 GB, trzy stosy `client-app-*` po 5 szt., `workshop-app-e2e` 7 szt.) i 3 procesy projektowe, razem ok. 5,8 GB RAM.
Skrypt nie wie, ktory projekt jest wstrzymany — to ocenia czytajacy; zatrzymanie (`docker compose stop`, `supabase stop`)
tylko po liscie i zgodzie uzytkownika.

**Znane granice:** `pg/known-limits.md` › leftovers-observe i › background-report.
