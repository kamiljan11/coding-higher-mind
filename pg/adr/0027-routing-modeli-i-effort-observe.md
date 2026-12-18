# ADR-0027: Model and effort routing for every Claude instance, from one table (observe)

Data: 2026-12-18 | Status: przyjete w trybie observe (zlecenie uzytkownika 2026-12-18 przez orkiestratora) | Przeglad: 2027-01-18

**Context.** uzytkownik 2026-12-18: the orchestrator should mix models and thinking levels as the work goes, never haiku;
it cannot switch itself to Sonnet; every instance uses the same logic; check how it works, repair where it fails.
Before this ADR the rule lived in prose in four places that disagreed: `CLAUDE.md` (haiku for simple subagents),
`pg/models.md` (haiku for lookups), `skills/model-router` (models 4.6, "session model cannot change") and the
prompt-guard line 7C ("lookup -> haiku"). Nothing measured what instances actually do.

Measured 2026-12-18 (`node bin/pg-route.js --eval --days 7`, transcripts of all three profiles, 0 tokens): 4798 Agent
calls, effort given in 5 of them, 49 on haiku, 0 % on the table below. Biggest routes: review on sonnet (2901 calls,
fix rounds 1 %), security on opus (1021, 0 %), generation on opus (46 calls, fix rounds 50 %, ~685k tokens median).

**What the platform allows** (Claude Code docs read 2026-12-18 through the claude-code-guide agent; quotes in the
session transcript): no hook can change the model or effort of a session or a turn (UserPromptSubmit returns only
`additionalContext`; PreToolUse `updatedInput` on Agent is not documented). Levers that exist: the Agent tool
`model` + `effort` per call; agent frontmatter `model:` and `effort:`; `--model` / `--effort` for `claude -p`;
`set_session_model` / `set_session_effort` for sessions an orchestrator started. `CLAUDE_CODE_EFFORT_LEVEL` overrides
every other effort setting, so it must stay unset; `effortLevel` in user settings is ignored for the 5.5 models.

**Decision.**
1. One table, data not code: `pg/model-routes.json` (task class -> model + effort, match words, agent types ->
   class, precedence: stronger class first). `models_allowed` = sonnet, opus; the loader refuses haiku (exit 2).
2. One decision module: `bin/pg-route.js "<task>" [--agent <type>]` -> `class model effort`. Every place that needs
   the rule points here: prompt-guard 7C line (all profiles share the hook), `pg/models.md`, `CLAUDE.md`, skill
   `model-router`. The reviewer models per tier in `pg/models.md` stay as they are (gated changes, pg-eval).
3. Sessions: the orchestrator sets model/effort of sessions it starts from the same table (same or cheaper without
   asking, higher with uzytkownik's OK; its own session only when uzytkownik asks). Scheduled runs: `claude -p --model --effort`.
4. Telemetry, 0 tokens: `pg-route.js --mine` reads every Agent call from `~/.claude*/projects` (asked model and
   effort, resolved model, tokens from the subagent transcript, seconds, tool uses, fix rounds = SendMessage to the
   same agent). The prompt is never copied.
5. Eval (observe): `pg-route.js --eval` writes `logs/model-routes-eval.json`: compliance with the table, haiku calls,
   calls without effort, per route n / fix-round rate / median tokens and time, and suggestions (>= 10 calls and fix
   rounds > 30 % -> one effort level up, at high -> model up; >= 20 calls and < 5 % -> one level down). It never edits
   the table: a person or the orchestrator applies a suggestion after reading it. Weekly, from the orchestrator tick.

**Limits (honest).** "Fix round" is a proxy: a SendMessage to the same agent, not a failed gate; a fresh second agent
for the same work is not counted yet. First-pass gate success for review roles already lives in
`logs/review-outcomes.jsonl` (pg-outcome) and is not joined here yet. Class from description words is a heuristic;
`--agent` mapping is exact.

**Not built yet (next step, same ADR).** uzytkownik's idea: an AI judgement of what res-broker may stop, asked in the
background on the main account's subscription (`claude -p --model sonnet --effort low`, no tools, 1 turn) with a daily
token budget kept in a ledger so it never eats the weekly limit; verdicts logged only (observe), the broker acts on
policy `reap` rules alone until uzytkownik promotes the judge. `--bare` cannot be used (it never reads OAuth).

**Rejected.** A hook that switches the model (not possible). `CLAUDE_CODE_SUBAGENT_MODEL(_FORCE)` (one model for all,
kills mixing). Auto-editing the table from eval (no observe period, a proxy metric would steer the routes).

**Path ADR-0008.** Declaration = this ADR + table; measurement = `--eval` baseline above; observe = hint line +
eval file; promotion to anything stricter (e.g. a PreToolUse warning on an Agent call without `effort`) only after
the eval shows the hint is ignored and it cost a real failure.

**Success check 2027-01-18.** Compliance > 60 %, haiku calls 0, calls without effort < 20 %, no route with fix rounds
> 30 % left without an applied or rejected suggestion.

**Rollback.** Remove the 7C hint sentence from `hooks/prompt-guard.js`; the table and tool change nothing by
themselves.
