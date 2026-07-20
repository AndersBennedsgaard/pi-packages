# Devil's Advocate - Discussion persistence: slug, `task.md`, `state.json`, `transcript.jsonl`, `transcript.md`

Status: Done

Parent: [ADR 01 - Multi-Agent Task Discussion Extension](../../adr/01-multi-agent-task-discussion-extension.md)

Give every discussion a durable, inspectable home on disk under `.pi/discussions/<slug>/`, built on top of the working round-robin loop and input handling from #02/#03.
This slice is about **write path** persistence for a single run start-to-finish; resuming a previously persisted discussion is explicitly out of scope here (that's #09).

A discussion's `slug` defaults to an auto-slugified prefix of the task text (lowercased, non-alphanumeric collapsed to hyphens), with a numeric suffix (`-2`, `-3`, ...) appended if that slug's directory already exists.
A `--slug <name>` flag allows overriding this explicitly, parsed the same manual way as `--panel`.

At discussion start, write `task.md` (YAML frontmatter with `panel`, body = the raw task text).
As the loop runs, after **every** turn (not just at the end): append the turn to `transcript.jsonl` as a structured record (persona name, tool calls with args, final reply text, timestamp) and regenerate `transcript.md` from the full JSONL as a human-readable rendering.
Also maintain `state.json` throughout, reflecting at minimum: `status` (for this slice, one of `running`, `concluded`, or `max_rounds_reached` — the fuller status vocabulary including `awaiting_user`/`paused`/`errored` arrives with later slices that need them), current round number, and whose turn is next.

The data written to `transcript.jsonl` should be independent of how it's rendered live in the TUI (per ADR: rendering may later gain a collapse/expand toggle without the on-disk format changing), so structure it as a generic list of turn records rather than pre-formatted display strings.

## Acceptance criteria

- [x] Starting a discussion creates `.pi/discussions/<slug>/` where `<slug>` is auto-derived from the task text (lowercase, hyphenated), or the explicit `--slug <name>` value if given.
- [x] Auto-derived slugs that collide with an existing directory get a numeric suffix (`-2`, `-3`, ...) rather than overwriting or erroring.
- [x] `task.md` is written at discussion start with frontmatter `panel: <resolved panel name>` and body equal to the raw task text.
- [x] `transcript.jsonl` gets one structured record appended per completed turn (persona, tool calls, final reply text, timestamp), and this happens incrementally (after each turn), not only at the end of the run.
- [x] `transcript.md` is regenerated from `transcript.jsonl` after each turn and is human-readable (persona-attributed sections in chronological order).
- [x] `state.json` exists from the start of the run, is updated after each turn, and at minimum tracks `status`, current round number, and which persona's turn is next.
- [x] When the run ends via the existing `maxRounds` cap (from #02), `state.json`'s final `status` is `max_rounds_reached`; if a future conclusion mechanism isn't implemented yet, ending "normally" for now (loop simply finishes) is acceptable as `concluded` — document whichever the implementation naturally produces, to be reconciled once #07/#08 land. (This slice's loop only ever ends via the `maxRounds` cap, since `propose_conclusion` doesn't exist yet — `concluded` is unreachable until #07 lands.)
- [x] All persisted JSON/JSONL files are valid, parseable JSON on every write (no partial/corrupt writes even if inspected mid-run).

## Blocked by

## 03 - `--panel` selection + editor-based task input fallback
