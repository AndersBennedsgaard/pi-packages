# Devil's Advocate - `--panel` selection + editor-based task input fallback

Status: Not started

Parent: [ADR 01 - Multi-Agent Task Discussion Extension](../../adr/01-multi-agent-task-discussion-extension.md)

Add the remaining input-side command surface on top of the working
round-robin loop from #02: the ability to pick a non-default panel, and a
fallback to an editor-based task entry when no inline task text is given.

`/discuss` gains a `--panel <name>` flag (manually parsed from the raw
command-argument string — no CLI-parsing library — alongside plain task
text). If `--panel` is omitted, the config's `defaultPanel` is used, as
already implemented in #01. An unrecognized panel name is a clear user-facing
error, not a crash. To exercise this meaningfully, add at least one
additional panel to `.pi/discussions.config.json` referencing the same two
starter personas (or a subset) under a different name.

`/discuss` invoked with **no task text at all** (whether or not `--panel` is
given) opens an editor pre-filled with a template (e.g. a `# Task` heading
and a blank body for the user to fill in) via the same editor primitive used
elsewhere in pi extensions (`ctx.ui.editor(...)`). Submitting the editor
starts the discussion with the entered text as the task, exactly as if it
had been typed inline; cancelling the editor aborts starting a new
discussion without error noise.

## Acceptance criteria

- [ ] `/discuss --panel <name> <task text>` resolves and uses the named panel instead of `defaultPanel`.
- [ ] `/discuss <task text>` (no `--panel`) still resolves `defaultPanel`, unchanged from #01/#02 behavior.
- [ ] `/discuss --panel <unknown-name> <task text>` fails with a clear error message listing available panel names, without crashing the extension or partially starting a discussion.
- [ ] `.pi/discussions.config.json` has at least two panels defined so `--panel` selection is meaningfully testable.
- [ ] `/discuss` with no task text (with or without `--panel`) opens an editor pre-filled with a task template; submitting starts the discussion with the entered text; cancelling exits cleanly with no discussion started.
- [ ] Flag parsing correctly separates `--panel <name>` from the remaining task text regardless of flag position (e.g. `--panel x do the thing` and `do the thing --panel x` — pick and document one supported ordering convention if full positional flexibility isn't warranted, but at minimum `--panel <name>` followed by task text must work).

## Blocked by

#02 - Round-robin multi-persona loop with fixed `maxRounds` cap
