# Glossary

| Term | Meaning |
|---|---|
| orchestrator | the single session (slot 0) that supervises the others; writes no project code |
| project session | a Claude Code session working on one project/repo in its own worktree |
| slot | the number of a session in the layout (0 = orchestrator, 1..N = project sessions) |
| stream | all work of one project across time; survives a session restart (a new session takes the slot) |
| ledger | the table of every task with owner, state and evidence; the orchestrator's source of truth |
| row | one task in the ledger |
| owner (of a row) | the session or the human responsible for the next move |
| the owner | the human who runs everything and makes the decisions |
| report contract | the 4 lines every session report must have: done / in progress / next / deferred or dropped |
| liveness check | step 1 of the loop: is each session running, when was it last active |
| loss check | step 3: every task ever reported is in exactly one state with an owner |
| fresh-eyes pass | a review by a session of its own stream with an empty queue: unverified, untested, risky |
| marginal / STOP | two fresh-eyes passes in a row with no blocker/major finding; the stream stops |
| decision inbox | the list of decisions only the owner can make, asked once and relayed |
| consent phrase | words the owner types in the target session to allow a gated action; never relayed or quoted |
| handover | the file a closing session leaves so its open rows are not lost |
| DONE / RUNNING / WAITS-OWNER / PARKED / DROPPED | the five row states; PARKED and DROPPED need a reason |
| VERIFIED / UNVERIFIED | whether the orchestrator checked the claim in a primary source |
