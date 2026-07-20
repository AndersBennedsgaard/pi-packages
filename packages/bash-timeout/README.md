# pi-bash-timeout

A [pi](https://github.com/earendil-works/pi) extension that enforces a
configurable default and maximum timeout on every built-in `bash` tool
call, so a hung command (`tail -f`, an accidentally-foregrounded dev
server, a runaway `find /`, etc.) can't block your session indefinitely.

## What it does

On every `bash` tool call:

- If the model omitted `timeout`, one is filled in silently using the
  resolved `defaultTimeoutSeconds`.
- If the model set an explicit `timeout` that exceeds the resolved
  `maxTimeoutSeconds`, it's clamped down to the max, with a one-line
  notification (since this overrides explicit model intent).
- If the model set an explicit `timeout` that's `<= 0` or non-finite, it's
  left untouched — pi's own built-in `bash` tool validation rejects it and
  surfaces the error to the model as normal.
- If `maxTimeoutSeconds` is disabled (`null`), no clamping ever occurs, no
  matter how high the requested timeout is.

This extension does not implement any custom handling for a timed-out
command's result — pi's built-in `bash` tool already produces a correct,
well-formatted timeout error on its own.

## Configuration

Both files (if present) use the same JSON shape, all values in **seconds**
(matching pi's own built-in `bash` tool's `timeout` unit):

```json
{
  "defaultTimeoutSeconds": 120,
  "maxTimeoutSeconds": 600
}
```

- `defaultTimeoutSeconds` — applied when the model omits `timeout`. Must be
  a positive, finite number. Cannot be disabled.
- `maxTimeoutSeconds` — hard cap on an explicit `timeout`. Either a
  positive, finite number, or the JSON literal `null` to disable clamping
  entirely.

Two locations, merged per-key (later overriding earlier: built-in fallback
-> global -> project):

- **Global**: `<pi agent config dir>/bash-timeout.config.json` (applies to
  every project).
- **Project**: `<project>/.pi/bash-timeout.config.json` — only honored for
  **trusted** projects, consistent with how pi gates other project-local
  configuration.

If a config file is missing, its keys are simply treated as absent (no
warning, built-in defaults or the other file's values apply). If a config
file exists but is invalid (malformed JSON, wrong type, out-of-range
number, or `defaultTimeoutSeconds` explicitly `null`), the **entire file**
is ignored with a one-time warning — never partially applied.
`maxTimeoutSeconds: null` is a valid value, not an error.

Config is read once per session (at session start) and cached; it re-reads
naturally on `/reload`.

## Install

Add this package to your pi installation (see pi's
[packages docs](https://github.com/earendil-works/pi) for details on
installing local/workspace packages), or copy `extensions/` into
`~/.pi/agent/extensions/bash-timeout/` (global) or
`.pi/extensions/bash-timeout/` (project-local).

## Development

```sh
bun test tests/
bun run typecheck
```

See `.agents/prd/01-bash-tool-timeout-enforcement.md` for the full design
rationale.
