# Devil's Advocate - Round-robin multi-persona loop with fixed `maxRounds` cap

Status: Not started

Parent: [ADR 01 - Multi-Agent Task Discussion Extension](../../adr/01-multi-agent-task-discussion-extension.md)

Extend the single-turn skeleton from #01 into an actual multi-persona
conversation. `/discuss <task text>` now loops over **every** persona in the
resolved panel, in the order they're listed in the panel config, round-robin
style: each persona's own `AgentSession` receives the running transcript
(the task plus every prior reply so far) as input, and its reply gets
appended to the shared transcript before moving to the next persona.

The loop runs for a fixed number of rounds equal to the panel's `maxRounds`
(one round = every persona in the panel gets one turn), then stops. There is
no early-conclusion logic yet (`propose_conclusion` comes later), no
structured round-limit escalation yet (also later — for now, hitting
`maxRounds` just ends the run with a plain "reached round limit" message),
and still no persistence to disk (that's the next slice).

Live rendering during the run must show full detail per turn — each
persona's tool calls (if any) and final reply text, uncollapsed — not just a
summary line, since the near-term goal is prompt tuning and observing full
persona behavior. Render each turn clearly attributed to the persona that
produced it (e.g. `[engineer]: ...` / `[devils-advocate]: ...`).

## Acceptance criteria

- [ ] `/discuss <task text>` runs every persona listed in the resolved panel, in config-defined order, repeating for `maxRounds` full rounds.
- [ ] Each persona's turn receives the full running transcript so far (task + all prior replies across all personas) as its input, not just the immediately preceding message.
- [ ] Each persona retains its own distinct `AgentSession`/system prompt across turns (i.e. the engineer persona doesn't inherit the devils-advocate's system prompt or vice versa).
- [ ] Live rendering shows, per turn: which persona is speaking, any tool calls it made (tool name + key args), and its final reply text — not collapsed/summarized.
- [ ] After `maxRounds` full rounds with no other stopping condition, the loop ends cleanly with a clear message (e.g. "reached round limit (N rounds), stopping") rather than looping forever or erroring.
- [ ] No files are written under `.pi/discussions/` yet — persistence is out of scope for this slice.

## Blocked by

#01 - Extension scaffold + single-persona single-turn `/discuss`
