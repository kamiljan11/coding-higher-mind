# Laptop CI VM for PR jobs (all repositories)

Runs GitHub Actions PR jobs of the repositories in `repos.conf` on the laptop instead of paid GitHub runners. Every job
gets a fresh VM from a clean image and the VM is gone after the job. Source of truth = this folder (PG, `~/.claude`);
state (image, SSH key, overlays, console log) lives in `$CI_VM_HOME` (default `~/vm/ci-runner`, never in git).
First user: client-app-orders (its ADR-0083 has the measurements). Skill: `ci-vm`. Decision record: `pg/adr/0023` › Decyzja 2026-12-05.

Why: GitHub Actions minutes over the free quota cost 110,94 USD in November 2026 (GitHub Billing API; 69,86 USD client-app-orders,
24,65 USD workshop-app), almost all from PR runs. Cost of the VM: laptop power and disk, PR checks wait while the laptop
is off. Measure the effect with the Billing API (skill `ci-vm` › Cost check), never from memory.

## Threat model (what a hostile PR job can and cannot do)
A PR job runs code from the PR and its dependencies, so treat it as hostile (compromised npm package, injected agent).

| Attack | Result |
|---|---|
| Reach the laptop, Infisical, n8n, Docker on the laptop, the home LAN, router, cloud metadata, IPv6 | Dropped by `fw.nft` in the VM's network namespace, outside the guest (guest root cannot change it). `isolation-test.sh` proves it. |
| Stay in the VM for the next job (rewrite runner, hooks, cached images, plant a fake test result) | Impossible: qemu `-snapshot`, all guest writes are dropped when the VM exits. |
| Steal the runner credential and register elsewhere | The JIT config is single-use and bound to one job. The GitHub token never enters the guest (only `gen_jit.py` on the host uses it, through the Infisical bridge). |
| PR from a fork | Two layers. `runs-on` requires `head.repo.full_name == github.repository`, but a fork PR can edit the workflow file, so the host decides too: `gen_jit.py` refuses the repo (`gen_jit: REFUSED` in the journal) while a queued `ci-vm` job comes from a run that is not a same-repo `pull_request`, or when the repo is public or runs workflows from fork PRs. |
| Read files of the laptop | No host folder is shared (`isolation-test.sh` checks for 9p/virtiofs/nfs/cifs mounts). |
| Escape QEMU/KVM | Would land as the laptop user. Residual risk, accepted; keep the kernel and qemu updated. |
| Fill the laptop disk or starve it | Overlay capped by the 30G image size; console.log rotated before every job (`console.prev.log` = the job before) and the VM is stopped when one job's console passes `CI_VM_CONSOLE_MAX` (200 MB). CPU and RAM: limits in `ci-vm.service`. |
| Send the repository code out over the internet | Possible: egress to the internet is open (npm, Docker registries, GitHub need it). PR jobs get no secrets. An allowlist is the next hardening step. |

## Files
| File | Role |
|---|---|
| `run-vm.sh` | Host loop (default), `maintenance` (read-write boot, no runner), `build` (first boot of a new image). |
| `gen_jit.py` | Picks a repo from `repos.conf` with a queued `ci-vm` job, writes its single-use runner config; refuses unsafe repos (see threat model). Exit 0 / 3 none waiting or refused / 2 tool error. |
| `ghapi.py` | Shared GitHub API helpers of `gen_jit.py` and `resume_jobs.py` (host only). Tests: `bin/test_ci_vm.py` (fake API, no network). |
| `resume_jobs.py` | Every 15 min: re-runs PR jobs lost because the laptop was off, asleep or shut down mid-job (only `ci-vm` jobs: queued >= 23 h then cancelled by GitHub, or failed on a VM runner with no failed step; a person's cancel is never re-run; max 3 attempts). `--dry-run`. |
| `fw.nft` | Network rules outside the guest. Change = rerun `isolation-test.sh`. |
| `build-image.sh` | Builds the image from scratch: signed Ubuntu cloud image, runner tarball checked against the release notes, cloud-init seed. |
| `isolation-test.sh` | Probes from inside the guest: laptop and LAN blocked, internet open, no host shares. |
| `guest/` | `ci-jit.sh` + `ci-jit.service` (one job, then power off; no job in 10 min = power off), `user-data.tmpl`, `network-config`. |
| `repos.conf` | Repositories allowed to use the VM. |
| `ci-vm.service` | systemd user unit (copy to `~/.config/systemd/user/`). |
| `ci-vm-2.service` | Optional second parallel VM (Operate › Throughput); copy to `~/.config/systemd/user/` like the first. |

## Install on a laptop (or rebuild)
1. `passt` (Ubuntu package; its AppArmor profile allows the user namespace) and `qemu-system-x86`, `xorriso`: `sudo apt install passt qemu-system-x86 qemu-utils xorriso ubuntu-cloudimage-keyring`.
2. `~/.claude/tools/ci-vm/build-image.sh` (about 5-10 min).
3. `CI_VM_HOME=~/vm/ci-runner ~/.claude/tools/ci-vm/run-vm.sh maintenance &` then `~/.claude/tools/ci-vm/isolation-test.sh` must print PASS; then `ssh ... sudo systemctl poweroff` and wait until the qemu process is gone.
4. systemd user unit: `cp ~/.claude/tools/ci-vm/ci-vm.service ~/.config/systemd/user/ && systemctl --user daemon-reload && systemctl --user enable --now ci-vm.service`. The VM gets `CI_VM_CPUS` (12) and `CI_VM_MEM` (24G); lower them on a smaller laptop.

## Connect a repository
1. Add `owner/name` to `repos.conf`.
2. Each job of its `quality.yml` that should run here gets the `runs-on` switch (not in `templates/repo` yet, `pg/adr/0023`):
   `runs-on: ${{ github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository && fromJSON(vars.CI_RUNS_ON_LIGHT || '"ubuntu-latest"') || 'ubuntu-latest' }}`
   (`CI_RUNS_ON_HEAVY` for jobs that start a Supabase or compose stack). Only jobs without secrets. Workflows that carry secrets (`pg-review.yml`, `claude-review.yml`) stay on GitHub.
   The repo must be private with "Run workflows from fork pull requests" off (`gen_jit.py` refuses it otherwise).
   Whether a check REQUIRED for merge may run here is uzytkownik's decision per repo (`pg/adr/0023`: the VM is not an independent witness).
3. Repository variables (Settings › Secrets and variables › Actions › Variables): `CI_RUNS_ON_LIGHT` and/or `CI_RUNS_ON_HEAVY` = `["self-hosted","ci-vm"]`.
4. Jobs need a tool the image lacks (GitHub's `ubuntu-latest` has many): add it to `guest/user-data.tmpl` AND to the live image in maintenance mode. Seen: `psql` (2026-12-05), `python3-venv` + `pip` and `nodejs` + `npm` (npx pyright) for the Polyglot Python step (2026-12-09, articles-redactor-torzeszow: `ensurepip is not available`, `npx: command not found`).
5. Pre-pull large images (Supabase) into the image in maintenance mode, or the first jobs pull them every time (the overlay is dropped).

## Operate
- State: `systemctl --user status ci-vm.service`, `journalctl --user -u ci-vm.service` (`gen_jit:`, `ci-vm:`, `resume:` lines), guest console `$CI_VM_HOME/console.log`.
- Maintenance: `systemctl --user stop ci-vm.service`; `run-vm.sh maintenance &`; SSH (`ssh -i $CI_VM_HOME/id_ci -p 2222 -o UserKnownHostsFile=$CI_VM_HOME/known_hosts ci@127.0.0.1`), change, `sync`, `sudo systemctl poweroff`; WAIT for qemu to exit (`pgrep -x qemu-system-x86` empty) - killing qemu early loses the writes and can leave Docker state half-written in the image; `systemctl --user start ci-vm.service`.
- RAM for heavy laptop jobs (res-broker, `../res-broker/README.md`, ADR-0026): a heavy job may **drain** a runner. `run-vm.sh` checks `drained()` at the top of its loop, before it asks for the next job: the job that runs is never stopped, the runner just takes no new job until the lease ends (`journalctl` lines `drained by res-broker` / `drain ended`). Never the last active runner, never more than 4 h ahead, except a `last` drain (file `<expiry> <owner> last`, at most 1 h ahead, for a long-waiting job of prio >= 50; ADR-0026 "2026-12-18 (evening)"). Test: `bash test_drain.sh`.
- Laptop off or asleep: jobs wait in GitHub's queue (24 h), then GitHub cancels them; `resume_jobs.py` re-runs them when the laptop is back.
- Throughput: each VM runs one job at a time (fixed Supabase/compose ports never clash inside one guest). `ci-vm-2.service` runs a second VM in parallel (2026-12-15, ~2x PR throughput): own state folder `~/vm/ci-runner-2` (`CI_VM_HOME`) and SSH port 2223 (`CI_VM_SSH_PORT`), the SAME image read-only (`CI_VM_DISK`, every job boots with `-snapshot`), `CI_VM_RESUME=0` (only the first instance re-runs lost jobs), 10 CPUs / 18G (unit `MemoryMax=20G`; with the first VM at 28G that leaves room for other sessions, swap was full on 2026-12-15). Each instance stops only its own qemu (`stop_own_vm`, matched by its monitor socket path). Both units can take a runner for the same queued job; the spare VM gets the next job or powers off after 10 min idle (`guest/ci-jit.sh`). Maintenance: stop BOTH units first (`maintenance` refuses while any VM runs). Off: `systemctl --user disable --now ci-vm-2.service`.

## Incident: a project or the VM may be compromised
Signs: unexpected `gen_jit`/`resume` lines, runners in repo settings you do not recognise, a job doing network calls it should not, `isolation-test.sh` FAIL.
1. Stop routing: delete `CI_RUNS_ON_LIGHT` / `CI_RUNS_ON_HEAVY` in every repo of `repos.conf` (PR jobs go back to GitHub, nothing breaks). List where they are set: `GET /repos/{repo}/actions/variables` for each line of `repos.conf` (token via the Infisical bridge).
2. `systemctl --user stop ci-vm.service`; check `pgrep -x qemu-system-x86` is empty.
3. Remove all `ci-vm-*` runners in each repo's Settings › Actions › Runners.
4. Rotate `GITHUB_Token` in Infisical (the only credential the host side uses; the guest never had it).
5. Keep evidence: `console.log`, `console.prev.log`, `journalctl --user -u ci-vm.service --since -7d`, the suspect PR and job logs.
6. Rebuild the image from scratch: `build-image.sh` (never reuse the old image), `isolation-test.sh` PASS.
7. Find the cause in the PR (dependency diff, lockfile, scripts) before setting the variables again. Write the case into `~/.claude/pg/cases.md`.

## Known limits
- Internet egress open (see threat model). Allowlist = future work.
- Host guard is a snapshot: a foreign run queued in the ~1 min between `gen_jit.py` and the runner taking its job is not checked. Mitigated by: private repo, fork PR workflows off (checked), only collaborators can start other runs.
- A job's own disk writes live only in the `-snapshot` overlay and vanish when qemu exits: after an incident the evidence is the console logs, the journal and the GitHub job logs, not the image (the image never sees job writes).
- `run-vm.sh maintenance` refuses while a VM runs and copies the image to `disk.pre-maint.qcow2` first (14 GB; atomic copy; refuses while that copy exists, so the last good image is never overwritten; way back = `mv disk.pre-maint.qcow2 disk.qcow2`; image confirmed good = `rm disk.pre-maint.qcow2`).
- GitHub API: each poll reads 5 run states per repo every `CI_VM_POLL` s (20); with many repos raise the poll interval (limit 5000 calls/h).
- The image is Ubuntu 24.04 with the tools listed in `guest/user-data.tmpl`, not GitHub's full `ubuntu-latest`.
- QEMU runs as the laptop user.
