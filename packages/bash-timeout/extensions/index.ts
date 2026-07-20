/**
 * Bash Tool Timeout Enforcement extension.
 *
 * Enforces a configurable default and maximum timeout on every built-in
 * `bash` tool call, without requiring the model to remember to set one:
 *
 *   - On `session_start`, reads the global config file unconditionally and
 *     the project config file only when `ctx.isProjectTrusted()`. Each file
 *     is parsed independently (`config-files.ts`) and fed into the pure
 *     policy resolver (`policy.ts`), which merges them with the built-in
 *     fallback (built-in -> global -> project, later overriding earlier).
 *     The resolved policy and any warnings are cached for the rest of the
 *     session -- re-reading naturally happens on `/reload` since that
 *     re-emits `session_start`.
 *   - Subscribes to `tool_call`, narrowed to the built-in `bash` tool via
 *     `isToolCallEventType`, and mutates `event.input` in place through
 *     `applyTimeoutPolicy`: fills in the default silently when `timeout` is
 *     omitted, clamps an explicit over-max `timeout` down with a one-line
 *     notification, and leaves an already-invalid (`<= 0`/non-finite)
 *     `timeout` untouched so pi's own built-in `bash` tool validation
 *     rejects it normally.
 *
 * This extension does not implement any custom `tool_result`/error handling
 * for the timeout case: pi's built-in `bash` tool already produces a
 * correct, well-formatted timeout error result on its own.
 *
 * See `.agents/prd/01-bash-tool-timeout-enforcement.md`.
 */

import * as path from "node:path";
import {
  CONFIG_DIR_NAME,
  type ExtensionAPI,
  getAgentDir,
  isToolCallEventType,
} from "@earendil-works/pi-coding-agent";
import { CONFIG_FILE_NAME, loadConfigFileInput } from "./config-files.ts";
import {
  absentConfigFile,
  applyTimeoutPolicy,
  resolveTimeoutPolicy,
  type TimeoutPolicy,
} from "./policy.ts";

/** Path to the global (per-user) config file, in the pi agent config directory. */
export function getGlobalConfigPath(): string {
  return path.join(getAgentDir(), CONFIG_FILE_NAME);
}

/** Path to the project-local config file, honored only for trusted projects. */
export function getProjectConfigPath(cwd: string): string {
  return path.join(cwd, CONFIG_DIR_NAME, CONFIG_FILE_NAME);
}

export default function (pi: ExtensionAPI) {
  // Cached once per session at `session_start`; re-read naturally on
  // `/reload` (which re-emits `session_start`) rather than on every call.
  let policy: TimeoutPolicy | undefined;

  pi.on("session_start", async (_event, ctx) => {
    const globalInput = loadConfigFileInput(getGlobalConfigPath());
    // Project config is only honored for trusted projects, mirroring how
    // pi gates other project-local resources/extensions on trust.
    const projectInput = ctx.isProjectTrusted()
      ? loadConfigFileInput(getProjectConfigPath(ctx.cwd))
      : absentConfigFile();

    const resolved = resolveTimeoutPolicy(globalInput, projectInput);
    policy = resolved.policy;

    for (const warning of resolved.warnings) {
      ctx.ui.notify(`bash-timeout: ${warning}`, "warning");
    }
  });

  pi.on("tool_call", async (event, ctx) => {
    if (!isToolCallEventType("bash", event)) return;
    // Defensive: `session_start` always runs before any `tool_call` in
    // practice, but never leave a bash call unbounded if it somehow didn't.
    if (!policy) return;

    const result = applyTimeoutPolicy(event.input, policy);
    if (result.notification) {
      ctx.ui.notify(`bash-timeout: ${result.notification}`, "info");
    }
  });
}
