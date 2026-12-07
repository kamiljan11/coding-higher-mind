# ADR-0001: Protocol first, thin layer on first-party primitives

- Status: accepted (v0)
- Date: 2026-11-14
- Deciders: repo owner, orchestrator session

## Context
One person runs 4–5 long-running Claude Code sessions on different repos at once. On 2026-11-14 three
sessions acted as coordinators at the same time; tasks and decisions were lost between them
(`LESSONS.md` rows 1–4). We need one orchestrator that keeps sessions alive, verifies their claims,
keeps a ledger so nothing is dropped, and collects the owner's decisions in one place.
Prior art is in `docs/research/prior-art.md` (20 sources verified by fetch, 11 unverified).

## Decision
1. The repo holds a **protocol** (README loop, report contract, templates, lessons) — not a platform.
2. Transport uses what Claude Code already ships: session listing, cross-session messages,
   idle notifications, scheduled wake-ups. We write no process manager of our own.
3. The ledger starts as a markdown table; it moves to JSONL plus a small CLI only when the loss
   check is done by hand more than once a day (see `LESSONS.md`, open design questions).
4. Quality scaffolding (CI workflows, CLAUDE.md, ADR and docs templates) comes unchanged from the
   owner's standard repo bootstrap, so this repo is checked the same way as the owner's other repos.

## Rejected alternatives
- **Adopt Gas Town + Beads wholesale.** Covers liveness and ledger best, but it owns and spawns
  the agents; our sessions are started and steered by the owner in the desktop app, and the app
  refuses agent-initiated session starts on timer turns. Cost of adopting: lose the owner's direct
  control of each session and take on a large moving dependency.
- **Build our own orchestration platform now** (daemon, DB, UI). Rejected: Anthropic ships these
  primitives quickly, so custom infrastructure is likely to be obsolete within months; one day of
  evidence is not enough to fix a design.
- **No repo, keep the practice in session notes.** Rejected: the notes folder disappears with the
  session family; the practice was already lost once at a handover.

## Consequences
- Cheap to keep current: when a first-party feature replaces a step, we delete a paragraph, not code.
- The loss check and the marginal-gain stop stay model judgement until the CLI exists — they can be
  skipped or done badly without anything failing loudly. This is the main accepted risk.
- The bootstrap adds CI and doc templates that are mostly empty for a docs-only repo (noise now,
  no rework when code arrives).
- Nothing here works without network access: sessions and the orchestrator stop when the API is unreachable.

## Fitness function
Per orchestrated day: number of tasks found without an owner at the loss check (target 0) and
number of session claims that failed verification. Both are logged in the ledger; revisit this ADR
when either is non-zero three days in a row or when a first-party ledger/inbox appears.

## Amendment 2026-12-07: home moved into PG
The protocol now lives in `pg/orchestrator/` of PG and is exported with it. The standalone repository stays as history
and points here. Only the protocol, lessons, templates and these docs moved; the bootstrap scaffolding (CI workflows,
lint config, empty architecture templates) did not, because PG checks its own folders. Decision 3 (markdown ledger until
a CLI pays for itself) is unchanged: the loss check is still done by hand.
