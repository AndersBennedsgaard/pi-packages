/**
 * On-disk persistence for the devil's-advocate discussion extension.
 *
 * Every discussion lives under `.pi/discussions/<slug>/`:
 *   - `task.md`          — YAML frontmatter `panel: <name>`, body = raw task text.
 *   - `state.json`        — status/round/next-turn snapshot, rewritten after every turn.
 *   - `transcript.jsonl`  — append-only, one structured record per completed turn.
 *   - `transcript.md`     — human-readable rendering, regenerated from the JSONL
 *                           after every turn (never the sole source of truth).
 *
 * `transcript.jsonl` is the durable, UI-agnostic record: it stores generic
 * turn data (persona, tool calls with args, final reply text, timestamp)
 * rather than pre-formatted display strings, so live-rendering changes
 * (e.g. a future collapse/expand toggle) never require touching what's on
 * disk (see ADR 01).
 *
 * All JSON/JSONL writes go through a write-to-temp-then-rename helper so a
 * reader never observes a partially-written file, even if the process is
 * interrupted mid-write.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import {
  CONFIG_DIR_NAME,
  parseFrontmatter,
} from "@earendil-works/pi-coding-agent";

export const DISCUSSIONS_DIR_NAME = `${CONFIG_DIR_NAME}/discussions`;

export type DiscussionStatus =
  | "running"
  | "concluded"
  | "max_rounds_reached"
  | "paused"
  | "errored";

export interface ToolCallRecord {
  name: string;
  args: Record<string, unknown>;
  /**
   * Populated only for tool calls whose result is meaningful to show inline
   * in the transcript (currently just `ask_user`'s answer/no-answer text),
   * so ordinary read-only tool output doesn't bloat the persisted record.
   */
  result?: string;
}

export interface TranscriptRecord {
  persona: string;
  round: number;
  toolCalls: ToolCallRecord[];
  text: string;
  timestamp: string;
  /**
   * Distinguishes a normal round-robin turn ("turn", the default when
   * omitted, for backward compatibility with earlier transcripts) from a
   * `propose_conclusion` side-check turn ("sidecheck") or a system-authored
   * record about the handshake's outcome ("system", e.g. the discussion
   * concluding by consensus or a proposal lapsing). Purely informational --
   * round-robin bookkeeping never depends on it.
   */
  kind?: "turn" | "sidecheck" | "system";
}

export interface DiscussionState {
  status: DiscussionStatus;
  panel: string;
  round: number;
  nextPersona: string | null;
  maxRounds: number;
  updatedAt: string;
  /**
   * Set only when `status` is `"errored"`: the last error message from the
   * persona turn whose bounded retries were exhausted, so it's inspectable
   * via `/discussions` or directly in `state.json` without having to dig
   * through `transcript.md`.
   */
  lastError?: string;
}

/**
 * Slugifies task text into a lowercase, hyphenated prefix suitable for a
 * directory name: non-alphanumeric runs collapse to single hyphens, and
 * leading/trailing hyphens are trimmed. Falls back to "discussion" if the
 * task text has no alphanumeric characters at all (e.g. pure punctuation).
 */
export function slugify(text: string, maxLength = 40): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
  return slug || "discussion";
}

/**
 * Resolves the final directory-safe slug for a new discussion: an explicit
 * `requestedSlug` is used as-is (still subject to numeric-suffix collision
 * handling below), otherwise one is auto-derived from the task text. If the
 * resulting directory already exists, a numeric suffix (`-2`, `-3`, ...) is
 * appended until a free directory name is found — never overwriting or
 * erroring on collision.
 */
export function resolveDiscussionSlug(
  discussionsDirAbs: string,
  taskText: string,
  requestedSlug?: string,
): string {
  const base = requestedSlug ? slugify(requestedSlug) : slugify(taskText);
  let candidate = base;
  let suffix = 2;
  while (fs.existsSync(path.join(discussionsDirAbs, candidate))) {
    candidate = `${base}-${suffix}`;
    suffix++;
  }
  return candidate;
}

export function getDiscussionsDirAbs(cwd: string): string {
  return path.join(cwd, DISCUSSIONS_DIR_NAME);
}

export function getDiscussionDirAbs(cwd: string, slug: string): string {
  return path.join(getDiscussionsDirAbs(cwd), slug);
}

/** Writes `content` to `filePath` atomically: write to a sibling temp file, then rename. */
function writeFileAtomic(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.tmp-${process.pid}-${Date.now()}`,
  );
  fs.writeFileSync(tmpPath, content, "utf-8");
  fs.renameSync(tmpPath, filePath);
}

/** Escapes a value for a single-line double-quoted YAML scalar. */
function yamlQuote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * Writes `.pi/discussions/.gitignore` (ignoring everything in the directory) the
 * first time the discussions directory is created, so generated discussion state/transcripts
 * never need to be manually gitignored by the user. Idempotent -- a no-op if the file already
 * exists (e.g. the user customized it, or a prior discussion already created it).
 */
function ensureDiscussionsGitignore(discussionsDirAbs: string): void {
  const gitignorePath = path.join(discussionsDirAbs, ".gitignore");
  if (fs.existsSync(gitignorePath)) return;
  fs.mkdirSync(discussionsDirAbs, { recursive: true });
  writeFileAtomic(gitignorePath, "*\n");
}

export function initDiscussionDir(discussionDirAbs: string): void {
  ensureDiscussionsGitignore(path.dirname(discussionDirAbs));
  fs.mkdirSync(discussionDirAbs, { recursive: true });
}

export function writeTaskFile(
  discussionDirAbs: string,
  panel: string,
  task: string,
): void {
  const content = `---\npanel: ${yamlQuote(panel)}\n---\n\n${task}\n`;
  writeFileAtomic(path.join(discussionDirAbs, "task.md"), content);
}

export function writeState(
  discussionDirAbs: string,
  state: DiscussionState,
): void {
  writeFileAtomic(
    path.join(discussionDirAbs, "state.json"),
    `${JSON.stringify(state, null, 2)}\n`,
  );
}

/**
 * Appends one turn record to `transcript.jsonl`. Each call writes exactly
 * one complete, newline-terminated JSON line via a single synchronous
 * `appendFileSync`, so a reader parsing the file line-by-line never sees a
 * partial record even if the process is interrupted between turns.
 */
export function appendTranscriptRecord(
  discussionDirAbs: string,
  record: TranscriptRecord,
): void {
  fs.appendFileSync(
    path.join(discussionDirAbs, "transcript.jsonl"),
    `${JSON.stringify(record)}\n`,
    "utf-8",
  );
}

export function readTranscriptRecords(
  discussionDirAbs: string,
): TranscriptRecord[] {
  const filePath = path.join(discussionDirAbs, "transcript.jsonl");
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf-8");
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as TranscriptRecord);
}

function formatToolCallLine(call: ToolCallRecord): string {
  const preview = JSON.stringify(call.args ?? {});
  const line = `- \`${call.name}(${preview})\``;
  return call.result !== undefined ? `${line} → ${call.result}` : line;
}

/** Renders the full transcript as human-readable markdown, chronological and persona-attributed. */
export function renderTranscriptMarkdown(records: TranscriptRecord[]): string {
  const sections = records.map((record) => {
    const heading =
      record.kind === "sidecheck"
        ? `## Round ${record.round} — ${record.persona} (conclusion side-check)`
        : record.kind === "system"
          ? `## Round ${record.round} — system`
          : `## Round ${record.round} — ${record.persona}`;
    const lines = [heading, "", `_${record.timestamp}_`, ""];
    if (record.toolCalls.length > 0) {
      lines.push(
        "Tool calls:",
        "",
        ...record.toolCalls.map(formatToolCallLine),
        "",
      );
    }
    lines.push(record.text, "");
    return lines.join("\n");
  });
  return `# Transcript\n\n${sections.join("\n")}`.trimEnd() + "\n";
}

/** Regenerates `transcript.md` in full from `transcript.jsonl`; called after every appended turn. */
export function rewriteTranscriptMarkdown(
  discussionDirAbs: string,
  records: TranscriptRecord[],
): void {
  writeFileAtomic(
    path.join(discussionDirAbs, "transcript.md"),
    renderTranscriptMarkdown(records),
  );
}

/**
 * Writes `resolution.md` on successful consensus conclusion (the
 * `propose_conclusion` handshake). Contents are the winning proposal's
 * summary verbatim -- no synthesis/LLM call happens here (that only
 * happens in the force-conclude escalation path, a later slice).
 */
export function writeResolutionFile(
  discussionDirAbs: string,
  summary: string,
): void {
  writeFileAtomic(
    path.join(discussionDirAbs, "resolution.md"),
    `# Resolution\n\n${summary.trim()}\n`,
  );
}

export const LOCK_FILE_NAME = ".lock";

/**
 * Thrown by `acquireDiscussionLock` when a live process already holds the
 * lock for a discussion slug. Carries the holding PID so callers can
 * surface a clear "already running as PID N" error.
 */
export class DiscussionLockError extends Error {
  constructor(
    message: string,
    public readonly holderPid: number,
  ) {
    super(message);
  }
}

function getLockFilePathAbs(discussionDirAbs: string): string {
  return path.join(discussionDirAbs, LOCK_FILE_NAME);
}

/**
 * Checks whether `pid` refers to a currently-running process. `EPERM` still
 * means the process exists (just owned by someone else), so only `ESRCH`
 * (and similar "no such process") counts as dead.
 */
function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Acquires the PID-based lock file for a discussion directory (used both
 * when starting a new discussion and when resuming one). If a lock file
 * already exists and references a still-live process, throws
 * `DiscussionLockError` naming that PID rather than proceeding. If the lock
 * file references a PID that is no longer running (or is unparsable), it is
 * treated as stale and automatically cleared before proceeding. On success,
 * writes the current process's PID into the lock file (atomically) and
 * returns a `release()` function that removes the lock file, but only if it
 * still contains this process's own PID (so a release call can never steal
 * or clobber a lock legitimately held by some other process).
 */
export function acquireDiscussionLock(discussionDirAbs: string): () => void {
  const lockPathAbs = getLockFilePathAbs(discussionDirAbs);

  if (fs.existsSync(lockPathAbs)) {
    const raw = fs.readFileSync(lockPathAbs, "utf-8").trim();
    const holderPid = Number.parseInt(raw, 10);
    if (
      Number.isFinite(holderPid) &&
      holderPid > 0 &&
      isProcessAlive(holderPid)
    ) {
      throw new DiscussionLockError(
        `Discussion is already running as PID ${holderPid} (${lockPathAbs}). Wait for it to finish before starting or resuming this discussion again.`,
        holderPid,
      );
    }
    // Stale lock (dead PID, or an unparsable/corrupt lock file) -- clear it
    // automatically and proceed.
    fs.rmSync(lockPathAbs, { force: true });
  }

  writeFileAtomic(lockPathAbs, `${process.pid}\n`);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    try {
      const current = fs.readFileSync(lockPathAbs, "utf-8").trim();
      if (current === String(process.pid)) {
        fs.rmSync(lockPathAbs, { force: true });
      }
    } catch {
      // Lock file already gone (or unreadable) -- nothing left to release.
    }
  };
}

/** True iff a discussion directory already exists on disk for this slug. */
export function discussionDirExists(discussionDirAbs: string): boolean {
  return (
    fs.existsSync(discussionDirAbs) &&
    fs.statSync(discussionDirAbs).isDirectory()
  );
}

/** Reads back `state.json`, or `undefined` if it doesn't exist / fails to parse. */
export function readState(
  discussionDirAbs: string,
): DiscussionState | undefined {
  const filePath = path.join(discussionDirAbs, "state.json");
  if (!fs.existsSync(filePath)) return undefined;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf-8")) as DiscussionState;
  } catch {
    return undefined;
  }
}

export interface TaskFileContents {
  panel: string;
  task: string;
}

/** Reads back `task.md` (frontmatter `panel` + body task text), or `undefined` if missing/unparseable. */
export function readTaskFile(
  discussionDirAbs: string,
): TaskFileContents | undefined {
  const filePath = path.join(discussionDirAbs, "task.md");
  if (!fs.existsSync(filePath)) return undefined;
  try {
    const { frontmatter, body } = parseFrontmatter<Record<string, unknown>>(
      fs.readFileSync(filePath, "utf-8"),
    );
    if (typeof frontmatter.panel !== "string" || frontmatter.panel.length === 0)
      return undefined;
    return { panel: frontmatter.panel, task: body.trim() };
  } catch {
    return undefined;
  }
}

export interface DiscussionListEntry {
  slug: string;
  panel: string;
  status: string;
  excerpt: string;
}

export interface DiscussionListWarning {
  slug: string;
  reason: string;
}

export interface DiscussionListResult {
  discussions: DiscussionListEntry[];
  warnings: DiscussionListWarning[];
}

/** First non-blank line of a discussion's task body, used as a short list excerpt. */
function firstNonBlankLine(text: string): string {
  return (
    text
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ""
  );
}

/**
 * Scans `.pi/discussions/` for every subdirectory and reads back its
 * `task.md` (frontmatter `panel` + first line of body as an excerpt) and
 * `state.json` (`status`). Directories missing either file, or containing
 * unparseable frontmatter/JSON, are reported as `warnings` (with the slug
 * and a reason) instead of failing the whole scan — one bad discussion
 * directory never hides the rest. Results are sorted alphabetically by
 * slug for stable, deterministic output.
 */
export function listDiscussions(cwd: string): DiscussionListResult {
  const discussionsDirAbs = getDiscussionsDirAbs(cwd);
  if (!fs.existsSync(discussionsDirAbs)) {
    return { discussions: [], warnings: [] };
  }

  const entries = fs
    .readdirSync(discussionsDirAbs, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const discussions: DiscussionListEntry[] = [];
  const warnings: DiscussionListWarning[] = [];

  for (const slug of entries) {
    const dirAbs = path.join(discussionsDirAbs, slug);
    const taskPath = path.join(dirAbs, "task.md");
    const statePath = path.join(dirAbs, "state.json");

    if (!fs.existsSync(taskPath)) {
      warnings.push({ slug, reason: "missing task.md" });
      continue;
    }
    if (!fs.existsSync(statePath)) {
      warnings.push({ slug, reason: "missing state.json" });
      continue;
    }

    let panel: string;
    let excerpt: string;
    try {
      const { frontmatter, body } = parseFrontmatter<Record<string, unknown>>(
        fs.readFileSync(taskPath, "utf-8"),
      );
      if (
        typeof frontmatter.panel !== "string" ||
        frontmatter.panel.length === 0
      ) {
        warnings.push({
          slug,
          reason: 'task.md is missing a valid "panel" frontmatter field',
        });
        continue;
      }
      panel = frontmatter.panel;
      excerpt = firstNonBlankLine(body);
    } catch (error) {
      warnings.push({
        slug,
        reason: `failed to parse task.md: ${(error as Error).message}`,
      });
      continue;
    }

    let status: string;
    try {
      const parsed = JSON.parse(fs.readFileSync(statePath, "utf-8"));
      if (
        !parsed ||
        typeof parsed.status !== "string" ||
        parsed.status.length === 0
      ) {
        warnings.push({
          slug,
          reason: 'state.json is missing a valid "status" field',
        });
        continue;
      }
      status = parsed.status;
    } catch (error) {
      warnings.push({
        slug,
        reason: `failed to parse state.json: ${(error as Error).message}`,
      });
      continue;
    }

    discussions.push({ slug, panel, status, excerpt });
  }

  return { discussions, warnings };
}
