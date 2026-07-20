/**
 * Filesystem/JSON-parsing layer for the bash-timeout extension's config
 * files: translates "file missing" / "JSON.parse threw" / "parsed
 * successfully" into the pure resolver's `ConfigFileInput` shape (see
 * `policy.ts`). Kept separate from `policy.ts` so the policy-resolution
 * logic itself never touches the filesystem and stays trivially unit
 * testable.
 */

import * as fs from "node:fs";
import {
  absentConfigFile,
  type ConfigFileInput,
  invalidConfigFile,
  parsedConfigFile,
} from "./policy.ts";

/** Both the global (`<agentDir>/bash-timeout.config.json`) and project (`<cwd>/.pi/bash-timeout.config.json`) config files use this same filename. */
export const CONFIG_FILE_NAME = "bash-timeout.config.json";

/**
 * Reads and JSON-parses one config file at `filePath`, never throwing: a
 * missing file becomes `{ status: "absent" }`, a read or JSON.parse failure
 * becomes `{ status: "invalid", reason }`, and success becomes
 * `{ status: "parsed", value }` (schema/range validation happens later, in
 * `resolveTimeoutPolicy`).
 */
export function loadConfigFileInput(filePath: string): ConfigFileInput {
  if (!fs.existsSync(filePath)) {
    return absentConfigFile();
  }

  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf-8");
  } catch (error) {
    return invalidConfigFile(
      `Failed to read ${filePath}: ${(error as Error).message}`,
    );
  }

  try {
    return parsedConfigFile(JSON.parse(raw));
  } catch (error) {
    return invalidConfigFile(
      `Failed to parse ${filePath} as JSON: ${(error as Error).message}`,
    );
  }
}
