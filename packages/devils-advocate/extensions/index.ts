/**
 * Devil's Advocate discussion extension — round-robin multi-persona slice,
 * with panel selection, an editor-based task-input fallback, and durable
 * on-disk persistence.
 *
 * Registers `/discuss [--panel <name>] [--slug <name>] <task text>` which:
 *   - manually parses `--panel <name>` and `--slug <name>` out of the raw
 *     argument string (no CLI-parsing library); each flag may appear either
 *     before or after the task text, wherever it appears the flag+value are
 *     stripped and the remaining text becomes the task
 *   - resolves the named panel, or the config's `defaultPanel` if `--panel`
 *     is omitted, from `.pi/discussions.config.json`; an unrecognized panel
 *     name is a clear user-facing error (listing available panel names),
 *     not a crash, and is surfaced before any persona/session is created
 *   - if no task text is present at all (with or without `--panel`), opens
 *     an editor pre-filled with a task template (`ctx.ui.editor(...)`);
 *     submitting starts the discussion with the entered text, cancelling
 *     (empty result) aborts cleanly without starting a discussion
 *   - loads every persona in that panel from `.pi/discussion-personas/`
 *   - spins up one in-process `AgentSession` per persona (each keeping its
 *     own distinct system prompt/history across turns)
 *   - resolves a durable slug (either `--slug <name>` or an auto-slugified
 *     prefix of the task text, with a numeric suffix on collision) and
 *     writes `.pi/discussions/<slug>/task.md` + an initial `state.json`
 *     once every persona/session is confirmed resolvable
 *   - runs `maxRounds` full round-robin rounds, one turn per persona per
 *     round, in config-defined order
 *   - on each turn, sends the persona its own session a prompt containing
 *     the full running transcript so far (task + every prior reply across
 *     all personas), not just the immediately preceding message
 *   - after every completed turn: appends a structured record to
 *     `transcript.jsonl`, regenerates `transcript.md` from the full JSONL,
 *     and rewrites `state.json` (status/round/next-turn)
 *   - renders each turn live and in full detail (tool calls + reply text,
 *     uncollapsed), clearly attributed to the persona that produced it
 *   - stops cleanly once `maxRounds` rounds have elapsed with a plain
 *     "reached round limit" message, leaving `state.json`'s final `status`
 *     as `max_rounds_reached`
 *
 * Every persona also unconditionally gets the `ask_user` tool (see
 * `ask-user.ts`): calling it blocks the running `/discuss` command, prompts
 * the human via `ctx.ui.editor(...)`, and returns their answer as the
 * tool's result so the same persona's turn continues with the answer in
 * hand. The question and (once answered) the answer both show up in the
 * live per-turn widget and get persisted in `transcript.jsonl`/`transcript.md`.
 *
 * Every persona also unconditionally gets the `propose_conclusion` tool
 * (see `propose-conclusion.ts`): calling it is not unilateral. As soon as a
 * turn containing that call finishes, every *other* persona in the panel
 * immediately gets one extra "side-check" turn with an injected prompt
 * naming the proposer and their summary, asking them to agree (by also
 * calling `propose_conclusion`) or continue the discussion normally. If
 * every other persona agrees, the discussion ends right there (even
 * mid-round): `resolution.md` is written with the proposer's summary
 * verbatim, and `state.json`'s `status` becomes `concluded`. If any of them
 * doesn't agree, the proposal lapses and round-robin resumes exactly where
 * it left off — the side-check turns are still recorded in
 * `transcript.jsonl`/`transcript.md` and shown live, but the round/turn
 * bookkeeping in `state.json` is untouched by a lapsed proposal.
 *
 * Once `maxRounds` rounds elapse without a `propose_conclusion` consensus
 * having already ended the discussion, round-robin doesn't just stop: it
 * presents a structured, three-option escalation to the human (via
 * `ctx.ui.select`, the built-in equivalent of pi's `question.ts` example
 * tool's options-list UI — not a free-text prompt):
 *   - **Extend** grants exactly one more full block of `maxRounds` rounds
 *     (the same fixed panel config value every time) and resumes
 *     round-robin exactly where it left off. Hitting the new cap re-presents
 *     the same three-option escalation, not a different flow.
 *   - **Force-conclude now** ends the discussion immediately. Since there is
 *     no persona-produced summary available in this path (unlike the
 *     `propose_conclusion` consensus path), this performs a one-off
 *     synthesis call — the only place in the system that does this — over
 *     the full transcript so far, writes the result to `resolution.md`, and
 *     marks `state.json`'s `status` as `concluded` (a legitimate, if
 *     human-forced, conclusion).
 *   - **Redirect** opens an editor for free-text human guidance, injects it
 *     into the next round's prompt for whichever persona is up next, and
 *     resets the round counter so the fresh guidance gets a full new block
 *     of rounds rather than immediately re-hitting the limit.
 * The escalation prompt, the choice made, and its outcome are all recorded
 * as `system`-kind records in `transcript.jsonl`/`transcript.md`.
 *
 * `/discuss --resume <slug>` continues a previously started discussion:
 * `task.md`, `state.json`, and `transcript.jsonl` are loaded for the given
 * slug, personas are re-loaded fresh from `.pi/discussion-personas/` (same
 * discovery as a new discussion), the in-memory transcript is rebuilt from
 * `transcript.jsonl`, and the round-robin loop continues from exactly the
 * round/turn recorded in `state.json` -- including resuming straight into a
 * pending round-limit escalation if that's where the discussion was
 * interrupted. Resuming an already-`concluded` discussion, or `--resume`ing
 * a slug that doesn't exist on disk, is a clear error rather than silently
 * restarting or creating a new discussion.
 *
 * Starting or resuming a discussion acquires a PID-based lock file
 * (`.pi/discussions/<slug>/.lock`, see `persistence.ts`'s
 * `acquireDiscussionLock`): a lock already held by a live process fails
 * fast naming that PID, a lock referencing a dead PID is automatically
 * cleared, and the lock is released on every exit path (normal completion,
 * round-limit stop, or a setup error) via a single `finally` block.
 *
 * Involuntary interruptions during a turn are handled through the same `--resume` mechanism
 * rather than bespoke recovery paths. Pi's standard abort gesture (Escape/`app.interrupt`)
 * cancels only the in-flight persona turn via the normal `AbortSignal` mechanism (see
 * `attachTurnAbortListener`, `runPersonaTurn`) and persists `state.json`'s `status` as `paused`
 * at exactly the interrupted turn -- nothing rewrites `round`/`nextPersona` until a turn actually
 * completes, so resuming continues from that same turn rather than skipping or duplicating it.
 * Transient failures (API errors, rate limits) already get a small bounded retry with backoff
 * transparently inside `AgentSession.prompt()` itself; if those retries are exhausted, the turn's
 * final `stopReason: "error"` is classified into `state.json`'s `status: "errored"` (with the
 * last error message persisted for inspection) instead of crashing the process. Both `paused` and
 * `errored` are ordinary `--resume` targets and display via `/discussions` like any other status.
 *
 * See `.agents/adr/01-multi-agent-task-discussion-extension.md`.
 */

import {
  createAgentSession,
  DefaultResourceLoader,
  type ExtensionAPI,
  type ExtensionCommandContext,
  getAgentDir,
  getMarkdownTheme,
  type ModelRegistry,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import type { Api, Model } from "@earendil-works/pi-ai";
import { Container, Markdown, Spacer, Text } from "@earendil-works/pi-tui";
import { ASK_USER_TOOL_NAME, buildAskUserTool } from "./ask-user.ts";
import {
  DiscussionsConfigError,
  loadDiscussionsConfig,
  type PanelConfig,
} from "./config.ts";
import {
  loadPersona,
  type PersonaConfig,
  PersonaConfigError,
} from "./personas.ts";
import {
  buildProposeConclusionTool,
  PROPOSE_CONCLUSION_TOOL_NAME,
} from "./propose-conclusion.ts";
import {
  acquireDiscussionLock,
  appendTranscriptRecord,
  DiscussionLockError,
  discussionDirExists,
  type DiscussionListEntry,
  type DiscussionListWarning,
  getDiscussionDirAbs,
  getDiscussionsDirAbs,
  initDiscussionDir,
  listDiscussions,
  readState,
  readTaskFile,
  readTranscriptRecords,
  resolveDiscussionSlug,
  rewriteTranscriptMarkdown,
  writeResolutionFile,
  writeState,
  writeTaskFile,
  type TranscriptRecord,
} from "./persistence.ts";

const TASK_TEMPLATE =
  "# Task\n\nDescribe the task or idea you want the panel to discuss here.\n";
const WIDGET_KEY = "devils-advocate";
const TURN_ENTRY_TYPE = "devils-advocate-turn";
const END_ENTRY_TYPE = "devils-advocate-end";
const LIST_ENTRY_TYPE = "devils-advocate-discussions-list";
const CONCLUSION_ENTRY_TYPE = "devils-advocate-conclusion";
const LAPSE_ENTRY_TYPE = "devils-advocate-proposal-lapsed";
const ESCALATION_ENTRY_TYPE = "devils-advocate-round-limit-escalation";
const FORCE_CONCLUDE_ENTRY_TYPE = "devils-advocate-force-conclude";

/**
 * System prompt for the one-off force-conclude synthesis call: a plain,
 * non-participating synthesizer role, never a discussion participant.
 */
const SYNTHESIS_SYSTEM_PROMPT =
  "You are an impartial synthesizer, not a participant in the discussion below. Your only job is to read the " +
  "full transcript and produce a clear, well-organized closing write-up of where the discussion landed: the " +
  "key points raised by each persona, any remaining disagreements, and a recommended path forward given " +
  "everything discussed. Do not introduce new arguments or take a side that wasn't already present in the " +
  "transcript \u2014 write the final resolution, not a new contribution to the debate.";

interface ToolCallSummary {
  name: string;
  args: Record<string, unknown>;
  toolCallId?: string;
  /** Populated (currently only for `ask_user`) once its `tool_execution_end` event fires. */
  result?: string;
}

interface DiscussTurnEntryData {
  panel: string;
  round: number;
  maxRounds: number;
  persona: string;
  task: string;
  toolCalls: ToolCallSummary[];
  text: string;
  /** True for a `propose_conclusion` side-check turn, so it renders distinctly from a normal turn. */
  sidecheck?: boolean;
}

interface DiscussEndEntryData {
  panel: string;
  maxRounds: number;
  message: string;
}

interface DiscussConclusionEntryData {
  panel: string;
  proposer: string;
  summary: string;
}

interface DiscussLapseEntryData {
  panel: string;
  proposer: string;
  summary: string;
  dissenter: string;
}

interface DiscussEscalationEntryData {
  panel: string;
  maxRounds: number;
  choice: "extend" | "force-conclude" | "redirect";
  /** Human-readable outcome detail: new cap for "extend", the guidance text for "redirect". */
  detail: string;
}

interface DiscussForceConcludeEntryData {
  panel: string;
  summary: string;
}

interface DiscussionsListEntryData {
  discussions: DiscussionListEntry[];
  warnings: DiscussionListWarning[];
}

interface TranscriptTurn {
  persona: string;
  round: number;
  text: string;
}

/**
 * Parses the raw `/discuss` argument string into optional `--panel <name>`,
 * `--slug <name>`, and `--resume <slug>` flags and the remaining task text.
 * Each flag may appear either before or after the task text (e.g. `--panel
 * x do the thing` or `do the thing --panel x`); wherever a flag appears, it
 * and its value are removed and everything else is joined back together
 * (with whitespace normalized) to form the task text. Only these three
 * fixed flags are supported — there is no general CLI-parsing library
 * involved.
 */
function parseDiscussArgs(raw: string): {
  panel?: string;
  slug?: string;
  resume?: string;
  task: string;
} {
  let text = raw.trim();
  let panel: string | undefined;
  let slug: string | undefined;
  let resume: string | undefined;

  for (const [key, flag] of [
    ["panel", /(^|\s)--panel\s+(\S+)/],
    ["slug", /(^|\s)--slug\s+(\S+)/],
    ["resume", /(^|\s)--resume\s+(\S+)/],
  ] as const) {
    const match = text.match(flag);
    if (!match) continue;
    const value = match[2];
    const before = text.slice(0, match.index);
    const after = text.slice((match.index ?? 0) + match[0].length);
    text = `${before} ${after}`.replace(/\s+/g, " ").trim();
    if (key === "panel") panel = value;
    else if (key === "slug") slug = value;
    else resume = value;
  }

  return { panel, slug, resume, task: text };
}

function resolvePanel(
  config: ReturnType<typeof loadDiscussionsConfig>,
  requestedPanel: string | undefined,
): { name: string; panel: PanelConfig } {
  const name = requestedPanel ?? config.defaultPanel;
  const panel = config.panels[name];
  if (!panel) {
    throw new DiscussionsConfigError(
      `Unknown panel "${name}". Available panels: ${Object.keys(config.panels).join(", ") || "none"}.`,
    );
  }
  return { name, panel };
}

function getFinalAssistantText(session: { messages: any[] }): string {
  const messages = session.messages;
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role === "assistant") {
      const text = (msg.content ?? [])
        .filter((part: any) => part.type === "text")
        .map((part: any) => part.text)
        .join("\n")
        .trim();
      if (text) return text;
    }
  }
  return "(no reply)";
}

/** Finds the last assistant message (including an aborted or errored one), so callers can inspect its `stopReason`/`errorMessage` rather than just its text. */
function getLastAssistantMessage(session: {
  messages: any[];
}): any | undefined {
  const messages = session.messages;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "assistant") return messages[i];
  }
  return undefined;
}

/**
 * Thrown out of `runPersonaTurn` when the in-flight turn was cancelled via pi's standard abort
 * gesture (Escape/`app.interrupt`, see `attachTurnAbortListener`). Caught at the top of
 * `runDiscussCommand`/`runResumeDiscussCommand`, which persists `state.json`'s `status` as
 * `"paused"` and returns control to the editor cleanly -- no stack trace, no special-cased
 * interrupt handler beyond the normal `AbortSignal` plumbing.
 */
class DiscussionPausedError extends Error {
  constructor() {
    super("Discussion paused: the in-flight turn was aborted.");
    this.name = "DiscussionPausedError";
  }
}

/**
 * Thrown out of `runPersonaTurn` when a persona's turn ends with `stopReason: "error"` -- i.e.
 * `AgentSession`'s own bounded retry-with-backoff (see its `RetrySettings`, exponential backoff,
 * a handful of attempts by default) already ran transparently inside `session.prompt()` and was
 * exhausted. Caught at the top of `runDiscussCommand`/`runResumeDiscussCommand`, which persists
 * `state.json`'s `status` as `"errored"` (with the last error message) and stops.
 */
class DiscussionErroredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DiscussionErroredError";
  }
}

/**
 * Wires pi's standard abort gesture (Escape / the `app.interrupt` keybinding) to an `AbortSignal`
 * for the duration of a single persona turn, via `ctx.ui.custom()` -- the same general-purpose,
 * signal-based mechanism used elsewhere in pi for cancellable operations (e.g. `BorderedLoader`),
 * not a special-cased interrupt handler. The listener component renders nothing (the existing
 * live per-turn widget, set via `ctx.ui.setWidget`, is untouched) and only reacts to the interrupt
 * keybinding. Scoped to one turn at a time (opened right before `session.prompt()`, closed right
 * after) rather than the whole run, so it doesn't fight other dialogs opened during the same
 * turn (e.g. `ask_user`'s own editor) or between turns (round-limit escalation's `ctx.ui.select`).
 * Only available in interactive TUI mode (`ctx.mode === "tui"`) -- headless modes have no
 * keyboard to gesture from, so a turn there simply runs to completion or fails per the normal
 * retry/error path.
 */
function attachTurnAbortListener(
  ctx: ExtensionCommandContext,
): { signal: AbortSignal; close: () => void } | undefined {
  if (ctx.mode !== "tui" || !ctx.hasUI) return undefined;

  const controller = new AbortController();
  let resolveClose: (() => void) | undefined;

  void ctx.ui
    .custom<void>((_tui, _theme, keybindings, done) => {
      resolveClose = () => done(undefined);
      return {
        render: () => [],
        invalidate: () => {},
        handleInput: (data: string) => {
          if (keybindings.matches(data, "app.interrupt")) {
            controller.abort();
            done(undefined);
          }
        },
      };
    })
    .catch(() => {
      // Never expected to reject, but never let a dangling rejection surface as
      // an unhandled-rejection warning either.
    });

  return { signal: controller.signal, close: () => resolveClose?.() };
}

/**
 * Builds the prompt sent to a persona for its next turn: the raw task text
 * for the very first turn of the whole discussion, or the task plus the
 * full running transcript (every prior reply from every persona, in order)
 * for every subsequent turn. Each persona's own `AgentSession` only holds
 * its own history, so the full cross-persona transcript has to be resent
 * explicitly on every turn rather than relying on session memory.
 */
function buildTurnPrompt(task: string, turns: TranscriptTurn[]): string {
  if (turns.length === 0) return task;
  const lines = turns.map(
    (turn) => `[${turn.persona}] (round ${turn.round}): ${turn.text}`,
  );
  return [
    "# Task",
    "",
    task,
    "",
    "# Discussion so far",
    "",
    ...lines,
    "",
    "Continue the discussion with your next contribution.",
  ].join("\n");
}

/**
 * Builds the prompt for the very first turn after a "Redirect" round-limit
 * escalation choice: the normal running-transcript prompt (see
 * `buildTurnPrompt`) plus the human's free-text guidance, injected as an
 * explicit extra section so the recipient persona can't miss it.
 */
function buildRedirectPrompt(
  task: string,
  turns: TranscriptTurn[],
  guidance: string,
): string {
  return [
    buildTurnPrompt(task, turns),
    "",
    "# Redirect from the human",
    "",
    guidance,
    "",
    "Incorporate this guidance in your next contribution.",
  ].join("\n");
}

/**
 * Builds the prompt for the one-off force-conclude synthesis call: the task
 * plus the full transcript so far, framed explicitly as a closing synthesis
 * request rather than another round of discussion.
 */
function buildForceConcludeSynthesisPrompt(
  task: string,
  turns: TranscriptTurn[],
): string {
  const lines = turns.map(
    (turn) => `[${turn.persona}] (round ${turn.round}): ${turn.text}`,
  );
  return [
    "# Task",
    "",
    task,
    "",
    "# Full discussion transcript",
    "",
    ...lines,
    "",
    "The discussion has reached its round limit without the personas reaching an explicit consensus " +
      "conclusion. A human has decided to force-conclude the discussion now. Write the closing synthesis " +
      "described in your system prompt.",
  ].join("\n");
}

function formatToolCallPreview(
  name: string,
  args: Record<string, unknown>,
): string {
  const preview = JSON.stringify(args ?? {});
  return preview.length > 80
    ? `${name}(${preview.slice(0, 80)}...)`
    : `${name}(${preview})`;
}

/** Extracts a plain-text result summary from a tool result's `content` array, if any. */
function extractResultText(result: unknown): string | undefined {
  const content = (result as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) return undefined;
  const text = content
    .filter(
      (part): part is { type: string; text: string } =>
        part?.type === "text" && typeof part.text === "string",
    )
    .map((part) => part.text)
    .join("\n")
    .trim();
  return text || undefined;
}

type TurnSession = {
  persona: PersonaConfig;
  session: Awaited<ReturnType<typeof createAgentSession>>["session"];
  /** Resolved model, kept around so the force-conclude escalation path can run its one-off synthesis call without re-resolving. */
  model: Model<Api>;
};

interface ResolvedPersonaModel {
  model: Model<Api> | undefined;
  error: string | undefined;
}

/**
 * Resolves a persona's `model` frontmatter field (a plain "provider/model-id"
 * reference, e.g. `github-copilot/claude-sonnet-5`) against `ctx.modelRegistry`.
 *
 * This intentionally does *not* reuse `resolveCliModel` from
 * `@earendil-works/pi-coding-agent`: that helper takes a `ModelRuntime`
 * (the SDK-internal, async model/auth facade), while extensions only ever
 * get the synchronous, extension-facing `ModelRegistry` via `ctx.modelRegistry`
 * — a different, smaller class (`getAll()`/`getAvailable()`/`find()` instead of
 * `getModels()`/`getModel()`). Passing one where the other is expected
 * type-checks as an error (see tsconfig.json in this directory) rather than
 * failing at runtime.
 *
 * Resolution is intentionally strict (no fuzzy/partial-name matching): persona
 * configs are explicit, version-controlled files, so failing loudly on a typo
 * beats silently picking the "closest" model.
 */
function resolvePersonaModel(
  modelReference: string,
  modelRegistry: ModelRegistry,
): ResolvedPersonaModel {
  const trimmed = modelReference.trim();
  if (!trimmed) {
    return { model: undefined, error: "No model specified." };
  }

  const availableModels = modelRegistry.getAll();
  if (availableModels.length === 0) {
    return {
      model: undefined,
      error:
        "No models available. Check your installation or add models to models.json.",
    };
  }

  // Preferred, unambiguous form: "provider/model-id".
  const slashIndex = trimmed.indexOf("/");
  if (slashIndex !== -1) {
    const provider = trimmed.slice(0, slashIndex);
    const modelId = trimmed.slice(slashIndex + 1);
    const exact = modelRegistry.find(provider, modelId);
    if (exact) {
      return { model: exact, error: undefined };
    }
  }

  // Fall back to an exact match (bare id, or canonical "provider/id") across
  // every known model, in case the reference didn't parse as provider/id above.
  const lower = trimmed.toLowerCase();
  const exactMatches = availableModels.filter(
    (m) =>
      m.id.toLowerCase() === lower ||
      `${m.provider}/${m.id}`.toLowerCase() === lower,
  );
  if (exactMatches.length === 1) {
    return { model: exactMatches[0], error: undefined };
  }
  if (exactMatches.length > 1) {
    return {
      model: undefined,
      error: `Model "${trimmed}" is ambiguous across providers (${exactMatches.map((m) => `${m.provider}/${m.id}`).join(", ")}). Use "provider/model-id" to disambiguate.`,
    };
  }

  return {
    model: undefined,
    error: `Model "${trimmed}" not found. Use "provider/model-id" (see \`pi --list-models\`).`,
  };
}

/**
 * Runs one persona turn to completion: sends `prompt` to `session`, renders
 * live progress (streamed text + tool calls, including `ask_user`
 * question/answer) via `ctx.ui.setWidget`, and returns the final assistant
 * text plus every tool call made during the turn. Shared by both normal
 * round-robin turns and `propose_conclusion` side-check turns — the only
 * difference between them is the prompt text and (optionally) the widget
 * header.
 */
async function runPersonaTurn(
  ctx: ExtensionCommandContext,
  panelName: string,
  round: number,
  maxRounds: number,
  personaName: string,
  session: TurnSession["session"],
  prompt: string,
  widgetHeader?: string,
): Promise<{ text: string; toolCalls: ToolCallSummary[] }> {
  let liveText = "";
  const toolCalls: ToolCallSummary[] = [];
  const header =
    widgetHeader ??
    `[${panelName}] round ${round}/${maxRounds} — ${personaName}:`;
  const setLiveWidget = () => {
    const lines = [
      ...toolCalls.flatMap((call) => {
        const preview = `→ ${formatToolCallPreview(call.name, call.args)}`;
        return call.result !== undefined
          ? [preview, `  ✓ ${call.result}`]
          : [preview];
      }),
      ...(liveText ? liveText.split("\n") : ["(thinking...)"]),
    ];
    ctx.ui.setWidget(WIDGET_KEY, [header, ...lines]);
  };
  setLiveWidget();

  const unsubscribe = session.subscribe((event) => {
    if (
      event.type === "message_update" &&
      event.assistantMessageEvent?.type === "text_delta"
    ) {
      liveText += event.assistantMessageEvent.delta;
      setLiveWidget();
    } else if (event.type === "tool_execution_start") {
      toolCalls.push({
        name: event.toolName,
        args: event.args ?? {},
        toolCallId: event.toolCallId,
      });
      setLiveWidget();
    } else if (
      event.type === "tool_execution_end" &&
      event.toolName === ASK_USER_TOOL_NAME
    ) {
      // Surface the question/answer exchange live: find the matching
      // call by toolCallId and attach its result text so it renders
      // (and later persists) alongside the question itself.
      const call = toolCalls.find((c) => c.toolCallId === event.toolCallId);
      if (call) {
        call.result = extractResultText(event.result) ?? "(no answer)";
        setLiveWidget();
      }
    }
  });

  // Escape/`app.interrupt` during this turn aborts only this turn's in-flight LLM/tool call
  // (via the persona's own `AgentSession.abort()`), never the whole process. Bounded retry with
  // backoff on transient errors already happens transparently inside `session.prompt()` itself
  // (see `AgentSession`'s own retry settings) -- this function only needs to classify how the
  // turn ended afterward, not implement retry logic of its own.
  const abortListener = attachTurnAbortListener(ctx);
  const onAbortSignal = () => void session.abort();
  abortListener?.signal.addEventListener("abort", onAbortSignal, {
    once: true,
  });

  try {
    await session.prompt(prompt);
  } finally {
    abortListener?.signal.removeEventListener("abort", onAbortSignal);
    abortListener?.close();
    unsubscribe();
    ctx.ui.setWidget(WIDGET_KEY, undefined);
  }

  const lastMessage = getLastAssistantMessage(session as any);
  if (abortListener?.signal.aborted || lastMessage?.stopReason === "aborted") {
    throw new DiscussionPausedError();
  }
  if (lastMessage?.stopReason === "error") {
    throw new DiscussionErroredError(
      lastMessage.errorMessage || "Unknown error during persona turn.",
    );
  }

  const finalText = getFinalAssistantText(session as any);
  return { text: finalText, toolCalls };
}

/**
 * Builds the injected side-check prompt sent to every *other* persona
 * immediately after one persona calls `propose_conclusion`: names the
 * proposer and repeats their summary verbatim, and asks the recipient to
 * either agree (by also calling `propose_conclusion`) or continue the
 * discussion normally.
 */
function buildSidecheckPrompt(proposerName: string, summary: string): string {
  return [
    `${proposerName} proposed concluding the discussion with the following summary:`,
    "",
    `"${summary}"`,
    "",
    "Do you agree the discussion should conclude here, or is there more to discuss?",
    "If you agree, call propose_conclusion with a matching summary to confirm agreement. Otherwise, simply",
    "reply with what you think is still missing and continue the discussion normally.",
  ].join("\n");
}

/**
 * Orchestrates the immediate `propose_conclusion` handshake once one
 * persona's turn contains that call: gives every *other* persona in the
 * panel one extra turn (in round-robin order, wrapping past the proposer)
 * with `buildSidecheckPrompt`'s injected prompt. Each side-check turn is
 * recorded (kind: "sidecheck") exactly like a normal turn, so it's visible
 * in the live rendering and in `transcript.jsonl`/`transcript.md`. If every
 * other persona also calls `propose_conclusion`, the discussion concludes
 * immediately: `resolution.md` is written (the proposer's summary,
 * verbatim) and `state.json`'s `status` becomes `concluded`. Otherwise the
 * proposal simply lapses — `state.json` is left untouched by this function
 * in that case, and the caller's normal round-robin loop continues exactly
 * where it left off. Returns `true` iff the discussion concluded.
 */
async function runConclusionHandshake(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  discussionDirAbs: string,
  panelName: string,
  panel: PanelConfig,
  maxRoundsDisplay: number,
  round: number,
  task: string,
  turns: TranscriptTurn[],
  turnSessions: TurnSession[],
  proposerIndex: number,
  summary: string,
): Promise<boolean> {
  const proposer = turnSessions[proposerIndex].persona;
  const othersInOrder = turnSessions
    .map((entry, index) => ({ entry, index }))
    .filter(({ index }) => index !== proposerIndex);

  let allAgreed = true;
  let firstDissenter: string | undefined;

  for (const { entry } of othersInOrder) {
    const { persona, session } = entry;
    const sidecheckPrompt = buildSidecheckPrompt(proposer.name, summary);
    const widgetHeader = `[${panelName}] round ${round}/${maxRoundsDisplay} — ${persona.name} (conclusion side-check):`;

    const { text, toolCalls } = await runPersonaTurn(
      ctx,
      panelName,
      round,
      maxRoundsDisplay,
      persona.name,
      session,
      sidecheckPrompt,
      widgetHeader,
    );

    turns.push({ persona: persona.name, round, text });

    const agreed = toolCalls.some(
      (call) => call.name === PROPOSE_CONCLUSION_TOOL_NAME,
    );
    if (!agreed) {
      allAgreed = false;
      if (firstDissenter === undefined) firstDissenter = persona.name;
    }

    const entryData: DiscussTurnEntryData = {
      panel: panelName,
      round,
      maxRounds: maxRoundsDisplay,
      persona: persona.name,
      task,
      toolCalls,
      text,
      sidecheck: true,
    };
    pi.appendEntry(TURN_ENTRY_TYPE, entryData);

    const transcriptRecord: TranscriptRecord = {
      persona: persona.name,
      round,
      toolCalls,
      text,
      timestamp: new Date().toISOString(),
      kind: "sidecheck",
    };
    appendTranscriptRecord(discussionDirAbs, transcriptRecord);
    rewriteTranscriptMarkdown(
      discussionDirAbs,
      readTranscriptRecords(discussionDirAbs),
    );
  }

  if (allAgreed) {
    writeResolutionFile(discussionDirAbs, summary);
    writeState(discussionDirAbs, {
      status: "concluded",
      panel: panelName,
      round,
      nextPersona: null,
      maxRounds: maxRoundsDisplay,
      updatedAt: new Date().toISOString(),
    });

    const conclusionRecord: TranscriptRecord = {
      persona: "system",
      round,
      toolCalls: [],
      text: `Discussion concluded by consensus. ${proposer.name} proposed: "${summary}". Every other persona agreed — see resolution.md.`,
      timestamp: new Date().toISOString(),
      kind: "system",
    };
    appendTranscriptRecord(discussionDirAbs, conclusionRecord);
    rewriteTranscriptMarkdown(
      discussionDirAbs,
      readTranscriptRecords(discussionDirAbs),
    );

    const conclusionEntryData: DiscussConclusionEntryData = {
      panel: panelName,
      proposer: proposer.name,
      summary,
    };
    pi.appendEntry(CONCLUSION_ENTRY_TYPE, conclusionEntryData);
    ctx.ui.notify(
      `Discussion concluded by consensus (proposed by ${proposer.name}). See resolution.md.`,
      "info",
    );
    return true;
  }

  const lapseEntryData: DiscussLapseEntryData = {
    panel: panelName,
    proposer: proposer.name,
    summary,
    dissenter: firstDissenter ?? "unknown",
  };
  pi.appendEntry(LAPSE_ENTRY_TYPE, lapseEntryData);
  ctx.ui.notify(
    `Conclusion proposed by ${proposer.name} did not reach consensus; discussion continues.`,
    "info",
  );
  return false;
}

/**
 * Presents the structured, three-option round-limit escalation to the human
 * via `ctx.ui.select` — the built-in equivalent of pi's `question.ts`
 * example tool's options-list UI, deliberately not a free-text prompt.
 * Re-prompts on cancel (a choice is required to proceed) and on an empty
 * "Redirect" guidance submission. Returns `undefined` only when no UI is
 * attached at all, letting the caller fall back to the old plain-stop
 * behavior.
 */
async function presentRoundLimitEscalation(
  ctx: ExtensionCommandContext,
  panelName: string,
  maxRounds: number,
): Promise<
  | { choice: "extend" | "force-conclude" | "redirect"; redirectText?: string }
  | undefined
> {
  if (!ctx.hasUI) return undefined;

  const extendLabel = `Extend — run ${maxRounds} more round${maxRounds === 1 ? "" : "s"}`;
  const forceConcludeLabel = "Force-conclude now";
  const redirectLabel = "Redirect — give new guidance";
  const options = [extendLabel, forceConcludeLabel, redirectLabel];

  for (;;) {
    const picked = await ctx.ui.select(
      `[${panelName}] Reached the ${maxRounds}-round limit. How should the discussion proceed?`,
      options,
    );

    if (picked === extendLabel) return { choice: "extend" };
    if (picked === forceConcludeLabel) return { choice: "force-conclude" };
    if (picked === redirectLabel) {
      const guidance = (
        (await ctx.ui.editor("Redirect guidance for the next round:", "")) ?? ""
      ).trim();
      if (!guidance) {
        ctx.ui.notify(
          "Redirect needs guidance text; please choose again.",
          "warning",
        );
        continue;
      }
      return { choice: "redirect", redirectText: guidance };
    }

    // Cancelled (`undefined`) — a choice is required to proceed, so re-prompt.
    ctx.ui.notify(
      "Please choose how to proceed: Extend, Force-conclude, or Redirect.",
      "warning",
    );
  }
}

/**
 * Performs the one-off force-conclude synthesis call: a fresh, tool-less
 * `AgentSession` (never reused, never a discussion participant) reads the
 * full transcript so far and produces a closing write-up. This is the only
 * place in the whole system that makes a synthesis call like this — the
 * `propose_conclusion` consensus path instead uses the winning proposer's
 * own summary verbatim.
 */
async function runForceConcludeSynthesis(
  ctx: ExtensionCommandContext,
  panelName: string,
  model: TurnSession["model"],
  task: string,
  turns: TranscriptTurn[],
): Promise<string> {
  const resourceLoader = new DefaultResourceLoader({
    cwd: ctx.cwd,
    agentDir: getAgentDir(),
    systemPromptOverride: () => SYNTHESIS_SYSTEM_PROMPT,
  });
  await resourceLoader.reload();

  const { session } = await createAgentSession({
    cwd: ctx.cwd,
    model,
    tools: [],
    resourceLoader,
    sessionManager: SessionManager.inMemory(ctx.cwd),
  });

  try {
    const prompt = buildForceConcludeSynthesisPrompt(task, turns);
    const { text } = await runPersonaTurn(
      ctx,
      panelName,
      0,
      0,
      "Synthesizer",
      session,
      prompt,
      `[${panelName}] Force-concluding — running one-off synthesis over the transcript:`,
    );
    return text;
  } finally {
    session.dispose();
  }
}

/**
 * Loads every persona listed in `panel.personas`, in config-defined order,
 * and resolves+creates a distinct `AgentSession` for each one up front
 * (shared by both a fresh `/discuss` start and a `--resume`). Doing this
 * before anything else means a bad persona/model config surfaces
 * immediately, rather than after some personas have already spoken. On any
 * per-persona error, notifies via `ctx.ui.notify` and returns `undefined` --
 * callers should treat that as "already handled, just return" rather than
 * surfacing a second error.
 */
async function loadTurnSessions(
  ctx: ExtensionCommandContext,
  personasDirAbs: string,
  panel: PanelConfig,
): Promise<TurnSession[] | undefined> {
  const turnSessions: TurnSession[] = [];

  // `ask_user` and `propose_conclusion` are stateless, so a single pair of
  // built tool objects is built once here and reused (shared, not
  // recreated) across every persona's `createAgentSession` call below,
  // rather than registered globally on the shared `ExtensionAPI` (see ADR
  // 01's tool-registration-scoping amendment) — this keeps them entirely
  // out of the root/main session's tool set.
  const askUserTool = buildAskUserTool();
  const proposeConclusionTool = buildProposeConclusionTool();

  for (const personaName of panel.personas) {
    let persona: PersonaConfig;
    try {
      persona = loadPersona(personasDirAbs, personaName);
    } catch (error) {
      if (error instanceof PersonaConfigError) {
        ctx.ui.notify(error.message, "error");
        return undefined;
      }
      throw error;
    }

    const resolved = resolvePersonaModel(persona.model, ctx.modelRegistry);
    if (resolved.error) {
      ctx.ui.notify(`Persona "${persona.name}": ${resolved.error}`, "error");
      return undefined;
    }
    if (!resolved.model) {
      ctx.ui.notify(
        `Persona "${persona.name}": model "${persona.model}" could not be resolved.`,
        "error",
      );
      return undefined;
    }

    // Each persona gets its own resource loader (and thus its own
    // system-prompt override) and its own `AgentSession`, so distinct
    // personas never share a system prompt or session state.
    const resourceLoader = new DefaultResourceLoader({
      cwd: ctx.cwd,
      agentDir: getAgentDir(),
      systemPromptOverride: () => persona.systemPrompt,
    });
    await resourceLoader.reload();

    // `ask_user` and `propose_conclusion` are always added on top of
    // whatever the persona's own frontmatter configures — neither is
    // opt-in per persona. They're attached via `customTools` (not global
    // registration) so they're only ever available on this persona session,
    // never on the root/main session.
    const alwaysOnTools = [ASK_USER_TOOL_NAME, PROPOSE_CONCLUSION_TOOL_NAME];
    const tools = [
      ...persona.tools,
      ...alwaysOnTools.filter((name) => !persona.tools.includes(name)),
    ];

    const { session } = await createAgentSession({
      cwd: ctx.cwd,
      model: resolved.model,
      tools,
      customTools: [askUserTool, proposeConclusionTool],
      resourceLoader,
      sessionManager: SessionManager.inMemory(ctx.cwd),
    });

    turnSessions.push({ persona, session, model: resolved.model });
  }

  return turnSessions;
}

/** Starting position for `runRoundRobinLoop`: round 1 / persona 0 for a fresh discussion, or the resumed position for `--resume`. */
interface RoundRobinStart {
  round: number;
  roundCap: number;
  /** Index within `turnSessions` of the persona whose turn is next, consumed exactly once on entry. Irrelevant when `round > roundCap` (i.e. resuming straight into a pending round-limit escalation). */
  startPersonaIndex: number;
  /** Reconstructed running transcript (empty for a fresh discussion, rebuilt from `transcript.jsonl` for `--resume`). */
  turns: TranscriptTurn[];
}

/**
 * Runs the round-robin discussion loop (every round/turn, the
 * `propose_conclusion` handshake, and the round-limit escalation) starting
 * from `start`. Shared verbatim by a fresh `/discuss` start (`start.round
 * === 1`, `start.turns === []`) and a `--resume` (`start` reconstructed from
 * `state.json`/`transcript.jsonl`) -- the loop itself has no idea which one
 * it is. Setting `start.round` to `start.roundCap + 1` (with the inner round
 * loop then immediately falling through) is how a resume into a pending
 * round-limit escalation (`status: "max_rounds_reached"`) is represented,
 * without any special-casing beyond the initial values.
 */
async function runRoundRobinLoop(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  discussionDirAbs: string,
  panelName: string,
  panel: PanelConfig,
  task: string,
  turnSessions: TurnSession[],
  start: RoundRobinStart,
): Promise<void> {
  const turns: TranscriptTurn[] = start.turns;
  let escalationUnavailable = false;
  let pendingRedirectPrompt: string | undefined;
  let round = start.round;
  let roundCap = start.roundCap;
  // Consumed exactly once, on the very first round entered below (whether
  // that's round 1 of a fresh discussion or a resumed mid-round position).
  let pendingStartIndex: number | undefined = start.startPersonaIndex;

  outer: while (true) {
    for (; round <= roundCap; round++) {
      const roundStartIndex = pendingStartIndex ?? 0;
      pendingStartIndex = undefined;

      for (
        let personaIndex = roundStartIndex;
        personaIndex < turnSessions.length;
        personaIndex++
      ) {
        const { persona, session } = turnSessions[personaIndex];
        const prompt =
          pendingRedirectPrompt !== undefined
            ? buildRedirectPrompt(task, turns, pendingRedirectPrompt)
            : buildTurnPrompt(task, turns);
        pendingRedirectPrompt = undefined;

        const { text: finalText, toolCalls } = await runPersonaTurn(
          ctx,
          panelName,
          round,
          roundCap,
          persona.name,
          session,
          prompt,
        );

        turns.push({ persona: persona.name, round, text: finalText });

        const entryData: DiscussTurnEntryData = {
          panel: panelName,
          round,
          maxRounds: roundCap,
          persona: persona.name,
          task,
          toolCalls,
          text: finalText,
        };
        pi.appendEntry(TURN_ENTRY_TYPE, entryData);

        // Persist this turn: append the structured record, regenerate the
        // human-readable transcript from the full JSONL, and refresh
        // state.json — all incrementally, after every single turn.
        const transcriptRecord: TranscriptRecord = {
          persona: persona.name,
          round,
          toolCalls,
          text: finalText,
          timestamp: new Date().toISOString(),
        };
        appendTranscriptRecord(discussionDirAbs, transcriptRecord);
        rewriteTranscriptMarkdown(
          discussionDirAbs,
          readTranscriptRecords(discussionDirAbs),
        );

        const isLastTurnOfBlock =
          round === roundCap && personaIndex === turnSessions.length - 1;
        const nextPersonaIndex = (personaIndex + 1) % turnSessions.length;
        const nextRound = nextPersonaIndex === 0 ? round + 1 : round;
        writeState(discussionDirAbs, {
          status: isLastTurnOfBlock ? "max_rounds_reached" : "running",
          panel: panelName,
          round: isLastTurnOfBlock ? round : nextRound,
          nextPersona: isLastTurnOfBlock
            ? null
            : turnSessions[nextPersonaIndex].persona.name,
          maxRounds: roundCap,
          updatedAt: new Date().toISOString(),
        });

        // `propose_conclusion` is not unilateral: a call to it during this
        // turn only triggers the side-check handshake (every other persona
        // gets one immediate extra turn to agree or continue) rather than
        // ending the discussion outright.
        const proposalCall = toolCalls.find(
          (call) => call.name === PROPOSE_CONCLUSION_TOOL_NAME,
        );
        if (proposalCall) {
          const summary = String(
            (proposalCall.args as Record<string, unknown>)?.summary ?? "",
          ).trim();
          const concluded = await runConclusionHandshake(
            pi,
            ctx,
            discussionDirAbs,
            panelName,
            panel,
            roundCap,
            round,
            task,
            turns,
            turnSessions,
            personaIndex,
            summary,
          );
          if (concluded) break outer;
        }
      }
    }

    // A full block of `roundCap` rounds has elapsed with no persona-consensus
    // conclusion. Record that fact before presenting the structured
    // escalation, so it's visible in the transcript even if the human never
    // answers (e.g. no UI attached).
    const reachedLimitRecord: TranscriptRecord = {
      persona: "system",
      round: roundCap,
      toolCalls: [],
      text: `Reached round limit (${roundCap} round${roundCap === 1 ? "" : "s"}) without a prior propose_conclusion consensus. Presenting round-limit escalation choice to the human.`,
      timestamp: new Date().toISOString(),
      kind: "system",
    };
    appendTranscriptRecord(discussionDirAbs, reachedLimitRecord);
    rewriteTranscriptMarkdown(
      discussionDirAbs,
      readTranscriptRecords(discussionDirAbs),
    );

    const escalation = await presentRoundLimitEscalation(
      ctx,
      panelName,
      panel.maxRounds,
    );
    if (!escalation) {
      escalationUnavailable = true;
      break outer;
    }

    if (escalation.choice === "extend") {
      roundCap += panel.maxRounds;

      const outcomeText = `Escalation choice: Extend. Granting ${panel.maxRounds} more round${panel.maxRounds === 1 ? "" : "s"} (new cap: ${roundCap}); resuming round-robin from where it left off.`;
      const outcomeRecord: TranscriptRecord = {
        persona: "system",
        round: roundCap,
        toolCalls: [],
        text: outcomeText,
        timestamp: new Date().toISOString(),
        kind: "system",
      };
      appendTranscriptRecord(discussionDirAbs, outcomeRecord);
      rewriteTranscriptMarkdown(
        discussionDirAbs,
        readTranscriptRecords(discussionDirAbs),
      );

      const escalationEntryData: DiscussEscalationEntryData = {
        panel: panelName,
        maxRounds: panel.maxRounds,
        choice: "extend",
        detail: `Granting ${panel.maxRounds} more round${panel.maxRounds === 1 ? "" : "s"} (new cap: ${roundCap}).`,
      };
      pi.appendEntry(ESCALATION_ENTRY_TYPE, escalationEntryData);

      writeState(discussionDirAbs, {
        status: "running",
        panel: panelName,
        round,
        nextPersona: turnSessions[0]?.persona.name ?? null,
        maxRounds: roundCap,
        updatedAt: new Date().toISOString(),
      });

      ctx.ui.notify(
        `Extended: granting ${panel.maxRounds} more round(s).`,
        "info",
      );
      continue outer;
    }

    if (escalation.choice === "force-conclude") {
      const choiceRecord: TranscriptRecord = {
        persona: "system",
        round: roundCap,
        toolCalls: [],
        text: "Escalation choice: Force-conclude now. Performing a one-off synthesis over the transcript.",
        timestamp: new Date().toISOString(),
        kind: "system",
      };
      appendTranscriptRecord(discussionDirAbs, choiceRecord);
      rewriteTranscriptMarkdown(
        discussionDirAbs,
        readTranscriptRecords(discussionDirAbs),
      );

      const summary = await runForceConcludeSynthesis(
        ctx,
        panelName,
        turnSessions[0].model,
        task,
        turns,
      );

      writeResolutionFile(discussionDirAbs, summary);
      writeState(discussionDirAbs, {
        status: "concluded",
        panel: panelName,
        round: roundCap,
        nextPersona: null,
        maxRounds: roundCap,
        updatedAt: new Date().toISOString(),
      });

      const conclusionRecord: TranscriptRecord = {
        persona: "system",
        round: roundCap,
        toolCalls: [],
        text: "Discussion force-concluded by human decision at the round limit. See resolution.md.",
        timestamp: new Date().toISOString(),
        kind: "system",
      };
      appendTranscriptRecord(discussionDirAbs, conclusionRecord);
      rewriteTranscriptMarkdown(
        discussionDirAbs,
        readTranscriptRecords(discussionDirAbs),
      );

      const forceConcludeEntryData: DiscussForceConcludeEntryData = {
        panel: panelName,
        summary,
      };
      pi.appendEntry(FORCE_CONCLUDE_ENTRY_TYPE, forceConcludeEntryData);
      ctx.ui.notify(
        "Discussion force-concluded by human decision. See resolution.md.",
        "info",
      );

      break outer;
    }

    // escalation.choice === "redirect"
    const redirectText = escalation.redirectText ?? "";
    const outcomeRecord: TranscriptRecord = {
      persona: "system",
      round: roundCap,
      toolCalls: [],
      text: `Escalation choice: Redirect. Human guidance: "${redirectText}". Round counter reset; resuming round-robin normally.`,
      timestamp: new Date().toISOString(),
      kind: "system",
    };
    appendTranscriptRecord(discussionDirAbs, outcomeRecord);
    rewriteTranscriptMarkdown(
      discussionDirAbs,
      readTranscriptRecords(discussionDirAbs),
    );

    const escalationEntryData: DiscussEscalationEntryData = {
      panel: panelName,
      maxRounds: panel.maxRounds,
      choice: "redirect",
      detail: redirectText,
    };
    pi.appendEntry(ESCALATION_ENTRY_TYPE, escalationEntryData);

    pendingRedirectPrompt = redirectText;
    round = 1;
    roundCap = panel.maxRounds;

    writeState(discussionDirAbs, {
      status: "running",
      panel: panelName,
      round,
      nextPersona: turnSessions[0]?.persona.name ?? null,
      maxRounds: roundCap,
      updatedAt: new Date().toISOString(),
    });

    ctx.ui.notify(
      "Redirected: guidance recorded, resuming discussion.",
      "info",
    );
  }

  if (escalationUnavailable) {
    const endMessage = `Reached round limit (${roundCap} round${roundCap === 1 ? "" : "s"}), stopping (no UI available to present the escalation choice).`;
    const endEntryData: DiscussEndEntryData = {
      panel: panelName,
      maxRounds: roundCap,
      message: endMessage,
    };
    pi.appendEntry(END_ENTRY_TYPE, endEntryData);
    ctx.ui.notify(endMessage, "info");
  }
}

/**
 * Runs `runRoundRobinLoop` and translates a paused/errored outcome (see `DiscussionPausedError`/
 * `DiscussionErroredError`, both thrown out of `runPersonaTurn`) into the corresponding persisted
 * `state.json` status, a `system`-kind transcript record, and a plain user notification -- rather
 * than letting either propagate as an unhandled exception with a stack trace. `state.json`'s
 * `round`/`nextPersona` are left exactly as they already were before the interrupted turn started
 * (nothing rewrites them until a turn completes), so `--resume` naturally continues from the same
 * turn that was interrupted -- neither skipping nor duplicating it.
 */
async function runRoundRobinLoopToCompletion(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  discussionDirAbs: string,
  panelName: string,
  panel: PanelConfig,
  task: string,
  turnSessions: TurnSession[],
  start: RoundRobinStart,
  slug: string,
): Promise<void> {
  try {
    await runRoundRobinLoop(
      pi,
      ctx,
      discussionDirAbs,
      panelName,
      panel,
      task,
      turnSessions,
      start,
    );
  } catch (error) {
    if (
      !(error instanceof DiscussionPausedError) &&
      !(error instanceof DiscussionErroredError)
    ) {
      throw error;
    }

    const current = readState(discussionDirAbs);
    const status =
      error instanceof DiscussionPausedError ? "paused" : "errored";
    if (current) {
      writeState(discussionDirAbs, {
        ...current,
        status,
        lastError: status === "errored" ? error.message : undefined,
        updatedAt: new Date().toISOString(),
      });
    }

    const message =
      status === "paused"
        ? `Discussion paused: aborted mid-turn. Resume with /discuss --resume ${slug}.`
        : `Discussion errored after exhausting retries: ${error.message}. Resume with /discuss --resume ${slug} once fixed.`;
    const systemRecord: TranscriptRecord = {
      persona: "system",
      round: current?.round ?? 0,
      toolCalls: [],
      text: message,
      timestamp: new Date().toISOString(),
      kind: "system",
    };
    appendTranscriptRecord(discussionDirAbs, systemRecord);
    rewriteTranscriptMarkdown(
      discussionDirAbs,
      readTranscriptRecords(discussionDirAbs),
    );
    ctx.ui.notify(message, status === "paused" ? "info" : "error");
  }
}

async function runDiscussCommand(
  pi: ExtensionAPI,
  rawArgs: string,
  ctx: ExtensionCommandContext,
): Promise<void> {
  const {
    panel: requestedPanel,
    slug: requestedSlug,
    resume: resumeSlug,
    task: initialTask,
  } = parseDiscussArgs(rawArgs ?? "");

  if (resumeSlug) {
    if (initialTask) {
      ctx.ui.notify(
        `Unexpected extra text with --resume: "${initialTask}". Usage: /discuss --resume <slug>`,
        "error",
      );
      return;
    }
    await runResumeDiscussCommand(pi, ctx, resumeSlug);
    return;
  }

  // Resolve config/panel before falling back to the editor, so an unknown
  // `--panel` name is reported immediately rather than only after the user
  // has already gone through entering task text in the editor.
  let config: ReturnType<typeof loadDiscussionsConfig>;
  try {
    config = loadDiscussionsConfig(ctx.cwd);
  } catch (error) {
    if (error instanceof DiscussionsConfigError) {
      ctx.ui.notify(error.message, "error");
      return;
    }
    throw error;
  }

  let panelName: string;
  let panel: PanelConfig;
  try {
    ({ name: panelName, panel } = resolvePanel(config, requestedPanel));
  } catch (error) {
    if (error instanceof DiscussionsConfigError) {
      ctx.ui.notify(error.message, "error");
      return;
    }
    throw error;
  }

  let task = initialTask;
  if (!task) {
    if (ctx.hasUI) {
      const entered = await ctx.ui.editor(
        "Describe the task to discuss:",
        TASK_TEMPLATE,
      );
      task = (entered ?? "").trim();
    }
    if (!task) {
      ctx.ui.notify(
        "Discussion cancelled: no task text provided. Usage: /discuss [--panel <name>] [--slug <name>] <task text>",
        "error",
      );
      return;
    }
  }

  const discussionsDirAbs = getDiscussionsDirAbs(ctx.cwd);
  const slug = resolveDiscussionSlug(discussionsDirAbs, task, requestedSlug);
  const discussionDirAbs = getDiscussionDirAbs(ctx.cwd, slug);

  const personasDirAbs = config.personasDirAbs;

  // Load every persona listed in the panel, and resolve+create a distinct
  // `AgentSession` for each one up front. Doing this before the loop starts
  // means a bad persona/model config surfaces immediately, rather than
  // after some personas have already spoken.
  const turnSessions = await loadTurnSessions(ctx, personasDirAbs, panel);
  if (!turnSessions) return;

  // Discussion officially "starts" (durable on-disk footprint) only once
  // every persona/session has resolved successfully, so a bad persona/model
  // config never leaves behind an empty discussion directory. The lock is
  // acquired right after the directory is created and released in the
  // `finally` below alongside session disposal, so every exit path (normal
  // completion, round-limit stop, or an error surfaced from inside the
  // loop) releases it exactly once.
  initDiscussionDir(discussionDirAbs);
  let releaseLock: (() => void) | undefined;
  try {
    releaseLock = acquireDiscussionLock(discussionDirAbs);
  } catch (error) {
    if (error instanceof DiscussionLockError) {
      ctx.ui.notify(error.message, "error");
      for (const { session } of turnSessions) session.dispose();
      return;
    }
    throw error;
  }

  try {
    writeTaskFile(discussionDirAbs, panelName, task);
    writeState(discussionDirAbs, {
      status: "running",
      panel: panelName,
      round: 1,
      nextPersona: turnSessions[0]?.persona.name ?? null,
      maxRounds: panel.maxRounds,
      updatedAt: new Date().toISOString(),
    });
    ctx.ui.notify(`Discussion started: .pi/discussions/${slug}/`, "info");

    await runRoundRobinLoopToCompletion(
      pi,
      ctx,
      discussionDirAbs,
      panelName,
      panel,
      task,
      turnSessions,
      {
        round: 1,
        roundCap: panel.maxRounds,
        startPersonaIndex: 0,
        turns: [],
      },
      slug,
    );
  } finally {
    for (const { session } of turnSessions) session.dispose();
    releaseLock?.();
  }
}

/**
 * Handles `/discuss --resume <slug>`: loads `task.md`/`state.json`/
 * `transcript.jsonl` for `slug`, rejects a missing directory or an
 * already-`concluded` discussion with a clear error, re-loads personas
 * fresh (same discovery as a new discussion, via `loadTurnSessions`),
 * rebuilds the in-memory transcript, and continues `runRoundRobinLoop` from
 * exactly the round/turn recorded in `state.json`.
 */
async function runResumeDiscussCommand(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  slug: string,
): Promise<void> {
  const discussionDirAbs = getDiscussionDirAbs(ctx.cwd, slug);

  if (!discussionDirExists(discussionDirAbs)) {
    ctx.ui.notify(
      `No discussion found for slug "${slug}" under .pi/discussions/. --resume only continues an existing discussion; use /discuss --slug ${slug} <task text> to start a new one.`,
      "error",
    );
    return;
  }

  const taskFile = readTaskFile(discussionDirAbs);
  if (!taskFile) {
    ctx.ui.notify(
      `Cannot resume "${slug}": .pi/discussions/${slug}/task.md is missing or unreadable.`,
      "error",
    );
    return;
  }

  const state = readState(discussionDirAbs);
  if (!state) {
    ctx.ui.notify(
      `Cannot resume "${slug}": .pi/discussions/${slug}/state.json is missing or unreadable.`,
      "error",
    );
    return;
  }

  if (state.status === "concluded") {
    ctx.ui.notify(
      `Discussion "${slug}" has already concluded; there is nothing to resume. See resolution.md.`,
      "error",
    );
    return;
  }

  let config: ReturnType<typeof loadDiscussionsConfig>;
  try {
    config = loadDiscussionsConfig(ctx.cwd);
  } catch (error) {
    if (error instanceof DiscussionsConfigError) {
      ctx.ui.notify(error.message, "error");
      return;
    }
    throw error;
  }

  const panelName = taskFile.panel;
  const panel = config.panels[panelName];
  if (!panel) {
    ctx.ui.notify(
      `Cannot resume "${slug}": its panel "${panelName}" no longer exists in discussions.config.json.`,
      "error",
    );
    return;
  }

  const personasDirAbs = config.personasDirAbs;

  // Personas are re-read fresh from disk, matching the discovery behavior
  // used for a brand-new discussion.
  const turnSessions = await loadTurnSessions(ctx, personasDirAbs, panel);
  if (!turnSessions) return;

  let releaseLock: (() => void) | undefined;
  try {
    releaseLock = acquireDiscussionLock(discussionDirAbs);
  } catch (error) {
    for (const { session } of turnSessions) session.dispose();
    if (error instanceof DiscussionLockError) {
      ctx.ui.notify(error.message, "error");
      return;
    }
    throw error;
  }

  try {
    // Rebuild the running transcript from every persisted turn/side-check
    // record (system-authored bookkeeping records don't feed the prompt).
    const turns: TranscriptTurn[] = readTranscriptRecords(discussionDirAbs)
      .filter((record) => record.kind !== "system")
      .map((record) => ({
        persona: record.persona,
        round: record.round,
        text: record.text,
      }));

    let startPersonaIndex = 0;
    let round: number;
    if (state.nextPersona === null) {
      // `nextPersona: null` only happens at `max_rounds_reached`: resume
      // straight into the pending round-limit escalation by starting past
      // the round cap, so the inner round loop falls through immediately.
      round = state.maxRounds + 1;
    } else {
      const foundIndex = turnSessions.findIndex(
        (ts) => ts.persona.name === state.nextPersona,
      );
      if (foundIndex === -1) {
        ctx.ui.notify(
          `Cannot resume "${slug}": its saved next persona "${state.nextPersona}" is no longer part of panel "${panelName}".`,
          "error",
        );
        return;
      }
      startPersonaIndex = foundIndex;
      round = state.round;
    }

    ctx.ui.notify(
      `Resuming discussion: .pi/discussions/${slug}/ (round ${state.round}/${state.maxRounds}, status: ${state.status})`,
      "info",
    );

    await runRoundRobinLoopToCompletion(
      pi,
      ctx,
      discussionDirAbs,
      panelName,
      panel,
      taskFile.task,
      turnSessions,
      {
        round,
        roundCap: state.maxRounds,
        startPersonaIndex,
        turns,
      },
      slug,
    );
  } finally {
    for (const { session } of turnSessions) session.dispose();
    releaseLock?.();
  }
}

function runDiscussionsCommand(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
): void {
  const { discussions, warnings } = listDiscussions(ctx.cwd);
  const entryData: DiscussionsListEntryData = { discussions, warnings };
  pi.appendEntry(LIST_ENTRY_TYPE, entryData);

  if (discussions.length === 0 && warnings.length === 0) {
    ctx.ui.notify("No discussions found under .pi/discussions/.", "info");
  }
}

export default function (pi: ExtensionAPI) {
  pi.registerCommand("discuss", {
    description:
      "Start (or continue) a devil's-advocate style round-robin panel discussion. Usage: /discuss [--panel <name>] [--slug <name>] <task text> to start (omit task text to open an editor), or /discuss --resume <slug> to continue a previously started discussion.",
    handler: async (args, ctx) => {
      await runDiscussCommand(pi, args, ctx);
    },
  });

  pi.registerCommand("discussions", {
    description:
      "List every discussion found under .pi/discussions/ (slug, panel, status, task excerpt).",
    handler: async (_args, ctx) => {
      runDiscussionsCommand(pi, ctx);
    },
  });

  pi.registerEntryRenderer(TURN_ENTRY_TYPE, (entry, { expanded }, theme) => {
    const data = entry.data as DiscussTurnEntryData;
    const container = new Container();
    const headerLabel = data.sidecheck
      ? `[${data.panel}] round ${data.round}/${data.maxRounds} — ${data.persona} (conclusion side-check)`
      : `[${data.panel}] round ${data.round}/${data.maxRounds} — ${data.persona}`;
    container.addChild(
      new Text(theme.fg("toolTitle", theme.bold(headerLabel)), 0, 0),
    );
    if (expanded) {
      container.addChild(new Spacer(1));
      container.addChild(
        new Text(
          theme.fg("muted", "Task: ") + theme.fg("dim", data.task),
          0,
          0,
        ),
      );
    }
    if (data.toolCalls.length > 0) {
      container.addChild(new Spacer(1));
      for (const call of data.toolCalls) {
        container.addChild(
          new Text(
            theme.fg("muted", "→ ") +
              theme.fg("accent", formatToolCallPreview(call.name, call.args)),
            0,
            0,
          ),
        );
        if (call.result !== undefined) {
          container.addChild(
            new Text(
              theme.fg("muted", "  ✓ ") + theme.fg("success", call.result),
              0,
              0,
            ),
          );
        }
      }
    }
    container.addChild(new Spacer(1));
    container.addChild(new Markdown(data.text, 0, 0, getMarkdownTheme()));
    return container;
  });

  pi.registerEntryRenderer(END_ENTRY_TYPE, (entry, _renderCtx, theme) => {
    const data = entry.data as DiscussEndEntryData;
    return new Text(
      theme.fg("warning", theme.bold(`[${data.panel}] ${data.message}`)),
      0,
      0,
    );
  });

  pi.registerEntryRenderer(
    CONCLUSION_ENTRY_TYPE,
    (entry, _renderCtx, theme) => {
      const data = entry.data as DiscussConclusionEntryData;
      const container = new Container();
      container.addChild(
        new Text(
          theme.fg(
            "success",
            theme.bold(
              `[${data.panel}] Concluded by consensus (proposed by ${data.proposer})`,
            ),
          ),
          0,
          0,
        ),
      );
      container.addChild(new Spacer(1));
      container.addChild(new Markdown(data.summary, 0, 0, getMarkdownTheme()));
      return container;
    },
  );

  pi.registerEntryRenderer(LAPSE_ENTRY_TYPE, (entry, _renderCtx, theme) => {
    const data = entry.data as DiscussLapseEntryData;
    return new Text(
      theme.fg(
        "muted",
        `[${data.panel}] Conclusion proposed by ${data.proposer} did not reach consensus (${data.dissenter} did not agree) — discussion continues.`,
      ),
      0,
      0,
    );
  });

  pi.registerEntryRenderer(
    ESCALATION_ENTRY_TYPE,
    (entry, _renderCtx, theme) => {
      const data = entry.data as DiscussEscalationEntryData;
      const choiceLabel =
        data.choice === "extend"
          ? "Extend"
          : data.choice === "force-conclude"
            ? "Force-conclude now"
            : "Redirect";
      const container = new Container();
      container.addChild(
        new Text(
          theme.fg(
            "warning",
            theme.bold(
              `[${data.panel}] Reached the ${data.maxRounds}-round limit — human chose: ${choiceLabel}`,
            ),
          ),
          0,
          0,
        ),
      );
      if (data.detail) {
        container.addChild(new Spacer(1));
        container.addChild(new Text(theme.fg("muted", data.detail), 0, 0));
      }
      return container;
    },
  );

  pi.registerEntryRenderer(
    FORCE_CONCLUDE_ENTRY_TYPE,
    (entry, _renderCtx, theme) => {
      const data = entry.data as DiscussForceConcludeEntryData;
      const container = new Container();
      container.addChild(
        new Text(
          theme.fg(
            "success",
            theme.bold(`[${data.panel}] Force-concluded by human decision`),
          ),
          0,
          0,
        ),
      );
      container.addChild(new Spacer(1));
      container.addChild(new Markdown(data.summary, 0, 0, getMarkdownTheme()));
      return container;
    },
  );

  pi.registerEntryRenderer(LIST_ENTRY_TYPE, (entry, _renderCtx, theme) => {
    const data = entry.data as DiscussionsListEntryData;
    const container = new Container();
    container.addChild(
      new Text(theme.fg("toolTitle", theme.bold("Discussions")), 0, 0),
    );

    if (data.discussions.length === 0 && data.warnings.length === 0) {
      container.addChild(new Spacer(1));
      container.addChild(
        new Text(
          theme.fg("muted", "No discussions found under .pi/discussions/."),
          0,
          0,
        ),
      );
      return container;
    }

    for (const d of data.discussions) {
      container.addChild(new Spacer(1));
      container.addChild(
        new Text(
          `${theme.fg("accent", theme.bold(d.slug))} ${theme.fg("muted", `[${d.panel}]`)} ${theme.fg("warning", d.status)}`,
          0,
          0,
        ),
      );
      if (d.excerpt) {
        container.addChild(new Text(theme.fg("dim", d.excerpt), 0, 0));
      }
    }

    for (const w of data.warnings) {
      container.addChild(new Spacer(1));
      container.addChild(
        new Text(
          theme.fg("error", `\u26a0 ${w.slug}: ${w.reason} (skipped)`),
          0,
          0,
        ),
      );
    }

    return container;
  });
}
