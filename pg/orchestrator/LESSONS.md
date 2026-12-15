# Lessons (each = observed failure -> rule; rows 1-12 from the first day, 2026-11-14)

| # | Failure seen | Rule |
|---|---|---|
| 1 | Three sessions each acted as "the orchestrator"; reports went to the wrong one | Exactly one orchestrator; numbered titles `0 · ORCHESTRATOR`, `1 · <project>`; old coordinators archived only after a handover file is on disk |
| 2 | Orchestrator's PR list was stale (two PRs merged by someone else) | Never report state from memory or a session note; re-query the source each cycle |
| 3 | Session stopped at 82 % context and nothing restarted it | Liveness check each cycle; checkpoint at ~75 %; "continue" message; restart needs the owner when the app refuses agent-initiated starts |
| 4 | Project slot closed while deploy/test items were still open | Loss check: closing a session moves its open rows to WAITS-OWNER or PARKED, never deletes them |
| 5 | Consent phrase typed in the wrong session / after a notice -> silently refused | Tell the owner exactly which session and "as a separate message"; never relay phrases |
| 6 | Stop hook blamed the orchestrator for other sessions' diffs because it mentioned their paths | Orchestrator stays read-only; do not run reviews of others' code to satisfy a gate; report the false block |
| 7 | Session built a feature the brief said to ask about first | Briefs list "ask before" items explicitly; orchestrator reports the breach to the owner |
| 8 | Lenient verifier hid a failing source (10 % -> 36 % with a stricter one) | Verifier must be fresh-context and adversarial; a pass at the threshold gets a second sample |
| 9 | Uncommitted work sat in a worktree for hours | Commit after every verified unit; orchestrator checks `git status` of worktrees |
| 10 | Long T3 review loops burned the weekly limit | After ~10 rounds: commit the green state, move the rest to known-limits |
| 11 | Machine went to sleep when the dispatcher that held the inhibitor was archived | Inhibitor belongs to the orchestrator and is renewed every cycle |
| 12 | Production ran from an unmerged PR branch | Ledger row for "switch prod back" the moment such a deploy is reported |

## Open design questions
- Orchestrator cannot start sessions on timer/peer-triggered turns (app rule) -> needs the owner's word or a pre-started pool.
- Ledger is a markdown table edited by hand -> should become a JSONL + small CLI (`orc add|set|check|report`) so the loss check is mechanical, not model judgement.
- Marginal-gain stop is defined (2 clean passes) but not measured per stream yet.

## Added 2026-11-14 evening
| # | Failure seen | Rule |
|---|---|---|
| 13 | Same heavy loop applied to every project in the plan | Owner sets a stream policy per project first (README: Stream policy); a stream with a weekly improvement task gets "close and push", not a loop |
| 14 | Network outage announced 2.5 h ahead; sessions and timers all depend on the API | Outage mode: safe point, detached local jobs, inhibitor independent of sessions; owner pings the orchestrator when the network is back |
| 15 | First commit of a docs repo triggered a 5-department review because the bootstrap added 1800 template lines | Bootstrap and first content go in separate commits; expect the size-based tier and budget for it |
| 16 | Copied template script had two fail-open bugs nobody had tested | Template code is code: fix at the template owner, not in each copy; record the finding in the ledger for the owner |
| 17 | Per-PR merge requests interrupted the owner all day | Collect a "to merge" list per stream; merge cumulatively at the end unless a dependency forces it |
| 18 | A session skipped the mandatory verifier on a high-risk change because the "needs verification" list was empty; found only by the orchestrator opening the review folder | Spot-check the artefacts a report cites (does the verdict file exist?), not just the cited result; a claimed review without its last step is UNVERIFIED |
| 19 | A "do not open a PR" message sat in the queue while the session finished its turn; the PR was opened 10 min after the message was sent and read 11 min later | A queued message does not stop a running turn: "ask before" items go into the brief up front; a late correction asks for a reversible undo (draft), and the ledger records send time vs read time |

## Added 2026-11-21 .. 2026-12-07 (weeks of daily use)
| # | Failure seen | Rule |
|---|---|---|
| 20 | The owner started a game; one "continue" message from the orchestrator started a session's turn, and that turn's stop gate ran the full test suite in the background while the game stuttered | Before sending anything, check whether the owner uses the machine for something heavy (a known process or a flag file). If so: send nothing, pause running sessions, log heartbeats only; resume on the owner's word. A message is never "free": it starts a turn and the turn starts its gates |
| 21 | A long render failed 5 times in one night, each time in a different gate after 30-85 minutes (a timeout, invalidated cache, two audio checks); one gate had been pre-checked, the others not | Before a long or expensive run, run the WHOLE gate chain offline on the inputs first (every check the run ends with, not one). Five failed runs could have been one |
| 22 | The same timeout killed the same run twice; the second restart was "just try again" | No blind restart after the second identical failure: find and fix the cause (or pre-compute the slow part on its own) first; the ledger row names the cause before the restart |
| 23 | A session reported another session's state ("merged", "fixed the check") and the orchestrator nearly relayed it; the diff showed a check window moved, not loosened, only after reading it | Every claim by a peer is checked at its source (PR state, the diff itself, the verdict file, the log line) before it changes a ledger row or reaches the owner; a peer's word is a lead |
| 24 | Two sessions wrote the same checkout of the shared system; one left a file dirty and the stop gate blamed the other for a diff it never made | Each cycle map session -> repository + checkout + branch. Two writers in one checkout -> the later one moves to its own worktree; same repo, different worktrees -> state the merge order and forbid stacking on an unmerged PR without the owner |
| 25 | The orchestrator archived a session right after it delivered three fix proposals; the owner reversed it | Archive nothing without the owner's explicit word for it; a session whose last report holds proposals, questions or options keeps its context until the owner decides |
| 26 | The orchestrator asked the owner "should I move X up?" several times a day; the owner did not want to be the scheduler | Decide order and reversible product choices yourself and give one ground per change (dependency, the owner's quoted wish, a blocker, the value that unblocks later steps); no ground -> look it up; still none -> take the reversible option and name the assumption. Ask only owner-only facts, money, irreversible steps and phrases |
| 27 | "Done" claims generalised from one check to every case; the local status panel showed items done that were not | Report what was measured and on what sample; say what was not measured. Re-check the current state before marking a row, and move rows as work moves, not only at the end |
| 28 | A worker said "all chains done" and stood idle for 75 minutes while the ledger still had open rows for it | The worker's "done" does not close rows; the loss check does. Idle with open owned rows -> wake it naming the next row (README, stall taxonomy) |
| 29 | A render filled the shared data disk from 40 to 22 GB free in one hour; nobody watched the disk | The heartbeat checks shared resources the streams consume (free disk, memory, quotas) with a stop threshold; on alarm the producing session pauses and frees space by moving, not deleting |
| 30 | Dry renders failed 4x, each time late (30 min GPU) on a different gate | Every render failure class becomes a CPU preflight check before the GPU stage |
| 31 | 4 music seeds rejected; the session wanted to change the style card | Run the gate on its own references first (leave-one-out): per-window false alarm 5 % x 7 windows = ~30 % per bed; threshold derived from window count |
| 32 | Avatar lip-sync 34 min per 10 s chunk, 56 GiB | Compare env with the model README: missing TORCH_ROCM_AOTRITON_ENABLE_EXPERIMENTAL=1; measured on the same clip: 2170 s / 56 GiB -> 1194 s / 27 GiB, lip-sync LSE-C -1 % |
| 33 | Job waited 2 h on the GPU lock it held itself (gpu-job nested in gpu-job) | Lock wrappers detect nesting and fail fast with a reason |
| 34 | Seed loop ran one seed past its limit; pkill by name left the child alive | Limit checked inside the loop before each iteration; stop by process group, not by name |
| 35 | GPU busy but 22 of 32 cores idle while two CPU-only jobs sat frozen | One-at-a-time is for the contended resource; split cores (task cores vs low-priority CPU work) |
| 36 | Model comparison on 3 different texts, ~5 h GPU, not a fair test | Smallest experiment that answers the decision: same clip, side by side |
| 37 | Orchestrator corrected the method only at the 4th failure | Method review triggers at the 2nd failure of one stage |
| 38 | Audio gate (words_mix) failed only at assemble, after ~30 min GPU render (15.12) | Every check that needs only CPU inputs runs in PREFLIGHT before the GPU stage (assemble --checks-only, ~6 min CPU) |
| 39 | Fix "passed" because the gate's measure changed (broadband -> speech band), mix barely moved: 301 -> 0 words (15.12) | A fix that changes the instrument together with the code is loosening until shown otherwise; report old and new measure side by side, gate keeps the strict measure |
| 40 | Manual plan values (music dips for an old seed) kept as hard floor after inputs changed; 4 remakes of the bed could not help (15.12) | Derived values carry the input they were computed from; when that input changes they are recomputed, not inherited. Only intent-bearing values (artistic pause) stay as floor |
| 41 | Every dip started up to 93 ms late since day one: volume eval=frame on 4096-sample frames (15.12) | Measure the effect on a synthetic tone before trusting a mixing primitive; test that fails on the old code |
| 42 | Chunk renders took 16-18 GB each: inputs outside the chunk window decoded from start and queued by overlay (15.12) | Measure peak RAM per stage on one real chunk before a full run; out-of-window inputs get a placeholder |
| 43 | Experiment run killed by RAM watchdog (rc 70) went unreported; rerun logic would have skipped it as done (15.12) | Watchers wake on every stage end and every rc != 0, not only on the final event; "done" = rc 0, failed rows rerun |
| 44 | Two heavy jobs in parallel on a shared-memory APU (offload does not reduce the sum) (15.12) | Memory gate before start (need_gb per model, measured); heavy stage of the biggest model tiled or alone |
| 45 | Two of four sessions sent no report for 5 h (course transcription slowed to 41 min per chunk unseen); the orchestrator learned their state only from logs when the owner asked (15.12) | Every session gets the report contract in its first brief: message the orchestrator at each stage end and on every failure or 2x slowdown, 4-line format, watcher on every rc; the orchestrator checks report age every cycle and pings a session silent for > 1 stage |
| 46 | A render job kept the GPU lock ~95 min after the render for CPU-only whisper checks, because a CPU-only rule written for a shared GPU was copied into the job that owned the GPU (15.12) | Hold the contended resource only for the stage that uses it; a resource rule carries its reason, and inside the owner job the GPU path is used (whisper GPU 4.8x faster, measured) |
| 47 | A dry render ran 3.5 h on code that was being changed at the same time; the dry record is bound to the code commit, so after the merge it could not open the full render and the whole dry was repeated (15.12) | Freeze and merge every code change BEFORE a dry starts; fixes found during a dry wait for the next one, or the dry is stopped at once, not at its end |
| 48 | Two dry renders failed on a frame-switch gate that is visible only in rendered frames, after 33-62 min of image work; the dry stops at the first failing gate, so later defects stayed hidden (15.12) | After a FAIL run the remaining gates on the existing output so all defects go into one fix; give a late gate a cheap twin in preflight that reads the plan, not the frames |
