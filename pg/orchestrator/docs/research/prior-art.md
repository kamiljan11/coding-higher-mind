# Prior art: supervising parallel coding-agent sessions (researched 2026-11-14)

Method: every URL below was fetched this session unless tagged [UNVERIFIED] (seen only in a search snippet / fetch failed).
Stars/pushed_at come from `api.github.com/repos/...` or the repo page at fetch time. "n/s" = page did not state it.
Loop steps: L=liveness, V=verify claims, G=loss ledger, I=improvement loop + stop criterion, D=decision inbox, K=keep-awake, P=persistence across compaction/restart.

## 1. Sources

### Claude Code native (first-party docs)
| Source | What it does | Lic./activity | Covers |
|---|---|---|---|
| Agent view / background agents https://code.claude.com/docs/en/agent-view.md | `claude --bg`, `claude agents [--json]`, states working/needs-input/idle/completed/failed/stopped; separate supervisor process restarts crashed sessions; peek/reply; idle unattached sessions stopped after ~1h unless pinned (Ctrl+T); research preview | proprietary docs; n/s | L (state via `claude agents --json --all`: working/blocked/done/failed/stopped), D (needs-input grouped on top), P (supervisor, resume from disk). Not V/G/I |
| Cross-session messaging https://code.claude.com/docs/en/cross-session-messaging.md | `ListAgents`/`SendMessage` between your sessions on one machine (unix socket) or via Remote Control; `notify_when_idle` one-shot notice (12h expiry); messages cannot approve anything or change config; loop throttling; per-session inbox socket + env `CLAUDE_CODE_MESSAGING_SOCKET`/`TOKEN` for hooks/scripts | docs; needs CC >= v2.1.224 | L (idle notice), wake idle session (new turn on message). This IS our transport. Consent-phrase rule matches our lesson 5 |
| Agent teams https://code.claude.com/docs/en/agent-teams.md | Experimental. Lead + teammates, shared task list (pending/in progress/completed, deps, file-lock claiming), mailbox JSON, hooks `TeammateIdle`/`TaskCreated`/`TaskCompleted` (exit 2 = block) | experimental, flag-gated | G (task list), V (TaskCompleted hook gate), L partial (idle notification, "agents stopping early"). Limits: one team per session, no nested teams, no resume of in-process teammates, task status lags, ONE project/session scope -> not cross-repo |
| /goal https://code.claude.com/docs/en/goal.md | Per-session completion condition judged each turn by a small model; verdicts met/not met/impossible; turn cap via condition clause; check-ins for background work (30 min, doubling); no-tool-use loop guard | docs | I (stop criterion), P (restored on resume, counters reset). Evaluator only sees transcript, runs no commands |
| Worktrees / scheduled tasks / hooks / Remote Control pages (index https://code.claude.com/docs/llms.txt) | building blocks; index confirms no page for "monitor" or "keep awake" | docs | K: no first-party answer found |

### Open source
| Source | What it does | Lic. / activity | Covers |
|---|---|---|---|
| Gas Town https://github.com/steveyegge/gastown | Multi-agent workspace manager. Mayor (coordinator), Witness (per-rig, detects stuck polecats, nudge/handoff), Deacon (cross-rig patrol), Polecats (persistent identity, ephemeral sessions), Refinery (merge queue + verification gates), Beads ledger. 3-min Go daemon heartbeat; `gt feed --problems` classes GUPP-violation/Stalled/Zombie/Working/Idle | MIT, 18.8k stars, pushed 2026-11-14 | L (strong), G (Beads), V (Refinery gates), P (git-worktree hooks survive crashes). Heavy, own vocabulary. Original post (Medium, 2026-01-01) not fetchable: [UNVERIFIED] beyond repo README |
| Beads https://github.com/steveyegge/beads | CLI issue tracker as dependency graph for agents: `bd ready`, atomic `--claim`, hash IDs (collision-free across branches), Dolt storage, "memory decay" compaction, `bd prime` context injection | MIT, 28.7k stars, pushed 2026-11-14 | G, P. Ready-made ledger backend |
| OpenAI Symphony https://github.com/openai/symphony (+SPEC.md) | Spec + reference impl: polls an issue tracker (Linear), one deterministic workspace per issue, runs Codex. Claim states Unclaimed/Claimed/Running/RetryQueued/Released; `stall_timeout_ms` kill+retry; exponential backoff (10s, cap 5 min); per-tick reconciliation vs tracker; restart recovery with no DB (re-poll). "Proof of work": CI status, review feedback, walkthrough video | Apache-2.0, 28.1k stars, pushed 2026-09-15; "engineering preview" | L, G (tracker = ledger), V (proof-of-work), P. Codex-oriented, tracker-driven |
| Composio agent-orchestrator https://github.com/ComposioHQ/agent-orchestrator | Plans/runs/supervises fleets, task -> merged PR; lanes Working / Needs you / In review / Ready to merge; CI failures and review comments routed back to the owning worker; escalates only when human needed; mobile push | Apache-2.0, 14.7k stars, pushed 2026-11-14 | D, V (CI/PR state drives lanes), G partial. Stall detection NOT described on README; state storage in docs/architecture.md (not read) |
| Ruflo (ex claude-flow) https://github.com/ruvnet/claude-flow (redirects to ruvnet/ruflo) | "Agent meta-harness": swarms (hierarchical/mesh), consensus protocols, vector memory, plugins | MIT, 81.7k stars, pushed 2026-11-14 | P (memory), claims of consensus. Large surface; I did not verify any quality claim. Different problem (swarm inside a task), not supervising independent project sessions |
| claude-squad https://github.com/smtg-ai/claude-squad | TUI; many agents (Claude, Codex, Gemini, Aider) each in tmux + worktree; `--autoyes` experimental | AGPL-3.0, 8.8k stars, pushed 2026-11-13 | none of 1-7 beyond parallel launch (no liveness documented) |
| Vibe Kanban https://github.com/BloopAI/vibe-kanban | Kanban of issues -> workspaces (branch+terminal+dev server) for 10+ agents, inline diff review, PR creation | Apache-2.0, 28.7k stars, pushed 2026-11-12; README says "sunsetting" | G (board), V (diff review by human). Sunsetting = do not build on it |
| Crystal https://github.com/stravu/crystal | Desktop app, parallel Codex/Claude sessions in worktrees | MIT, ~3.1k stars; README: deprecated Feb 2026, replaced by Nimbalyst; pushed_at not fetched [UNVERIFIED] | none; deprecated |
| CCManager https://github.com/kbwo/ccmanager | CLI session manager across worktrees/projects; Idle/Busy/Waiting detection per CLI; status-change hooks; session restore | MIT, 1.3k stars, pushed 2026-10-27 | L (state detection + hook on change), P partial |
| multiclaude https://github.com/dlorenc/multiclaude | Go; agents in tmux+worktrees; Supervisor "nudges stuck agents"; Merge Queue merges when CI green | MIT (per README), 566 stars, last push 2026-01-28 (stale) | L (nudge, mechanism undocumented), V (CI gate) |
| Conductor https://www.conductor.build | Mac app; parallel Claude Code/Codex/Cursor in isolated workspaces, status overview, review+merge | licence/pricing n/s; closed-source status [UNVERIFIED]; v0.94.2 listed | L weak, V human |
| tab-conductor, claudectl, tmux-overmind, ccmux, Recon, herdr | small tmux/pane-scraping monitors; claimed "stuck/stalled" detection (claudectl: 10 checks incl. stalled, retry loops, cost spikes). Seen only in WebSearch snippets; tab-conductor API returned 404 | [UNVERIFIED] all | L only (pane/title scraping; fragile to UI changes, per the search summary) |

### Write-ups / papers
| Source | Key content | Maps to |
|---|---|---|
| Anthropic multi-agent research system https://www.anthropic.com/engineering/multi-agent-research-system | Lead saves plan to external memory before ~200k context; fresh subagents + handoff summaries; checkpoint/resume on failure; effort-scaling rules in prompts; detailed task specs (objective, format, tools, boundaries) or agents duplicate/gap; judge outcomes with rubric LLM, start ~20 evals | P, I, delegation briefs |
| Anthropic long-running harness https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents | Initializer + coding agent; feature list as JSON with only `passes` mutable (JSON chosen because models overwrite Markdown less); progress file + git log reconstruct state; one feature at a time; startup routine runs e2e check before new work; discourage editing tests | G, P, V |
| Anthropic C compiler https://www.anthropic.com/engineering/building-c-compiler | 16 parallel agents, `while true` loop, lock files in `current_tasks/` synced via git, no orchestrator, near-perfect test oracle is the real control; test output kept short, `--fast` sample mode | V (oracle), G (lock files), cautionary: no supervisor needed only when verifier is mechanical |
| Cursor "Scaling long-running autonomous coding" https://cursor.com/blog/scaling-agents | Locks throttled 20 agents to ~2-3 effective; optimistic concurrency better but agents became risk-averse; planner/worker/judge best; periodic fresh starts vs drift; "prompts matter more" than harness. Companion posts cursor.com/blog/self-driving-codebases, /long-running-agents seen only in search [UNVERIFIED] | I (judge per cycle), P (fresh starts) |
| MAST, "Why Do Multi-Agent LLM Systems Fail?" https://arxiv.org/abs/2503.13657 | 14 failure modes in 3 categories (system design, inter-agent misalignment, task verification); 1,600+ annotated traces, 7 frameworks; kappa 0.88; LLM-judge annotation pipeline | taxonomy to tag our lessons; V |
| Welcome to Gas Town (Yegge, Medium, 2026-01-01) | not fetchable (403 reported by search tool); only secondary summaries [UNVERIFIED] | - |

## 2. Ours vs theirs (what to reuse instead of building)

| Our step | Best existing piece | Verdict |
|---|---|---|
| Liveness | CC `claude agents --json --all` `state` field + supervisor (agent-view); cross-session `notify_when_idle`; Symphony stall_timeout model; Gas Town Stalled/Zombie classes | REUSE agent-view for state, add our own "idle > N min with open ledger row" rule on top (nobody does the ledger-aware part) |
| Wake stalled session | `SendMessage` (starts new turn on idle session); `claude respawn` | REUSE. Caveat from our LESSONS: app-initiated starts may be refused; `--bg` sessions avoid it [UNVERIFIED for our desktop setup] |
| Verify claims | Symphony proof-of-work; Composio CI/PR-driven lanes; agent-teams `TaskCompleted` hook; Anthropic oracle principle; Gas Town Refinery gates | KEEP own (orchestrator re-queries gh/git); steal gate-as-hook idea per session |
| Loss ledger | Beads (`bd ready`, `--claim`, hash IDs); agent-teams task list; harness JSON feature list | HYBRID: keep JSONL ledger idea from LESSONS, evaluate Beads as backend before writing a CLI |
| Improvement loop + stop | `/goal` (per-session stop condition, turn cap); Cursor judge-per-cycle | PARTIAL REUSE: use `/goal` text as the stop clause inside each session; our "2 clean fresh-eyes passes" rule has no equivalent anywhere |
| Decision inbox | Composio "Needs you" lane + push; agent-view needs-input grouping | KEEP own (cross-project, consent-phrase-aware); nobody collects decisions across repos with the no-relay consent rule |
| Keep-awake | nothing found (docs index has no page; OSS monitors do not mention it) | OURS (niche) |
| Persistence across compaction | Anthropic plan-to-memory, progress file + git log, Symphony "no DB, re-derive from tracker", Beads, agent-view resume from disk | REUSE the principle: ledger on disk is authority, orchestrator context is disposable |

## 3. Ideas worth stealing (source in brackets)

1. State machine per task with RetryQueued + exponential backoff (10s base, 5 min cap) for re-waking; never wake faster than backoff. [Symphony SPEC]
2. Reconcile every tick against the external source (gh/git), and keep running if the refresh fails. Matches our lesson 2. [Symphony SPEC]
3. Restart recovery without orchestrator state: ledger + re-poll rebuilds everything. [Symphony SPEC; Anthropic harness progress file]
4. Ledger row status as a JSON field only the orchestrator may flip; models overwrite Markdown more often. [Anthropic harness]
5. Stall taxonomy beyond "idle": zombie (process dead), stalled (alive, no events), GUPP-violation (has work, not acting). [Gas Town]
6. Use agent-view `state` via `claude agents --json` instead of scraping panes; do not parse `~/.claude/jobs/` (docs say unstable). [agent-view docs]
7. `notify_when_idle` subscription instead of polling: zero tokens in the watched session; 12h expiry means re-subscribe each cycle. [cross-session docs]
8. Gate hook on completion: `TaskCompleted`/Stop hook exits 2 until evidence line exists (maps to our 4-line report contract). [agent-teams docs, /goal docs]
9. Outcome-based judge with rubric and fresh context, and sample twice at the threshold (supports our lesson 8). [Anthropic research system; Cursor judge]
10. Delegation brief must contain objective, output format, tools, boundaries (our session-brief template). [Anthropic research system]
11. Hash-style task IDs so parallel adds never collide. [Beads]
12. Do not use locks for cross-session claiming; one owner per row, optimistic update. [Cursor]

## 4. Gaps nobody covers (our niche)

- Ledger-aware liveness: "idle with open owned rows" vs plain idle. Every monitor found reports state only.
- Cross-REPO, cross-project orchestration with one human decision inbox. Agent teams are one-team-per-session; Composio/Symphony are per tracker/repo.
- Consent boundary: relay of owner consent phrases forbidden; CC enforces it at message level (cross-session docs) but nobody builds a protocol around it.
- Marginal-gain stop criterion measured per stream ("two clean passes"); only /goal's binary condition and Cursor's judge exist.
- Keep-awake / host-sleep as a first-class duty. No hit.
- Detecting breaches of "ask before" items in briefs (our lesson 7) and prod-from-unmerged-branch (lesson 12). No hit.

## 5. Recommendation: HYBRID, protocol-first

Keep own protocol (README loop + LESSONS) as the spec; implement mechanics on first-party primitives, not on a third-party framework:
- liveness/wake = `claude agents --json` + `SendMessage`/`notify_when_idle`;
- ledger = JSONL (or Beads if its Dolt dependency is acceptable; evaluate, do not adopt blind);
- verification stays gh/git re-query by the orchestrator;
- add per-session `/goal` and a completion hook for the report contract.
Do NOT build on Gas Town / Ruflo / claude-squad / vibe-kanban / Crystal: different control model (they own the agents), heavy vocabulary, and two of them are sunset/deprecated.

Strongest counter-argument: Anthropic ships agent view, cross-session messaging, agent teams and /goal at a fast cadence (version gates v2.1.224-v2.1.317 appear in docs), so a custom orchestrator risks being obsoleted or broken by the next release, and Gas Town already solved liveness + ledger + merge gates at scale with 18.8k stars of field use. Mitigation: keep the custom part thin (ledger rules, decision inbox, stop criterion) and treat transport/liveness as replaceable adapters. Also unverified: whether orchestrator turns on timers can use `SendMessage`/`--bg` in our desktop app (LESSONS open question); test before committing.

## 6. Honesty notes
- GitHub numbers are point-in-time from the API on 2026-11-14.
- Not read: Symphony SPEC last 8k chars, agent-view page chars 100000+ (includes its Limitations section), Composio docs/architecture.md, Beads/Gas Town internals beyond README, hooks reference.
- No claim here about quality or real-world reliability of any tool; only what the fetched pages state.
