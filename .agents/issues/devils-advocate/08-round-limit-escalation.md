# Devil's Advocate - Round-limit structured escalation (extend / force-conclude / redirect)

Status: Not started

Parent: [ADR 01 - Multi-Agent Task Discussion Extension](../../adr/01-multi-agent-task-discussion-extension.md)

Replace the plain "reached round limit, stopping" behavior (from #02) with a
structured escalation to the human whenever `maxRounds` is hit without a
`propose_conclusion` consensus (#07) having already ended the discussion.
Rather than a free-text `ask_user`-style prompt, present an explicit,
unambiguous **options-list** UI (reusing the pattern from pi's
`question.ts` example tool) with exactly three choices:

1. **Extend** — grants another full block of `maxRounds` rounds and resumes
   round-robin from wherever it left off. No re-prompt for a custom number;
   the increment is always the same fixed `maxRounds` value from the panel
   config.
2. **Force-conclude now** — ends the discussion immediately without
   requiring persona agreement. Since there is no persona-produced summary
   available in this path (unlike #07's consensus path), perform a one-off
   synthesis call (this is the *only* place in the system that does this)
   over the existing transcript to produce a "here's where the discussion
   landed" write-up, and write it to `resolution.md`. Mark `state.json`'s
   `status` as `concluded` (this path is a legitimate conclusion, just a
   human-forced one rather than a persona-consensus one).
3. **Redirect** — human types free-text guidance (via editor), which gets
   injected as the next round's input to whichever persona is up next, and
   the round counter resets (i.e. this doesn't count as immediately hitting
   the limit again).

This escalation must trigger exactly once per limit reached — hitting the
limit again after choosing "Extend" re-triggers the same three-option
prompt, not a different flow.

## Acceptance criteria

- [ ] Hitting `maxRounds` without a prior `propose_conclusion` consensus presents a structured, three-option choice UI (not a free-text prompt) to the human.
- [ ] Choosing "Extend" grants exactly one more full block of `maxRounds` rounds and resumes round-robin correctly from the exact turn/persona it left off at.
- [ ] Choosing "Force-conclude now" ends the discussion immediately, performs a one-off synthesis call over the transcript, writes the result to `resolution.md`, and sets `state.json`'s `status` to `concluded`.
- [ ] Choosing "Redirect" opens an editor for free-text guidance, injects the submitted text as the next round's input, resets the round counter, and resumes the discussion normally.
- [ ] If `maxRounds` is hit again after an "Extend" choice, the same three-option escalation is presented again (not skipped, not auto-repeating the previous choice).
- [ ] The escalation prompt, the choice made, and its outcome are all recorded in `transcript.jsonl`/reflected in `transcript.md`.

## Blocked by

#07 - `propose_conclusion` handshake + early consensus conclusion + `resolution.md`
