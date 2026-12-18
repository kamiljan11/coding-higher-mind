# ADR-0028: Scars reach the register by a mechanism, not by memory (observe)

Data: 2026-12-18 | Status: przyjete w trybie observe (zlecenie uzytkownika 2026-12-18 przez orkiestratora; fraza ALLOW_CONTROL_PLANE 2026-12-18 20:39 UTC) | Przeglad: 2027-01-18

**Context.** uzytkownik 2026-12-18: "te blizny nam ulepszaja Higher Minda". `pg/cases.md` is the scar register that
reviewers and gates read (`pg-cases.js --dept`, `pg-eval.js`). It had not changed since 15.12, while
`pg/orchestrator/LESSONS.md` grew every day. The client-app orchestrator said it outright: no hook writes scars; a
session reports a problem, and the orchestrator writes it down if it remembers. Measured 2026-12-18 with
`bin/pg-scars.js` (0 tokens, all three profiles share `pg/` and `logs/`):

| Gap | Measure (7 days) | Owner |
|---|---|---|
| Review findings never become scars | 610 blocker/major fixed; 483 of their rule_ids absent from cases.md; 18 repeat in >= 2 runs (FEATURE-NOT-IN-SCOPE 30 runs, FAILURE-PATH-UNTESTED 26, SILENT-FALLBACK 12) | pg-review -> cases.md |
| Two registers, no flow | 76 LESSONS rows older than 3 days without a link to a case or a gate | orchestrator README › Process improvement |
| Synonyms split one scar | NEW-LOGIC-NO-TEST / NO-TEST-NEW-LOGIC / UNTESTED-NEW-LOGIC / TEST-MISSING-NEW-LOGIC = one pattern under 4 ids | finder rubrics (rule_id vocabulary) |
| Scars that never became gates | 16 cases with status "—" (judgement only) | cases.md › Status |
| Unread files claimed as read | data-reviewer r6 (2026-12-18) listed 12 files in `files_read` it said it had not opened | pg-aggregate read_gaps |

**Decision (observe).**
1. `bin/pg-scars.js` names the candidates: (a) a rule_id fixed as blocker/major in >= 2 review runs and absent from
   cases.md, (b) a LESSONS row older than 3 days without `cases:<ID>` / `gate:<file>`, (c) cases still judgement-only.
2. `hooks/session-context.js` prints one `[BLIZNY]` line with the two counts at the start of sessions working in
   `~/.claude` and of orchestrator sessions (`scratch-workspaces`). Other project sessions see nothing (cost).
3. Promotion stays a decision: the orchestrator or a PG session turns a candidate into a cases.md row (rule_id,
   pattern, count, detection, status) or links the lesson to its gate. The tool never writes the register.

**Step 2 (2026-12-18, same day, orchestrator's order: stop new drift before relabelling old lessons).**
4. Canonical rule_id: a cases.md row lists other ids of its pattern as `syn: A, B`; `pg-cases.js --synonyms` prints the
   map; `pg-aggregate.js` renames synonyms to the canonical id before dedupe (`rule_id_raw` keeps the finder's id; an
   unreadable cases.md renames nothing and is reported). Every finder rubric says: use the canonical id of your
   department's scars, a new id only when none fits. 19 recurring ids became 13 rows (commit 2f16d3b).
5. `bin/pg-readcheck.js` (observe): for each finder of a run, files_read entries with no trace in its own transcript
   (no tool input names the path or its folder + name; no patch block read whole or in the read line range; the call
   that writes findings never counts). pg-aggregate reports it under "files_read bez sladu odczytu"; never a verdict.
   First run on today's reviews: the admitted case (data, swap r6: 12 of 12) shows; security reading the patch in
   parts shows 0. It also caught the main session writing two extra paths into a findings file it saved for a reviewer
   without a write tool (corrected, noted in that file's questions).
6. LESSONS links: `cases:<ID>`, `gate:<file>` or `rule:<README section>`. The 77 unlinked lessons wait one week of the
   mechanism, then a pass that links or strikes them (README › Process improvement step 3).

**Limits.** Trace = a name in a tool input, not proof of reading; a finder that reads by glob or relative path from an
unrelated folder still shows as "no trace". Observe only until the false-trace rate is measured.

**Rejected.** Auto-appending candidates to cases.md (a proxy count would flood the register reviewers read; Chesterton
rule: scars are never deleted, so a bad row stays forever). A Stop hook that blocks until scars are written (no
incident proves that blocking pays; ADR-0008).

**Success check 2027-01-18.** Recurring candidates (a) fall below 5, LESSONS rows without a link fall below 20,
cases.md has rows dated after 2026-12-18.

**Rollback.** Remove the `[BLIZNY]` block from `hooks/session-context.js`; the tool changes nothing by itself.
