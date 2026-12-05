# ADR-0018: Linki w tekstach wychodzacych i zrodlach sprawdzane narzedziem (observe)

Data: 2026-11-28 | Status: przyjete (zlecenie uzytkownika „Higher Mind - zlecenie dziury z filmu AI mowi gotowe”, punkt 3; fraza ALLOW_CONTROL_PLANE 2026-11-28) | Przeglad: 2026-12-05

**Kontekst:** film, blok 6: AI zmysla zrodla. Linki sprawdzal tylko czlowiek albo nikt (`bin/dep-exists.js` = pakiety,
`bin/ack-check.py` = cytaty). Pomiar 2026-11-28 (laptop): 25 notatek `Knowledge/`, 276 linkow: 264 ok, 1 prawdziwy martwy
(`pythontutor.com/python.html`, curl 404), 6 adresow-przykladow w kodzie (`*.example`, `*.local`, `$`), 2 lokalne.

**Decyzja:**
1. `bin/link-check.py <pliki> [--json]`: HEAD, GET przy 403/405/501; 10 s na zapytanie, 8 rownolegle, `--budget` 90 s na
   caly przebieg; cache 24 h w `~/.claude/logs/link-check-cache.json` (klucze = sha256, bez URL na dysku).
2. Werdykt tylko z odpowiedzi: `not_found` (404/410), `no_domain` (tylko EAI_NONAME/EAI_NODATA), `redirect_home`
   (gleboka sciezka -> strona glowna). Ostrzezenia: `blocked` (401/403/429/999), `unknown` (siec, 5xx, offline, budzet;
   nigdy w cache). Pomijane: `example`, `private` (lista `~/.claude/logs/private-repos.txt`, poza repo: nazwy repo
   klientow nie trafiaja do eksportu), `local`.
3. SSRF: przed KAZDYM skokiem (takze przekierowanie) host rozwiazywany i odrzucany, gdy loopback / prywatny / link-local /
   CGNAT 100.64/10 / zarezerwowany, albo schemat != http(s). Tekst wejsciowy = niezaufany (pisany przez AI, wklejony).
4. Kontrakt: exit 0 = brak bledow, 1 = martwy link, 2 = blad narzedzia (kazdy wyjatek), ADR-0008.

**Podpiecie:** (a) ZROBIONE 2026-11-28: hooki tekstow wychodzacych z ADR-0017 (`post-edit-check.js`,
`post-bash-edit-check.js`) wolaja `checkLinks` z `hooks/lib/outgoing-text.js`: gate `LINK_CHECK`, observe (`would_block` +
komunikat z linkami do AI; w logu tylko liczby), budzet 6 s z `pg/outgoing-text.json` › `link_check` (wylacznik
`enabled`), tylko pliki z listy i tylko gdy tekst ma link. Koszt zmierzony na artykule z 6 linkami: 1,19 s zimny cache,
0,09 s cieply. Nic niezweryfikowane (offline) albo blad narzedzia = `skipped`, nigdy werdykt. (b) OTWARTE:
`~/Dane/video-pipeline/publish_post.py`: odrzucenie artykulu z martwym linkiem w `sources` (pole `verdict` w `--json`) —
inne repo, zmiana w jego galezi.

**Poprawki po recenzji r6 (2026-11-28):** (1) sprawdzane i probowane po kolei sa WSZYSTKIE adresy nazwy (martwe IPv6 albo
pierwszy rekord A nie daje juz `unknown`); jeden adres lokalny wsrod odpowiedzi = `local`; `fec0::/10` tez lokalny.
(2) Adres dluzszy niz 2048 znakow nie jest ucinany ani pobierany: `malformed` z dlugoscia (prefiks to nie link autora);
adres przeciety limitem 5 mln znakow nie jest sprawdzany. (3) Hook wola narzedzie z `--head-only`: zapis tekstu nigdy nie
wysyla GET (link jednorazowy: potwierdzenie, wypisanie); odmowa HEAD 403/405/501 = `blocked`. Reczny przebieg bez tej
opcji nadal ponawia GET. (4) Bufor wyjscia w hooku 128 MiB (domyslny 1 MiB ucinal JSON przy ~15 tys. linkow); powod
`skipped` rozroznia `spawn ENOENT` / `spawn ENOBUFS` / `timeout` / `signal X` / `exit N`.

**Poprawki po recenzji r7 (2026-11-28):** czas laczenia jest DZIELONY miedzy adresy nazwy (adres, ktory nie odpowiada,
zuzywa tylko swoja czesc, wiec zywy adres za nim dostaje szanse); `blocked` z przebiegu `--head-only` nie trafia do cache
(pelny przebieg musi sam ponowic GET, nie czytac odpowiedzi hooka); adres IPv4 zapisany jako IPv6 (`::ffff:a.b.c.d`) jest
oceniany jak IPv4, wiec CGNAT/Tailscale 100.64/10 tez jest lokalny; etykieta za dlugiego adresu nie niesie query.

**Kryterium observe -> enforce (przeglad 2026-12-05):** po podpieciu: liczba bledow z `gates.jsonl`, kazdy recznie oceniony;
enforce w `publish_post.py` od razu (publikacja jest nieodwracalna), w hooku dopiero przy <= 1 falszywym na tydzien.

**Znane granice:** DNS rebinding zamkniety 2026-11-28: polaczenie idzie na adres, ktory przeszedl sprawdzenie (jedno
zapytanie DNS na hop, test `rebind.test`); proxy ze srodowiska nie sa uzywane. Plik > 5 mln znakow: reszta nie jest
skanowana (komunikat na stderr). Zaden link nie zweryfikowany (offline, budzet, same lokalne/zniekształcone, DNS bez odpowiedzi) = exit 2, nie „czysto”;
kazdy hop i kazde zapytanie DNS ma twardy limit czasu (watek daemon), bo timeout gniazda dotyczy jednego recv (r3).
Heurystyka `redirect_home` nie odrozni strony przeniesionej na nowy root; blokada robotow (403) =
tylko ostrzezenie, wiec zmyslony link na stronie z Cloudflare przejdzie jako `blocked`; w hooku (`--head-only`) to samo
dotyczy stron, ktore odmawiaja HEAD (405/501). Samo zapytanie HEAD i DNS ujawnia adres stronie trzeciej (link w tekscie
wychodzacym i tak jest do publikacji; sekretu w URL narzedzie nie rozpozna). Rownolegle przebiegi: od 2026-11-28
zapis cache dokleja wlasne odpowiedzi do pliku pod blokada (`.lock`, proba 1 s; bez blokady zapis i tak idzie, z notatka na stderr), wiec nie kasuja sie nawzajem.

**Odrzucone:** zewnetrzny serwis link-check (dane z vaulta na zewnatrz); GET zawsze (wiecej ruchu, tokeny w query);
blokada w hooku od razu (siec w hooku = wolne zapisy, ADR-0008).

**Koszt uzycia:** 0 tokenow; sieciowo ~1-3 s na 30 linkow z cache pustym, ~0 z cache. Koszt cykliczny: odswiezenie listy
repo prywatnych przy nowym repo (komenda w `private_repos()`).
