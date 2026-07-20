import assert from "node:assert/strict";
import { test } from "node:test";
import {
  absentConfigFile,
  applyTimeoutPolicy,
  type BashToolInput,
  BUILTIN_FALLBACK_POLICY,
  invalidConfigFile,
  parsedConfigFile,
  resolveTimeoutPolicy,
  type TimeoutPolicy,
} from "../extensions/policy.ts";

test("resolveTimeoutPolicy: both files absent falls back to built-in defaults", () => {
  const { policy, warnings } = resolveTimeoutPolicy(
    absentConfigFile(),
    absentConfigFile(),
  );
  assert.deepEqual(policy, BUILTIN_FALLBACK_POLICY);
  assert.deepEqual(warnings, []);
});

test("resolveTimeoutPolicy: malformed global file (bad shape) falls back and warns", () => {
  const { policy, warnings } = resolveTimeoutPolicy(
    parsedConfigFile("not an object"),
    absentConfigFile(),
  );
  assert.deepEqual(policy, BUILTIN_FALLBACK_POLICY);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Global bash-timeout config/);
});

test("resolveTimeoutPolicy: malformed project file (out-of-range number) falls back and warns", () => {
  const { policy, warnings } = resolveTimeoutPolicy(
    absentConfigFile(),
    parsedConfigFile({ defaultTimeoutSeconds: -5 }),
  );
  assert.deepEqual(policy, BUILTIN_FALLBACK_POLICY);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Project bash-timeout config/);
  assert.match(warnings[0], /defaultTimeoutSeconds/);
});

test("resolveTimeoutPolicy: invalid JSON (parse-error marker) falls back and warns", () => {
  const { policy, warnings } = resolveTimeoutPolicy(
    invalidConfigFile("Failed to parse foo.json as JSON: Unexpected token"),
    absentConfigFile(),
  );
  assert.deepEqual(policy, BUILTIN_FALLBACK_POLICY);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Global bash-timeout config/);
  assert.match(warnings[0], /Unexpected token/);
});

test("resolveTimeoutPolicy: whole-file fallback discards every key from that file, not just the invalid one", () => {
  // maxTimeoutSeconds here is otherwise valid, but the whole file must still
  // be discarded because defaultTimeoutSeconds is invalid.
  const { policy } = resolveTimeoutPolicy(
    absentConfigFile(),
    parsedConfigFile({ defaultTimeoutSeconds: 0, maxTimeoutSeconds: 42 }),
  );
  assert.equal(
    policy.maxTimeoutSeconds,
    BUILTIN_FALLBACK_POLICY.maxTimeoutSeconds,
  );
});

test("resolveTimeoutPolicy: per-key merge across global/project, later overriding earlier", () => {
  const global = parsedConfigFile({
    defaultTimeoutSeconds: 30,
    maxTimeoutSeconds: 300,
  });
  // Project only overrides defaultTimeoutSeconds; maxTimeoutSeconds should
  // still be inherited from the global file.
  const project = parsedConfigFile({ defaultTimeoutSeconds: 60 });
  const { policy, warnings } = resolveTimeoutPolicy(global, project);
  assert.deepEqual(policy, {
    defaultTimeoutSeconds: 60,
    maxTimeoutSeconds: 300,
  });
  assert.deepEqual(warnings, []);
});

test("resolveTimeoutPolicy: project maxTimeoutSeconds: null disables clamping, valid not an error", () => {
  const global = parsedConfigFile({
    defaultTimeoutSeconds: 30,
    maxTimeoutSeconds: 300,
  });
  const project = parsedConfigFile({ maxTimeoutSeconds: null });
  const { policy, warnings } = resolveTimeoutPolicy(global, project);
  assert.deepEqual(policy, {
    defaultTimeoutSeconds: 30,
    maxTimeoutSeconds: null,
  });
  assert.deepEqual(warnings, []);
});

test("resolveTimeoutPolicy: defaultTimeoutSeconds: null is invalid and triggers whole-file fallback", () => {
  const { policy, warnings } = resolveTimeoutPolicy(
    parsedConfigFile({ defaultTimeoutSeconds: null, maxTimeoutSeconds: 300 }),
    absentConfigFile(),
  );
  assert.deepEqual(policy, BUILTIN_FALLBACK_POLICY);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /defaultTimeoutSeconds/);
});

test("resolveTimeoutPolicy: default-exceeds-max sanity clamp, with warning", () => {
  const global = parsedConfigFile({
    defaultTimeoutSeconds: 1000,
    maxTimeoutSeconds: 500,
  });
  const { policy, warnings } = resolveTimeoutPolicy(global, absentConfigFile());
  assert.deepEqual(policy, {
    defaultTimeoutSeconds: 500,
    maxTimeoutSeconds: 500,
  });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /clamping the default down to the max/);
});

test("resolveTimeoutPolicy: default-exceeds-max clamp does not trigger when max is disabled (null)", () => {
  const global = parsedConfigFile({
    defaultTimeoutSeconds: 100000,
    maxTimeoutSeconds: null,
  });
  const { policy, warnings } = resolveTimeoutPolicy(global, absentConfigFile());
  assert.deepEqual(policy, {
    defaultTimeoutSeconds: 100000,
    maxTimeoutSeconds: null,
  });
  assert.deepEqual(warnings, []);
});

// --- applyTimeoutPolicy (per-call mutation logic) ---

const policy: TimeoutPolicy = {
  defaultTimeoutSeconds: 120,
  maxTimeoutSeconds: 600,
};

test("applyTimeoutPolicy: omitted timeout is filled in silently", () => {
  const input: BashToolInput = { command: "echo hi" };
  const result = applyTimeoutPolicy(input, policy);
  assert.equal(input.timeout, 120);
  assert.equal(result.mutated, true);
  assert.equal(result.notification, undefined);
});

test("applyTimeoutPolicy: explicit timeout within bounds is left untouched", () => {
  const input: BashToolInput = { command: "echo hi", timeout: 60 };
  const result = applyTimeoutPolicy(input, policy);
  assert.equal(input.timeout, 60);
  assert.equal(result.mutated, false);
  assert.equal(result.notification, undefined);
});

test("applyTimeoutPolicy: explicit timeout over max is clamped down, with a notification", () => {
  const input: BashToolInput = { command: "echo hi", timeout: 6000 };
  const result = applyTimeoutPolicy(input, policy);
  assert.equal(input.timeout, 600);
  assert.equal(result.mutated, true);
  assert.match(result.notification ?? "", /clamped down to 600s/);
});

test("applyTimeoutPolicy: zero timeout is left untouched for pi's own validation to reject", () => {
  const input: BashToolInput = { command: "echo hi", timeout: 0 };
  const result = applyTimeoutPolicy(input, policy);
  assert.equal(input.timeout, 0);
  assert.equal(result.mutated, false);
  assert.equal(result.notification, undefined);
});

test("applyTimeoutPolicy: negative timeout is left untouched for pi's own validation to reject", () => {
  const input: BashToolInput = { command: "echo hi", timeout: -5 };
  const result = applyTimeoutPolicy(input, policy);
  assert.equal(input.timeout, -5);
  assert.equal(result.mutated, false);
});

test("applyTimeoutPolicy: non-finite timeout is left untouched for pi's own validation to reject", () => {
  const input: BashToolInput = {
    command: "echo hi",
    timeout: Number.POSITIVE_INFINITY,
  };
  const result = applyTimeoutPolicy(input, policy);
  assert.equal(input.timeout, Number.POSITIVE_INFINITY);
  assert.equal(result.mutated, false);
});

test("applyTimeoutPolicy: no clamping when maxTimeoutSeconds is disabled (null), however high the requested timeout", () => {
  const unbounded: TimeoutPolicy = {
    defaultTimeoutSeconds: 120,
    maxTimeoutSeconds: null,
  };
  const input: BashToolInput = { command: "echo hi", timeout: 10_000_000 };
  const result = applyTimeoutPolicy(input, unbounded);
  assert.equal(input.timeout, 10_000_000);
  assert.equal(result.mutated, false);
  assert.equal(result.notification, undefined);
});
