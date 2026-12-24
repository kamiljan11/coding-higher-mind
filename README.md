**Language / Język:** **English** · [Polski](README.pl.md)

# Coding Higher Mind — PG (PROMPT-GUARD) for Claude Code

For developers who let AI agents write code: it stops a bad change before it ships. Start with [the skills only (1 minute)](#just-the-skills-1-minute) or [the whole system (5 minutes)](#install-the-whole-system-5-minutes).

**Version v1.11.0 — last updated 2026-12-07.** 18 public releases since 1.0.0 (2026-09-12). Every system needs time to mature: this one is young, changes fast and is honest about its limits ([known limits](pg/known-limits.md)).

**Quality gates, reviewer agents, routines and an anti-hallucination protocol for [Claude Code](https://docs.anthropic.com/en/docs/claude-code) and Claude Desktop — enforced by events, not by willpower.**

The name comes from the author's other long project, a free guidebook on practical spirituality ([kamiljan.com](https://kamiljan.com)): practice over belief. A rule you *intend* to follow is a belief. A gate that fires on an event is a practice. This repository is the practice — the "higher mind" that sits above every coding session and refuses to let a good intention be the only safeguard.

PG is the working system behind one person's software work: code written mostly by AI coding agents, with a human owning the spec, the review and the deploy. It grew out of one audit finding: **every rule written as prose was broken at scale** (0 architecture decision records in 6 of 7 repos, changelog 105 commits behind, code review invoked in 2.5 % of sessions, 79 % of commits pushed straight to `main`). So the rules moved from prose into hooks, git gates, CI and reviewer agents with fresh context — and every gate got a test that proves it blocks its own case.

This repository is that system, exported and sanitized so you can install it on your own machine in five minutes. A long-form description with diagrams lives at **[kamiljan.com/claude](https://kamiljan.com/claude)**.

> **Language note.** PG was written in Polish, its author's working language. What you interact with is bilingual: the prompt protocol injected into every session has a full English version (`PG_LANG=en`, set automatically by the installer from your machine locale, override with `--lang=en|pl`), git-gate block messages carry an English `BLOCKED: …` line and command-guard blocks end with an English `(EN: …)` part, both with the reason and the escape hatch (`allow ALLOW_X` works as the phrase), and the installer, this README and `docs/` are English. The doctrine documents and reviewer rubrics are still Polish — the model reads them fine; translate in place if your team needs to, pull requests welcome.

---

## What you get

| Layer | Fires on | What it does | Where |
|---|---|---|---|
| **Prompt hardening** | every non-trivial prompt (`UserPromptSubmit`) | injects PG-core: ambiguity → questions not execution; read-before-assert; "done" only with proof (exit code / diff / HTTP); status `VERIFIED / UNVERIFIED / FAILED`; report format for a sponsor, not "fine" | `hooks/prompt-guard.js` |
| **Edit gate** | every file edit, also edits made through Bash (`PostToolUse`) | eslint / oxlint / `tsc -b` / ruff / pyright on the changed file, and for other languages whatever is installed: gofmt + `go vet`, `cargo clippy`, `javac`, gcc/g++ `-fsyntax-only`, `dotnet build`, `php -l`, shellcheck, `deno check`; errors go straight back to the agent. A language with no checker (Kotlin, Swift, Ruby…) logs `skipped: no checker for .ext` and tells the agent once per session, instead of passing silently. Tools that run the repository's own code (cargo, dotnet, cgo, gcc, deno, javac) run only in the owner's repositories: a trusted root without symlinks, every git remote on the owner's account, and the same for every parent repository. A foreign clone gets only checks that read the edited file, under a memory limit, with redacted output | `hooks/post-edit-check.js`, `hooks/post-bash-edit-check.js`, `hooks/lib/lang-checkers.js`, `pg/adr/0010-*.md` |
| **Command guard** | every shell command (`PreToolUse`) | blocks `--no-verify`, force-push, `reset --hard`, `rm -rf` outside build dirs, `gh pr merge`, secrets in the command line, `curl \| sh`, destructive SQL against a database that is not provably local, installing or enabling Claude Code mods and plugins (removing them is free), and patching, unpacking or script-editing in or above the control directory (fail-closed when the working directory is uncertain; in any repo a patch that touches `.git/` or `.claude/` is blocked, use `git apply`); escape hatches are granted by the human, not the agent: you type `allow ALLOW_X` in chat, then a command with `ALLOW_X=1` passes (30 min / 3 uses; `ALLOW_CONTROL_PLANE` 60 min); every use is logged | `hooks/bash-guard.js` |
| **Edit guard, loop monitor, compaction snapshot** | file edits (`PreToolUse`), every tool call (`PostToolUse`), before compaction (`PreCompact`) | the same control-plane rule for Edit/Write; 4 identical calls in a row = stop signal; a snapshot of the last requests and edited files survives `/compact` (masked: secrets, e-mails, national IDs, phone numbers with country code, IBANs, card numbers) | `hooks/edit-guard.js`, `hooks/loop-monitor.js`, `hooks/precompact-snapshot.js` |
| **Stop gate** | end of session (`Stop`) | computes a **risk tier T0–T3 from the diff** (paths + size), runs lint/types/tests on everything changed, and refuses to close a T2+ session without the required reviewer departments | `hooks/stop-gate.js`, `hooks/lib/risk-tier.js` |
| **Git gates** | commit / push (global `core.hooksPath`) | conventional commit message; secret scan; base freshness (`merge-base` — a clone on an unrelated history is blocked); duplicate literals in new code; new dependency must exist on npm/PyPI and not be a typosquat; commented-out code; new `TODO` without a ledger entry; PII column without a privacy inventory row; SQL migration lint (RLS `USING` + `WITH CHECK`, `SECURITY DEFINER` hygiene, tenant FK); GitHub's own workflow parser on workflow files; diff size > 1500 source lines (one topic stays together; split independent topics); **new import cycle or import against declared layers**; new exports nothing uses (code written "just in case", observe mode: measured in the gate log, never blocks) | `git-hooks/pre-commit`, `git-hooks/pre-push`, `git-hooks/commit-msg`, `bin/*` |
| **Reviewer departments** | T1+ (recommended) / T2+ (required) | 9 read-only agents with **fresh context** and a JSON schema: code, security, data, ops, ux, product, qa, verifier, catfish (devil's advocate). A finding without an executed command in `evidence` does not exist. Aggregation is code (`bin/pg-aggregate.js`, k-of-n), not a model; a verifier tries to *refute* findings; no chat between agents | `agents/`, `skills/pg-review` |
| **Council** | architecture decisions | facts → positions → a mandatory dissenter → aggregation → ADR; the catfish role exists because "quiet agreement" is the top failure mode of agent groups | `skills/pg-council`, `bin/pg-council.js`, `pg/council.md` |
| **Orchestrator** | several project sessions at once | one session supervises the others: liveness check with a stall taxonomy, every claim verified at the source, a ledger in which no task is without an owner, one decision inbox for the human (exception phrases are never relayed), a stop rule for each stream, a method review when one stage fails twice (fix why that failure reaches the expensive stage, not the next symptom), and each fix recorded as a lesson the same turn and turned into a gate at the first safe moment; a protocol and templates, no daemon. 48 lessons, each from a real failure | [`pg/orchestrator/`](pg/orchestrator/README.md) |
| **Laptop CI VM** | pull-request jobs of private repos | GitHub Actions PR jobs run on a single-use VM on your own machine (fresh image per job, network rules outside the guest, token never enters the guest, fork guard on the host); the pre-push gate `CI_MINUTES` stops a push that would pay GitHub minutes | `tools/ci-vm/`, `skills/ci-vm`, `bin/project-start.py`, `pg/adr/0023-*.md` |
| **Merge with proof of review** | merging a PR (only through the script) | `bin/pg-merge-bezpieczny.py` merges without a typed phrase when all checks are green and there is proof: none for docs (T0), a code review of the exact diff (T1), code + ops (T2); T3 and sensitive paths still need the human phrase. A second proof comes from the PR review in CI (`pg-review.yml`) read through the Actions API; a kill-switch file turns it off | `bin/pg-merge-bezpieczny.py`, `bin/pg-merge-dowod.js`, `templates/repo/.github/workflows/pg-review.yml`, `pg/adr/0003-*.md` |
| **Session notes** | end of every session (`SessionEnd`) | appends a short note (first request, changed files, commits, clipped last answer; secrets, e-mail addresses and national ID numbers redacted; phone numbers and names are not) to `~/.claude/session-notes` or `AUTO_DOC_DIR`; never blocks | `hooks/auto-doc.py` |
| **System design** | a prompt that makes an engineering decision; step B+ of `design.md` | decision cards per building block (when it pays for itself, default "you don't need it yet", cost, how it fails, review questions with a search command), a capacity worksheet and reviewer checklists; an area matrix of 62 rows (37 system-design areas + 25 stack layers from `assets/stack-picker.html`, each DECISION / NOT NOW / NOT APPLICABLE) checked by `bin/sd-matrix-lint.js`; the prompt-guard points at them | `skills/architecture-advisor/references/sd/`, `pg/design.md` |
| **Doctrine** | loaded on the event that needs it | `design.md` (before code: PRD-lite incl. sponsor/ROI, mini-design, STRIDE-lite, ADR), `dod.md` (definition of done per tier), `prr.md` (before deploy), `postmortem.md` (incident → new gate or new scar), `paradigm.md` (functional core / imperative shell; a stranger takes the repo over in one day), `cases.md` (**231 scars** — every gate points at the real failure that created it) | `pg/` |
| **Repo template** | new repository | CI (`quality.yml` incl. a Polyglot job for Python/Go/Rust/C#/PHP/Java/Shell, mutation testing on changed files, release, optional Claude review that *skips* without a token instead of faking green), strict eslint/tsconfig, PR template with docs-parity checkbox, `docs/ARCHITECTURE.md` with a **parsed module-boundary block**, `GLOSSARY`, `RUNBOOK`, `PRIVACY`, `CRITICAL-PATHS` QA matrix, ADR template | `templates/repo/`, `bin/mas-quality-init.ps1` |
| **Fleet tools** | on demand / scheduled | strict branch protection from workflow job names, PR merge only on an up-to-date merge-ref, single-file rollouts as PRs, production proof from the Vercel API (never a hand-typed URL), session and git-history mining, weekly guard health, monthly reviewer calibration (the same defect in two wrappers must get the same verdict) | `bin/mas_*.py`, `scheduled-tasks/` |
| **Self-tests** | `node bin/pg-selftest.js` | every gate has a **positive** test (it must block) and the rule→gate coverage is checked by script; the README index of tools is generated from the tools' own headers (a tool without a self-description shows up as debt) | `bin/test_*.js`, `bin/pg-rule-coverage.js`, `bin/pg-map.py` |

Counted by the export itself, not estimated: 634 files, 231 scars, 21 skills, 9 Claude Code routines + 7 desktop routines. Snapshot for 1.4.0 (2026-10-05): ~45 800 lines, 43 tools, 15 test suites, 11 hooks, 3 git hooks, 9 reviewer agents, 26 template files.

---

## Just the skills (1 minute)

19 working skills (architecture trade-offs, multi-department review, debugging, agent loops, frontend patterns, writing) as a Claude Code plugin. No hooks, no settings changes:

```bash
claude plugin marketplace add kamiljan11/coding-higher-mind
claude plugin install higher-mind-skills@coding-higher-mind
```

Inside a session the same works as `/plugin marketplace add kamiljan11/coding-higher-mind`. Skills run as `/higher-mind-skills:<name>`, and Claude also picks them up by their descriptions. One skill only: copy `skills/<name>/` into `~/.claude/skills/`. The full list with one-line summaries is in [`skills.json`](skills.json) and on [kamiljan.com/claude](https://kamiljan.com/claude).

## Install the whole system (5 minutes)

**Installing with an AI assistant:** tell it *"Install Coding Higher Mind on this machine, follow INSTALL.md from https://github.com/kamiljan11/coding-higher-mind"*. [INSTALL.md](INSTALL.md) is a step-by-step procedure with the expected output of every command and the stop conditions.

Requirements: **Node ≥ 20**, **git**, Claude Code. Optional: Python 3 + `ruff` + `pyright` (Python repos), the toolchain of any other language you write (Go, Rust, JDK, gcc, .NET, PHP, shellcheck, Deno; a missing one is logged, not faked), `gitleaks` (CI runs it anyway), PostgreSQL client tools (backup drill).

```bash
git clone https://github.com/kamiljan11/coding-higher-mind.git
cd coding-higher-mind
node install.mjs --dry-run     # shows the plan, touches nothing
node install.mjs               # copies into ~/.claude, merges hooks into settings.json, appends the PG block to CLAUDE.md
node install.mjs --yes         # ...and sets `git config --global core.hooksPath ~/.claude/git-hooks`
```

What the installer promises (read `install.mjs`, it is about 210 lines):

- **Never overwrites a file you changed** unless `--force` (then a backup goes to `~/.claude/_pg-backup-<timestamp>/`); differing package versions are written next to yours as `*.pg-new`.
- `settings.json`: **merges** the `hooks` key — your other hooks and keys stay; paths are absolute for your machine.
- `CLAUDE.md`: **appends** the PG block between `<!-- PG:BEGIN -->` / `<!-- PG:END -->`; re-running replaces only that block.
- Git hooks are **opt-in** (`--yes`); without it you get the per-repo command instead.
- Ends with `node ~/.claude/bin/pg-selftest.js` — green output is the proof. Open a new Claude Code session; the first non-trivial prompt shows `[PROMPT-GUARD]`.

Uninstall: `node uninstall.mjs` (removes hook registrations and the CLAUDE.md block; prints the `rm` command for the files — deleting is your call).

Windows works through Git Bash (hooks are `sh`), macOS and Linux natively. Only `~/.claude` is supported as the install root, because Claude Code reads it from there.

### Troubleshooting

| You see | Cause | Fix |
|---|---|---|
| `npm install failed — workflow files will not be linted locally` | `npm` is not on the PATH of the shell that ran the installer (common with nvm or a symlinked `node`) | Only the local GitHub-workflow lint is skipped; everything else is installed. Fix: `cd ~/.claude/tools/workflow-lint && npm install` |
| No `[PROMPT-GUARD]` in a session | Claude Code reads hooks when a session starts | Open a **new** session. Still nothing: `node ~/.claude/bin/pg-selftest.js` checks that the hooks are registered in `settings.json` |
| `pg-selftest` reports a red line | A gate test failed on this machine (missing tool, path, permissions) | The line names the test; run it alone, e.g. `node ~/.claude/bin/test_slop_gates.js`, and read the first `FAIL` |
| An action is `BLOCKED` | A gate fired on purpose | The message names the rule and the escape level. Fix the cause; `--no-verify` is blocked by design |
| Files named `*.pg-new` | You had changed that file; the installer did not overwrite it | Compare the two and merge by hand, or re-run with `--force` (backup goes to `~/.claude/_pg-backup-<timestamp>/`) |
| Protocol in the wrong language | Chosen from your machine locale | `node install.mjs --lang=en` (or `pl`); the value is `env.PG_LANG` in `settings.json`. Some gate messages are bilingual (Polish + English) |

Re-running the installer is safe: unchanged files are reported as `identical`, hooks are not added twice.

---

## The life of a change

```
prompt ──▶ prompt-guard.js (protocol) ──▶ edit ──▶ post-edit-check.js (lint/types) ──▶ git commit ──▶ pre-commit
(secrets · base-check · dup-literals · dep-exists · commented-code · todo-ledger · pii-inventory · sql-lint · workflow-lint · ruff/pyright)
──▶ git push ──▶ pre-push (no direct main · diff-size · module-boundaries · unused exports, observe · foreign-branch warning)
──▶ PR ──▶ CI from templates/ (quality · mutation on changed files · gitleaks · optional Claude review)
──▶ bin/mas_merge_prs.py (merge only when checks ran on the CURRENT merge-ref) ──▶ bin/wait_prod_multi.py (200 from the real production domain)
session end ──▶ stop-gate.js: tier from the diff; T2+ = reviewer departments (skill pg-review) or the session does not close
```

Any red result stops the change right there. Every escape hatch is a named env var (`ALLOW_MAIN=1`, `ALLOW_LARGE_DIFF=1`, `ALLOW_BOUNDARIES=1`, …). Since 1.2.0 the agent cannot set it on its own: the command guard lets it through only after you typed `allow ALLOW_X` as the whole chat message. The decision is logged to `~/.claude/logs/gates.jsonl` and surfaces in the weekly guard-health audit.

---

## Three ideas the whole thing rests on

1. **Gates, not prose.** A rule the agent can forget is not a rule. Everything that matters fires on an event (prompt, edit, command, stop, commit, push, CI) and has a test proving it blocks its own case. Rules that only exist in a document are checked by `bin/pg-rule-coverage.js` — a rule without a gate fails the audit.
2. **Scar → gate.** `pg/cases.md` holds 170 real failures from the fleet (RLS gate on the wrong state, a fallback that silently changed the seller on an invoice, green CI on a stale merge-ref that broke `main`, a hook that read stdin twice and never ran, …). Every checklist item and every gate cites the scar it came from — the Google SRE rule. Postmortems end with a new gate or a new scar, never with "be more careful".
3. **Proof, not prose.** "Done" means a command, an exit code and an observed state. Reports end with `VERIFIED` (evidence cited) / `UNVERIFIED` (what is missing) / `FAILED` (what happened). This matters most where agents are known to overstate success (75.8 % of agent "successes" in one benchmark were claims without evidence) and to fold under pushback. See [docs/VERIFIED-PROTOCOL.md](docs/VERIFIED-PROTOCOL.md) — it is the single most useful thing to paste into any Claude Cowork or scheduled-task prompt.

---

## Risk tiers (computed from the diff, never from the prompt)

| Tier | Trigger (paths + size) | Required |
|---|---|---|
| T0 | docs, copy, styles, assets | zero-token gates only |
| T1 | isolated component / util | code-reviewer recommended |
| T2 | shared logic, API route, edge function, dependency, CI/build config, > 150 lines | code + ops (+ ux for UI, + data for schema) |
| T3 | auth, RLS / multi-tenant, payments, secrets, SQL migrations, cron, admin, > 600 lines | code + security + data + ops (+ ux) → verifier; security/data/verifier on the strongest model |

Per-repo overrides live in the repo's `CLAUDE.md`: `pg.tier_floor: T2`, `pg.phase: prototype|poc|mvp|production` (a prototype is capped at T1 — proportionality; promoting to production requires a production-readiness review), `pg.qa_url:` (makes the QA department mandatory on T3 with UI).

---

## Map of the repository

| Path | What is in it |
|---|---|
| `hooks/` | Claude Code hooks (11) + `lib/` (risk tier, lint runner, gate telemetry, trusted roots) + `guard_health.py` (audit of the system itself) |
| `git-hooks/` | `commit-msg`, `pre-commit`, `pre-push` — installed once via `core.hooksPath`, active in every repo |
| `bin/` | zero-token tools and their test suites; [bin/README.md](bin/README.md) is generated from each tool's own header |
| `agents/` | reviewer departments (read-only, fresh context, JSON schema, `how_to_check` per rubric line) |
| `pg/` | doctrine: `paradigm`, `design`, `dod`, `prr`, `postmortem`, `cases`, `council`, `models`, `github-ready`, retro; `adr/`; `eval/` (golden set for the gates + reviewer calibration pairs); `orchestrator/` (protocol for supervising parallel sessions: loop, lessons, ledger/brief/handover templates) |
| `skills/` | 21 skills, listed in `skills.json` (also packaged as the `higher-mind-skills` plugin in `plugins/`) |
| `templates/repo/` | everything a new repository gets: workflows, eslint/tsconfig, PR template, docs skeletons, ADR template |
| `scheduled-tasks/` | Claude Code routines: fleet PR reviewer (weekday mornings), CVE watch (monthly, deterministic first), guard health (weekly), reviewer calibration (monthly) |
| `routines/` | [routines/README.md](routines/README.md) — the routine layer of both runtimes, plus `cowork/`: the Claude Desktop routines (watchdog, backup with restore script, sessions → memory notes, weekly system report, opt-in self-evolution cycle) |
| `tools/ci-vm/` | laptop CI VM for PR jobs: host loop, single-use runner config, network rules, image build, isolation test ([README](tools/ci-vm/README.md)) |
| `tools/workflow-lint/` | GitHub's own workflow parser (`@actions/workflow-parser`) — the pre-commit lints workflow files with the parser GitHub runs |
| `CLAUDE.pg.md` | the PG block the installer appends to your `~/.claude/CLAUDE.md` |
| `settings.pg-hooks.json` | the hook registrations the installer merges into `~/.claude/settings.json` |
| `docs/` | [ARCHITECTURE.md](docs/ARCHITECTURE.md) (diagrams, mind map), [VERIFIED-PROTOCOL.md](docs/VERIFIED-PROTOCOL.md), [CUSTOMIZE.md](docs/CUSTOMIZE.md) |

---

## Make it yours

Everything that was specific to the author's machine was removed or made configurable — see [docs/CUSTOMIZE.md](docs/CUSTOMIZE.md). The short list:

- `~/.claude/CLAUDE.md` — write your own rules above the PG block; the block itself is replaced on update.
- `MAS_MEMORY_DIR` — folder of markdown notes injected at session start by `hooks/session-context.js` (default `~/.claude/memory`; missing files are skipped).
- `GITHUB_OWNER` + a token in the environment — for the fleet tools (`bin/mas_*.py`). Use a secret manager that injects env vars (`infisical run --`, `op run --`, `doppler run --`); PG blocks secrets typed into a command line.
- Per repo: `pg.tier_floor`, `pg.phase`, the module-boundary block in `docs/ARCHITECTURE.md`, the QA matrix in `docs/CRITICAL-PATHS.md`, `docs/PRIVACY.md`.
- Reviewer rubrics in `agents/*.md` — add your own scars to `pg/cases.md` and reference their `rule_id` from the rubric.

---

## Honest limits

- Auto-merge rests on a probabilistic proof: one LLM reviewer in CI (open to prompt injection from the diff, no k-of-n) plus a local review; an agent with push rights can change the workflow in an abandoned PR and read the secret. Read [pg/known-limits.md](pg/known-limits.md) before switching it on; the kill switch is one file.
- Built and proven at SME scale (dozens of repos, one owner, tens of thousands of lines), not at hyperscale.
- Messages are in Polish today.
- Reviewer agents cost tokens (T2 ≈ 4×, T3 ≈ 8–10× the cost of one diff review); zero-token gates run first so agents never see red lint.
- Some gates depend on the repo having what they check (a `tsconfig.json`, a `docs/ARCHITECTURE.md` block, a `CRITICAL-PATHS.md`); without it they skip **and log the skip**.
- The language checkers trust a directory without git under a trusted root as the owner's local project, and a fork on the owner's account without an `upstream` remote; both are listed in [pg/known-limits.md](pg/known-limits.md). Put foreign code outside the trusted roots.
- The system was written with AI agents under the same gates it describes. It is not finished; it is engineered against its own failure modes, in the open.

## Credits

The stack layers and the 131 base tools in `skills/architecture-advisor/assets/stack-picker.html` follow Arjay McCandless's public Stack Picker (arjaythedev.com/stack-picker); tool names belong to their owners, the descriptions and market options are this project's.

## License

MIT — © 2026 Kamil Jan. Sources of the research behind the rules are cited inline in `prompt-protocol.md`, `pg/*.md` and `hooks/prompt-guard.js`.

Polska wersja tego README: [README.pl.md](README.pl.md).
