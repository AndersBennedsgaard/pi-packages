# Multi-Agent Task Discussion Extension (Devil's Advocate)

**Status:** Accepted

**Date:** 2025-01-15

## Context

We want to give a vague or informal task description to two (or more) LLM "personas" — starting with a constructive engineer and a devil's advocate — and have them autonomously discuss it: surfacing ambiguities, missing requirements, and risks at both a detail and strategic level, without requiring the human to drive every turn.
The personas must still be able to raise clarifying questions back to the human when a doubt can only be resolved by them, rather than guessing.

The target platform is `pi`, a minimal, aggressively extensible terminal coding agent.
Pi deliberately ships without built-in sub-agent or multi-session orchestration features, expecting this kind of workflow to be built as an extension or via its SDK (`@earendil-works/pi-coding-agent`).
Pi already ships example patterns relevant here:

- `examples/extensions/subagent/` — markdown-defined agent personas
  (frontmatter: `name`, `description`, `tools`, `model`, body-as-system-prompt),
  discovered from `~/.pi/agent/agents/*.md` / `.pi/agents/*.md`, executed as
  isolated subprocess `pi` invocations.
- `examples/extensions/question.ts` — a tool that blocks and asks the human
  a structured question via a custom TUI component.
- `examples/extensions/handoff.ts` — generates a new focused prompt/session
  from existing conversation context.

None of these examples solve the actual problem here: a standing, multi-party, resumable *conversation* between personas, with a defined protocol for when to keep talking, when to ask the human, and when to conclude.
That orchestration logic has to be designed and built explicitly; persona definitions alone are not sufficient.

This ADR captures the full set of design decisions reached (via structured interview) for the initial (v1) implementation, and explicitly defers a number of related concerns (headless/background operation, moderator-driven turn-taking, richer UI) to future ADRs/iterations.

## Decision Drivers

- **Autonomy with escape hatches**: personas should converse without human
  input turn-by-turn, but must be able to block and ask the human a genuine
  question rather than silently guessing.
- **Extensibility of personas**: adding a new persona (or a new named panel
  of personas) should require dropping a markdown file / editing a small
  config file, not writing code.
- **Observability during early development**: the author needs to watch the
  full turn-by-turn behavior (including tool calls) live, to tune prompts
  and discover what the orchestrator needs, rather than a polished/collapsed
  UI hiding detail prematurely.
- **Simplicity first, extensibility preserved**: prefer the simplest option
  that satisfies the current need at each decision point, but avoid choices
  that would force a rewrite when headless operation, more personas, or
  alternative turn strategies are added later.
- **Explicitness over implicit inference**: prefer forcing configuration
  (e.g. required `model` per persona) over inferring defaults, since this
  makes prompt tuning and reproducibility easier.
- **Reuse of pi's existing SDK/tool-calling primitives** over inventing new
  cross-process signaling protocols (e.g. sentinel strings in free text).

## Considered Options

For the overall shape of the system:

1. **Pure agent-definition approach** — just markdown persona files, no custom orchestration code, relying on some existing pi mechanism to drive turn-taking.
   Rejected implicitly: no such mechanism exists in pi; agent files alone cannot define a stateful, resumable, multi-party loop.
2. **Standalone bash/shell script** spawning `pi --mode json -p` or `pi --mode rpc` per turn, with no custom Node process.
   Viable but reimplements state/tool plumbing the SDK already provides, and makes "ask the human a question" awkward across process boundaries (would require sentinel-string parsing or file polling from a shell script).
3. **Pi extension using in-process SDK `AgentSession`s**, one per persona,
   with real custom tools (`ask_user`, `propose_conclusion`) mediating
   control flow, orchestrated by a UI-agnostic core module wrapped first by
   an interactive slash-command, later by a headless runner.
4. **Pi extension using subprocess `pi` invocations per turn** (mirroring
   `examples/extensions/subagent`), with control-flow signaled via sentinel
   strings in output text, parsed by the orchestrator.

## Decision

> We will build this as a **pi extension** using **in-process SDK `AgentSession`s** (Option 3), with a UI-agnostic orchestration core and an interactive, blocking/foreground command as the only wrapper for v1.

Specifically:

### Personas

- Markdown files with YAML frontmatter, stored in a dedicated directory
  `.pi/discussion-personas/` (separate from generic subagent-delegation
  agents, since semantics differ).
- Frontmatter fields: `name`, `description`, `model` (**required**, no
  fallback — an agent-config error to omit it), `tools` (optional, defaults
  to read-only: `read, grep, find, ls`; personas may opt into more, e.g.
  `bash`, explicitly).
- The markdown body is the full system prompt and must be **self-contained**, including the persona's own explanation of when/how to use the `ask_user`/`propose_conclusion` tools.
  The orchestrator does **not** auto-inject any tool-usage boilerplate.
- Starter personas: `engineer.md` (constructive, positive toward the task)
  and `devils-advocate.md` (critical but constructive, surfaces holes at
  every level).

### Panels & configuration

- A single project-level config file, `.pi/discussions.config.json`:

  ```json
  {
    "personasDir": ".pi/discussion-personas",
    "defaultPanel": "default",
    "panels": {
      "default": {
        "personas": ["engineer", "devils-advocate"],
        "turnStrategy": "round-robin",
        "maxRounds": 12
      }
    }
  }
  ```

- `turnStrategy` is a config field validated against an enum that currently
  only accepts `"round-robin"`, leaving room to add `"moderator"` later
  without a schema break.
- No user-level (`~/.pi/agent/...`) config layer for v1; project-only.

### Turn-taking

- Strict round-robin over the panel's persona list, in config-defined order.
- Each turn: the current persona's own `AgentSession` receives the running
  transcript as input; its reply and any tool calls are appended to the
  shared transcript.

### Control-flow contract (tools, not sentinel strings)

- `ask_user({ question })` — in foreground/blocking mode, executes synchronously inside the command handler via `ctx.ui.editor(...)`; the answer is returned as the tool result and the same persona's turn continues.
  This is a real tool call, not free text, and not a cross-process signal.
- `propose_conclusion({ summary })` — not unilateral.
  It triggers an **immediate** side-check: every other persona in the panel gets one extra turn with an injected prompt ("`<persona>` proposed concluding with: `<summary>` — agree, or more to discuss?").
  If all personas agree (each calling `propose_conclusion` in turn), the discussion ends immediately (even mid-round); otherwise round-robin resumes where it left off and the proposal lapses.
- A turn with no tool call is treated as an implicit "continue."
- Hitting `maxRounds` without conclusion triggers a **structured** escalation
  to the human — a `question.ts`-style options-list UI (not free text) with
  three choices:
  - **Extend** — grants another fixed block of `maxRounds` rounds.
  - **Force-conclude now** — triggers a one-off synthesis LLM call (the only
    place in the system that does this) to produce `resolution.md`, since
    no persona-agreed summary exists in this path.
  - **Redirect** — free-text guidance is injected as the next round's input;
    the round counter resets.

### Discussion state & identity

- Each discussion lives under `.pi/discussions/<slug>/`:
  - `task.md` — frontmatter `panel`; body is the raw task text.
  - `state.json` — status (`running` / `awaiting_user` / `paused` /
    `errored` / `concluded` / `max_rounds_reached`), current round, whose
    turn is next, any pending question, lock info.
  - `transcript.jsonl` — append-only, structured, full-detail log of every
    turn (including tool calls), independent of how it's rendered.
  - `transcript.md` — human-readable, regenerated from the JSONL after each
    turn.
  - `resolution.md` — written only at conclusion (consensus handshake or
    force-conclude synthesis); not written for other end states.
  - `.lock` — PID-based lock file; a run that can't acquire the lock for a slug fails fast with a clear "already running as PID N" error.
    Stale locks (dead PID) are auto-cleared on next attempt.
- `slug` defaults to an auto-slugified prefix of the task text (with a
  numeric suffix on collision), with an explicit `--slug` override available.
- Resuming a discussion is **never implicit** — it always requires an
  explicit `/discuss --resume <slug>` invocation, even though state is
  persisted continuously (including after aborts and errors) to make
  resuming possible.

### Command surface

- `/discuss [--panel <name>] [--slug <name>] <task text>` — start a new discussion.
  Omitting task text opens an editor pre-filled with a template instead.
  Flags are parsed manually (small, fixed flag set; no CLI-parsing dependency).
- `/discuss --resume <slug>` — continue a previously paused/interrupted/
  errored discussion.
- `/discussions` — lists known discussions (slug, panel, status, first line
  of `task.md`).

### Execution model

- Personas run as **in-process SDK `AgentSession`s**, not subprocess `pi`
  invocations, so `ask_user`/`propose_conclusion` are genuine tool calls
  executing in the same process as the interactive TUI, with direct access
  to `ctx.ui`.
- v1 is **foreground/blocking**: `/discuss` runs the full loop synchronously in the current pi session.
  Live rendering during the run shows full detail per turn — tool calls and final text, uncollapsed — reusing rendering patterns from the `subagent` example's expanded view.
  The underlying data model (`transcript.jsonl`) is kept independent of this rendering choice so a collapsed/expanded toggle can be added later without changing what's stored.
- Standard pi abort (Escape/Ctrl+C) cancels only the in-flight turn (via the
  normal `AbortSignal` mechanism) and persists `status: "paused"`; resuming
  later is a normal `--resume`, no special-cased logic.

### Resilience

- Transient turn failures (API errors, rate limits) get a small bounded
  retry (e.g. 2 attempts with backoff) before the discussion aborts with
  `status: "errored"` and persisted transcript, requiring a manual
  `--resume` to retry.

## Rationale

In-process SDK sessions (Option 3) were chosen over subprocess-per-turn (Option 4) primarily because of the `ask_user` requirement: subprocess `pi` invocations have no TUI to pop a question into, forcing either sentinel- string parsing of subprocess output (fragile, ambiguous with normal conversational text) or a separate file-polling signal path just to ask a question — machinery the SDK renders unnecessary.
Real tool calls (`ask_user`, `propose_conclusion`) give the orchestrator a structured, schema-validated signal for control flow, reusing exactly the tool-calling infrastructure pi already provides, rather than inventing a parallel free-text protocol.

A bare shell script (Option 2) was rejected for the same underlying reason: whatever process model it used, it would still need to either shell out to `pi` per turn (recreating Option 4's problems) or reimplement session/tool management itself, which the SDK already does.

Foreground/blocking execution was chosen over a background/non-blocking mode specifically because the current priority is prompt tuning and discovering what the orchestrator/extension actually needs — this requires maximum visibility into every turn, which a background mode watched via a status line would obscure.
The author already has tmux available for any "I need pi for something else" need, making session-blocking an acceptable v1 tradeoff rather than a hard constraint to design around immediately.

Requiring an explicit `model` per persona (no fallback to the active session's model) was chosen because it makes persona behavior reproducible independent of whatever model the human happens to be chatting with elsewhere, and because tuning a prompt against a single fixed model is easier than tuning against a moving target.

Structured, tool-based control flow (`ask_user`, `propose_conclusion`) was chosen over sentinel strings or full structured-output envelopes because it is both more reliable than regex/text parsing and less constraining than forcing every conversational turn through a rigid schema — personas can converse in free text and only invoke a tool when they actually need to signal something structurally significant.

The `propose_conclusion` handshake resolves immediately (rather than waiting for a natural end-of-round boundary) to avoid wasted turns from personas with nothing left to add, and to generalize cleanly to panels with more than two personas, where "wait for the round to end" and "wait for the next persona in line" are not equivalent to "everyone agrees."

Persisting state after every turn (independent of whether the loop is currently blocking) was chosen so that pauses, errors, and aborts are all naturally representable as one mechanism (persisted `state.json` + `--resume`) rather than requiring separate recovery paths per failure mode.

## Consequences

### Positive

- Adding a new persona is purely additive: drop a new `.md` file into `.pi/discussion-personas/`, reference it from a panel in `discussions.config.json`.
  No code changes.
- `ask_user` and `propose_conclusion` are real, schema-validated tool calls,
  which is more robust than any text-sentinel approach and directly reuses
  pi's existing tool-calling and TUI primitives (`ctx.ui.editor`,
  `question.ts`-style option lists).
- Full-detail live rendering plus a UI-agnostic transcript format
  (`transcript.jsonl`) means future rendering changes (collapsed/expanded
  views) and future execution modes (headless) don't require touching what
  is stored on disk.
- Every terminal state a discussion can reach (`paused`, `errored`,
  `awaiting_user`, `max_rounds_reached`, `concluded`) is resumable via the
  same explicit `--resume` mechanism, giving one consistent recovery model
  instead of several bespoke ones.
- Because personas are in-process `AgentSession`s from day one, a future
  headless wrapper (Option C from the original interview) can reuse the same
  orchestration core — the difference is only which `ask_user`/notification
  callbacks get wired in, not a different execution backend.

### Negative

- `/discuss` blocks the current interactive pi session for the full
  duration of a discussion; running something else concurrently requires a
  separate terminal/tmux pane rather than being possible within the same
  session.
- Every persona `.md` file must independently restate the mechanical
  `ask_user`/`propose_conclusion` usage contract in its own prose (no
  shared boilerplate is injected), which is minor duplication and a risk of
  drift/staleness across persona files as the contract evolves.
- Requiring an explicit `model` per persona is one more piece of required
  configuration when scaffolding a new persona quickly, compared to
  inheriting the active session's model.
- No locking exists yet across an interactive run and any future headless
  daemon touching the same discussion directory beyond the shared PID-lock
  file convention; this is adequate for v1 (interactive-only) but will need
  re-verification once a headless wrapper exists.
- Full-detail, uncollapsed live rendering will be noisy for longer
  discussions or larger panels; no collapse/expand affordance exists yet.

### Neutral / Follow-on Actions

- Headless/background execution (long-running, resumable daemon; pluggable
  notification hook, initially a configurable shell-command hook rather than
  a hardcoded channel) is deferred to a future ADR/iteration.
- Moderator-driven turn-taking (as an alternative `turnStrategy` value) is
  deferred; the config schema already anticipates it.
- Collapsed/expanded live-rendering toggle is deferred; `transcript.jsonl`
  is already structured to support it without a data-model change.
- User+project config merging for panels (mirroring pi's own
  `settings.json` merge semantics) is deferred; only project-level
  `.pi/discussions.config.json` exists for v1.
- Optional per-persona override of tool-usage boilerplate is moot for now
  since no boilerplate is injected at all; would need to be reconsidered
  together if shared boilerplate injection is ever introduced later.

## Alternatives Rejected

- **Pure agent-definition approach (no custom orchestration):** rejected —
  pi has no existing mechanism for stateful, resumable, multi-party
  conversations; markdown persona files alone cannot express turn-taking,
  stop conditions, or human escalation.
- **Standalone bash/shell script driving subprocess `pi` calls:** rejected
  — reimplements session/tool plumbing the SDK already provides "for free,"
  and makes `ask_user` awkward across process boundaries (file polling or
  sentinel-string parsing instead of a real tool call).
- **Subprocess `pi` invocations per turn within a pi extension** (mirroring
  `examples/extensions/subagent`): rejected for the core execution model —
  well suited to one-shot task delegation with isolated context, but poorly
  suited to a long-lived, interruptible, tool-mediated conversation where
  `ask_user` needs to reach a live TUI.
- **Sentinel strings in persona output** for control flow (continue /
  needs-human / conclude): rejected in favor of dedicated tool calls
  (`ask_user`, `propose_conclusion`) — more reliable, schema-validated, and
  reuses existing tool-calling infrastructure instead of ad hoc text
  parsing.
- **Full structured-output envelope per turn** (e.g. forcing every reply
  into `{ message, status }` JSON): rejected — adds friction to natural
  conversational replies for marginal reliability gain over the
  tool-call-based contract.
- **Background/non-blocking discussion execution for v1:** rejected for
  now — prioritizes prompt-tuning visibility over multitasking convenience;
  tmux already covers the "need another session" case in the interim.
- **Model fallback to the active session's model:** rejected in favor of
  requiring an explicit `model` per persona, for reproducibility and easier
  single-model prompt tuning.
- **End-of-round-only conclusion check:** rejected in favor of an immediate
  side-check on `propose_conclusion`, to avoid wasted turns and to
  generalize to panels larger than two personas.
- **Free-text round-limit escalation:** rejected in favor of a structured
  options-list prompt (extend / force-conclude / redirect), for
  unambiguous orchestrator control flow at the one point where the
  consequence of misinterpreting the human's answer is highest.

## Amendment (tool registration scoping)

**Status:** Accepted

**Context:** The v1 implementation registered `ask_user` and `propose_conclusion` via
`pi.registerTool()` inside the extension's shared top-level `export default
function(pi)`. Because the same extension file is discovered by every
`DefaultResourceLoader` — not just the per-persona `AgentSession`s spun up by
`/discuss`, but also the root/main interactive pi session the user directly
chats with — both tools leaked onto the root agent's tool set. This
contradicted this ADR's own framing of `ask_user`/`propose_conclusion` as
tools that exist to mediate *persona* control flow during a discussion, never
as general-purpose tools for the root agent. This was caught live: the root
agent had `ask_user` available and used it mid-conversation, standing in for
the human directly instead of it being scoped to discussion personas.

**Decision:** Registration and allowlisting were being conflated. The fix is
to stop calling `pi.registerTool()` for these two tools anywhere on the
shared `ExtensionAPI`. Instead:

1. `ask-user.ts`/`propose-conclusion.ts` export `buildAskUserTool()` /
   `buildProposeConclusionTool()` factory functions returning
   `defineTool({...})`-wrapped definitions (same `execute`/`renderCall`/
   `renderResult` as before), built once and reused across personas (they're
   stateless).
2. `index.ts`'s `loadTurnSessions` passes these tool objects directly via
   `createAgentSession({ tools: [...persona.tools, ASK_USER_TOOL_NAME,
   PROPOSE_CONCLUSION_TOOL_NAME], customTools: [askUserTool,
   proposeConclusionTool], ... })`, rather than relying on global
   registration plus name-based allowlisting.

This keeps both tools entirely out of `pi.getAllTools()`/`pi.setActiveTools()`
on the root session — a stronger guarantee than merely excluding them from
the root session's *active* tool set while leaving them registered (the
rejected alternative), which would still leave them visible/callable if
something else ever re-activated them.

The one-off force-conclude synthesis session (already created with `tools:
[]`) is unaffected by this change.

**Consequences:** No automated regression test was added — this package has
no test harness yet (only `tsc --noEmit`). Verification is manual: install
the package into a scratch project, confirm `ask_user`/`propose_conclusion`
are absent from the root session's tool list, and confirm they still work
normally inside `/discuss` persona turns. Going forward, any future
discussion-only tool in this package must be added via `customTools`/
session-scoped `tools` on each persona's `createAgentSession` call, never via
`pi.registerTool()` on the shared `ExtensionAPI` — that pattern is now the
load-bearing rule for this package, not just an implementation detail.

## Further Notes

This ADR is the output of a structured design interview (`grill-me` skill) covering 27 sequential decision points, walking from top-level execution model down to error handling and abort semantics.
Proposed file/directory layout for the v1 implementation:

```text
.pi/extensions/devils-advocate/
  index.ts                 # registers /discuss, /discussions commands
  orchestrator.ts           # UI-agnostic core loop (panels, turns, tools, persistence)
  personas.ts               # discovery of persona .md files
  render.ts                 # live transcript rendering during blocking /discuss

.pi/discussion-personas/
  engineer.md
  devils-advocate.md

.pi/discussions.config.json

.pi/discussions/<slug>/
  task.md
  state.json
  transcript.jsonl
  transcript.md
  resolution.md
  .lock
```

Implementation is expected to follow as a separate change once this ADR is reviewed.
