# Devil's Advocate - `/discussions` list command

Status: Not started

Parent: [ADR 01 - Multi-Agent Task Discussion Extension](../../adr/01-multi-agent-task-discussion-extension.md)

Add a `/discussions` command that scans `.pi/discussions/` and lists every
discussion found, so auto-generated slugs (from #04) are never effectively
"lost" — you can always find a past or in-progress discussion without
remembering its exact slug.

For each discussion directory found, read its `state.json` (for `status`)
and `task.md` (for the first line of the task body, as a short label) and
render a compact list: slug, resolved panel name, status, and the task
excerpt. Directories that are missing expected files (e.g. mid-write,
corrupted, or manually tampered with) should be skipped or flagged rather
than crashing the whole listing.

## Acceptance criteria

- [ ] `/discussions` lists every subdirectory of `.pi/discussions/` that contains a valid `task.md` and `state.json`.
- [ ] Each listed row shows: slug (directory name), panel name (from `task.md` frontmatter), status (from `state.json`), and a short excerpt (e.g. first line) of the task text.
- [ ] Running `/discussions` with zero discussions present shows a clear "no discussions found" message rather than an empty/blank output.
- [ ] A discussion directory missing `task.md` or `state.json` (or containing unparseable JSON/frontmatter) is skipped with a visible warning rather than aborting the whole command.
- [ ] The list reflects discussions created via `--slug` overrides and auto-derived slugs (including collision-suffixed ones) identically — no special-casing based on how the slug was produced.

## Blocked by

#04 - Discussion persistence: slug, `task.md`, `state.json`, `transcript.jsonl`, `transcript.md`
