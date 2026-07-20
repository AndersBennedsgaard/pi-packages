/**
 * Persona discovery for the devil's-advocate discussion extension.
 *
 * Personas are markdown files with YAML frontmatter, living in a dedicated
 * `.pi/discussion-personas/` directory (separate from generic
 * subagent-delegation agents). Required frontmatter: `name`, `description`,
 * `model` (required — no fallback to the active session's model). Optional
 * `tools` (comma-separated), defaulting to read-only.
 *
 * The markdown body is the full, self-contained system prompt: no
 * boilerplate is injected by the orchestrator.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";

export const DEFAULT_PERSONA_TOOLS = ["read", "grep", "find", "ls"] as const;

export interface PersonaConfig {
  name: string;
  description: string;
  model: string;
  tools: string[];
  systemPrompt: string;
  filePath: string;
}

export class PersonaConfigError extends Error {}

export function loadPersona(
  personasDirAbs: string,
  name: string,
): PersonaConfig {
  const filePath = path.join(personasDirAbs, `${name}.md`);

  if (!fs.existsSync(filePath)) {
    throw new PersonaConfigError(
      `Persona "${name}" not found: expected a file at ${filePath}.`,
    );
  }

  let content: string;
  try {
    content = fs.readFileSync(filePath, "utf-8");
  } catch (error) {
    throw new PersonaConfigError(
      `Failed to read persona file ${filePath}: ${(error as Error).message}`,
    );
  }

  const { frontmatter, body } =
    parseFrontmatter<Record<string, string>>(content);

  if (!frontmatter.name || typeof frontmatter.name !== "string") {
    throw new PersonaConfigError(
      `Persona file ${filePath} is missing required frontmatter field "name".`,
    );
  }
  if (!frontmatter.description || typeof frontmatter.description !== "string") {
    throw new PersonaConfigError(
      `Persona file ${filePath} is missing required frontmatter field "description".`,
    );
  }
  if (!frontmatter.model || typeof frontmatter.model !== "string") {
    throw new PersonaConfigError(
      `Persona file ${filePath} is missing the required frontmatter field "model". There is no fallback to the active session's model — set an explicit model for this persona.`,
    );
  }

  const tools = frontmatter.tools
    ?.split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  const systemPrompt = body.trim();
  if (!systemPrompt) {
    throw new PersonaConfigError(
      `Persona file ${filePath} has an empty system-prompt body.`,
    );
  }

  return {
    name: frontmatter.name,
    description: frontmatter.description,
    model: frontmatter.model,
    tools: tools && tools.length > 0 ? tools : [...DEFAULT_PERSONA_TOOLS],
    systemPrompt,
    filePath,
  };
}
