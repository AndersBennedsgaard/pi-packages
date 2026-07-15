# Devil's Advocate - `--resume` support + PID lock file (stale-lock recovery)

Status: Not started

Parent: [ADR 01 - Multi-Agent Task Discussion Extension](../../adr/01-multi-agent-task-discussion-extension.md)

Make discussions resumable across separate `pi` invocations/sessions, and
guard against two runs concurrently operating on the same discussion
directory.

Add `/discuss --resume <slug>` as a required, explicit way to continue a
previously started discussion (per ADR: resuming is never implicit, even
though state is persisted continuously). On resume: load `task.md`,
`state.json`, and `transcript.jsonl` for the given slug, reconstruct each
persona's `AgentSession` (persona definitions are re-read fresh from
`.pi/discussion-personas/`, matching the discovery behavior already used for
new discussions), rebuild the in-memory transcript from `transcript.jsonl`,
and continue the loop from exactly the round/turn recorded in `state.json`
— including correctly resuming into any in-progress `propose_conclusion`
side-check or round-limit escalation state, if one was in flight when the
discussion was previously interrupted.

Add a PID-based lock file (`.pi/discussions/<slug>/.lock`) acquired at the
start of any run (new or resumed) against that slug. If the lock is already
held by a live process, fail fast with a clear error identifying the holding
PID. If the lock file references a PID that is no longer running (stale
lock, e.g. from a hard-killed process), automatically clear it and proceed.
Release the lock cleanly on normal completion, and also on the error/abort
paths introduced in #10 (coordinate with that slice so the lock is not
double-released or left dangling).

## Acceptance criteria

- [ ] `/discuss --resume <slug>` for a discussion previously left in `status: running`, `max_rounds_reached`, or `concluded` behaves correctly: `running`/anything mid-flight continues from the correct next turn; attempting to resume an already-`concluded` discussion is rejected with a clear message rather than silently restarting it.
- [ ] Resuming correctly reconstructs the full transcript from `transcript.jsonl` and continues live rendering as if the discussion had never stopped (no duplicated or missing turns in `transcript.md` after resuming).
- [ ] A `--resume` invocation for a slug that doesn't exist under `.pi/discussions/` fails with a clear error rather than creating a new discussion under that name.
- [ ] Starting or resuming a discussion acquires `.pi/discussions/<slug>/.lock` containing the current process's PID.
- [ ] Attempting to start or resume the same slug while a live process already holds its lock fails fast with an error naming the holding PID, without corrupting any persisted state.
- [ ] A lock file referencing a PID that is no longer running is automatically detected and cleared, allowing the run to proceed.
- [ ] The lock is released on normal (successful or `max_rounds_reached`/`concluded`) completion of a run.

## Blocked by

#08 - Round-limit structured escalation (extend / force-conclude / redirect)
