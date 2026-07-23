# Devil's Advocate - Scope `ask_user`/`propose_conclusion` to discussion personas only

Status: Done

Link: [ADR 01, Amendment (tool registration scoping)](../../adr/01-multi-agent-task-discussion-extension.md#amendment-tool-registration-scoping)

`ask_user` and `propose_conclusion` are currently registered via `pi.registerTool()` inside the
extension's shared top-level `export default function(pi)`. Because that same extension file is
discovered by every `DefaultResourceLoader` — not just the per-persona `AgentSession`s spun up by
`/discuss`, but also the root/main interactive pi session the user directly chats with — both
tools leak onto the root agent's tool set. This contradicts their intended purpose: mediating
control flow for discussion personas during `/discuss`, never general-purpose tools for the root
agent.

This slice fixes the leak end-to-end: `ask-user.ts`/`propose-conclusion.ts` stop calling
`pi.registerTool()` entirely and instead export factory functions (`buildAskUserTool()` /
`buildProposeConclusionTool()`) built with `defineTool()`, returning the same tool definitions
(`execute`/`renderCall`/`renderResult` unchanged) as plain objects. `index.ts`'s `loadTurnSessions`
builds these once and passes them into each persona's own `createAgentSession` call via
`customTools`, alongside the existing `tools` allowlist (`ASK_USER_TOOL_NAME`,
`PROPOSE_CONCLUSION_TOOL_NAME`) — the same mechanism already used for each persona's own
configured tools. The one-off force-conclude synthesis session (already created with `tools: []`)
needs no changes.

No other behavior changes: the tools' schemas, execution, and rendering stay exactly as they are
today — only *where* they're registered and *how* they're attached to a session changes.

## Acceptance criteria

- [ ] `pi.registerTool()` is no longer called anywhere for `ask_user` or `propose_conclusion`; the
      extension's shared top-level `export default function(pi)` in `index.ts` no longer calls
      `registerAskUserTool(pi)` / `registerProposeConclusionTool(pi)`.
- [ ] `ask-user.ts` exports `buildAskUserTool()` returning a `defineTool()`-wrapped tool object
      (same behavior/rendering as today); `propose-conclusion.ts` exports
      `buildProposeConclusionTool()` analogously.
- [ ] `index.ts`'s `loadTurnSessions` builds both tool objects once (shared/reused across personas,
      since they're stateless) and passes them to every persona's `createAgentSession` call via
      `customTools`, alongside the existing `tools` allowlist including `ASK_USER_TOOL_NAME` and
      `PROPOSE_CONCLUSION_TOOL_NAME`.
- [ ] `tsc --noEmit` passes for the package.
- [x] Manual verification: `pi --no-extensions -e <path-to-fixed-extensions/index.ts> --no-session
      -p "List the exact names of every tool available to you..."` on a scratch cwd returns only
      `read, bash, edit, write` — no `ask_user`/`propose_conclusion`. Confirmed by contrast: the same
      command against the stale pre-fix copy (`~/.pi/agent/git/.../devils-advocate`, commit
      `4521cd1`) returns `read, bash, edit, write, ask_user, propose_conclusion`.
- [x] Manual verification: running `/discuss` still exercises both tools normally during persona
      turns. Live-verified via `pi --no-extensions -e <fixed extension> --no-session --mode json -p
      "/discuss --panel quick ..."` on a scratch cwd: (1) a persona calling `propose_conclusion`
      correctly concluded the discussion (single-persona panel → vacuous unanimous agreement),
      writing `resolution.md` and `state.json.status: "concluded"`; (2) a persona calling `ask_user`
      correctly had the tool available and invoked it every round as instructed — it errored only
      because a separately-installed `pi-permission-system` package requires interactive approval
      unavailable in headless mode, an orthogonal, pre-existing behavior unrelated to this fix's
      tool-registration-scoping change. No transcript/rendering regressions observed in either run.

## Blocked by

None - can start immediately
