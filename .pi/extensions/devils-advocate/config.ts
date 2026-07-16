/**
 * Panel/config loading for the devil's-advocate discussion extension.
 *
 * Reads `.pi/discussions.config.json`, validating that:
 *   - `defaultPanel` is set and matches a key in `panels`.
 *   - every panel has a non-empty `personas` list, a `turnStrategy` of
 *     `"round-robin"` (the only strategy implemented so far — `"moderator"`
 *     is a recognized schema value reserved for a future slice, so it fails
 *     with a "not implemented yet" message rather than an "invalid value"
 *     message), and a positive integer `maxRounds`.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { CONFIG_DIR_NAME } from "@earendil-works/pi-coding-agent";

export const DEFAULT_PERSONAS_DIR = `${CONFIG_DIR_NAME}/discussion-personas`;
export const CONFIG_FILE_NAME = "discussions.config.json";

/**
 * Schema-level enum. Only `"round-robin"` is implemented; `"moderator"` is
 * accepted by the schema (so adding it later is not a schema break) but
 * rejected at validation time until it's implemented.
 */
export type TurnStrategy = "round-robin" | "moderator";
const SCHEMA_TURN_STRATEGIES: readonly TurnStrategy[] = ["round-robin", "moderator"];
const IMPLEMENTED_TURN_STRATEGIES: readonly TurnStrategy[] = ["round-robin"];

export interface PanelConfig {
	personas: string[];
	turnStrategy: TurnStrategy;
	maxRounds: number;
}

export interface DiscussionsConfig {
	personasDir: string;
	defaultPanel: string;
	panels: Record<string, PanelConfig>;
}

export class DiscussionsConfigError extends Error {}

function fail(message: string): never {
	throw new DiscussionsConfigError(message);
}

export function getConfigPath(cwd: string): string {
	return path.join(cwd, CONFIG_DIR_NAME, CONFIG_FILE_NAME);
}

export function loadDiscussionsConfig(cwd: string): DiscussionsConfig {
	const configPath = getConfigPath(cwd);

	if (!fs.existsSync(configPath)) {
		fail(
			`Discussions config not found at ${configPath}. Create it with a "defaultPanel" and a "panels" map (see .pi/discussions.config.json in the docs/ADR).`,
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

	return validateDiscussionsConfig(parsed, configPath);
}

export function validateDiscussionsConfig(parsed: unknown, sourceLabel: string): DiscussionsConfig {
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
		fail(`${sourceLabel}: "defaultPanel" is required and must be a non-empty string.`);
	}

	const panelsRaw = obj.panels;
	if (typeof panelsRaw !== "object" || panelsRaw === null || Array.isArray(panelsRaw)) {
		fail(`${sourceLabel}: "panels" is required and must be an object map of panel name -> panel config.`);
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
		personasDir: (personasDirRaw as string | undefined) ?? DEFAULT_PERSONAS_DIR,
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
		fail(`${label}: "personas" must be a non-empty array of persona name strings.`);
	}

	const turnStrategy = obj.turnStrategy;
	if (typeof turnStrategy !== "string" || !SCHEMA_TURN_STRATEGIES.includes(turnStrategy as TurnStrategy)) {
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
	if (typeof maxRounds !== "number" || !Number.isInteger(maxRounds) || maxRounds < 1) {
		fail(`${label}: "maxRounds" must be a positive integer.`);
	}

	return {
		personas: personas as string[],
		turnStrategy: turnStrategy as TurnStrategy,
		maxRounds,
	};
}
