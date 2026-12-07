# Architecture

<!-- Goal of this file: a senior who has never seen the repo finds the place to change in 15 minutes. Update with every ADR. -->

## Architecture goal
Target: one person can run 5 parallel Claude Code project sessions for a full day with 0 tasks lost and 0 unverified claims reported to the owner.
1. Nothing gets lost — every reported task has exactly one state and one owner (measure: rows without owner at the loss check = 0).
2. Low token cost — the orchestrator wakes on events, messages are terse, no polling (measure: orchestrator turns per hour <= 6 when idle).
3. Cheap to keep current — protocol text, not infrastructure (measure: 0 daemons, 0 databases).
Deliberately given up: mechanical enforcement. The loss check and the stop criterion are model judgement until the ledger CLI exists (ADR-0001).

## What this folder is
A protocol and templates for one orchestrator session supervising N project sessions. No runtime, no server, no data store.

| Part | File | Role |
|---|---|---|
| Protocol | `README.md` | layout 0 + N, 7-step loop, report contract, hard rules |
| Lessons | `LESSONS.md` | observed failure -> rule; open design questions |
| Templates | `templates/` | ledger, session brief, handover |
| Decisions | `docs/adr/` | ADR-0001: protocol first, thin layer |
| Research | `docs/research/prior-art.md` | what others built, what to reuse |
| Example | `docs/example-ledger.md` | illustrative ledger, fictional projects |

## Where state lives at run time (outside this repo)
- Ledger: one markdown file in the session family's shared notes folder; the orchestrator is its only writer.
- Checkpoint: the orchestrator's own checkpoint file, rewritten at milestones so it survives compaction.
- Transport: Claude Code session listing, cross-session messages, idle notices, scheduled wake-ups.

## How to switch the orchestrator on
1. Start one session, title `0 · ORCHESTRATOR`, give it `README.md` as its brief.
2. Start each project session from `templates/session-brief.md` in its own worktree.
3. Orchestrator creates the ledger from `templates/TASK-LEDGER.md` and runs the loop.
Open question (untested): whether timer-triggered orchestrator turns may start sessions in the desktop app; today the owner must say so.

## Change guide
- New failure mode seen -> row in `LESSONS.md`, rule in `README.md` if it changes the loop.
- Decision changed -> new ADR, update the table above.
- First code (ledger CLI) -> its own ADR; the tool goes to `bin/` with a test, like every PG tool.
