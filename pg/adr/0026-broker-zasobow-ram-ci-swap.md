# ADR-0026: Broker zasobow laptopa — dzierzawy RAM, drain CI miedzy jobami, swap tylko przez mas-swap

Data: 2026-12-15 | Status: proponowane (zlecenie orkiestratora na prosbe uzytkownika 2026-12-15; wejscie do `main` i wdrozenie = fraza
`pozwol ALLOW_CONTROL_PLANE` uzytkownika) | Przeglad: 2027-01-15

**Kontekst:** laptop (APU, 107 GiB RAM wspolne z GPU) prowadzi naraz render FILM, bake-off lip-sync (X-Dub 32-57 GiB),
edycje kursu i client-app z VM CI (`ci-vm` -m 24G, `ci-vm-2` -m 18G, nowa VM na kazdy job). Kazda sesja liczyla wolny RAM
sama. Incydenty 2026-12-15 (`pg/cases.md` RAM-GATE-SEES-ONLY-NOW, CPU-ONLY-IS-NOT-RAM-LIGHT): X-Dub zatrzymany przez
watchdog gpu-job dwa razy (rc 70 08:54 i 16:20, VM CI wstaly w trakcie), globalny OOM 17:30 zabil gnome-settings-daemon.
uzytkownik: zasada automatycznego przekazywania RAM/GPU i swapu, ale bezpieczna przy tej zlozonosci.

**Decyzja:** jeden modul `tools/res-broker` (sekret modulu = jak liczymy, czy job sie zmiesci; Parnas):
1. **Dzierzawa** przed kazdym ciezkim jobem, GPU (`gpu-job -p`) i CPU (`resbroker.py run`): kto, szczyt GiB, priorytet,
   TTL. Start tylko gdy `MemAvailable - niewykorzystana czesc zywych dzierzaw - (pelne -m + 1 - RSS) kazdego aktywnego
   runnera CI - floor >= szczyt`; inaczej czeka (nie pada). Szczyt ponad sufit maszyny = exit 76 od razu.
2. **Wylacznosc:** dzierzawa >= 40 GiB (deklarowana albo zmierzona, z GTT) nie wpuszcza obok jobow >= 4 GiB (lekcja 52).
3. **Drain CI tylko miedzy jobami:** plik drain czytany przez `run-vm.sh` przed pobraniem kolejnego joba; nigdy ostatni
   runner (`min_runners` 1, druga warstwa w `run-vm.sh`); koniec z dzierzawa, smiercia wlasciciela albo po <= 4 h.
4. **Swap** wylacznie przez `/usr/local/sbin/mas-swap` (sudoers NOPASSWD od uzytkownika): wlaczany dla dzierzaw >= 30 GiB;
   `swap-off-safe` przed odpieciem SSD odmawia, gdy strony ze swapu nie zmieszcza sie w RAM; `mas-swap-ssd.service`
   (BindsTo montowania) robi `off` przed odpieciem przez systemd.
5. **Polityka = dane** (`policy.json`, edytuje uzytkownik): progi, priorytety, runnery. Kazda decyzja = linia JSON w
   `~/.cache/res-broker.log`.
Broker nikogo nie zabija; watchdog gpu-job (floor 6 GiB, rc 70) zostaje ostatnia linia.

**Sciezka ADR-0008 — wyjatek od observe-first (jak schedule-guard 2026-11-14):** sygnal (a) „incydent” spelniony trzy razy
jednego dnia (2x rc 70, 1x globalny OOM z ofiara w sesji uzytkownika). Dopuszczenie startuje od razu jako czekanie, bo tryb
observe zostawilby dokladnie ten blad. Granica kosztu falszywego alarmu: job czeka (widac powod w logu i `status`), nigdy
nie pada; blad brokera = job startuje jak dotad (fail-open, linia `tool_error` / `res-broker error` w logach). Telemetria
do kalibracji progow: `res-broker.log` (`admit` z `waited_s`, `wait` z powodem, `never`).

**Rozwazone alternatywy:** (a) reczne wstrzymywanie ci-vm-2 przez orkiestratora (dzis) — dziala, ale wymaga pamietania o
powrocie i nie chroni przed jobami CPU; (b) cgroup `MemoryMax` na wszystkim — nie widzi GTT GPU (incydent 11.12);
(c) zmniejszanie `CI_VM_MEM` dla nastepnego boota — odlozone: client-app ma dzialac, nie wiemy, ile RAM potrzebuje jego
E2E, decyzja uzytkownika; (d) systemd-oomd z preferencjami — wybiera ofiare po fakcie, a celem jest nie startowac;
(e) liczenie wolnego swapu jako RAM — odrzucone: GTT sie nie swapuje, a swap na USB SSD spowalnia caly system.

**Konsekwencje:** joby deklaruja szczyt (z ostatniego pomiaru); job bez `-p` dostaje dzierzawe 0 (liczony tylko pomiar).
X-Dub 57 GiB przy dzialajacym runnerze client-app nie wystartuje (76) — droga to mniejszy szczyt (XD_DROP_T5: 32 GiB) albo
decyzja uzytkownika o CI. Joby spoza gpu-job/`resbroker.py run` sa widoczne tylko przez MemAvailable: sesje FILM/kurs/klon
musza owinac preflight, make_beds i ingest (zlecenie orkiestratora, nie ten modul).

**Koszt cykliczny:** 0 zl; utrzymanie = szczyty `-p` aktualizowane przez sesje z ostatniego pomiaru, `policy.json` przy
nowym runnerze albo zmianie `CI_VM_MEM`, regula sudoers mas-swap (uzytkownik). Czas: jedno `status` na obieg orkiestratora.

**Jak cofnac:** (kopie `gpu-job.pre-broker` robi krok 1 wdrozenia w README) `ln -sfn ~/.local/bin/gpu-job.pre-broker ~/.local/bin/gpu-job.new && mv -T ~/.local/bin/gpu-job.new
~/.local/bin/gpu-job`; `git revert` commitu tej zmiany (run-vm.sh bez `drained()`), restart `ci-vm.service` przy
bezczynnej VM; `rm -rf /run/user/$UID/res-broker`.

**Kryterium przegladu 2027-01-15:** (1) zero rc 70 i zero globalnego OOM przy jobach z dzierzawa; (2) mediana `waited_s`
dla `admit` < 30 min, a kazde `never` mialo realny powod; (3) zero minut, w ktorych zaden runner client-app nie byl aktywny
z powodu drain (`journalctl --user -u 'ci-vm*'`, linie „drained by res-broker”). Niespelnione (1) -> szczyty deklarowane
zle albo joby poza brokerem: napraw deklaracje, nie dokladaj blokad.

## 2026-12-16: desktop stalls and oomd kills with RAM free

**Context.** uzytkownik: GNOME still "falls over" and video stutters. Journal 10-16.12: systemd-oomd killed gnome-shell
(11.12, twice), Brave (16.12 01:13, 12:20) and xdg-desktop-portal (04:14) on session memory pressure > 50 % for 20 s,
at 12:20 with 48 GiB MemAvailable; one global kernel OOM at 04:13:46, 46 s after a job was admitted at headroom 20.1
for peak 20. `/tmp` (tmpfs) held 11.7 GiB of stale leftovers, zram 15.6/16 GiB full. GPU jobs ran in `app.slice` with
the same CPU weight as the browser. Load 66.

**Decision.**
1. Admission also looks at pressure: no new job >= `small_gib` while session "full" avg10 >= `pressure_max_pct` (20).
2. `admit_margin_gib` (4) above the declared peak, capped by the ceiling.
3. gpu-job runs the job in `gpu.slice` (CPU/IO weight 10, no aggregate RAM cap; not `heavy.slice`, whose 56/64G caps
   without swap would throttle or kill an admitted job). The pressure gate holds a request at most `pressure_max_wait_s`
   (900 s), never drains CI, and is off (logged) when the pressure file is unreadable.
4. oomd preference (user drop-ins, no root): desktop apps and the client-app CI units `avoid`, gnome-shell `omit`, so oomd
   picks a render, the same order as the gpu-job watchdog (desktop before job).
5. `tmp-clean.sh --delete` hourly: top-level `/tmp` entries of this user untouched for a day and not held (fd, cwd,
   mmap) are moved to `~/.local/share/Trash` (disk, restorable; own move + `.trashinfo`, because `gio trash` refuses
   `/tmp`). Nothing is deleted; emptying the trash stays uzytkownik's decision. Each move logged, failure alerts. Secret-like names
   (`*secret*`, `*token*`, `*cred*`, `ib`, ...) are never copied to the disk; moves stop when the trash reaches 20 GiB or
   the disk has under 50 GiB free (unit fails -> alert to empty the trash).
6. `owner_priorities` `/mnt/ssd2tb/AI/unprompted-pl/` = 35 (orchestrator 16.12, after unprompted-ab-ref waited at the
   default 30): above default so it is not starved, below `drain_min_prio` 40 so it never drains client-app CI.

**Success check (7 days after deploy, then drop or tune).** `journalctl --user -u systemd-oomd --since -7d | grep Killed`
names no desktop or CI unit; `grep -c 'memory pressure' ~/.cache/res-broker.log` and the `held N/900 s` values show
how often and how long the gate holds (all at 900 = the threshold 20 % is too low for this machine); `df /tmp` stays
under 4 GiB; `du -sh ~/.local/share/Trash` stays under the 20 GiB cap (else empty it, uzytkownik); no FILM wait over 15 min caused by the gate. The numbers 20 % / 4 GiB / 900 s come from one night
(16.12) and are a start, not a measurement.

**Recurring cost.** Broker: one read of `memory.pressure` per poll (15 s). tmp-clean: ~2 min of idle-priority CPU per
hour while `/tmp` holds ~15k entries, less once it is clean. No money, no API.

**Not done, needs uzytkownik's sudo** (proposal, not installed):
- `sudo systemctl set-property user-1000.slice MemoryLow=16G` and the same on `user@1000.service`, so the
  `MemoryLow` of the desktop and CI units protects anything at all (cgroup v2 caps a child by its parents).
- zram 16 -> 32 GiB (`/etc/systemd/zram-generator.conf`, `zram-size = 32768`) or `vm.swappiness=100` for zram-first.

**Rejected.** Lighter models or settings for the generations: not the broker's job (uzytkownik 16.12). Pausing running
renders (SIGSTOP) on pressure: a stopped GPU job can hold GPU memory and the lock; keep "nothing stops a running job".

**Rollback.** `policy.json`: `pressure_max_pct` 100, `admit_margin_gib` 0. gpu-job: `GPU_JOB_SLICE=app.slice`.
The oomd drop-ins are versioned in `tools/res-broker/systemd/dropins/` and linked into `~/.config/systemd/user/`.
Drop-ins: remove, `systemctl --user daemon-reload`. Timer: `systemctl --user disable --now tmp-clean.timer`.

## 2026-12-18: the broker learns and watches on its own

**Context.** Kurs S20: the ACE bed (gpu-job without `-p`) came in as a "peak 0" lease four times; with 15-21 GiB of
headroom two runs took ~30 GiB and the watchdog stopped them (rc 70, 16:56 and 17:01); a third, declared 18, took 31.6
(17:54). Meanwhile two CI runners reserved 44 GiB while their VMs used 3, and a client-app `next dev` held 11.4 GiB for
21 h with nothing using it; nobody saw it. uzytkownik: "zeby nie blokowal zasobow jak nie ma potrzeby", "dynamicznie
przypisywane wartosci", "musi sam sie pilnowac, zebym ja nie musial pytac".

**Decision.**
1. Measured peaks: every snapshot keeps a lease's `max_used_gib`; release (or a dead holder) writes it to
   `~/.cache/res-broker-peaks.json` (last 10 per job kind, `job_key` drops the trailing pid). A request is planned by
   max(last 5) x (1 + `peak_margin_pct`/100) when its kind was measured; the caller's `--peak` is only the first guess.
   A job with no history and no `--peak` gets `undeclared_peak_gib` (0 = old behaviour).
2. A lease over its peak (`used > peak`) gets `peak = used x margin` at once (`over_peak` in the log): others plan
   with what it really holds, not what it said.
3. CI runner reserve follows its jobs: after `RUNNER_MIN_RUNS` (3) measured jobs (one VM = one job, qemu RSS only
   grows) a runner reserves its learned peak instead of the full `-m`; a VM at >= 90 % of that peak counts the full
   `-m` again (a bigger job than the measured ones).
4. `resbroker.py tick` (user timer every 15 s): measures, records runner job peaks, and while a waiter with priority
   >= `drain_min_prio` is short of RAM sends SIGTERM to ONE process of this user named in policy `reap`
   (`next dev`: argv program `next` + `dev`, >= `idle_h` 4 h old, tree >= `min_gib` 4, CPU < 1 % over >= 10 min).
   This is the one place the broker stops a process: a dev server, never a job, never another user's.
5. `status` and the wait reason name processes outside leases and CI holding >= `hog_min_gib` (program + script
   file name only: no arguments in the log).

**Not done (first commit).** Growing the SSD swap (`swap_grow`, a mas-swap `add`) was in the code but off
(`swap_max_gib` 0): `/mnt/ssd2tb/swap` belongs to the user, so a passwordless root `add` on it is a privilege escalation
(security review 18.12). Closed by "mas-swap v2" below.

**Rejected.** `max(declared, history)`: keeps a guessed 32 GiB reserved forever after the job shrank; over_peak covers
the opposite error within one tick (15 s), the watchdog stays the last line. Killing any idle process by size: a
browser tab or editor is idle and big too; only what the policy names.

**Success check 2027-01-15.** `grep -c '"over_peak"' ~/.cache/res-broker.log` falls as history fills; zero rc 70 for
measured job kinds; runner reserves in `status` follow `ci:*` peaks; every `reap` line is a dev server nobody missed.

**Rollback.** Timer: `systemctl --user disable --now res-broker-tick.timer`. Reap: `policy.json` `"reap": []`.
Learned peaks: move `~/.cache/res-broker-peaks.json` away (back to declared peaks and full `-m`).

## 2026-12-18 (later): mas-swap v2, a root-only swap folder

**Context.** Security review `~/.cache/pg-review-20261218-175807`: v1 wrote swap files into `/mnt/ssd2tb/swap`, owned
by the user, with a user-owned parent. A user process could plant a file and keep an fd open to root's swapped pages,
rename the folder, or race a symlink into fallocate/mkswap. This holds for `on`, not only `add`.

**Decision.** Source in `tools/res-broker/swap/` (helper, units, sudoers template, installer, tests).
1. Folder `/var/lib/masswap`: a systemd bind mount (`var-lib-masswap.mount`, BindsTo the SSD) of the SSD's
   `/.mas-swap`, root 0700. Every component of the path is root's, so the user cannot create, rename or link inside.
2. Before every write the helper checks: the bind is mounted from `/dev/mapper/ssd2tb[/.mas-swap]` (a planted symlink
   to `lost+found` shows another fs root and is refused), the folder is root 0700, every parent root's without
   group/other write and no symlink.
3. New file: stale `.part` removed, created with O_EXCL (`set -C`), fallocate, chmod 600, mkswap, `mv -n` to the
   final name, checked again. An existing file must be root's 0600 with one link (a planted hardlink is refused).
4. Installer (uzytkownik, `sudo bash install-swap.sh`): sudoers rendered for `$SUDO_USER` and validated with `visudo -cf` on
   a copy, helper `bash -n`, SSD folder created by root (an existing non-root one stops the install), backups
   `<file>.bak-<ts>`, files moved in atomically, `visudo -c` after (restores the backup on failure), then `mas-swap check`.
5. The broker turns swap on or grows it only when mas-swap v2 is installed (`swap_v2_ready`: `/mnt/ssd2tb/.mas-swap` is
   root 0700, which only the installer makes): it never calls a v1 `on`/`add`. Both units are `WantedBy=mnt-ssd2tb.mount`
   (enabled by the installer), so the folder and the "off" guard come back after every reboot or SSD remount.
   `swap_max_gib` 96 (the 32 GiB file + two more); the helper caps 4 files, 128 GiB, 100 GiB free kept on the SSD.
6. `off` swaps off only files in `/var/lib/masswap`. The v1 file in `/mnt/ssd2tb/swap` sits in a user folder, so a
   root swapoff by its path could be pointed at `/dev/zram0` (security review r4): uzytkownik turns it off once by hand,
   `sudo swapoff /mnt/ssd2tb/swap/mas-32g.swap` when RAM can take its pages, then trashes the folder. The installer
   copies its sources once into a root-only temp folder and prints the helper's sha256 to compare with git.

**Rejected.** chown root of `/mnt/ssd2tb/swap` alone: the parent is the user's, so the folder can be renamed and
replaced. chown root of the SSD root: uzytkownik makes top-level folders there. `cd` into the folder and relative paths:
`swapon`/`mkswap` may resolve the path again through the user-owned parent.

**Cost.** Swap on the SSD writes only when RAM runs short (cold pages of idle processes); growth is capped by
`swap_max_gib` 96 and one file an hour. SSD wear is the price of not stopping a job; the success check below watches
how often growth fires. No money, no tokens.

**Rollback.** Growth off: `policy.json` `"swap_max_gib": 0`. Back to v1: `sudo /usr/local/sbin/mas-swap off` (fails
with exit 1 when the pages do not fit in RAM: free RAM first), `sudo systemctl stop var-lib-masswap.mount`, then
`sudo cp -p <f>.bak-<ts> <f>` for `/etc/sudoers.d/mas-swap`, `/usr/local/sbin/mas-swap`,
`/etc/systemd/system/mas-swap-ssd.service` (the mount unit had no earlier version: remove it), `sudo visudo -c`,
`sudo systemctl daemon-reload`. Files in `/mnt/ssd2tb/.mas-swap` are root's: `sudo rm` them after the swapoff.

**Success check 2027-01-15.** `swap_grow` lines with rc 0 when swap filled, zero `swap_grow_skipped` after install, no
mas-swap file outside `/var/lib/masswap` once the v1 file is off.

## 2026-12-18 (evening): the broker lets more in — the last CI runner may be drained, time-boxed

**Context.** uzytkownik 18.12 ~21:10: "wczesniej jakos sie dalo robic client-app i robic shorty avatary itp chyba za mocno
pilnujemy pamieci trzeba brokera bardziej ustawic". Measured at 21:00: six ACE beds (learned peak 36.4 = 31.6
measured x 1.15, prio 50) waited 25-65 min; MemAvailable 45.5, headroom 32.6 = 45.5 - floor 8 - CI reserve 4.8
(ci-vm, VM 7.5/24 GiB). ci-vm was the only active runner, so `min_runners` 1 and run-vm.sh's guard never drained it.
Since 15.12: 118 admits, 1980 wait lines. Durations from the log: ACE beds median 14 min, max 30 (31 runs); every job
of prio >= 50 ended within 44 min. Kernel OOM since 10.12: 3; watchdog kills were ACE with peak 0 (fixed by learned
peaks, 18.12 afternoon).

**Levers weighed.**
| Lever | Gain today | Risk | Decision |
|---|---|---|---|
| (a) swap v2 + growth | idle Claude/desktop pages to SSD (Desktop+CC ~34 GB RSS) | none new | built (dc653d8), waits for uzytkownik's sudo |
| (b) drain the last runner, time-boxed | +12.3 GiB (reserve 4.8 + VM 7.5 after its job) -> ACE admitted | client-app CI waits <= 1 h | **built, on** |
| (c) floor 8 -> 6 | +2 GiB | watchdog acts at 6: admit would leave no gap to the kill line | kept 8 |
| (d) peak_margin 15 -> 10 % at >= 3 runs | ACE: none (1 run, 1 over_peak 29.6 > declared 18); CI: 0.5 GiB | under-plan on thin data | not now: revisit when ACE has >= 5 runs |

**Decision (b).** A request of prio >= `drain_last_min_prio` (50) that waited >= `drain_last_after_s` (30 min) may
drain the last CI runner too when that makes it fit and memory pressure is low. The drain file says
`<expiry> <owner> last`; run-vm.sh obeys such a drain only with an expiry <= 1 h ahead (`drain_last_max_s` 3600,
policy refuses more), between jobs as before (a running job is never stopped). One window per request (a renewal keeps
the first expiry); the next last-runner drain only after `drain_last_cooldown_s` (30 min) of CI. Off: policy
`drain_last_min_prio` 101 (0 would let every job do it; the policy refuses a cooldown under 10 min).

**Bounds that hold even when the broker is wrong (review 18.12).** run-vm.sh counts its own window: at most 1 h from
the first pass that obeyed a last-runner drain, then 30 min of jobs before it obeys another one, however often the
file is renewed (a broker bug or any process of the user). The broker starts the hour again once, when the runner
acknowledges (it may finish a client-app job first), never later; an unreadable `last_drain` state blocks the next
last-runner drain instead of dropping the cooldown. With two active runners the last-runner path may drain both
(that is what "the last runner too" means); CI then stops for at most the hour. At most `drain_last_max_per_day` (3) windows a
day: jobs that keep waiting must not turn CI into 1 h off / 30 min on all day (review: ~67 % without CI otherwise);
uzytkownik may set his own number. run-vm.sh keeps its window in `$STATE/.last-drain`, so a service restart keeps it.

**Risk kept.** A job that outlives the 1 h window shares RAM with a VM booting after it: prio >= 50 jobs ran <= 44
min; the watchdog stays the last line.

**Success check 2027-01-15.** Waits of prio >= 50 jobs over 30 min fall; zero rc 70 / kernel OOM in the hour after a
`drain_last` line; client-app CI: no job queued longer than 70 min (GitHub Actions run history).

**Rollback.** `"drain_last_min_prio": 101` in policy.json (no code change); a window already running ends within its
hour. To give CI back at once: `gio trash /run/user/$(id -u)/res-broker/drain/ci-runner*` (run-vm.sh takes jobs on its
next pass). An older run-vm.sh ignores the `last` token and refuses the drain (old behaviour).
