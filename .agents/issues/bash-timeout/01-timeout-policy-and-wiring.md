# Bash Tool Timeout Enforcement - Timeout policy resolution & extension runtime wiring

Status: Done

Link: `.agents/prd/01-bash-tool-timeout-enforcement.md`

Implement the extension end-to-end: a pure policy-resolution module plus the pi extension wiring that uses it to enforce timeouts on every `bash` tool call.

**Policy resolution (deep, pure module):** given already-parsed (or absent/invalid-marked) global and project config inputs, resolve the effective policy: `{ defaultTimeoutSeconds, maxTimeoutSeconds }`, where `maxTimeoutSeconds` may be explicitly `null` (disabled — no clamp ever).
Apply the rules from the PRD:

- Missing file → its keys treated as absent, no warning.
- File present but malformed/invalid (bad JSON, wrong type, out-of-range number, or `defaultTimeoutSeconds` explicitly `null`) → the entire file's keys are discarded (whole-file fallback), with a warning surfaced to the caller. `maxTimeoutSeconds: null` is valid, not an error.
- Merge order per key, later overriding earlier: built-in hardcoded fallback defaults → global file → project file.
- Final sanity pass: if resolved `defaultTimeoutSeconds` > resolved `maxTimeoutSeconds` (and max isn't disabled), clamp the default down to the max, with a warning.
- All units are seconds (matching pi's own built-in `bash` tool's `timeout` unit).

This module takes no dependency on the pi extension runtime or the filesystem — it operates on already-parsed inputs, so it can be fully unit tested in isolation.

**Extension runtime wiring:** a pi extension that:

- On `session_start`, reads the global config file (from the pi agent config directory) and, only if `ctx.isProjectTrusted()`, the project config file (from the project's pi config directory).
  Parses each independently, handling missing/malformed files as above, and feeds the results into the policy-resolution module.
  Caches the resolved policy (and any warnings) for the rest of the session; re-reads naturally on `/reload`.
- Surfaces warnings (invalid config file, default clamped down to max) once via the extension's UI notification mechanism.
- Subscribes to `tool_call`, narrowed to the built-in `bash` tool.
  For each call:
  1. `timeout` omitted → set it to the resolved `defaultTimeoutSeconds`.
     No notification (silent, common case).
  2. `timeout` present, positive, and exceeds the resolved `maxTimeoutSeconds` (not disabled) → clamp it down to `maxTimeoutSeconds`.
     Show a one-line notification, since this overrides explicit model intent.
  3. `timeout` present but `<= 0` or non-finite → leave untouched; let pi's built-in `bash` tool's own validation reject it and surface the error to the model as normal.
  4. Resolved `maxTimeoutSeconds` is `null` → case 2 never triggers, no matter how high the requested timeout is.
- Does not implement any custom `tool_result`/error handling for the timeout case — pi's built-in `bash` tool already produces a correct, well-formatted timeout error result on its own.

## Acceptance criteria

- [x] Policy-resolution module exists as a standalone unit, callable without a pi runtime, and is unit tested covering: both files absent, one/both files malformed (whole-file fallback + warning), per-key merge across global/project, `maxTimeoutSeconds: null` (valid, disables clamping), `defaultTimeoutSeconds: null` (invalid, triggers whole-file fallback), and default-exceeds-max sanity clamping
- [x] Extension reads global config unconditionally and project config only when `ctx.isProjectTrusted()` is true
- [x] Extension caches the resolved policy once per session (read at `session_start`, not on every tool call) and naturally re-reads on `/reload`
- [x] A `bash` `tool_call` with `timeout` omitted gets `defaultTimeoutSeconds` filled in silently (no notification)
- [x] A `bash` `tool_call` with an explicit `timeout` exceeding `maxTimeoutSeconds` gets clamped down, with a one-line user notification
- [x] A `bash` `tool_call` with an explicit `timeout` of `0` or negative is left untouched (not replaced with the default), verified to surface pi's own validation error
- [x] When `maxTimeoutSeconds` resolves to `null`, no clamping occurs regardless of the requested timeout value
- [x] An invalid config file (global or project) produces a one-time warning and that file's keys are fully ignored (not partially applied)
- [x] Manual/integration verification: running pi with the extension loaded, a bash command with no timeout that would otherwise hang (e.g. `tail -f /dev/null`) is killed after the default timeout and reported back as a normal tool error

## Blocked by

None - can start immediately
