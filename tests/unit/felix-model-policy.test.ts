import assert from "node:assert/strict";
import test from "node:test";
import {
  FELIX_DEFAULT_LUNA_MODEL_ID,
  FELIX_DEFAULT_REASONING_EFFORT,
  getFelixDefaultReasoningEffort,
  getFelixExpertLanes,
  isFelixLunaDefaultEnabled,
  selectFelixModel,
} from "../../server/felix-model-policy";
import { resolveFelixExpertLane, FelixExpertUnavailableError } from "../../server/felix-expert-route";

const metaEnv = { META_PRIMARY_ENABLED: "1", META_API_KEY: "synthetic", FELIX_LUNA_DEFAULT_DISABLED: "1" };
const rollbackEnv = { FELIX_LUNA_DEFAULT_DISABLED: "1" };

test("Felix defaults to gpt-6-luna via OpenAI direct at high reasoning effort when no override is set", () => {
  const context = { tenantId: 1, ownerTenantId: 1, personaId: 2, source: "api-v1", enabled: true };
  assert.equal(isFelixLunaDefaultEnabled({}), true);
  assert.equal(isFelixLunaDefaultEnabled(rollbackEnv), false);
  assert.equal(selectFelixModel("deepseek/deepseek-v4.1-flash", context, {}), FELIX_DEFAULT_LUNA_MODEL_ID);
  assert.equal(selectFelixModel("gpt-5.4", context, {}), FELIX_DEFAULT_LUNA_MODEL_ID);
  assert.equal(selectFelixModel("gpt-5.6-luna", context, {}), FELIX_DEFAULT_LUNA_MODEL_ID);
  assert.equal(getFelixDefaultReasoningEffort("gpt-6-luna", context, {}), FELIX_DEFAULT_REASONING_EFFORT);
  assert.equal(getFelixDefaultReasoningEffort("gpt-6-luna", context, {}), "high");
  assert.equal(getFelixDefaultReasoningEffort("gpt-6-luna", context, rollbackEnv), undefined);
  assert.equal(getFelixDefaultReasoningEffort("gpt-6-luna", { ...context, tenantId: 2 }, {}), undefined);
  assert.equal(getFelixDefaultReasoningEffort("gpt-6-luna", { ...context, personaId: 3 }, {}), undefined);

  const lanes = getFelixExpertLanes(context, {})!;
  assert.deepEqual(lanes, [
    { modelId: "gpt-6-luna", actualModelId: "gpt-6-luna", providerLane: "openai-api", reasoningEffort: "high" },
    { modelId: "gpt-5.6-luna", actualModelId: "gpt-5.6-luna", providerLane: "profundo" },
    { modelId: "gpt-5.4", actualModelId: "gpt-5.4", providerLane: "replit" },
  ]);

  // Explicit stronger selections (including GPT-6.3 Astra) are never overridden.
  assert.equal(selectFelixModel("gpt-6.3-astra", context, {}), "gpt-6.3-astra");
  assert.equal(selectFelixModel("claude-sonnet-5", context, {}), "claude-sonnet-5");
  assert.equal(getFelixExpertLanes({ ...context, model: "gpt-6.3-astra" }, {}), null);
  assert.equal(getFelixExpertLanes({ ...context, model: "claude-opus-5" }, {}), null);
});

test("FELIX_LUNA_DEFAULT_DISABLED=1 restores the previous Profundo/Replit default with no code change", () => {
  const context = { tenantId: 1, ownerTenantId: 1, personaId: 2, source: "api-v1", enabled: true };
  assert.equal(selectFelixModel("deepseek/deepseek-v4.1-flash", context, rollbackEnv), "gpt-5.6-luna");
  assert.equal(selectFelixModel("gpt-5.4", context, rollbackEnv), "gpt-5.6-luna");
  assert.equal(
    selectFelixModel("gpt-5.6-luna", { ...context, content: "Run a comprehensive security audit" }, rollbackEnv),
    "gpt-5.6-sol",
  );
  assert.deepEqual(getFelixExpertLanes(context, rollbackEnv), [
    { modelId: "gpt-5.6-luna", actualModelId: "gpt-5.6-luna", providerLane: "profundo" },
    { modelId: "gpt-5.4", actualModelId: "gpt-5.4", providerLane: "replit" },
  ]);
});

test("Felix rollback mode keeps subscriptions first and admits the existing cheap wallet only as an opted-in last backup", () => {
  const context = { tenantId: 1, ownerTenantId: 1, personaId: 2, source: "api-v1", enabled: true };
  const env = { ...rollbackEnv, META_ENABLED: "0", CHEAPER_INFERENCE_AUTOMATIC_ENABLED: "1",
    CHEAPER_INFERENCE_API_KEY: "offline-fixture" };
  const lanes = getFelixExpertLanes(context, env)!;
  assert.deepEqual(lanes.map(lane => lane.providerLane), ["profundo", "replit", "cheaperinference"]);
  assert.equal(lanes[2].modelId, "cheaperinference/gpt-5.6-luna");
  for (const override of [
    { CHEAPER_INFERENCE_AUTOMATIC_ENABLED: "0" },
    { CHEAPER_INFERENCE_AUTOMATIC_ENABLED: "true" },
    { CHEAPER_INFERENCE_ENABLED: "0" },
    { CHEAPER_INFERENCE_API_KEY: "" },
  ]) {
    assert.deepEqual(getFelixExpertLanes(context, { ...env, ...override })!.map(l => l.providerLane),
      ["profundo", "replit"]);
  }
  assert.equal(getFelixExpertLanes({ ...context, tenantId: 2 }, env), null);
  assert.equal(getFelixExpertLanes({ ...context, personaId: 3 }, env), null);
  assert.equal(getFelixExpertLanes({ ...context, model: "claude-opus-5" }, env), null);
});
test("Felix advances through settled subscription quota rejections to the opted-in exact cheap backup", async () => {
  const lanes = getFelixExpertLanes({
    tenantId: 1, ownerTenantId: 1, personaId: 2, source: "api-v1", enabled: true,
  }, { ...rollbackEnv, META_ENABLED: "0", CHEAPER_INFERENCE_AUTOMATIC_ENABLED: "1",
    CHEAPER_INFERENCE_API_KEY: "offline-fixture" })!;
  const calls: string[] = [];
  const result = await resolveFelixExpertLane(lanes, 0, async lane => {
    calls.push(lane.providerLane);
    if (lane.providerLane !== "cheaperinference") throw Object.assign(new Error("fixture quota rejection"), { status: 429 });
    return { client: {} as never, actualModelId: "gpt-5.6-luna" };
  });
  assert.deepEqual(calls, ["profundo", "replit", "cheaperinference"]);
  assert.equal(result.registryModelId, "cheaperinference/gpt-5.6-luna");
  assert.equal(result.index, 2);
});

test("owner Felix advisory ingress uses approved Meta primary before the two constrained legacy lanes", () => {
  const context = { tenantId: 1, ownerTenantId: 1, personaId: 2, source: "api-v1", enabled: true };
  const lanes = getFelixExpertLanes(context, metaEnv)!;
  assert.deepEqual(lanes.map(l => l.providerLane), ["meta-direct", "profundo", "replit"]);
  assert.equal(lanes[0].modelId, "meta-direct/muse-spark-1.3");
  assert.equal(lanes[0].actualModelId, "muse-spark-1.3");
  const demanding = getFelixExpertLanes({ ...context, content: "Run a complex investigation" }, metaEnv)!;
  assert.equal(demanding[0].actualModelId, "muse-wonder-1.0");
  assert.equal(getFelixExpertLanes({ ...context, tenantId: 9 }, metaEnv), null);
  assert.equal(getFelixExpertLanes({ ...context, personaId: 3 }, metaEnv), null);
  assert.equal(getFelixExpertLanes({ ...context, source: "web" }, metaEnv), null);
  assert.equal(getFelixExpertLanes({ ...context, model: "claude-opus-5-5" }, metaEnv), null);
  for (const env of [rollbackEnv, { ...metaEnv, META_ENABLED: "0" }, { ...metaEnv, META_PRIMARY_ENABLED: "0" }]) {
    assert.deepEqual(getFelixExpertLanes(context, env)!.map(l => l.providerLane), ["profundo", "replit"]);
  }
});
test("owner Felix agent turns prefer Luna subscription with the existing Replit fallback under rollback", () => {
  const context = { tenantId: 1, ownerTenantId: 1, personaId: 2, enabled: true };
  assert.deepEqual(getFelixExpertLanes({ ...context, source: "api-v1" }, rollbackEnv), [
    { modelId: "gpt-5.6-luna", actualModelId: "gpt-5.6-luna", providerLane: "profundo" },
    { modelId: "gpt-5.4", actualModelId: "gpt-5.4", providerLane: "replit" },
  ]);
  assert.equal(getFelixExpertLanes({ ...context, source: "a2a" }, rollbackEnv)?.length, 2);
  assert.equal(getFelixExpertLanes({ ...context, source: "web" }, rollbackEnv), null);
  assert.equal(getFelixExpertLanes({ ...context, source: "api-v1", tenantId: 3 }, rollbackEnv), null);
  assert.equal(getFelixExpertLanes({ ...context, source: "api-v1", personaId: 3 }, rollbackEnv), null);
  assert.equal(getFelixExpertLanes({ ...context, source: "api-v1", enabled: false }, rollbackEnv), null);
});

test("expert route crosses providers without accepting a lower-model substitution", async () => {
  // Generic resolver behavior remains supported; this is NOT Felix's current policy.
  const lanes = [
    { modelId: "gpt-5.6-sol", actualModelId: "gpt-5.6-sol", providerLane: "profundo" as const },
    { modelId: "openference/deepseek-v4-pro", actualModelId: "DeepSeek-V4-Pro", providerLane: "openference" as const },
    { modelId: "grok-4.7", actualModelId: "grok-4.7", providerLane: "xai" as const },
  ];
  const seen: string[] = [];
  const route = await resolveFelixExpertLane(lanes, 0, async (lane) => {
    seen.push(lane.providerLane);
    if (lane.providerLane === "profundo") throw new Error("503");
    return { client: {} as never, actualModelId: "DeepSeek-V4-Pro" };
  });
  assert.equal(route.index, 1);
  assert.equal(route.modelId, "DeepSeek-V4-Pro");
  assert.deepEqual(seen, ["profundo", "openference"]);
  const third = await resolveFelixExpertLane(lanes, 0, async (lane) => {
    if (lane.providerLane !== "xai") throw new Error("unavailable");
    return { client: {} as never, actualModelId: "grok-4.7" };
  });
  assert.equal(third.index, 2);
  assert.equal(third.modelId, "grok-4.7");
  await assert.rejects(
    resolveFelixExpertLane(lanes, 0, async () => ({ client: {} as never, actualModelId: "gpt-5.4" })),
    FelixExpertUnavailableError,
  );
  await assert.rejects(
    resolveFelixExpertLane(lanes, 3, async () => { throw new Error("should not run"); }),
    FelixExpertUnavailableError,
  );
});

test("Felix's subscription-first route detects substitution and exhausts without a new paid provider under rollback", async () => {
  const lanes = getFelixExpertLanes({ tenantId: 1, ownerTenantId: 1, personaId: 2, source: "api-v1", enabled: true }, rollbackEnv)!;
  const resolved = await resolveFelixExpertLane(lanes, 0, async () =>
    ({ client: {} as never, actualModelId: "gpt-5.4" }));
  assert.equal(resolved.registryModelId, "gpt-5.4");
  assert.equal(resolved.index, 1);
  const seen: string[] = [];
  await assert.rejects(resolveFelixExpertLane(lanes, 0, async (lane) => {
    seen.push(lane.providerLane);
    throw new Error("Replit unavailable");
  }), FelixExpertUnavailableError);
  assert.deepEqual(seen, ["profundo", "replit"]);
  await assert.rejects(resolveFelixExpertLane(lanes, 0, async () =>
    ({ client: {} as never, actualModelId: "gpt-5.6-sol" })), FelixExpertUnavailableError);
  await assert.rejects(resolveFelixExpertLane(lanes, 2, async () => {
    assert.fail("must not retry inference or choose another provider");
  }), FelixExpertUnavailableError);
});

test("expert resolution logs only allowlisted local failure reasons, never error payloads", async () => {
  const original = console.warn;
  const logs: string[] = [];
  console.warn = message => { logs.push(String(message)); };
  try {
    for (const code of ["PROFUNDO_DISABLED", "constructor", "private-value"]) {
      await assert.rejects(resolveFelixExpertLane([
        { modelId: "gpt-5.6-luna", actualModelId: "gpt-5.6-luna", providerLane: "profundo" },
      ], 0, async () => { throw Object.assign(new Error("private-provider-payload"), { code }); }),
      FelixExpertUnavailableError);
    }
  } finally { console.warn = original; }
  assert.match(logs[0], /\(disabled\)/);
  assert.match(logs[1], /\(unclassified\)/);
  assert.match(logs[2], /\(unclassified\)/);
  assert.ok(logs.every(log => !log.includes("private-")));
});

const owner = { tenantId: 1, ownerTenantId: 1, personaId: 2 };

test("owner Felix's default Flash or gpt-5.4 route is lifted to gpt-6-luna without changing others", () => {
  assert.equal(selectFelixModel("deepseek/deepseek-v4.1-flash", owner, {}), "gpt-6-luna");
  assert.equal(selectFelixModel("gpt-5.4", owner, {}), "gpt-6-luna");
  assert.equal(selectFelixModel("deepseek/deepseek-v4.1-flash", owner, rollbackEnv), "gpt-5.6-luna");
  assert.equal(selectFelixModel("gpt-5.4", owner, rollbackEnv), "gpt-5.6-luna");
  assert.equal(selectFelixModel("deepseek/deepseek-v4.1-flash", { ...owner, tenantId: 3 }, {}), "deepseek/deepseek-v4.1-flash");
  assert.equal(selectFelixModel("deepseek/deepseek-v4.1-flash", { ...owner, personaId: 4 }, {}), "deepseek/deepseek-v4.1-flash");
});

test("legacy Felix Flash thread gets gpt-6-luna default while an explicit stronger choice remains intact", () => {
  assert.equal(selectFelixModel("deepseek/deepseek-v4.1-flash", owner, {}), "gpt-6-luna");
  assert.equal(selectFelixModel("gpt-5.4", owner, {}), "gpt-6-luna");
  assert.equal(selectFelixModel("claude-sonnet-5", owner, {}), "claude-sonnet-5");
  assert.equal(selectFelixModel("gpt-5.6-luna", owner, {}), "gpt-6-luna");
  assert.equal(selectFelixModel("gpt-5.6-luna", owner, rollbackEnv), "gpt-5.6-luna");
  assert.equal(selectFelixModel("deepseek/deepseek-v4.1-flash", { ...owner, enabled: false }, {}), "deepseek/deepseek-v4.1-flash");
  assert.equal(selectFelixModel("gpt-5.4", { ...owner, enabled: false }, {}), "gpt-5.4");
});