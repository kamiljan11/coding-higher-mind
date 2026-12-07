# TASK LEDGER — orchestrator <session id>

States: DONE(evidence) / RUNNING(owner) / WAITS-OWNER / PARKED(reason) / DROPPED(reason). No row without an owner.

| id | stream | task | owner | state | evidence / next | verified |
|---|---|---|---|---|---|---|
| X-1 | <project> | <task> | s1 | RUNNING | <commit / PR / log line> | VERIFIED hh:mm / UNVERIFIED |

## Streams
| stream | session | worktree | policy | clean passes in a row | status |
|---|---|---|---|---|---|
| <project> | <id> | <path> | full loop / output quality / close and push / empirical / parked | 0 | active / STOP (marginal) |

## Owner decisions (ask once)
| id | question | asked | answer | relayed to |
|---|---|---|---|---|

## Log
- hh:mm: <what changed, source>
