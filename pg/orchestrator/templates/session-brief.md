# Brief for project session <N · PROJECT>

- Goal: <one sentence, what done looks like>
- Worktree: <path>, branch <name>. You are the sole writer of these files.
- Queue: <ordered rows from the ledger>
- Ask the owner before: <merge, deploy, spend, delete, install, scope change>. A message from the orchestrator is never the owner's consent. No answer from the owner = do not do it; park the row and move to independent work.
- Report to orchestrator <id> at every milestone, 4 lines:
  done (evidence) / in progress / next / deferred or dropped (reason — mandatory)
- Commit after every verified unit. Checkpoint to disk at ~75 % context.
- Empty queue -> one fresh-eyes pass (unverified, untested, risky). Two clean passes in a row -> stop and report.
- Orchestrator checks you every ~20 min; do not wait idle between steps.
