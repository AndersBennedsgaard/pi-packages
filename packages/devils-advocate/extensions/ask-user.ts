/**
 * `ask_user` tool for the devil's-advocate discussion extension.
 *
 * Built via `buildAskUserTool()` and attached to every persona's
 * `AgentSession` explicitly through `createAgentSession({ customTools: [...],
 * tools: [...] })` in `index.ts` — never registered on the shared
 * `ExtensionAPI`, so it never leaks onto the root/main session (see ADR 01
 * and its tool-registration-scoping amendment, and issue #06). Because v1
 * runs foreground/blocking, calling it synchronously blocks the surrounding
 * `/discuss` command: it presents the persona's question to the human via
 * `ctx.ui.editor(...)`, waits for a submitted answer (or an explicit
 * cancellation), and returns that answer as the tool's result. The calling
 * persona's own turn then simply continues with the answer in hand — this
 * is a normal tool call/result exchange, not a "skip to next persona" event.
 *
 * Cancelling (submitting nothing) is handled gracefully: the tool returns a
 * clearly-worded "no answer given" result rather than throwing, so the
 * discussion loop never crashes because the human declined to answer.
 */

import { defineTool } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";

export const ASK_USER_TOOL_NAME = "ask_user";

const NO_ANSWER_TEXT =
  "(No answer given — the human cancelled or submitted an empty response.)";

interface AskUserDetails {
  question: string;
  answer: string | null;
}

const AskUserParams = Type.Object({
  question: Type.String({
    description:
      "The specific question to ask the human. Should be concrete enough to answer directly.",
  }),
});

/**
 * Builds the `ask_user` tool as a standalone, stateless `ToolDefinition`
 * (via `defineTool()`), never registered on the shared `ExtensionAPI` (see
 * ADR 01's tool-registration-scoping amendment). Callers pass the returned
 * object into `createAgentSession({ customTools: [...] })` for each persona
 * `AgentSession` individually, alongside adding `"ask_user"` to that same
 * call's `tools` allowlist for it to be enabled — this keeps the tool
 * entirely out of the root/main session's tool set.
 */
export function buildAskUserTool() {
  return defineTool({
    name: ASK_USER_TOOL_NAME,
    label: "Ask User",
    description:
      "Ask the human a direct, specific question when a genuine ambiguity can only be resolved by them, " +
      "rather than guessing or drifting off-task. Blocks until the human submits an answer (or cancels); " +
      "the answer (or a clear 'no answer given' notice on cancel) is returned as this tool's result, and " +
      "your own turn then continues with that answer available to you.",
    parameters: AskUserParams,
    executionMode: "sequential",

    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      if (!ctx.hasUI) {
        const details: AskUserDetails = {
          question: params.question,
          answer: null,
        };
        return {
          content: [
            {
              type: "text",
              text: "No answer available: no UI is attached in this run mode.",
            },
          ],
          details,
        };
      }

      const raw = await ctx.ui.editor(
        `Question from a discussion persona:\n\n${params.question}`,
        "",
      );
      const answer = (raw ?? "").trim();

      if (!answer) {
        const details: AskUserDetails = {
          question: params.question,
          answer: null,
        };
        return { content: [{ type: "text", text: NO_ANSWER_TEXT }], details };
      }

      const details: AskUserDetails = { question: params.question, answer };
      return { content: [{ type: "text", text: answer }], details };
    },

    renderCall(args, theme) {
      return new Text(
        theme.fg("toolTitle", theme.bold("ask_user ")) +
          theme.fg("muted", args.question ?? ""),
        0,
        0,
      );
    },

    renderResult(result, _options, theme) {
      const details = result.details as AskUserDetails | undefined;
      if (!details || details.answer === null) {
        return new Text(theme.fg("warning", "No answer given"), 0, 0);
      }
      return new Text(
        theme.fg("success", "Answer: ") + theme.fg("accent", details.answer),
        0,
        0,
      );
    },
  });
}
