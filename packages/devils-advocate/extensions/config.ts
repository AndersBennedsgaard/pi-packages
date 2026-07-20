/**
 * Panel/config loading for the devil's-advocate discussion extension.
 *
 * The extension ships working defaults bundled inside its own package
 * directory (`discussions.config.json` + `discussion-personas/`, resolved
 * at runtime via `import.meta.url` rather than any assumption about the
 * installing project's cwd), so `/discuss` works immediately post-install
 * with no hand-authored config.
 *
 * Override precedence is whole-file, never merged field-by-field:
 *   1. If `<cwd>/.pi/discussions.config.json` exists, it is used in its
 *      entirety; its `personasDir` (if present) resolves relative to
 *      `<cwd>/.pi/`, defaulting to `<cwd>/.pi/discussion-personas/`.
 *   2. Otherwise, the package's own bundled `discussions.config.json` is
 *      used; its `personasDir` (if present) resolves relative to the
 *      package's own directory, defaulting to the bundled
 *      `discussion-personas/`.
 * A project either fully owns its customization (its own config *and* its
 * own personas) or gets the complete bundled default — never a mix.
 *
 * Validates that:
 *   - `defaultPanel` is set and matches a key in `panels`.
 *   - every panel has a non-empty `personas` list, a `turnStrategy` of
 *     `"round-robin"` (the only strategy implemented so far — `"moderator"`
 *     is a recognized schema value reserved for a future slice, so it fails
 *     with a "not implemented yet" message rather than an "invalid value"
 *     message), and a positive integer `maxRounds`.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG_DIR_NAME } from "@earendil-works/pi-coding-agent";

export const DEFAULT_PERSONAS_DIR_NAME = "discussion-personas";
export const CONFIG_FILE_NAME = "discussions.config.json";

/** Absolute path to this package's own root directory (parent of `extensions/`), resolved at runtime rather than assumed relative to any cwd. */
export function getPackageDir(): string {
  return path.dirname(path.dirname(fileURLToPath(import.meta.url)));
}

/**
 * Schema-level enum. Only `"round-robin"` is implemented; `"moderator"` is
 * accepted by the schema (so adding it later is not a schema break) but
 * rejected at validation time until it's implemented.
 */
export type TurnStrategy = "round-robin" | "moderator";
const SCHEMA_TURN_STRATEGIES: readonly TurnStrategy[] = [
  "round-robin",
  "moderator",
];
const IMPLEMENTED_TURN_STRATEGIES: readonly TurnStrategy[] = ["round-robin"];

export interface PanelConfig {
  personas: string[];
  turnStrategy: TurnStrategy;
  maxRounds: number;
}

export interface DiscussionsConfig {
  /** Absolute, already-resolved persona directory — never a raw/relative string a caller still needs to join against cwd. */
  personasDirAbs: string;
  defaultPanel: string;
  panels: Record<string, PanelConfig>;
}

export class DiscussionsConfigError extends Error {}

function fail(message: string): never {
  throw new DiscussionsConfigError(message);
}

/** Path a project may place its own whole-file override config at. */
export function getProjectConfigPath(cwd: string): string {
  return path.join(cwd, CONFIG_DIR_NAME, CONFIG_FILE_NAME);
}

/** Path to this package's own bundled default config. */
export function getPackageConfigPath(): string {
  return path.join(getPackageDir(), CONFIG_FILE_NAME);
}

/**
 * Loads the effective discussions config for `cwd`, applying whole-file
 * (never merged) override precedence: a project-level
 * `<cwd>/.pi/discussions.config.json`, if present, is used in its entirety
 * (with `personasDir` resolved relative to `<cwd>/.pi/`); otherwise the
 * package's own bundled `discussions.config.json` is used (with
 * `personasDir` resolved relative to the package's own directory).
 */
export function loadDiscussionsConfig(cwd: string): DiscussionsConfig {
  const projectConfigPath = getProjectConfigPath(cwd);
  if (fs.existsSync(projectConfigPath)) {
    return loadConfigFile(projectConfigPath, path.join(cwd, CONFIG_DIR_NAME));
  }

  const packageConfigPath = getPackageConfigPath();
  return loadConfigFile(packageConfigPath, getPackageDir());
}

function loadConfigFile(
  configPath: string,
  personasBaseDir: string,
): DiscussionsConfig {
  if (!fs.existsSync(configPath)) {
    fail(
      `Discussions config not found at ${configPath}. Create it with a "defaultPanel" and a "panels" map (see discussions.config.json in the docs/ADR), or reinstall the package so its bundled default is present.`,
    );
  }

  let raw: string;
  try {
    raw = fs.readFileSync(configPath, "utf-8");
  } catch (error) {
    fail(`Failed to read ${configPath}: ${(error as Error).message}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    fail(`Failed to parse ${configPath} as JSON: ${(error as Error).message}`);
  }

  return validateDiscussionsConfig(parsed, configPath, personasBaseDir);
}

export function validateDiscussionsConfig(
  parsed: unknown,
  sourceLabel: string,
  personasBaseDir: string,
): DiscussionsConfig {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    fail(`${sourceLabel}: expected a JSON object at the top level.`);
  }
  const obj = parsed as Record<string, unknown>;

  const personasDirRaw = obj.personasDir;
  if (personasDirRaw !== undefined && typeof personasDirRaw !== "string") {
    fail(`${sourceLabel}: "personasDir" must be a string if provided.`);
  }

  const defaultPanel = obj.defaultPanel;
  if (typeof defaultPanel !== "string" || defaultPanel.length === 0) {
    fail(
      `${sourceLabel}: "defaultPanel" is required and must be a non-empty string.`,
    );
  }

  const panelsRaw = obj.panels;
  if (
    typeof panelsRaw !== "object" ||
    panelsRaw === null ||
    Array.isArray(panelsRaw)
  ) {
    fail(
      `${sourceLabel}: "panels" is required and must be an object map of panel name -> panel config.`,
    );
  }

  const panelEntries = Object.entries(panelsRaw as Record<string, unknown>);
  if (panelEntries.length === 0) {
    fail(`${sourceLabel}: "panels" must contain at least one panel.`);
  }

  const panels: Record<string, PanelConfig> = {};
  for (const [name, value] of panelEntries) {
    panels[name] = validatePanelConfig(value, `${sourceLabel}: panels.${name}`);
  }

  if (!panels[defaultPanel]) {
    fail(
      `${sourceLabel}: "defaultPanel" (${JSON.stringify(defaultPanel)}) does not match any entry in "panels" (available: ${Object.keys(panels).join(", ") || "none"}).`,
    );
  }

  return {
    personasDirAbs: path.join(
      personasBaseDir,
      (personasDirRaw as string | undefined) ?? DEFAULT_PERSONAS_DIR_NAME,
    ),
    defaultPanel,
    panels,
  };
}

function validatePanelConfig(value: unknown, label: string): PanelConfig {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(`${label}: expected a panel object.`);
  }
  const obj = value as Record<string, unknown>;

  const personas = obj.personas;
  if (
    !Array.isArray(personas) ||
    personas.length === 0 ||
    !personas.every((p) => typeof p === "string" && p.length > 0)
  ) {
    fail(
      `${label}: "personas" must be a non-empty array of persona name strings.`,
    );
  }

  const turnStrategy = obj.turnStrategy;
  if (
    typeof turnStrategy !== "string" ||
    !SCHEMA_TURN_STRATEGIES.includes(turnStrategy as TurnStrategy)
  ) {
    fail(
      `${label}: "turnStrategy" must be one of ${SCHEMA_TURN_STRATEGIES.join(", ")}, got ${JSON.stringify(turnStrategy)}.`,
    );
  }
  if (!IMPLEMENTED_TURN_STRATEGIES.includes(turnStrategy as TurnStrategy)) {
    fail(
      `${label}: turnStrategy "${turnStrategy}" is not implemented yet; only ${IMPLEMENTED_TURN_STRATEGIES.join(", ")} currently works.`,
    );
  }

  const maxRounds = obj.maxRounds;
  if (
    typeof maxRounds !== "number" ||
    !Number.isInteger(maxRounds) ||
    maxRounds < 1
  ) {
    fail(`${label}: "maxRounds" must be a positive integer.`);
  }

  return {
    personas: personas as string[],
    turnStrategy: turnStrategy as TurnStrategy,
    maxRounds,
  };
}
