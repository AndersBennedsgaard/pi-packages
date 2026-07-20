# Bash Tool Timeout Enforcement Extension

Labels: ready-for-agent

## Problem Statement

When using pi, some `bash` tool calls hang indefinitely and block the whole
session: an accidental `tail -f`, a long-running dev server started with
`uv run server.py`, a runaway `find /`, or similar. pi's built-in `bash`
tool already accepts an optional per-call `timeout` (in seconds), but the
LLM frequently omits it, so there is no safety net against these hangs by
default. There is currently no way to enforce a default or maximum timeout
across all bash calls without the user manually reminding the model to set
one every time.

## Solution

A pi extension intercepts every `bash` tool call before execution and
enforces a timeout policy:

- If the model didn't specify a `timeout`, one is filled in automatically.
- If the model specified a `timeout` that's unreasonably high, it's clamped
  down to a configured maximum (unless the user has explicitly disabled
  clamping).

The policy (default timeout, maximum timeout) is configurable per-user
(global) and per-project, so different projects (e.g. ones that
legitimately need longer-running commands) can tune it without editing the
extension itself. The extension requires no core changes to pi — it's
implemented entirely through pi's existing extension API (the `tool_call`
event, which allows mutating tool input before execution).

## User Stories

1. As a pi user, I want bash calls without an explicit timeout to
   automatically get a sane default timeout, so that a hung command
   (`tail -f`, an accidentally-foregrounded server, etc.) doesn't block my
   session forever.
2. As a pi user, I want a ceiling on how long any single bash call can run
   even if the model explicitly requests a very long timeout, so that a
   single bad tool call can't tie up my session indefinitely.
3. As a pi user, I want to configure my own default and maximum timeout
   values, so that the enforced values match my workflow (e.g. shorter for
   quick iteration, longer for projects with slow builds).
4. As a pi user working on a specific project with legitimately
   long-running commands (e.g. large test suites, slow installs), I want
   to override the global timeout configuration for that project only, so
   that I don't have to loosen my global defaults for every project.
5. As a pi user, I want project-level timeout overrides to only be honored
   for trusted projects, consistent with how pi treats other
   project-local configuration and resources.
6. As a pi user, I want to be able to disable the maximum-timeout clamp
   entirely (for myself globally, or for one project), so that I can
   explicitly allow unbounded bash calls when I have a specific reason to
   (e.g. intentionally starting a long-lived process I plan to interrupt
   manually).
7. As a pi user, I do not want the ability to disable the default-timeout
   fill-in behavior, so that the extension always provides its core safety
   guarantee — every bash call has *some* effective timeout unless I've
   explicitly opted out of just the maximum-clamp behavior.
8. As a pi user, I want an explicit, wrong, or malformed config value (e.g.
   `timeout` set to `0` or a negative number, in my config file) to fail
   loudly rather than silently produce a broken or surprising timeout
   policy, so that I notice misconfiguration quickly.
9. As a pi user, when the model itself explicitly requests an invalid
   timeout (`0`, negative, non-finite), I want that to surface as a normal
   tool error from the model's mistake, rather than have the extension
   silently paper over it by substituting the default.
10. As a pi user, I don't want to be notified every single time the
    extension fills in a default timeout for an omitted value, so that my
    session isn't flooded with routine notifications for the common case.
11. As a pi user, I do want a notice when the extension actually overrides
    an *explicit* timeout request from the model by clamping it down, so
    that I'm aware my session's behavior diverged from what the model
    asked for.
12. As a pi user, if my config file (global or project) is missing
    entirely, I want the extension to just use built-in fallback defaults
    without complaint, so that the extension works out of the box with
    zero configuration.
13. As a pi user, if my config file exists but is invalid (malformed JSON,
    or a field with the wrong type/range), I want to be warned once and
    have the extension fall back to safe built-in defaults for that file,
    rather than have the extension crash, silently ignore the whole
    config, or silently apply a partially-broken policy.
14. As a pi user with both global and project config files present, I want
    project-specified values to take precedence over global ones on a
    per-key basis, so that a project file that only tunes one of the two
    settings still inherits the other from my global config.
15. As a pi user, I want the units used in my config file to match the
    units the model itself uses when it sets a `timeout` (seconds), so
    that I don't have to do unit conversion in my head when tuning values.
16. As a maintainer of this extension, I want config loading to happen
    once per session (not on every tool call), so that the extension
    doesn't do redundant file I/O on every bash invocation, while still
    picking up config changes on `/reload` like other pi extensions.

## Implementation Decisions

- **Mechanism:** Implemented purely via pi's extension API — no pi core
  changes. Subscribes to the `tool_call` event and narrows to the built-in
  `bash` tool (via `isToolCallEventType`). `event.input` is mutated in
  place to fill in or clamp the `timeout` field before the tool executes.
  No need to override/wrap the `bash` tool itself: pi's built-in bash tool
  already surfaces a clear, correctly-formatted error result to the model
  when a command times out, so the extension does not need custom
  `tool_result` handling for the timeout case.

- **Units:** All configuration values are expressed in **seconds**, to
  exactly match the unit pi's built-in `bash` tool itself uses for its
  `timeout` parameter. This avoids any conversion step or mismatch between
  what the model requests and what the config expresses.

- **Configuration surface:** Pi's own `settings.json` is a closed/typed
  schema with no room for arbitrary extension-owned keys, so this
  extension uses its own dedicated JSON config files instead, following
  the same global/project precedence pattern pi itself uses for its own
  settings:
  - A global config file, read from the pi agent config directory.
  - A project-local config file, read from the project's pi config
    directory, honored **only** when the project is trusted (mirroring
    how pi gates other project-local resources/extensions on trust).

- **Config schema (both files use the same shape):**
  - `defaultTimeoutSeconds` — applied when the model omits `timeout`.
    Must resolve to a positive, finite number. Cannot be disabled/opted
    out of.
  - `maxTimeoutSeconds` — hard cap on an explicitly-requested `timeout`.
    May be a positive finite number, or the JSON literal `null` to
    explicitly disable clamping entirely (no cap, however high the
    model's request).

- **Per-file validation and fallback:** For each file (global, project)
  independently:
  - If the file doesn't exist, its keys are treated as absent (no
    warning).
  - If the file exists but is malformed (invalid JSON) or contains a
    value that doesn't satisfy its field's constraints — including
    `defaultTimeoutSeconds` explicitly set to `null`, a non-number, or a
    non-positive number — the **entire file** is treated as invalid: none
    of its keys are used, a one-time warning is shown to the user, and
    resolution proceeds as if that file didn't exist. `maxTimeoutSeconds`
    explicitly set to `null` is a valid value, not an error.

- **Cross-file and fallback merge order:** Built-in hardcoded fallback
  defaults, then the (valid-or-empty) global file, then the
  (valid-or-empty) project file, merged per-key with later sources
  overriding earlier ones for any key they define:
  `{ ...builtinFallbacks, ...globalFile, ...projectFile }`. A project file
  that only sets one of the two keys still inherits the other from the
  global file (or the built-in fallback).

- **Final sanity pass on the merged result:** After merging, if the
  resolved `defaultTimeoutSeconds` exceeds the resolved
  `maxTimeoutSeconds` (and the max isn't disabled via `null`), the
  effective default is clamped down to the max, with a warning.

- **Runtime behavior per `bash` `tool_call` event:**
  1. `timeout` omitted on the call → set it to the resolved
     `defaultTimeoutSeconds`. No user-facing notification (silent, common
     case).
  2. `timeout` present and positive, and exceeds the resolved
     `maxTimeoutSeconds` (which is not disabled) → clamp it down to
     `maxTimeoutSeconds`. Show a one-line user notification, since this
     overrides explicit model intent.
  3. `timeout` present but invalid per pi's own bash tool rules (`<= 0`,
     non-finite) → leave untouched. This is intentionally left for pi's
     built-in `bash` tool validation to reject with its normal error,
     surfaced back to the model as a normal tool failure.
  4. Resolved `maxTimeoutSeconds` is `null` (disabled) → case 2 never
     triggers, regardless of how high the requested `timeout` is.

- **Config load timing:** Config files are read once per session (at
  session start), not on every tool call, and cached in memory for the
  rest of the session. This matches pi's own stated behavior for trust
  decisions and config (no automatic mid-session reload); a natural
  re-read happens whenever the extension itself is hot-reloaded via
  `/reload`.

## Testing Decisions

- Focus tests on the extension's **config resolution logic** as a deep,
  pure module: given a set of (possibly absent/malformed) global and
  project file contents, assert the final resolved
  `{ defaultTimeoutSeconds, maxTimeoutSeconds }` pair, independent of the
  pi extension runtime. This is the highest-value, most easily isolated
  piece of behavior and covers the bulk of the user stories above
  (absent files, malformed files, per-key merge precedence, `null`
  handling, default-exceeds-max clamping).
- Also test the **per-call mutation logic** in isolation: given a resolved
  policy and a simulated bash `tool_call` input (`timeout` omitted,
  valid, invalid, or over-max), assert the resulting mutated input and
  whether a notification would fire — without needing a real pi runtime
  or real bash execution.
- Do not attempt to test pi's own built-in `bash` tool timeout/kill
  behavior (subprocess timeout enforcement, error message formatting) —
  that's pi core behavior, already relied upon as given, and out of this
  extension's control.
- Prefer tests that assert observable behavior (resolved policy values,
  mutated tool input, whether a notification fired) over internal
  implementation details (e.g. don't assert on private helper call
  counts).

## Out of Scope

- Per-command-pattern timeout overrides (e.g. a longer timeout
  specifically for `npm install`-style commands).
- A special "unlimited" escape-hatch value for `defaultTimeoutSeconds`
  (only `maxTimeoutSeconds` can be disabled).
- Any custom `tool_result`/error-message handling for the timeout case —
  pi's built-in `bash` tool already produces a correct result.
- Enforcing timeouts on any tool other than the built-in `bash` tool
  (e.g. custom/MCP tools without their own `timeout` parameter). A more
  general wrap-any-tool-with-`AbortSignal` approach was discussed as a
  possible future direction but is not part of this PRD.
- A global on/off kill-switch for the entire extension beyond the
  `maxTimeoutSeconds: null` clamp-disable — if a user wants no enforcement
  at all, disabling/removing the extension is the mechanism.
- Live mid-session reload of config on file change (only `/reload`
  triggers a re-read, consistent with pi's own trust/config reload
  semantics).

## Further Notes

- This design was reached via a `grill-me` interview session, cross-checked
  against pi's actual installed implementation (not just its docs):
  `dist/core/tools/bash.js` was read directly to confirm the `timeout`
  field's unit (seconds, not milliseconds) and that pi's own bash tool
  already throws a well-formatted timeout error, and
  `dist/core/settings-manager.d.ts` was read to confirm `settings.json`'s
  `Settings` interface has no room for arbitrary extension keys, hence the
  dedicated-config-file approach.
- No file paths or exact function signatures are prescribed here
  deliberately (per PRD convention) — the implementing agent should follow
  this repository's existing package/extension conventions (see
  `.pi/extensions/devils-advocate` for prior art on this repo's extension
  package layout) when deciding exact file locations.
