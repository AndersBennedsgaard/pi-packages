/**
 * `ask_user` tool for the devil's-advocate discussion extension.
 *
 * Every persona's `AgentSession` gets this tool unconditionally (it is
 * always added by `index.ts` on top of whatever `tools` the persona's own
 * frontmatter configures — see ADR 01 and issue #06). Because v1 runs
 * foreground/blocking, calling it synchronously blocks the surrounding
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

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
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
 * Registers the `ask_user` tool on the given `ExtensionAPI`. Called once
 * per extension-load (including once per persona `AgentSession`, since each
 * persona gets its own `DefaultResourceLoader` that re-discovers this same
 * extension file), so every persona session ends up with the tool
 * registered regardless of what that persona's own `tools` frontmatter
 * lists — callers must still add `"ask_user"` to the effective tools array
 * passed to `createAgentSession` for it to be enabled.
 */
export function registerAskUserTool(pi: ExtensionAPI): void {
  pi.registerTool({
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
