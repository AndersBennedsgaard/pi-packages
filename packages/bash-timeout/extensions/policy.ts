/**
 * Pure timeout-policy resolution and per-call mutation logic for the
 * bash-timeout extension.
 *
 * Both `resolveTimeoutPolicy` and `applyTimeoutPolicy` take no dependency on
 * the pi extension runtime or the filesystem: they operate purely on
 * already-parsed (or absent/invalid-marked) inputs, so they can be fully
 * unit tested in isolation. File reading and JSON parsing live in
 * `config-files.ts`; wiring into the pi extension API lives in `index.ts`.
 *
 * See `.agents/prd/01-bash-tool-timeout-enforcement.md` for the full policy
 * spec this implements.
 */

/** The resolved, effective timeout policy for the session. All units are seconds, matching pi's own built-in `bash` tool's `timeout` parameter. */
export interface TimeoutPolicy {
  /** Applied when the model omits `timeout` on a bash `tool_call`. Always resolves to a positive, finite number — this cannot be disabled. */
  defaultTimeoutSeconds: number;
  /** Hard cap on an explicit `timeout`. `null` means clamping is disabled entirely, no matter how high the requested timeout is. */
  maxTimeoutSeconds: number | null;
}

/**
 * One already-loaded config file's contents, as seen by the pure resolver.
 * The runtime layer (`config-files.ts`) is responsible for turning "file
 * missing" / "JSON.parse threw" / "parsed successfully" into one of these
 * three shapes before calling `resolveTimeoutPolicy`.
 */
export type ConfigFileInput =
  | { status: "absent" }
  | { status: "invalid"; reason: string }
  | { status: "parsed"; value: unknown };

export function absentConfigFile(): ConfigFileInput {
  return { status: "absent" };
}

export function invalidConfigFile(reason: string): ConfigFileInput {
  return { status: "invalid", reason };
}

export function parsedConfigFile(value: unknown): ConfigFileInput {
  return { status: "parsed", value };
}

/** Built-in hardcoded fallback, used for any key neither the global nor the project config file sets. */
export const BUILTIN_FALLBACK_POLICY: TimeoutPolicy = {
  defaultTimeoutSeconds: 120,
  maxTimeoutSeconds: 600,
};

export interface ResolvedPolicy {
  policy: TimeoutPolicy;
  /** One-line, user-facing warnings accumulated during resolution (invalid config file, default clamped down to max). Empty when nothing needs surfacing. */
  warnings: string[];
}

/** The subset of `TimeoutPolicy` keys one config file may set; a key can be entirely absent (inherit from the next source down). */
interface PartialFileConfig {
  defaultTimeoutSeconds?: number;
  maxTimeoutSeconds?: number | null;
}

interface FileResolution {
  config: PartialFileConfig;
  warning: string | undefined;
}

/**
 * Validates one parsed config file's shape/ranges. Per the whole-file
 * fallback rule: any single invalid field discards every key from this
 * file (returns `config: undefined`), not just the offending one.
 * `maxTimeoutSeconds: null` is a valid value, never an error.
 */
function validateFileConfig(
  value: unknown,
  label: string,
): { config: PartialFileConfig | undefined; warning?: string } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      config: undefined,
      warning: `${label}: expected a JSON object at the top level; ignoring this config file.`,
    };
  }

  const obj = value as Record<string, unknown>;
  const config: PartialFileConfig = {};

  if ("defaultTimeoutSeconds" in obj) {
    const raw = obj.defaultTimeoutSeconds;
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
      return {
        config: undefined,
        warning: `${label}: "defaultTimeoutSeconds" must be a positive, finite number (got ${JSON.stringify(raw)}); ignoring this config file.`,
      };
    }
    config.defaultTimeoutSeconds = raw;
  }

  if ("maxTimeoutSeconds" in obj) {
    const raw = obj.maxTimeoutSeconds;
    if (raw === null) {
      config.maxTimeoutSeconds = null;
    } else if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
      return {
        config: undefined,
        warning: `${label}: "maxTimeoutSeconds" must be a positive, finite number or null (got ${JSON.stringify(raw)}); ignoring this config file.`,
      };
    } else {
      config.maxTimeoutSeconds = raw;
    }
  }

  return { config };
}

/** Resolves one `ConfigFileInput` (absent / invalid / parsed) down to its valid-or-empty `PartialFileConfig` plus an optional warning. */
function resolveFile(input: ConfigFileInput, label: string): FileResolution {
  if (input.status === "absent") return { config: {}, warning: undefined };
  if (input.status === "invalid") {
    return {
      config: {},
      warning: `${label}: ${input.reason}; ignoring this config file.`,
    };
  }
  const { config, warning } = validateFileConfig(input.value, label);
  return { config: config ?? {}, warning };
}

/**
 * Resolves the effective timeout policy from the built-in fallback plus the
 * global and project config file inputs. Per-key merge, later overriding
 * earlier: built-in fallback -> global file -> project file. Also applies
 * the final default-exceeds-max sanity clamp. See module doc for full rules.
 */
export function resolveTimeoutPolicy(
  globalFile: ConfigFileInput,
  projectFile: ConfigFileInput,
): ResolvedPolicy {
  const warnings: string[] = [];

  const global = resolveFile(globalFile, "Global bash-timeout config");
  if (global.warning) warnings.push(global.warning);

  const project = resolveFile(projectFile, "Project bash-timeout config");
  if (project.warning) warnings.push(project.warning);

  const policy: TimeoutPolicy = {
    defaultTimeoutSeconds:
      project.config.defaultTimeoutSeconds ??
      global.config.defaultTimeoutSeconds ??
      BUILTIN_FALLBACK_POLICY.defaultTimeoutSeconds,
    // `??` can't be used here: an explicit `maxTimeoutSeconds: null` (valid,
    // disables clamping) must be distinguished from "this file didn't set
    // this key" (`undefined`, inherit from the next source down) -- `??`
    // treats both as nullish and would wrongly fall through past an
    // explicit `null`.
    maxTimeoutSeconds:
      project.config.maxTimeoutSeconds !== undefined
        ? project.config.maxTimeoutSeconds
        : global.config.maxTimeoutSeconds !== undefined
          ? global.config.maxTimeoutSeconds
          : BUILTIN_FALLBACK_POLICY.maxTimeoutSeconds,
  };

  if (
    policy.maxTimeoutSeconds !== null &&
    policy.defaultTimeoutSeconds > policy.maxTimeoutSeconds
  ) {
    warnings.push(
      `Resolved defaultTimeoutSeconds (${policy.defaultTimeoutSeconds}) exceeds resolved maxTimeoutSeconds (${policy.maxTimeoutSeconds}); clamping the default down to the max.`,
    );
    policy.defaultTimeoutSeconds = policy.maxTimeoutSeconds;
  }

  return { policy, warnings };
}

/** The subset of pi's built-in `bash` tool input this extension cares about (`command` is passed through untouched). */
export interface BashToolInput {
  command: string;
  timeout?: number;
}

export interface ApplyPolicyResult {
  /** True if `input.timeout` was mutated (filled in with the default, or clamped down to the max). */
  mutated: boolean;
  /** Set only when the change should be surfaced to the user: an explicit, over-max timeout being clamped down overrides model intent. Never set for the silent default-fill-in case. */
  notification?: string;
}

/**
 * Applies a resolved timeout policy to one bash `tool_call`'s input,
 * mutating `input` in place exactly as the runtime `tool_call` handler
 * should:
 *
 *   1. `timeout` omitted -> filled in with `policy.defaultTimeoutSeconds`, silently.
 *   2. `timeout` present, positive/finite, and over `policy.maxTimeoutSeconds`
 *      (when not disabled) -> clamped down, with a one-line notification.
 *   3. `timeout` present but `<= 0` or non-finite -> left untouched, so pi's
 *      own built-in `bash` tool validation rejects it and surfaces the error
 *      to the model as normal.
 *   4. `policy.maxTimeoutSeconds === null` -> case 2 never triggers, no
 *      matter how high the requested timeout is.
 */
export function applyTimeoutPolicy(
  input: BashToolInput,
  policy: TimeoutPolicy,
): ApplyPolicyResult {
  if (input.timeout === undefined) {
    input.timeout = policy.defaultTimeoutSeconds;
    return { mutated: true };
  }

  if (!Number.isFinite(input.timeout) || input.timeout <= 0) {
    return { mutated: false };
  }

  if (
    policy.maxTimeoutSeconds !== null &&
    input.timeout > policy.maxTimeoutSeconds
  ) {
    const requested = input.timeout;
    input.timeout = policy.maxTimeoutSeconds;
    return {
      mutated: true,
      notification: `bash timeout ${requested}s exceeds the configured maximum (${policy.maxTimeoutSeconds}s); clamped down to ${policy.maxTimeoutSeconds}s.`,
    };
  }

  return { mutated: false };
}
