# Devil's Advocate - `ask_user` tool: blocking human-question flow mid-turn

Status: Not started

Parent: [ADR 01 - Multi-Agent Task Discussion Extension](../../adr/01-multi-agent-task-discussion-extension.md)

Give personas a real, schema-validated way to escalate a genuine ambiguity to
the human mid-discussion, rather than guessing or drifting off-task. Add an
`ask_user({ question })` tool, available to every persona's `AgentSession`
(alongside its already-configured `tools` from persona frontmatter).

Because v1 runs foreground/blocking (per ADR), `ask_user` executes
synchronously inside the `/discuss` command handler: when a persona calls
it, present the question to the human via `ctx.ui.editor(...)` (same
primitive used for the editor-based task input in #03), block until an
answer is submitted, and return that answer as the tool's result to the
calling persona — which then continues its own turn (this is not a "skip to
next persona" event; the same persona that asked keeps its turn, now with
the answer available to it).

Update both starter persona files (`engineer.md`, `devils-advocate.md`) to
explicitly document, in their own system-prompt bodies, when and how to use
`ask_user` (per ADR: no orchestrator-injected boilerplate — each persona
file must be self-contained). At minimum, the devils-advocate persona should
be instructed to prefer asking the human over guessing when a doubt can only
be resolved by them.

The question/answer exchange should also be visible in the live transcript
rendering (not silently absorbed into the tool-call machinery) and recorded
in `transcript.jsonl`/`transcript.md` from #04, so a later reader of the
transcript can see what was asked and answered without re-running the
discussion.

## Acceptance criteria

- [ ] Every persona's `AgentSession` has the `ask_user` tool available regardless of its configured `tools` list (it's always added, not opt-in per persona).
- [ ] Calling `ask_user({ question })` blocks the `/discuss` command's execution, presents the question via `ctx.ui.editor(...)`, and does not proceed until the human submits (or explicitly cancels) an answer.
- [ ] The submitted answer is returned as the tool's result to the calling persona, and that same persona's turn continues (it is not treated as ending the turn or advancing to the next persona).
- [ ] Cancelling the `ask_user` editor prompt (rather than submitting an answer) is handled gracefully — defined and documented behavior (e.g. an empty/"no answer given" result returned to the persona) rather than crashing the discussion.
- [ ] `engineer.md` and `devils-advocate.md` are updated with explicit, self-contained guidance on when to call `ask_user`, without relying on any shared/injected boilerplate from the orchestrator.
- [ ] The question and its answer both appear in the live TUI rendering during the turn in which they occur.
- [ ] The question and its answer are both recorded in `transcript.jsonl` and reflected in the regenerated `transcript.md`.

## Blocked by

#04 - Discussion persistence: slug, `task.md`, `state.json`, `transcript.jsonl`, `transcript.md`
