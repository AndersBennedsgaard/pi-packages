# Devil's Advocate - Abort handling (Ctrl+C mid-turn → `paused`) + bounded retry/`errored` on transient failures

Status: Not started

Parent: [ADR 01 - Multi-Agent Task Discussion Extension](../../adr/01-multi-agent-task-discussion-extension.md)

Handle the two remaining ways a discussion can be interrupted
involuntarily, both resolved through the same `--resume` mechanism from #09
rather than bespoke recovery paths.

**Abort (human-initiated):** pi's standard abort gesture (Escape/Ctrl+C)
during a blocking `/discuss` run should cancel only the currently in-flight
persona turn (via the normal `AbortSignal` mechanism already used elsewhere
in pi, not a special-cased interrupt handler), persist `state.json`'s
`status` as `paused` at exactly the point execution stopped (so the next
`--resume` continues from the correct next turn, not from some
approximated/rewound point), release the `.lock` file cleanly, and return
control to the editor without a stack trace or unhandled-rejection noise.

**Transient failures (system-initiated):** if a persona's turn fails due to
a transient error (e.g. API error, rate limit) rather than a genuine
config/logic problem, retry that turn a small bounded number of times (e.g.
2 retries) with backoff before giving up. If retries are exhausted, persist
`state.json`'s `status` as `errored` (including enough detail — e.g. the
last error message — to be useful when inspected via `/discussions` or
`transcript.md`), release the lock, and stop, again resumable later via
`--resume` once whatever was wrong is fixed.

Both `paused` and `errored` must be states that `/discussions` (#05) already
displays meaningfully (no special-casing needed there if `state.json`'s
`status` vocabulary was already designed to include them, per #04), and
both must be valid `--resume` targets per #09.

## Acceptance criteria

- [ ] Triggering pi's abort gesture mid-turn during a blocking `/discuss` run cancels only the in-flight turn (the persona's current LLM/tool call), not the entire process ungracefully.
- [ ] After an abort, `state.json`'s `status` is `paused`, and the recorded next-turn position is exactly correct (verified by resuming via `--resume` and confirming no turn is duplicated or skipped).
- [ ] The `.lock` file is released on abort (verified by immediately starting a new run or resume attempt on the same slug without hitting a stale/held-lock error).
- [ ] A simulated transient failure (e.g. a forced API error) on a persona's turn is retried up to the configured bounded count with backoff before giving up.
- [ ] If retries are exhausted, `state.json`'s `status` becomes `errored`, with enough error detail persisted to be inspectable afterward (visible via `transcript.md` and/or `state.json` directly).
- [ ] An `errored` discussion is a valid `--resume` target and continues correctly once the underlying issue is resolved (e.g. re-run against a working model/API).
- [ ] `/discussions` correctly displays both `paused` and `errored` statuses for the relevant discussions.

## Blocked by

#09 - `--resume` support + PID lock file (stale-lock recovery)
