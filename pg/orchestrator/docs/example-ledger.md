# TASK LEDGER — orchestrator <session-id> (illustrative example)

All projects, ids and numbers below are fictional. The shape (states, owners, evidence column, decisions, log) is the
one used on real days; real ledgers live in the session family's notes folder and never in this repository.

## Watchdog protocol (every wake, ~20 min)
1. List sessions -> for slots 1-4: running? last activity? Idle > 15 min with open rows and not waiting on the owner
   -> message "continue" naming the next row. Dead / context full -> ask the owner to start a new session.
2. Verify claims in the primary source (PR state, git log, file on disk); mark the row VERIFIED or UNVERIFIED.
3. Loss check: every task ever reported (this file + handover files) is in exactly one state:
   DONE(evidence) / RUNNING(owner) / WAITS-OWNER / PARKED(reason) / DROPPED(reason). A row with no owner = lost.
4. Improvement loop per stream: empty queue -> one fresh-eyes pass; two passes in a row with 0 blocker/major = STOP.
5. Keep the machine awake (idle-sleep inhibitor renewed each wake); skip all messages while the owner games (lesson 20).
6. Owner decisions: one numbered list, asked once, answers relayed quoting the owner (never phrases).

## Rows (state at 18:40 UTC)
| id | stream | task | owner | state | evidence / next | verified |
|---|---|---|---|---|---|---|
| SH-1 | Bakery shop | checkout: idempotency key on order submit | s1 | DONE | PR #41 merged, merge commit <sha> | VERIFIED 18:31 (PR state) |
| SH-2 | Bakery shop | RLS on `orders` with tenant check, T3 review | s1 | RUNNING | review folder exists, verifier step missing | UNVERIFIED (lesson 18) |
| SH-3 | Bakery shop | production deploy | the owner | WAITS-OWNER | after SH-2; merge phrase in s1 | — |
| DOC-1 | Handbook site | broken links after the menu rewrite | s2 | DONE | link checker rc=0, 0 broken of 212 | VERIFIED 18:20 (log line) |
| DOC-2 | Handbook site | second fresh-eyes pass | s2 | RUNNING | pass 1 clean, pass 2 running | — |
| BOT-1 | Weather bot | switch production back from the PR branch to main | s3 | RUNNING | deploy reported from branch at 17:55 (lesson 12) | VERIFIED 18:05 (deploy log) |
| BOT-2 | Weather bot | retry with backoff on the forecast API | s3 | PARKED | owner: "after the holidays" | — |
| VID-1 | Video pipeline | long render | s4 | RUNNING | offline gate chain rc=0 before start (lesson 21) | VERIFIED 18:10 (gate output) |
| VID-2 | Video pipeline | free disk below 15 GB stop threshold | s4 | DONE | 31 GB free after moving old work folders | VERIFIED 18:38 (df) |
| VID-3 | Video pipeline | thumbnail variants | s4 | DROPPED | owner chose to design them by hand | — |

## Streams
| stream | session | worktree | policy | clean passes in a row | status |
|---|---|---|---|---|---|
| Bakery shop | s1 | <path>/shop-wt-checkout | full loop + human-like testing | 0 | active |
| Handbook site | s2 | <path>/handbook-wt-links | full loop | 1 | active |
| Weather bot | s3 | <path>/bot-wt-prod | close and push | — | active |
| Video pipeline | s4 | <path>/video-wt-long | quality loop on output only | 0 | active |

## Owner decisions (ask once)
| id | question | asked | answer | relayed to |
|---|---|---|---|---|
| D-1 | Bakery shop: deploy tonight or tomorrow morning? | 18:35 | "tomorrow 9:00" | s1 18:36, quoted |
| D-2 | Video: keep the music ducking at -20 dB or lighter? | 18:35 | — | — |
| D-3 | Bakery shop merge phrase: type it in s1 (link) as a separate message when s1 reports "at merge step" | 18:35 | — | never relayed |

## To merge (end of day, per stream)
- Bakery shop: #41 (merged), #43 after SH-2 verifier
- Handbook site: #12

## Log
- 18:05: BOT-1 opened from s3 report; deploy log checked, row VERIFIED.
- 18:20: DOC-1 closed on the link checker output, not on the session's word.
- 18:31: SH-1 closed on the PR state; SH-2 flagged: review claimed, verifier output missing.
- 18:38: VID-2 disk alarm cleared (df), render resumed.
