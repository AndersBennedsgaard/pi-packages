# Devil's Advocate - `propose_conclusion` handshake + early consensus conclusion + `resolution.md`

Status: Not started

Parent: [ADR 01 - Multi-Agent Task Discussion Extension](../../adr/01-multi-agent-task-discussion-extension.md)

Give personas a way to end a discussion early, by consensus, once they
believe it's reached a satisfying resolution — rather than always running
to the fixed `maxRounds` cap from #02. Add a `propose_conclusion({ summary
})` tool, available to every persona alongside `ask_user` (#06).

`propose_conclusion` is **not unilateral**. When any persona calls it, the
orchestrator immediately (not at the next natural round boundary) gives
every *other* persona in the panel one extra turn with an injected prompt
along the lines of: "`<persona>` proposed concluding with: `<summary>` — do
you agree, or is there more to discuss?" If every other persona also calls
`propose_conclusion` in response (i.e. unanimous agreement), the discussion
ends right there, even mid-round. If any of them instead continues the
discussion normally (doesn't call `propose_conclusion`), the proposal lapses
with no side effects, and round-robin resumes exactly where it left off
(the persona whose turn was interrupted for the side-check does **not**
lose or repeat their original turn incorrectly — get the round/turn
bookkeeping right here).

On successful consensus conclusion, write `resolution.md` in the discussion
directory containing the agreed summary text (verbatim from the winning
`propose_conclusion` call — no extra synthesis LLM call in this slice; that
only happens in the force-conclude path added in #08). Update `state.json`'s
`status` to `concluded`.

Update both starter persona files with self-contained guidance on when to
call `propose_conclusion` (same self-contained-persona-prompt principle as
`ask_user` in #06 — no orchestrator-injected boilerplate).

## Acceptance criteria

- [ ] Every persona's `AgentSession` has the `propose_conclusion` tool available, in addition to `ask_user`.
- [ ] Calling `propose_conclusion({ summary })` immediately triggers an extra turn for every *other* persona in the panel (not deferred to the end of the current round), with an injected prompt referencing the proposer and their summary.
- [ ] If all other personas also call `propose_conclusion` during their side-check turn, the discussion ends immediately (even mid-round), and no further turns occur.
- [ ] If any other persona does not call `propose_conclusion` during their side-check turn, the proposal lapses with no effect on `state.json`/`transcript.jsonl`, and round-robin resumes from the correct next turn (no duplicated, skipped, or reordered turns as a result of the side-check).
- [ ] On successful conclusion, `resolution.md` is written containing the agreed summary text, and `state.json`'s `status` becomes `concluded`.
- [ ] This behaves correctly for panels with more than two personas (not just a two-persona special case) — every other persona must agree, not just "the next one in line."
- [ ] `engineer.md` and `devils-advocate.md` are updated with self-contained guidance on when to call `propose_conclusion`.
- [ ] The proposal, each side-check response, and the final conclusion (or lapse) are all visible in the live rendering and recorded in `transcript.jsonl`/`transcript.md`.

## Blocked by

#04 - Discussion persistence: slug, `task.md`, `state.json`, `transcript.jsonl`, `transcript.md`
