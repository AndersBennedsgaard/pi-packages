/**
 * `propose_conclusion` tool for the devil's-advocate discussion extension.
 *
 * Built via `buildProposeConclusionTool()` and attached to every persona's
 * `AgentSession` explicitly through `createAgentSession({ customTools: [...],
 * tools: [...] })` in `index.ts` — never registered on the shared
 * `ExtensionAPI`, so it never leaks onto the root/main session (see ADR 01
 * and its tool-registration-scoping amendment). Calling it is *not*
 * unilateral: the tool call itself only records the proposer's intent (via
 * the normal `tool_execution_start` event already captured per-turn in
 * `index.ts`'s `toolCalls` tracking — no separate shared-state plumbing is
 * needed here). The actual handshake — giving every *other* persona one
 * immediate extra turn to agree or continue, and concluding the discussion
 * only on unanimous agreement — is orchestrated by `index.ts` after the
 * proposing persona's turn completes. See ADR 01 and issue #07.
 */

import { defineTool } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";

export const PROPOSE_CONCLUSION_TOOL_NAME = "propose_conclusion";

const ProposeConclusionParams = Type.Object({
  summary: Type.String({
    description:
      "The final, agreed-upon summary of the discussion's outcome, written as if it were the closing " +
      "statement. Recorded verbatim in resolution.md if every other persona in the panel also agrees to " +
      "conclude during the immediate side-check that follows this call.",
  }),
});

/**
 * Builds the `propose_conclusion` tool as a standalone, stateless
 * `ToolDefinition` (via `defineTool()`), never registered on the shared
 * `ExtensionAPI`. It performs no orchestration itself — it only acknowledges
 * the proposal back to the calling persona so its turn can complete
 * normally. `index.ts` inspects the turn's recorded tool calls afterward to
 * detect whether `propose_conclusion` was called (and with what summary),
 * for both the initial proposal and every side-check response.
 */
export function buildProposeConclusionTool() {
  return defineTool({
    name: PROPOSE_CONCLUSION_TOOL_NAME,
    label: "Propose Conclusion",
    description:
      "Propose ending the discussion because you believe it has reached a satisfying resolution. This is " +
      "not unilateral: every other persona in the panel immediately gets one extra turn to either agree " +
      "(by also calling propose_conclusion) or continue the discussion. The discussion only ends, with " +
      "`summary` recorded verbatim as the final resolution, if every other persona agrees; otherwise the " +
      "proposal quietly lapses and round-robin discussion resumes.",
    parameters: ProposeConclusionParams,
    executionMode: "sequential",

    async execute(_toolCallId, params) {
      return {
        content: [
          {
            type: "text",
            text: "Conclusion proposal recorded. Every other persona in the panel will get one extra turn to agree or continue.",
          },
        ],
        details: { summary: params.summary },
      };
    },

    renderCall(args, theme) {
      return new Text(
        theme.fg("toolTitle", theme.bold("propose_conclusion ")) +
          theme.fg("muted", args.summary ?? ""),
        0,
        0,
      );
    },

    renderResult(_result, _options, theme) {
      return new Text(theme.fg("success", "Conclusion proposed"), 0, 0);
    },
  });
}
