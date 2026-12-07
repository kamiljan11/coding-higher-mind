---
name: ci-vm
description: |
  Laptop CI VM for GitHub Actions PR jobs (single-use VM per job, ~/.claude/tools/ci-vm). Use when: connecting a new
  repository to the laptop runner, GitHub Actions minutes cost too much, a PR job waits in "Queued" or fails only on the
  VM, updating the VM image, a project or the VM may be compromised, rebuilding the VM from scratch, moving it to a new
  laptop. Trigger: "runner", "self-hosted", "CI na laptopie", "koszt GitHub Actions", "minuty Actions", "job wisi w Queued",
  "VM CI", "odbuduj VM", "projekt zaatakowany", "podlacz repo do runnera". NOT for GitHub-hosted runner problems unrelated
  to the VM, nor for client machines: client-app's two VMs (portal in the DMZ, panel) are THEIR production servers, not
  this CI VM ("nasza VM" = this one on uzytkownik's laptop).
---

# ci-vm — laptop CI VM (procedure)

Source of truth: `~/.claude/tools/ci-vm/README.md` (threat model, files, install, operate, incident). Read it whole
before acting; this skill only orders the steps and lists the traps already paid for.

## Pick the task
| Situation | Do |
|---|---|
| Push stopped with `CI_MINUTES` (private repo with Actions, not on the VM) | Connect the repo (row below). GitHub-hosted on purpose: uzytkownik adds `owner/repo  # reason` to `~/.claude/tools/project-start/hosted-ok.conf`. One push anyway = level C: only uzytkownik's chat phrase for ALLOW_CI_MINUTES. Source: `bin/project-start.py` › `push_check`, ADR-0023 (2026-12-06). |
| Session start shows `[CI-VM] ... not connected` or `[PROJECT-START]` | Before new work in that repo: connect it (row below) or start the service; run the printed `project-start.py --clean` (removes only merged/closed, pushed, clean, idle worktrees; lists open PRs to merge first). Source: `bin/project-start.py`. |
| New repository should use the VM | README › Connect a repository (repos.conf + `runs-on` switch + variables). Then watch one PR run to the end and compare job results with the last GitHub-hosted run: a job that fails only on the VM = missing tool in the image (README step 4). |
| PR job waits in Queued | `systemctl --user status ci-vm.service`, `journalctl --user -u ci-vm.service --since -30min`. `could not get a runner config` = Infisical (`<secret-manager-url>`) or GitHub API down. `VM exited too fast` = broken image (console.log). |
| Job fails on the VM, passes on GitHub | Download the job log (API `/actions/jobs/{id}/logs` answers with a redirect: follow it WITHOUT the Authorization header, or blob storage returns 401). Look for `ENOENT`/`command not found` first. |
| Update the image | README › Operate › Maintenance. Wait for qemu to exit before starting the service. |
| Suspected compromise | README › Incident, in order, no shortcuts. Rebuild with `build-image.sh`, never reuse the image. |
| New laptop / lost image | README › Install. `isolation-test.sh` PASS before the service starts. |
| Cost check | GitHub Billing API `GET /users/{user}/settings/billing/usage?year=Y&month=M` (token via the Infisical bridge), sum `netAmount` for product `actions` by `repositoryName`. Never quote a cost from memory. |

## Rules
- Pushes to the default branch always run on GitHub runners (clean-machine check). Only PR jobs from the same repository go to the VM.
- The VM runs on the computer where the agent has root, so a VM result is not an independent witness (`pg/adr/0023`). Whether a check REQUIRED for merge may run on the VM is uzytkownik's decision per repository; ask, do not assume.
- The `runs-on` switch is not in `templates/repo` yet (ADR-0023: after >= 10 VM runs without manual fixes, separate change, ops + security review). Copy the expression from README › Connect a repository.
- Fork guard has two layers: the `runs-on` expression (the PR can edit it) and `gen_jit.py` on the host (refuses the repo; a PR cannot change it). Keep both.
- The GitHub token stays on the host (Infisical bridge). Nothing secret goes into the image or the guest.
- Changing `fw.nft`, `run-vm.sh` or the image = `isolation-test.sh` again.
- A PR that changes `runs-on` or these scripts is CI/control-plane work: pg-review T3 (security on opus), merge only with uzytkownik's phrase.

## Traps already paid for (pg/cases.md › CI VM 2026-12-05)
- Persistent self-hosted runner = one PR can poison later PR results (fixed by single-use VM).
- Stopping the unit right after `poweroff` killed qemu before the guest flushed: image changes lost, Docker state half-written.
- Two virtio disks without `bootindex` = SeaBIOS tried to boot the config disk, empty console.
- `timeout` cannot run a bash function: call the script itself (`run-vm.sh _vm`).
- A loop that registers a runner per round without a back-off created 12 runners in a minute.
- `pgrep -f qemu-system-x86_64` inside `bash -c` matches its own command line: use `pgrep -x qemu-system-x86`.
- `.gitignore` pattern `**/*.tmp*` hid `guest/user-data.tmpl`: run `git status --ignored` on a new folder before the first commit.
