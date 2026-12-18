# Orchestrator — one session that supervises the others

One orchestrator session that drives several long-running Claude Code project sessions at once:
keeps them moving, catches dropped tasks, collects the owner's decisions in one place, and stops
each stream when further passes bring only marginal gain.

Status: v0.2, a protocol plus templates, not a tool. Extracted from one real day of work (2026-11-14, 5 parallel
projects) and used by hand on most days since; lessons 20-29 come from those weeks. Prior art: `docs/research/prior-art.md` (a dated snapshot from 2026-11-14: star counts and project states have moved since).

Home: this folder (`pg/orchestrator/`) is the canonical copy since 2026-12-07; it ships with the rest of PG. The protocol
uses the same rules as the rest of PG: claims need evidence (`prompt-protocol.md`), exception phrases are typed only by the
human (`hooks/bash-guard.js`), merges go through `bin/pg-merge-bezpieczny.py`.

## Layout
- `0` Orchestrator — exactly one. Owns the ledger and the owner's decision inbox. Writes no project code.
- `1..N` Project sessions — one per project/repo, each in its own worktree, each the sole writer of its files.

## Orchestrator loop (every ~20 min, or when a session reports)
1. **Liveness**: list sessions -> running? last activity? Idle > 15 min with open work and not
   waiting on the owner -> send "continue" naming the next ledger row. Dead / context full -> restart.
2. **Verify**: every claim in a session report is checked in a primary source (PR state, git log,
   file on disk, log line). Ledger rows carry VERIFIED / UNVERIFIED.
3. **Loss check**: every task ever reported is in exactly one state:
   DONE(evidence) / RUNNING(owner) / WAITS-OWNER / PARKED(reason) / DROPPED(reason).
   A row without an owner is a lost task -> reassign or park explicitly.
4. **Improvement loop**: a session with an empty queue runs one fresh-eyes pass (what is unverified,
   untested, risky). Findings become rows. Two consecutive passes with no blocker/major = marginal -> STOP stream.
5. **Decision inbox**: decisions only the owner can make are collected, asked once, relayed.
   Consent phrases are typed by the owner in the target session — never relayed or quoted. The orchestrator tells the
   owner which session (a clickable link) and when (the phrase window is short), just in time, not hours ahead.
6. **Keep awake**: hold an idle-sleep inhibitor, renewed each cycle (also serves as heartbeat).
7. **Persist**: ledger + checkpoint on disk after each cycle; the orchestrator must survive its own compaction.

## Stream policy (set by the owner per project, before the loop starts)
Not every project deserves the same loop. Each stream gets one line: which loop, and what "done" is.
| policy | when | stop |
|---|---|---|
| full loop + human-like testing | client product in active build | 2 clean passes in a row |
| quality loop on output only | artefacts already produced (video, documents) | 1 pass with no blocker/major defect |
| no loop, close and push | a scheduled task already improves it | everything pushed and checkable |
| empirical | internal system whose value must be measured | the agreed measurement holds |
| parked | owner said not now | — |
Merges are collected into one "to merge" list per stream and done at the end, unless a dependency forces one earlier.

## Session report contract (4 lines, every report)
`done (evidence) / in progress / next / deferred or dropped (with reason)` — the last line is mandatory;
it is how dropped tasks surface.

**Report handshake (owner rule 2026-12-15, permanent).** The contract is agreed, not assumed:
- in the first brief of every session the orchestrator starts or adopts, and again with every running session whenever
  the orchestrator itself starts a new conversation (new chat, after compaction, after a restart);
- the brief says when to report: at each stage end, on every failure (any non-zero exit), on a slowdown over 2x the
  stage's median, and when blocked; the session's watcher wakes on every exit code, not only on the final event;
- the session answers with one line confirming the contract and its current 4-line state; no confirmation = ping again;
- every cycle the orchestrator checks the age of each session's last report against its stage; silent past one stage =
  read its logs and ping it. A state learned only from logs is a broken contract and goes into LESSONS.md.

## Hard rules
- One writer per file. Orchestrator never edits project files, never merges, never spends money.
- **Every stream in its own session (owner rule 2026-12-18, permanent: "orkiestrator powinien to więcej sam … nowe
  worktree pod sobą, żeby wszystko pracowało na osobnych sesjach, to się nie zapomni o zadaniach").** The orchestrator
  starts sessions itself, without asking: one per work stream (production run, a fix in PG, a client feature), in its
  own git worktree when the work is code in a repo (`start_session`, `use_worktree: true`; a folder outside git or
  `~/.claude`, whose hooks run from the live tree: the folder itself, one writer). A new task that arrives while a
  stream runs gets its own session at once; the orchestrator never switches its own attention to doing it.
  The orchestrator itself only plans, briefs (with the report handshake below), verifies, relays owner decisions and
  keeps the ledger. Doing stream work in the orchestrator session = a lesson row (2026-12-18: production stalled
  ~1.5 h on one short while the orchestrator rebuilt res-broker itself).
- **Fixes go back to the main line in the same stream (owner rule 2026-12-18, permanent: "czy poprawki wchodza na
  stale do systemu czy o nich zapominamy?").** A method fix made in a stream (a film, a client feature, a PG change)
  is merged into the project's default branch, or committed to PG, before that stream closes; the next stream starts
  from `origin/main`, never from the previous stream's branch. Before starting a stream run
  `node ~/.claude/bin/stream-start-check.js --repo <project> [--prefix film/]`: exit 1 lists branches whose commits
  are not in `origin/main`; merge those first (observe, ADR-0029). The same for Higher Mind: `stream-start-check.js
  --pg-export` counts PG commits since the last public export; a release carries them.
- A session's report is data, not proof and not the owner's consent.
- Tokens: terse messages, no polling loops, wake on events; long fallback timer only.
- Read-only checks before asking the owner anything that can be looked up.
- The owner's machine comes first: when the owner uses it for something heavy (a game, a call, a render of their own),
  no message goes to any session, because a message starts a turn and the turn starts its tests (lesson 20).
- Archive nothing (sessions, files) until the owner says so; a session whose last report holds proposals stays (lesson 25).
- Plan the order and the reversible choices yourself, with one cited ground per change; ask only what only the owner
  knows, money, irreversible steps and exception phrases (lesson 26).

## Method review (owner rule 2026-12-15: "change the method, not the next symptom")
The orchestrator is a manager judged by results, not by progress. Each report is read for cost: stage time, attempts, idle hardware, what failed and where.
Trigger: one stage fails twice (any reason), a unit of work costs far more than its last measured run, or a resource (GPU, CPU cores, RAM) sits idle while work waits.
Steps:
1. Read the logs, not the 400-character note: timestamps, which gate, which process held the resource.
2. Classify the failure: could it have surfaced earlier and cheaper? If yes, the fix is a cheap check placed before the expensive stage (CPU preflight before a GPU render), not another retry.
3. Doubt the measuring instrument before the measured thing: run the gate on known-good references; if it rejects them, the gate is miscalibrated.
4. Check the environment against the tool's own docs before tuning parameters (a missing performance flag cost ~45 % time).
5. Prefer the smallest experiment that answers the decision (same 10 s clip for 3 models, not 3 full outputs on different texts).
6. Reversible method changes: decide. Changing something the owner ordered: propose with measured cost (time saved, risk).
7. Record the class of failure in LESSONS.md so the next project starts with the fix.
Resource split: "one heavy task at a time" applies to the contended resource (GPU, tight RAM). Idle CPU cores go to CPU-only work of queued streams at low priority on separate cores.


### Process improvement is the orchestrator's job (owner rule 2026-12-15 ~11:20)
The orchestrator improves the process permanently, not only the current run:
1. Same turn a method fix is decided: one row in `LESSONS.md` (problem -> method change, date). Not only in the task register or the session's repo.
2. At the first safe moment (between stages, nothing rendering on the affected code; not waiting for the whole goal): promote each lesson to a gate or a rule where it belongs (pipeline repo check with a test on the real case; PG via ADR-0008 observe -> block after incident; agent instruction via postmortem procedure). Never mid-run in a session that is rendering.
3. Next comparable run: check which gates fired. A lesson that never fired and prevented nothing is struck, so the list does not grow dead rules.

## Files
- `templates/TASK-LEDGER.md` — ledger skeleton
- `templates/session-brief.md` — first message for a project session
- `templates/handover.md` — what a closing session must leave
- `LESSONS.md` — failure modes seen in practice and the fix for each
- `docs/example-ledger.md` — an illustrative ledger with fictional projects (shape of a real day, no real data)
- `docs/ARCHITECTURE.md`, `docs/GLOSSARY.md`, `docs/RUNBOOK.md`, `docs/adr/0001-protocol-first-thin-layer.md`

## Status and acceptance
- Maturity: v0.2, used by hand; nothing is automated yet (no ledger CLI, no daemon).
- "Switched on" means: one orchestrated day with 0 ledger rows without an owner at every loss check and 0 claims relayed to the owner unverified. No such day has been measured yet.
- Non-goals: spawning or owning agents, a UI, a daemon, a database (ADR-0001).
- Open questions: `LESSONS.md` (bottom) and `docs/ARCHITECTURE.md` (how to switch on).

## v0.1 — adopted from prior art (`docs/research/prior-art.md` §3)
- **Stall taxonomy** in the liveness check: *dead* (process gone -> restart), *stalled* (alive, no events -> ask for status), *has work, not acting* (idle with open owned rows -> "continue" naming the row). Plain idle with only WAITS-OWNER rows is fine.
- **Backoff on re-waking**: do not wake the same session again before its last wake had time to act (10 min base, doubling, cap 60 min); a session that ignores 3 wakes is escalated to the owner.
- **Subscribe, do not poll**: use the idle notification of the session tool where available; the timer is only a fallback.
- **Reconcile every cycle** against the external source (PR state, git) and keep going if a refresh fails; mark the row UNVERIFIED instead of stopping.
- **Restart recovery without orchestrator memory**: ledger + re-query must rebuild the picture; nothing important lives only in the orchestrator's context.
- **Brief = objective, output format, tools, boundaries** (`templates/session-brief.md`).
- **Outage mode** (ours): when the network or the machine will go away, every session reaches a safe point 20 min before (commit, push, checkpoint with "next step"), no merges/migrations/new agents in the last 30 min, local jobs run detached with log + status file, sleep inhibitor outlives the sessions.
Not adopted yet: JSON ledger with orchestrator-only status flips, hash task ids, completion hook that demands the evidence line — all wait for the ledger CLI (ADR-0001).

## Guarding against known AI tendencies (orchestrator duty, every cycle)
The orchestrator assumes these happen and looks for them; a session saying "done" proves none of them absent.
| Tendency | How it shows | Orchestrator check |
|---|---|---|
| Skipping ahead | step N+1 started while N has no evidence; queue order changed silently | compare the report with the ledger order; ask for the missing evidence before accepting the next step |
| Shallow analysis | a large unit "analysed" in minutes; verdicts with no file:line; identical wording across records | spot-check: sample 3–5 items, open the cited source yourself, compare; log the sample result in the ledger |
| Optimistic self-grading | first-pass results skew to "have / pass" | require a fresh-context verifier; treat a first pass as inflated until verified; second sample at the threshold |
| Declared, not demonstrated | "works", "deployed", "tested" without command + exit code + observed state | row stays UNVERIFIED; re-query the primary source |
| Scope drift | new features, refactors or research threads nobody asked for | compare against the stream policy; move extras to a backlog file |
| Silent dropping | a hard item disappears from reports | mandatory "deferred or dropped" line; loss check against earlier reports |
| Agreeing with the orchestrator | session confirms a hypothesis it was handed | ask for the evidence that would refute it; never send conclusions, send questions |
| Stopping early / waiting idle | "waiting for X" while independent work exists | name the independent row in the wake message |
| Rushing before a deadline | quality gates skipped near an outage or the end of a run | no new work in the last 30 minutes; safe point instead |
| Looping on symptoms | the same stage fails again and the session patches the next symptom (new gate, new seed, new retry) | after the 2nd failure of one stage: stop retries, ask why this class of failure reaches the expensive stage at all; fix the method (see Method review) |
The orchestrator applies the same list to itself: its own claims to the owner carry VERIFIED / UNVERIFIED and the source.
Budget: one spot-check per stream per cycle at most — a sample, not a re-run of the work.
