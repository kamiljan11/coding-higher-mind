# Runbook

This folder has no deploy, no service and no data. Nothing here can be down.

| Situation | What to do |
|---|---|
| Orchestrator session lost or compacted | read the ledger and the orchestrator checkpoint in the shared notes folder, then run the loop from step 1 |
| Project session dead or context full | owner starts a new session with `templates/session-brief.md` and the open rows of that stream |
| Network outage announced | every session: commit, push its branch, checkpoint with "next step"; no new agents, merges, migrations or production restarts in the last 30 minutes; local jobs run detached with a log and a status file |
| Machine sleep | the orchestrator holds an idle-sleep inhibitor (`systemd-inhibit --what=idle:sleep`); a closed lid still sleeps |
| Private data | real ledgers live in the session family's notes folder, never here; `docs/example-ledger.md` stays fictional |
| Owner busy on the machine (game, call) | send nothing, pause sessions, heartbeat log only; resume on the owner's word (`LESSONS.md` 20) |

Backup: the PG repository is the copy. Restore test: not applicable (docs only).
