# Issues Index

Multi-agent task discussion extension for pi ("Devil's Advocate"): given a raw task description, two or more persona agents (starting with a constructive engineer and a devil's advocate) discuss it autonomously, round-robin style, escalating to the human only when a genuine question arises or the discussion needs a human decision.
See [ADR 01](../../adr/01-multi-agent-task-discussion-extension.md) for the full design.

## Issues

| #   | Path                                                  | Title                                                                                       | Type | Blocked by | Status |
| --- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------- | ---- | ---------- | ------ |
| 01  | [#01](./01-extension-scaffold-single-persona-turn.md) | Extension scaffold + single-persona single-turn `/discuss`                                  | AFK  | None       | Done   |
| 02  | [#02](./02-round-robin-multi-persona-loop.md)         | Round-robin multi-persona loop with fixed `maxRounds` cap                                   | AFK  | #01        | Done   |
| 03  | [#03](./03-panel-selection-editor-input.md)           | `--panel` selection + editor-based task input fallback                                      | AFK  | #02        | Done   |
| 04  | [#04](./04-discussion-persistence.md)                 | Discussion persistence: slug, `task.md`, `state.json`, `transcript.jsonl`, `transcript.md`  | AFK  | #03        | Done   |
| 05  | [#05](./05-discussions-list-command.md)               | `/discussions` list command                                                                 | AFK  | #04        | Done   |
| 06  | [#06](./06-ask-user-tool.md)                          | `ask_user` tool: blocking human-question flow mid-turn                                      | AFK  | #04        | Done   |
| 07  | [#07](./07-propose-conclusion-handshake.md)           | `propose_conclusion` handshake + early consensus conclusion + `resolution.md`               | AFK  | #04        | Done   |
| 08  | [#08](./08-round-limit-escalation.md)                 | Round-limit structured escalation (extend / force-conclude / redirect)                      | AFK  | #07        | Done   |
| 09  | [#09](./09-resume-support-pid-lock.md)                | `--resume` support + PID lock file (stale-lock recovery)                                    | AFK  | #08        | Done   |
| 10  | [#10](./10-abort-handling-retry-errored.md)           | Abort handling (Ctrl+C mid-turn → `paused`) + bounded retry/`errored` on transient failures | AFK  | #09        | Done   |
| 11  | [#11](./11-scope-discussion-tools-to-personas.md)     | Scope `ask_user`/`propose_conclusion` to discussion personas only (stop leaking onto root session) | AFK  | None       | Done   |
