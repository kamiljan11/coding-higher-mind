# Changelog

All notable changes to the public PG export. Dates are the export dates; the private system moves faster and is squashed
into these releases.

## [Unreleased]

## [1.12.0] — 2026-12-18

Eleven days of private work: model and thinking-effort choice moves from prose into one table that is measured, review
scars reach the register by a tool instead of by memory, and the exporter that builds this repository now fails closed
after a leak was caught in review.

- **Model + effort routing from one table** (ADR-0027, observe). `pg/model-routes.json` maps a task class to a model
  and an effort level; the loader refuses haiku. `bin/pg-route.js "<task>"` prints the route, `--mine` reads subagent
  calls from transcripts (descriptions only, prompts never copied), `--eval` reports compliance, haiku calls, calls
  without effort and fix-round rate per route, and suggests changes without editing the table. Prompt-guard line 7C now
  asks for an explicit model and effort on every subagent call. Baseline before the change (7 days): 4798 subagent
  calls, effort set in 5, 49 on haiku, 0 % on the table. No hook can switch the model, so the lever is the explicit
  model and effort per call.
- **Scars by mechanism** (ADR-0028, observe). `bin/pg-scars.js` lists review rule ids fixed as blocker or major in two
  or more review runs and missing from `pg/cases.md`, plus lessons without a link to a case, gate or rule. Its first run
  found 19 recurring rule ids; they are now 13 register rows. Register rows carry synonyms, `pg-cases.js --synonyms`
  prints the map and `pg-aggregate` renames a finder's synonym to the canonical id before dedupe, so agreement and scar
  counts add up. Every reviewer rubric asks for the canonical id.
- **files_read trace check** (`bin/pg-readcheck.js`, observe). A reviewer's `files_read` entry with no trace in that
  reviewer's own transcript is reported by `pg-aggregate`; it is a signal, never a verdict.
- **Safer export (incident).** A public PR built by the exporter carried private disk paths and a private project
  name; review caught it before merge, the PR was closed and its branch deleted. The denylist knew only names of
  people and firms. Now the exporter substitutes the owner's paths and project names in every spelling it knows, a
  separate project denylist stops the export when any spelling is left (fail-closed), and the live orchestrator lessons
  file stays private (this repository keeps a reviewed copy). A follow-up fix keeps the substitution to paths only, so
  an ordinary word in a data file is no longer rewritten. Scar `EXPORT-DENYLIST-BLIND-TO-PROJECTS` in the register.
- **Orchestrator: method review and process improvement** (`pg/orchestrator/README.md` › Method review). When one stage
  fails twice the orchestrator stops the retries and asks why that class of failure reaches the expensive stage at all:
  a cheap check before it, the measuring instrument tested on known-good references, the environment compared with the
  tool's own docs, the smallest experiment that decides. Every method fix is a lesson the same turn and becomes a gate at
  the first safe moment; lessons that never fire are struck. Lessons 30-48 from one day of video rendering (audio
  checks moved before the GPU render, a fix that only changed the measure counted as loosening, a mixing primitive that
  started every volume dip up to 93 ms late, unreported runs killed by a memory watchdog). The context-sufficiency gate
  (ADR-0025, observe) is in the same export.
- **Not in this export:** the private resource broker (a root-only swap helper, sudoers rules with literal arguments
  only because a glob rule still asked for a password, a time-boxed way for a long-waiting job to borrow the last CI
  runner). Its files name private folders; it stays out until they are generalised.

## [1.11.0] — 2026-12-07

Three weeks of private work: the orchestrator joins the export, the laptop CI VM and the gate that keeps pushes off paid
GitHub minutes, and the exports of 2026-11-22 and 2026-12-05 that went out without a version number.

- **Orchestrator** (`pg/orchestrator/`). One session supervises several project sessions: liveness with a stall
  taxonomy, claims verified at the source, a ledger where no task is without an owner, one decision inbox, a stop rule
  per stream, an outage mode. 29 lessons from real use (new since the first day: send nothing while the owner uses the
  machine for something heavy, run the whole gate chain offline before a long run, no blind restart after the second
  identical failure, check every peer claim at its source, archive nothing without the owner's word). Templates for the
  ledger, the session brief and the handover; an illustrative ledger with fictional projects.
- **Laptop CI VM** (`tools/ci-vm/`, skill `ci-vm`). PR jobs of private repositories run on a single-use VM: fresh image
  per job (qemu `-snapshot`), network rules outside the guest, single-use runner config, the token stays on the host,
  a host-side guard refuses fork and push runs, `resume_jobs.py` re-runs jobs lost while the laptop slept.
  `isolation-test.sh` proves the network rules. `repos.conf` ships empty.
- **CI_MINUTES** (pre-push, ADR-0023). A push to a private repository whose workflows would run on paid GitHub
  runners stops until the repo is on the VM or listed as hosted on purpose. `bin/project-start.py` reports at
  session start: repo not on the VM, old worktrees, duplicate clones (`--clean` removes only merged, pushed, clean ones).
- **From the 2026-11-22 and 2026-12-05 exports:** hand-run hooks labelled as manual, task card, decision queue, six
  failure-mode checks, clean-up-after-yourself rule.
- **Skills:** `wada-colors` (colour combinations from Sanzo Wada's dictionary, MIT dataset with its licence, WCAG
  contrast check), `ci-vm`. **Routine:** `pg-usage-loop` (usage-driven improvements, never merges).
- **Export:** `tools/qa-matrix/package.json` (the runtime `bin/qa-matrix.js` tells users to install there).

## [1.10.0] — 2026-11-17

Two weeks of private work in one export: a knowledge ledger that checks which sources the system actually uses, a
process map kept as data, a usage loop that proposes rule changes from existing logs, more SQL and review prechecks,
and two export fixes found while preparing this release.

- **Knowledge ledger.** `bin/ledger-check.py` (closure check with a usage report and an `_ignored` list with reasons),
  `bin/ledger-search.py` (read entry point with a usage log and `--unused`), `bin/ledger-trend.py` (each measurement
  against the previous one), `bin/ledger-import-generic.py` (importer that refuses records without a verbatim quote),
  `bin/ledger-trigger-fill.py` (fills triggers deterministically from evidence cites), `bin/coverage-ledger.py`.
- **Process map as data.** `pg/process-map.json` with `bin/process-map-lint.py` (holes and orphans) and
  `bin/process-map-render.py` (owner page).
- **Usage loop.** `hooks/usage_loop.py` adds a section to `guard_health` with rule-change candidates taken from existing
  logs; `bin/skill-usage.py` counts real skill use from transcripts, including subagents. Safety rules are never
  reported as dead.
- **More checks, observe mode first.** `sql-migration-lint` R15/R16 (bare `auth.uid()` in RLS, bulk grants, FK to a
  tenant table from a table without an org column); prechecks for HTTP clients beyond `fetch`, inserts without dedup,
  skipped tests, React index keys, `target=_blank` without `rel`; `merge-integrity` reports one migration version used
  by two files; `bash-guard` observes commands that destroy Docker volumes; a pre-commit observe gate for the
  `service_role` key in client code.
- **Export fixes.** Claude Code routines are exported from an allowlist (`ROUTINES`), like skills: a new routine stays
  private until it is listed. The export refuses to run when a listed skill is a dead link
  (`bin/pg-skill-links.py --fix` repairs links after the app moves its plugin folders), instead of shipping fewer skills.
- **Installer.** Re-running `install.mjs` replaces the CLAUDE.md block in place (markers matched as whole lines; a file
  damaged by the old version heals). Declining global git hooks no longer fails the self-test (`--no-global-git`), and a
  red self-test makes the installer exit 1. Regression test `bin/test_install.py`.
- **Docs.** Troubleshooting table in both READMEs; `INSTALL.md`, a step-by-step install procedure for an AI agent with
  the expected output of every command and stop conditions.

## [1.9.0] — 2026-11-04

Three weeks of maintenance mode collected into one release: gate measurement, plan-first review, a session index that
survives compaction, checkers for more languages with a trust rule for running a repository's code, observation of
what the agent sends, and the fixed context per session broken down by source. Most of the new mechanisms run in
observe mode: they log and count, they do not block.

**Watching what the agent sends, and measuring what every session costs before it starts (2026-11-03/04).**

- **Outbound sends are observed.** `hooks/outbound-observe.js` logs MCP calls that send, post, merge or delete after the
  session has read external content (mail, web pages, tool output), and the app's Terminal panel goes through the same
  bash rules. Observe mode: `hooks/outbound_health.py` counts them and checks that the channel is alive; nothing is blocked.
- **The fixed context per session, by source.** `bin/context-budget.py` (0 tokens) splits what the model gets before its
  first answer: skills, deferred MCP tools per server, instruction files, hook output per script. With `--baseline` it
  shows where growth came from (median 80k tokens in late September, 91k now). The skill listing has a fixed character
  cap, so extra skills do not add context; they lose their descriptions, and the tool counts how many are shown by name only.
- **Usage by subagents.** `bin/usage-by-repo.py` counts subagent transcripts too: their share of output, cache reads and
  average context per answer.
- **Rules from AI_DEVS 4 lessons.** Step 0 "is this a model task at all" and bulk work done by scripts (`pg/models.md`);
  a repair protocol for agent instructions, class not case, with a positive test and a near negative (`pg/postmortem.md`);
  an ablation question on a model change; MCP servers get a few task-level tools, not one per API endpoint (`pg/design.md`).
- **Fewer false alarms.** The session-notes hook logs a missing transcript (session deleted by the app) as a skip, not an
  error; the health check still turns red when only skips appear and no notes are written. Post-review edits are counted
  per repository in the stop gate.
- **The export scans itself for private paths** before commit (`bin/pg-self-check.py`).

**Measuring the gates, planning before code, and a session index that survives compaction (2026-11-01/02).**

- **Gates measure themselves.** Git hooks log every named block with where it came from; `hooks/gate_effectiveness.py`
  sets those blocks against `ALLOW_` bypasses, `bin/pg-outcome.js` records each review finding as fixed or dropped, and
  `bin/pg-escapes.py` counts `fix:` commits that touch the same files within a few days. All of it is observe mode: numbers, not new blocks.
- **Stricter review aggregation.** The verifier's verdicts are taken from an allowlist of fields, every member of the
  strongest group needs a verdict, `cannot_run` on a blocker counts as unverified, dropping a finding needs evidence, and
  overlapping findings from different roles go to the verifier.
- **Plan first for T2+.** A design file template (`templates/repo/docs/designs/TEMPLATE.md`), a plan rubric
  (`pg/plan-rubric.md`) and `bin/plan-refs-check.js`, which reports files and functions a plan names that do not exist.
  It reports, it does not block.
- **Session index before compaction.** `hooks/precompact-snapshot.js` keeps every prompt, the edited files and the
  pasted text of the session, redacted before it is clipped. A paste is kept only when it stands before any injected
  tag in its block (fail-closed); `bin/precompact-paste-scan.js` measures what that rule drops.
- **The public export takes only committed files.** Uncommitted files in the private tree, such as another session's
  routine, no longer reach this repository; a tracked file with uncommitted changes stops the export.

Languages beyond TypeScript and Python, and a first measure of code written "just in case". Reviewed in 12 rounds by AI
reviewers (code, security, data and operations each round); most security rounds found a new way for a foreign repository
to get its code executed, and each one is closed below and recorded as a scar.

- **Checkers for more languages after every edit.** Go (gofmt + `go vet`), Rust (`cargo clippy`), Java (`javac`), C/C++
  (gcc/g++ `-fsyntax-only`), C# (`dotnet build`), PHP (`php -l`), Shell (shellcheck) and Deno (`deno check`) run on the
  edited file when the tool is installed. One module owns the language-to-tool list (`hooks/lib/lang-checkers.js`).
- **No silent pass for an unchecked language.** An edit in a language without a checker (Kotlin, Swift, Ruby…) logs
  `skipped: no checker for .ext`, tells the agent once per session, and the weekly health check counts these gaps and
  missing tools. `pg/design.md` F.10 says what to do before writing code in a new language.
- **Running a repository's code needs trust.** Tools that execute the repository's own code (cargo build scripts, MSBuild,
  cgo, gcc headers, deno imports, javac) run only when the repository root is in `pg/trusted-roots.txt` with no symlinks
  in its path, every git remote is on the owner's account (or there is none), and every parent repository passes the same
  test. A foreign clone gets only checks that read the edited file, under a memory limit, with output limited to that file.
  Closed on the way: a foreign clone under a trusted folder, an embedded bare repository, a remote not named `origin`,
  the owner's submodule inside a foreign repository, and a symlink from a foreign clone into the owner's repository.
- **Unused new exports are measured.** Pre-push lists new exports and Python definitions that nothing in the repository
  uses (observe mode: logged, never blocks). Decorated functions, framework conventions, tests and a package's public
  entry points are skipped. Product review (gold-plating) is offered from tier T2.
- **Polyglot CI job in the template.** New repositories get one job for Python, Go, Rust, C#, PHP, Java and Shell;
  `bin/mas_branch_protect.py` adds it to the required checks and keeps the ones already set. The RUNBOOK says how to remove
  a required job without blocking every pull request.

## [1.8.0] — 2026-10-14

Proportionality: a quality system that blocks only where a real incident justified it. Reviewed in several rounds by AI
reviewers (code, operations and product each round; security and data in the later rounds). This release loosens gates that
created friction without catching anything, and stops routines from checking projects nobody is working on.

- **New rule: no incident, no new block.** A new gate starts in observe mode and blocks only after a real incident. PG
  changes reach new repositories through the template; old project repositories are read-only for the agent unless the
  owner asks.
- **Calibrated gates (numbers from the gate log, test fixtures excluded).**
  - Diff size: 1500 source lines instead of 400. One topic (a migration, generated code, a large feature) stays in one
    change; independent topics are split.
  - Duplicate literals: a literal must repeat 6 times in at least 3 files (was 3 times in 2), and seed data is ignored.
    Invalid threshold arguments now fail instead of silently passing everything.
  - `rm -rf <build>/cache` (for example `.next/cache`) is allowed; `..` and symlinked parents stay blocked.
  - Lint after an edit skips throwaway scripts in the temp directory outside any git repository; a clone in temp is still linted.
- **CHANGELOG at release, not in every PR.** A shared file edited by parallel pull requests caused merge conflicts. The
  PR title (Conventional Commits) is the record; the release collects titles since the last tag. Reviewers no longer
  flag a PR without a CHANGELOG entry; the readiness score checks that the latest tag has a version heading.
- **Routines check only active projects.** The daily PR review and the monthly vulnerability watch take their repo list
  from GitHub history (`bin/fleet-active-repos.py`): activity in the last 30 days, excluding days when PG swept the whole
  fleet, fleet-wide rollout PRs and dependency bots. Configuration is data (`pg/fleet-scope.json`: window, always-check
  list, never-check list). First measurement: 12 active repositories out of 47.
- **Vulnerability watch tells "no scan" from "no findings".** Dependabot alerts come from a script with an end marker and
  an exit code (`bin/fleet-dependabot-alerts.py`), so an empty or failed read is never reported as zero. The audit
  matches the lockfile (npm or pnpm) and runs on the manifest files only, never on a full checkout, so a repository's
  own pnpm hooks or `.npmrc` do not run; a repository with neither lockfile, or with alerts disabled and no audit, is
  listed as having no vulnerability scan instead of counting as clean.
- **Command guard reads heredocs like the shell does.** In a heredoc with an unquoted delimiter, bash runs `$(...)` and
  backticks; the guard used to treat that text as data. It now checks those commands too, while a quoted delimiter
  (`<<'EOF'`) stays data.
- **Routine failures raise an alarm.** The weekly health check reads the whole last run of each routine: a FAILED status
  in any form, or a run that stopped without a final status (rate limit, crash), is red.
- **Clean telemetry.** Test batteries write to their own temporary gate log, and the weekly health check counts test
  traces separately, so bypass counts reflect real work.
- **Gate decisions recorded.** ADR-0006 (active-repo routines) and ADR-0007 (gate calibration) say how to roll back each
  item and when to revisit (2026-11-12); a short glossary explains PG terms and how a new gate is added (observe first).
- **Context window documented.** The session window stays at 400k tokens on purpose (estimated from our transcripts: a
  1M window sends about 2.3 times more context per request); a 600k trial starts on 2026-10-17 with an explicit
  keep-or-revert rule.
- **Known limit: PG routines are paused.** On the owner's machine no scheduled PG routine has done any work since the move to
  a new computer on 2026-10-03 (most started in a folder the app no longer trusts; the rest stopped at an unanswered
  permission prompt). They are disabled until the setup is fixed, so the new active-repo scope has not run yet. Three
  will return (vulnerability watch, PR review, weekly health check); three that only work on PG itself stay off.

## [1.7.0] — 2026-10-11

Architecture that stays decided, and a release pipeline with the second half of what large companies do: a wait before
release, watching production after it, and an automatic rollback that knows when not to roll back. Both went through
several rounds of departmental AI review (security, operations, code, data) before release; the count is in ADR-0004.

- **Architecture conformance (`bin/arch-check.js`, 0 tokens).** Compares a repo with its system-design matrix
  (`docs/architecture/obszary.md`, 62 rows) and reports three things: areas with no decision, technology found in
  dependencies, files or code that the matrix does not declare (or marks "not now" / "not applicable"), and evidence
  (`file:line`) that no longer exists. Each issue comes with a proposed fix.
  - Session start prints 1–3 lines, only when something is off. Older issues wait on a list; they are fixed on request.
  - Drift made in the current session blocks the end of the session in repos with `pg.sd_matrix: required` (the new-repo
    template sets it); in other repos it is a hint. `--signals` lists the "not now" return thresholds (when to scale).
- **Release gates for Vercel projects (`templates/repo/.github/workflows/deploy-gate.yml`).** Triggered by Vercel's
  `repository_dispatch` events; probes and thresholds are data in `.github/deploy/probes.json`.
  - PREVIEW: critical paths probed on every pull-request preview (`pg/preview`).
  - BAKE: the production build waits outside live traffic while synthetic requests hit it; Vercel Deployment Checks hold the
    domain until `pg/bake` is green. Zero tolerance, early exit on the first red round.
  - WATCH: production is watched after promotion. Rollback happens only when the last three rounds in a row fail (rounds
    30 seconds apart, so about a minute); a database outage, a firewall, a redirect or the runner's own network are alarms, not regressions.
  - Rollback goes through Vercel's REST API to an explicit target: the last production build with a green BAKE that was
    not rolled back before. It is held when the release range contains migrations or backend functions (old code on a new
    schema), when production already serves a newer build, or while a previous automatic rollback is still open.
  - Deadman every 3 hours for production builds left without a BAKE result; kill switches `PG_DEPLOY_GATE=off` and
    `PG_AUTO_ROLLBACK=off`; a triage job where a fresh Claude instance (subscription, read-only, no shell) comments on
    the incident.
  - Security model: jobs with secrets check out the default branch only; payload values are validated in a tested script;
    the protection-bypass header is sent only after the Vercel API confirms project, team, target and commit, and never to
    pull-request previews; secrets live in a branch-restricted GitHub Environment.
- **Docs.** RUNBOOK › release pipeline (setup checklist, staging drills in both directions, rollback and expand/contract),
  PRR item P18, ADR-0004 with every review round, the system-design card on deployments updated.
- Tests: `bin/test_arch_check.js`, `bin/test_deploy_probe.js` (wired into CI and `pg-selftest`).
- Honest limit: the pipeline has not run on a live project yet; the checklist requires staging first.

## [1.6.0] — 2026-10-10

PG v4.5: the guard now covers code that runs inside Claude Code itself, the architect walks every layer of the stack as part
of the same matrix as system design, and the shell guard got a threat model it can actually keep. Three things drove it:
Claude Code mods (extensions that run inside the CLI and bypass settings hooks), a security checklist turned into reviewer
rules, and a security review that kept finding ways around a patch-based rule until the rule was rebuilt.

- **Mods are part of the control plane.** A mod runs inside Claude Code and does not pass through settings hooks, so its
  source is guarded like hooks are: the mod source, the plugin cache and skills that ship a plugin manifest. Installing,
  enabling or updating a plugin, or adding a marketplace, needs the owner's phrase. Disabling and uninstalling are free:
  removing an extension never needs permission.
- **Destructive SQL on a remote database is blocked.** `psql`, `supabase`, `prisma`, `dropdb` and `pg_restore` are parsed
  for their target (flags, connection URLs, `PGHOST`, variables set earlier in the command, wrappers such as `docker exec`,
  `ssh` or secret runners like `infisical run`). `DROP`, `TRUNCATE`, `DELETE` without a filter and similar statements against anything that is not provably
  local are blocked; SQL the guard cannot see (a file, a heredoc) counts as destructive. Local databases stay free.
- **Writes relative to the working directory.** The first version of this rule read the patch to see which files it touched;
  the first security review found three ways around it (option values taken for file names, patch headers it did not parse,
  piping a patch in from a parent folder). After the rule was turned around, two more rounds found eight further gaps (four
  blocking, four serious), all fixed and re-checked. `patch`, archive extraction (`tar x`, `unzip`, `7z`, `cpio`) and scripted
  editors (`ed`, `ex`, `vim -es`) are now blocked when they run in or above the control directory. The rule is fail-closed:
  when the guard cannot tell where a command runs (a `cd` into a variable, `CDPATH`, a symlink made earlier in the chain)
  it blocks. In any repository, `patch` with a patch it cannot read, or one that touches `.git/` or `.claude/`, is blocked:
  GNU patch writes `.git/config` (a local `core.hooksPath` switches off every git hook) and `.claude/settings.json`
  (project hooks run in the next session). Use `git apply`, which refuses paths inside `.git`.
  - Threat model, now written down in `pg/known-limits.md`: the shell guard catches mistakes and injected instructions, not
    an agent set on getting around it (`bash some-script.sh` can do anything). The seal, git history and managed settings
    are the net for the rest.
- **The stack is a step in the architecture process.** 25 tool layers (frontend to shipping) became `stack-*` rows in the
  area matrix, which now has 62 rows. Every layer gets DECISION, NOT NOW with a measurable return signal, or NOT APPLICABLE,
  checked by the same `sd-matrix-lint`.
  - `skills/architecture-advisor/assets/stack-picker.html` is the source of an interactive page: nothing is pre-selected,
    you pick a target market (global, Poland, EU, Iceland) and export the rows straight into the matrix. 199 tools, including
    all 131 from Arjay McCandless's public Stack Picker under their original names, plus market options such as Polish
    payment gateways, e-invoicing, parcel lockers and e-ID.
  - `scripts/stack-catalog-from-artifact.js` generates `references/stack-data.json` and `stack-catalog.md` from it; a test
    fails when the page, the catalog and the matrix drift apart.
  - `mas-quality-init.sh` creates an empty `docs/architecture/obszary.md` on bootstrap, and `prompt-guard` points at the step
    when it sees a new project or a stack question.
  - Without the opt-in, `stop-gate` no longer stays silent on T2+ work: it gives a non-blocking hint, and only about open
    one-way doors (data model, IDs, files, identity, region and DR). The rest can wait as NOT NOW.
- **Security reviewer, from a security checklist.** New checks for IDOR (queries scoped by a user-supplied ID), mass
  assignment, secrets in git history and in `NEXT_PUBLIC_` variables, and missing rate limits. The rubric's search
  commands pass file lists NUL-separated, so a crafted file name can no longer inject an option into the command.
- **Secret scanning in the CI template.** Gitleaks scans every new commit (a PR's range, a push's range, the whole history on
  the first push) and the working tree, so a secret pasted while resolving a merge conflict is caught too. The image is
  pinned by digest, and the step fails when git sees no commits instead of reporting zero leaks. The runbook explains what
  to do: a real secret is rotated first and then recorded by file and rule in `.gitleaksignore`; a fake test key gets
  `gitleaks:allow` on its line. Merging a PR that adds `gitleaks:allow` needs the owner's phrase, because that marker
  silences the scanner both locally and in CI.
- **Model routing by difficulty.** The main session orchestrates; subagents get the model the task needs: the smallest for
  lookups, the middle one for writing and rubric review, the strongest for hard reasoning and security on high-risk work
  (`pg/models.md`).
- **Session context fits the hook limit.** Claude Code shows only a 2,000-character preview of hook output above 10,000
  characters, so the start-of-session memory now has per-file caps, keeps the PG status lines whole and leaves an index of
  the sections it cut.
- **Fixes.** `merge-integrity` runs in pre-push; system-design cards gained cache, hot-row, product and web analytics,
  mobile and capacity material, and the trade-off catalog a merchant-of-record entry.

## [1.5.0] — 2026-10-06

PG v4.4: the architect can no longer skip a system-design area, and reviewers get a smaller, sharper input. Two audits drove
it. A coverage audit of 37 system-design areas (437 named variants) found that 46% of variants had a selection criterion,
26% only a name and 28% nothing, and that nothing forced the architect to walk every area. An overload audit of one review
round found each finder was handed the full 9,799-line diff, so it really read 10-30% of it, and a CSS bug (two unclosed
`@media` blocks after a merge) went past three reviewers.

- **System-design area matrix.** `pg/sd-areas.json` lists 37 areas in 12 groups (state and topology, data stores, IDs,
  files and CDN, consistency, async, API contracts, identity, resilience, observability, releases and DR, cost and region),
  each with its decision card and a `one_way` flag. Design (`pg/design.md` section G) now ends with
  `docs/architecture/obszary.md`: one row per area with status DECISION / NOT APPLICABLE / NOT NOW, evidence, and for
  NOT NOW a measurable signal to come back.
  - `bin/sd-matrix-lint.js` checks the matrix: every area present, a valid status, evidence for a decision, a signal for
    NOT NOW. `--template` prints an empty matrix.
  - `stop-gate` blocks the end of a T2+ session on a repo that opts in with `pg.sd_matrix: required` and has an incomplete
    matrix. On an internal PG error it lets the session end (fail-open) and logs it.
- **Area council of micro-agents.** `architecture-advisor` fills the matrix with one agent per group instead of one
  architect for everything; groups with a one-way door or security impact get the stronger model.
- **Decision cards filled in.** Cache strategies, rate-limiting algorithms, backpressure, integration auth, SLOs, files and
  object storage, RPO/RTO, real-time fallback, RAG, network isolation and deployment strategies now have variants with a
  criterion, cost and failure mode.
- **Reviewers read their slice, not the whole diff.**
  - `bin/pg-slice.js` cuts the diff per department (for example security 33% and data 14% of a 2,400-line diff).
    The full diff stays available for context.
  - `bin/pg-prechecks.js` runs 21 mechanical `rg` rules from the rubrics on added lines and hands each department its hits
    to confirm or dismiss.
  - `data-reviewer` gets the stronger model only when the diff has SQL or migrations. A minor finding from a single
    department becomes a note without a verifier round.
- **New zero-token gates.**
  - CSS brace balance after every edit, including edits made through the shell.
  - `bin/merge-integrity.js`: after a merge every line from both branches must survive.
  - `qa-matrix` warns about paths that click nothing (a green run there proves no UI path); `--require-interaction` fails critical-path entries (CP) that click nothing.
- **Fix.** The `pg-review` skill told you to redirect `qa-matrix` stdout into the same `report.json` the tool writes
  itself, which produced unparseable JSON. Stdout now goes to its own file.
- **Tried on a real app (Next.js + Supabase, 2026-10-06).** 12 group agents filled 37/37 rows (31 decisions, 5 not applicable,
  1 not now) and listed about 60 gaps with evidence, among them a scheduled job that never ran because its workflow was not on
  the default branch. The raw gap list still needs a human triage: at least one gap was a false positive (a module the docs
  mark as planned). The lint returns 0 on the full matrix and 1 with one row removed.
- **Counts:** 365 files on the exported tree (the export tool counts them). The other README counts are from 1.4.0 and were not recounted.

## [1.4.0] — 2026-10-05

PG v4.3: the same rules for a much smaller context bill, a stricter CI-downgrade gate and a monthly vulnerability watch that reads Dependabot. Reviewed by the security, code, data and ops reviewers plus a verifier (17 findings, all fixed and re-checked).

- **Token budget.** Measured before the change: about 26k tokens of fixed context per session (the main `CLAUDE.md` alone was 44 KB, the session-start memory block 35 KB) and about 1.3k tokens on every non-trivial prompt, most of it a repeat of `CLAUDE.md`. Now:
  - **Full protocol once per session.** The prompt guard sends rules 1-6, 7 CODE, 7O and 7L in full once per session, then a one-line reminder. Rare event lines (7N, 7D, 7P, 7I) are always sent in full.
  - **Per-session marker.** `logs/pg-seen` records what was already sent. Start and `/compact` reset it, the command and edit guards protect it, and markers older than 14 days are removed. With no session id or a broken marker you get the full text (fail-safe).
  - **Session-start memory block.** It takes the newest `RESUME` entries from the end of the file; before, it showed entries a week old. Open entries from other sessions are listed by title. Every clipped memory file keeps an index of its remaining sections (heading plus first line), so nothing disappears from view.
  - **`CLAUDE.md`.** It keeps the core rules; details move to reference files read on demand.
  - **Result:** a follow-up prompt with code is ~0.9 KB instead of ~4.9 KB, and the session start is 25 KB instead of 35 KB.
  - **Byte budget.** `guard_health.py` checks a budget per source (session start, first and follow-up prompt, `CLAUDE.md`) and goes RED when one grows past it.
- **CI-downgrade gate without false alarms and without the gaps.**
  - **False alarms fixed.** A fresh template repo commits cleanly. The last step of a job no longer runs into the next job. `npm audit --json > file || true` followed by `node .github/scripts/audit-gate.mjs` in the same step is not treated as neutralizing the audit.
  - **Gaps the review found, now closed.** A bare `-` step is detected. So is a job-level `continue-on-error` (before or after `steps:`), including a quoted `"true"` or `${{ true }}`. A gate named only in a comment or an `echo`, or followed by `|| true`, does not count. 16 tests.
- **`fleet-cve-watch` reads Dependabot alerts.**
  - **Live products:** open high/critical alerts are classified together with `npm audit` and fixed through a PR, as before.
  - **Rest of the fleet:** one summary line in the log.
  - **Exceptions:** findings covered by an audit-gate exception with an expiry date count only after that date.
- **Review run directory on Linux.** `pg-review` and `pg-council` no longer try to create `/pg-review-…` when `TEMP` is empty.
- **Main-branch exception for daily-journal repos.** Repos that a scheduled task writes to every day get a narrow exception. It applies only to the local clone path plus the exact push URL and is logged separately. 6 tests.
- **Three new scars.**
  - `RUN-DIR-ON-EMPTY-TEMP`.
  - `PG-CONTEXT-TAX`.
  - `LOVABLE-PAUSED-BACKEND-STILL-BILLED`, marked [UNCERTAIN] about the mechanism.
- **Counts in this release** (same method as 1.3.0, counted on the exported tree): 347 files, 168 scars; the other counts are unchanged.

## [1.3.0] — 2026-10-05

PG v4.2: pull requests can merge without a typed phrase when there is proof of review, every PR can be reviewed in CI, the stop gate no longer mixes up parallel sessions, and the system now writes a note after each session. Several rounds of review by the security, code, data and ops reviewers went into it; the limits that remain are written down in [`pg/known-limits.md`](pg/known-limits.md).

- **Auto-merge with proof of review (`bin/pg-merge-bezpieczny.py`).** A PR merges without the owner typing a phrase when every check is green (the newest run of each check, plus commit statuses), the PR is not a fork, the base is the default branch and the full file list is known. **T0** (only `.md`/`.txt`/`.rst`) needs no review; **T1** needs a code review and **T2** code + ops reviews of the exact diff (`diff_sha256` in each reviewer prompt, the verdict recomputed from the findings and the reviewer transcripts, valid for 2 h). **T3**, sensitive paths (migrations, auth, middleware, payments, dependencies, CI/deploy, agent instructions) and anything the script cannot read still need the human phrase. A 90-day history of CI runs and a deletion detector turn a hole in the record into a refusal, not a pass. Kill switch: create the file `~/.claude/bin/pg-merge-bezpieczny.off`. Every other way to merge (`gh pr merge`, REST/GraphQL, a script) stays blocked by the command guard.
- **PR review in CI as a second proof (`templates/repo/.github/workflows/pg-review.yml`, [ADR-0003](pg/adr/0003-recenzja-pg-review-w-ci-jako-dowod-auto-merge.md)).** A fresh runner runs `claude -p` with read-only tools on the PR diff, with the Claude configuration restored from the base branch, not taken from the PR. The check is green only on APPROVE without blocker or major findings; an infrastructure error ends as SKIPPED. The merge script accepts it only through the Actions API (this workflow path, this PR, first attempt, every head run green, no foreign check with the same name). It needs a `CLAUDE_CODE_OAUTH_TOKEN` secret in the repo; without it the job is skipped, which is no proof. **Do not make `pg-review` a required status check:** GitHub counts a skipped check as passed.
- **Reviewer substitution is a control-plane event.** New command-guard rule `claude-agent-override` (`claude --agents`, `--plugin-dir`, `--settings`, `--system-prompt*`), a project's `.claude/agents/` counts as control plane, steering phrases in a finder prompt void its evidence, and reviewers write only their own findings.
- **Stop gate: parallel sessions.** Commits made in the session count toward the risk tier. A commit is excluded only with positive proof that it belongs to another session (it was made inside another session's tool-execution window and not in this one); when in doubt it counts (fail-closed). Before, a parallel session's commit could raise the tier or be silently ignored.
- **The architecture gate accepts an ADR.** The T2+ `arch` gate (a new dependency, `CREATE TABLE` or an infra file) is satisfied by an ADR of at least 5 added lines in `docs/adr/`.
- **Auto-doc hook (`hooks/auto-doc.py`, `SessionEnd`).** After each session it appends a short note: the first request, the changed files, the commits made in the session and a clipped last answer, with secrets, e-mail addresses and national ID numbers redacted (phone numbers and names are not). It never blocks; any error goes to `logs/auto-doc.log`. Notes land in `~/.claude/session-notes` by default; set `AUTO_DOC_DIR` to point them at your own notes folder (for example an Obsidian vault).
- **System-design decision cards in `architecture-advisor` (`skills/architecture-advisor/references/sd/`).** Cards for the building blocks of a system (fundamentals, data, scale, communication, reliability, patterns, infrastructure), each with when it pays for itself, the default (usually "you don't need it yet"), cost, how it fails, review questions with a search command and one sentence for the client; plus a back-of-envelope capacity worksheet and reviewer checklists. Step B+ in `pg/design.md` asks for a capacity estimate, per-flow consistency, failure modes of every external dependency and idempotency before code. The prompt-guard now hints at system design when a prompt makes an engineering decision (the `SKILL-ROUTER` entry), and the reviewer agents got one checklist line pointing at the cards.
- **The export checks the README.** `bin/pg-export-public.py` fails when `README.md` / `README.pl.md` do not name the newest version and date from this changelog, or when the two language versions have a different number of `##` sections. It also leaves out the per-machine seal file and rewrites the auto-doc output folder to a neutral default.
- **Also in this release:** exception levels A/B/C and `bin/pg-self-approve.js` (the agent can pass the quality gates by itself, and reviewable destructive steps after a review; gate changes, merges to main, secrets and CI downgrades still need the human phrase); the stop gate's anti-loop marker is per session and repository; 18 skills as the `higher-mind-skills` plugin with PL/EN card descriptions; the export cuts payment and eID providers; Linux is a first-class machine (`pg-sync.js`, `guard_health.py` reports API rate limits as info).
- **Known limits worth reading before you switch auto-merge on:** the review proof is one LLM reviewer (probabilistic, open to prompt injection from the diff, no k-of-n); an agent with push rights can change the workflow in an abandoned PR and read the secret; text rules in the command guard cannot close every way to replace a local reviewer. See [`pg/known-limits.md`](pg/known-limits.md).
- Counts in this release (same method as 1.2.0, counted on the exported tree): 345 files, ~45 800 lines, 43 tools, 15 test suites, 11 hooks, 3 git hooks, 9 reviewer agents, 165 scars, 26 template files, 18 skills. The jump in files and lines since 1.2.0 comes mostly from the skills, the plugin and the system-design cards.

## [1.2.6] — 2026-09-28

- The wrapper and the probe put the absolute working directory back on `sys.path` (like `python -m pytest`), not `''`: a test that calls `monkeypatch.chdir` and then imports a project module passes again. The repo entry is removed only when it is the first one (`PYTHONSAFEPATH`).
- A probe that fails on `python` falls through to `python3`; the stop blocks only when no interpreter gives an answer.
- Child processes get `NoDefaultCurrentDirectoryInExePath=1`, so on Windows a `python.bat` or `npm.cmd` in the repo cannot replace the real tool.

## [1.2.5] — 2026-09-28

- **Tests run through a wrapper instead of `python -m pytest`:** pytest and everything it loads at startup (`runpy`, `importlib`, plugins) are imported with the repo directory removed from `sys.path`; the repo path comes back only before `pytest.main()`, so project imports in tests work as before. An `importlib.py` in the repo that exits 0 no longer turns red tests green.
- The origin probe removes the repo from `sys.path` before importing `importlib.util`, writes UTF-8 (paths with non-ASCII characters), and checks the interpreter with `--version` first: a probe that fails on a working interpreter blocks instead of counting as "no Python".
- Module paths are compared without resolving links, so a junction `pytest/` inside the repo is detected. Known limit: a module imported lazily after startup can still be shadowed; see the docs.

## [1.2.4] — 2026-09-28

- **Shadowed pytest is detected by module origin, not by file name.** One probe per interpreter asks `importlib.util.find_spec` where `pytest` and `_pytest` would load from, with the same `sys.path` as `python -m pytest`, without running any code from the repo. A module inside the repo blocks the stop (a `pytest.py`, `_pytest.py`, `.pyw`, `.pyc` or package, including one that fakes `__file__` and exits 0), even when no real pytest is installed. A virtualenv inside the repo (`site-packages`) is legitimate. Paths are compared after `realpath` (Windows 8.3 names).

## [1.2.3] — 2026-09-28

- A hanging `npm --version` probe blocks the stop (same as a hanging Python probe) instead of silently skipping JS tests; the JS test budget reserves time for the probe.
- A `pytest.py` file or `pytest/` package in the repo root blocks the stop: it would shadow the real pytest and turn `assert False` into exit 0.

## [1.2.2] — 2026-09-28

- **Test verdicts come only from the exit code.** 1.2.1 still skipped a suite that exited with 127 or 9009 as "tool unavailable", so a test script calling a removed binary passed silently. Now the runner is checked by a probe before the tests (`npm --version`; `import pytest` with the repo directory removed from `sys.path`, so a local `pytest.py` cannot shadow it), and any non-zero exit of the suite is red.
- A skipped test run is shown to the human as a `systemMessage`, not only logged. A hanging interpreter probe blocks with its own message instead of the 55 s test-timeout text.

## [1.2.1] — 2026-09-28

- **Stop gate, pytest:** the interpreter is picked by a probe (`python -c "import pytest"`, then `python3`) before the tests run. Before, a second run was triggered by matching the test output, so a failing test that printed `…: not found` could lose its red verdict.
- **Lint gate, ruff:** `ruff` → `python -m ruff` → `python3 -m ruff`, and a timeout no longer starts the next attempt (three attempts could exceed the stop-gate budget).
- **A missing tool is recognised by a signal, not by text.** Before, a red test that printed `ENOENT` or `command not found` was logged as "tool unavailable" and the stop passed. Now a skip needs exit 127/9009 (the shell could not find the command) or a failed `import pytest` probe; any other non-zero exit is red. A probe that times out goes the timeout route.
- CI installs ruff and pytest before the self-test.

## [1.2.0] — 2026-09-27

PG v4: built after comparing PG with 35 open-source agent-guard projects, then reviewed after rollout by the security, code, data and ops reviewers plus a verifier.

- **Escape hatches come from the human.** `ALLOW_X=1` in a command passes only after you typed `allow ALLOW_X` (or `pozwól ALLOW_X`) as the whole chat message: 30 min / 3 uses, `ALLOW_CONTROL_PLANE` 60 min. The agent setting it on its own is blocked (`override-required`).
- **Command guard parses the shell** (`hooks/lib/shell-parse.js`, `bash-rules.js`): `sh -c`, `$()`, heredocs fed to a shell, quoting, `$IFS`, PowerShell `-enc`, Desktop Commander processes. New rules: writes to the control plane (hooks, git-hooks, bin, agents, settings, `~/.gitconfig`, `.git/config`), loosening quality config through the shell, persistent `ALLOW_*`/`PG_*` env, reading SSH/AWS keys, files loaded into env (`export $(<f)`), merge via GraphQL or `gh alias`, `git --work-tree`/`GIT_DIR`, read-only reviewers. The old regexes stay as a floor.
- **New hooks:** `edit-guard` (the same control-plane rule for Edit/Write/MCP), `loop-monitor` (4 identical calls = stop signal), `precompact-snapshot` (a deterministic snapshot before compaction, re-injected afterwards; secrets and personal data masked).
- **Seal** (`bin/pg-seal.js`): a hash of the gate files, valid only inside a human grant window; `guard_health.py` and session start report a mismatch.
- **Two machines:** `bin/pg-wire.js` wires the PG hooks into another computer's `settings.json` (only hooks under `~/.claude/hooks/`, backup, live self-test, rollback). `bin/pg-sync.js` pushes the PG repo to a private backup.
- **Stop gate:** verdicts from exit codes, commits made in the session count toward the risk tier, an aggregation of `INCOMPLETE` blocks, nudges go to the human as `systemMessage`. `pg-aggregate` is fail-closed (`--tier`, `--final`, `--repo`).
- **Works on Linux:** path normalisation is case-sensitive outside Windows, `: not found` (dash) counts as a missing tool, `python3` is used on Linux. Checked in a Debian container: all suites green.
- Tests: `pg-eval.js` 102 cases (every rule has a block and an allow case), `pg-mutate.js` 24/24 mutants killed, `pg-replay.js` replays real commands from transcripts for false positives.
- Counts in this release: 10 hooks, 3 git gates, 39 tools, 11 test suites, 160 scars.

## [1.1.0] — 2026-09-13

- **English protocol**: `PG_LANG=en` switches the prompt-guard protocol to a full English version with the same numbering and markers; the installer sets `env.PG_LANG` in `settings.json` from the machine locale (`--lang=en|pl` overrides).
- **Bilingual gates**: every git-gate, command-guard and stop-gate block message now carries an English `BLOCKED: …` line naming the escape hatch.
- **backup-drill without a local PostgreSQL**: falls back to the `postgres:16-alpine` image through Docker (`localhost` target → `host.docker.internal`); `--docker` forces it; `guard_health.py` accepts Docker as the P16 preflight.
- **Tests that assert**: `test_prompt_guard.js` compares verdicts against expectations in both languages and exits non-zero on mismatch (the previous version always printed DONE — and resolved the hook from a literal `~` path in CI).
- Git hooks are POSIX (`dash`/busybox safe): no here-strings, no bash arrays; `guard_health.py` syntax-checks them under WSL `sh -n` when available.
- Mutation workflow: label events re-run the check, Stryker is installed into the project, and "no tests were executed" is a visible skip instead of a red job.

## [1.0.0] — 2026-09-12

First public export of PG (PROMPT-GUARD) v3.

- Claude Code hooks: prompt-guard, post-edit-check, post-bash-edit-check, bash-guard, stop-gate (risk tier from the diff), session-context, memory-guard; `guard_health.py` audit.
- Git gates: commit-msg, pre-commit (secrets, base-check, dup-literals, dep-exists, commented-code, todo-ledger, pii-inventory, sql-migration-lint, workflow-lint, ruff/pyright), pre-push (no direct main, diff-size, module-boundaries, foreign-branch warning).
- 9 reviewer departments with fresh context + `pg-review` (k-of-n aggregation, verifier) + `pg-council` (mandatory dissenter) + monthly reviewer calibration.
- Doctrine: paradigm, design (incl. sponsor/ROI and cost-vs-value), definition of done per tier, production readiness, postmortem → gate, 149 scars.
- Repo template with strict eslint/tsconfig, CI (quality, mutation testing on changed files, release, token-gated Claude review), docs skeletons with parsed module-boundary and QA-matrix blocks.
- Installer / uninstaller, self-test, generated tool index (`bin/pg-map.py`), rule→gate coverage check.
