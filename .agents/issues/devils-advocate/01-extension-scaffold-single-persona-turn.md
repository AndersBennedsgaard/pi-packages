# Devil's Advocate - Extension scaffold + single-persona single-turn `/discuss`

Status: Not started

Parent: [ADR 01 - Multi-Agent Task Discussion Extension](../../adr/01-multi-agent-task-discussion-extension.md)

Stand up the pi extension skeleton and the thinnest possible end-to-end path:
a `/discuss <task text>` command that discovers persona and panel
configuration, spins up a single persona's `AgentSession`, sends it the task,
and renders its reply live in the TUI. No looping over multiple personas, no
persistence to disk, and no `ask_user`/`propose_conclusion` tools yet — those
come in later slices. This slice exists purely to prove the wiring (command
registration → persona discovery → config loading → SDK session → live
render) works end-to-end before layering behavior on top.

Persona files live in a dedicated directory (`.pi/discussion-personas/`),
distinct from any generic subagent-delegation agents, with required
frontmatter fields `name`, `description`, `model` (required — no fallback to
the active session's model; missing `model` is a config error that must
surface clearly, not silently fall back), and optional `tools` (default to
read-only: `read, grep, find, ls`). The persona body is the full system
prompt, self-contained (no injected boilerplate from the orchestrator).

Panel/config loading reads `.pi/discussions.config.json` with at least
`defaultPanel` and a `panels` map (`{ personas: [...], turnStrategy,
maxRounds }`), validated so that an unrecognized `turnStrategy` value other
than `"round-robin"` is rejected with a clear error (the enum should already
allow room for a future `"moderator"` value without a schema break, but only
`"round-robin"` needs to actually work now).

For this slice, only the *first* persona listed in the resolved panel is
actually invoked (looping over all of them is the next slice). Ship two
starter persona files (`engineer.md`, `devils-advocate.md`) and a default
panel referencing both, even though only the first is used here.

## Acceptance criteria

- [ ] `.pi/discussion-personas/engineer.md` and `.pi/discussion-personas/devils-advocate.md` exist with valid frontmatter (`name`, `description`, `model`, optional `tools`) and self-contained system-prompt bodies.
- [ ] `.pi/discussions.config.json` exists with a `defaultPanel` and a `panels` map containing at least one panel referencing both starter personas, a `turnStrategy` of `"round-robin"`, and a `maxRounds` value.
- [ ] Config loading rejects a `turnStrategy` value other than `"round-robin"` with a clear error message, without crashing the extension.
- [ ] Config loading rejects a persona missing the required `model` field with a clear error message (does not silently fall back to any default model).
- [ ] Running `/discuss <task text>` in an interactive pi session: resolves the default panel, loads its first persona, creates an in-process `AgentSession` for that persona (not a subprocess `pi` invocation), sends the task text, and streams/renders the persona's reply live in the TUI.
- [ ] The persona's configured `tools` (default read-only: `read, grep, find, ls`) are actually available to it and usable during the turn.
- [ ] No files are written under `.pi/discussions/` yet — this slice has no persistence.

## Blocked by

None - can start immediately
