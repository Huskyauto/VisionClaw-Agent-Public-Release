import assert from "node:assert/strict";
import test from "node:test";
import { selectOwnerWorkModel, getFelixExpertLanes } from "../../server/felix-model-policy";

const owner = { tenantId: 1, ownerTenantId: 1, personaId: 2, enabled: true };
const rollbackEnv = { FELIX_LUNA_DEFAULT_DISABLED: "1" };

test("routine owner work lifts Felix and non-Felix personas to gpt-6-luna with separate one-switch rollbacks", () => {
  assert.equal(selectOwnerWorkModel("deepseek/deepseek-v4.1-flash", { ...owner, personaId: 2 }, {}), "gpt-6-luna");
  for (const personaId of [3, 16, null]) {
    assert.equal(selectOwnerWorkModel("deepseek/deepseek-v4.1-flash", { ...owner, personaId }, {}), "gpt-6-luna");
    assert.equal(
      selectOwnerWorkModel("deepseek/deepseek-v4.1-flash", { ...owner, personaId }, { CHAT_LUNA_DEFAULT_DISABLED: "1" }),
      "gpt-5.6-luna",
    );
  }
  assert.equal(selectOwnerWorkModel("deepseek/deepseek-v4.1-flash", { ...owner, personaId: 2 }, rollbackEnv), "gpt-5.6-luna");
});

test("demanding owner work stays on Luna, uses Sol only under rollback, without overriding stronger explicit choices", () => {
  const context = { ...owner, content: "Perform a comprehensive security audit and investigate tenant isolation across multiple modules." };
  assert.equal(selectOwnerWorkModel("gpt-5.6-luna", context, {}), "gpt-6-luna");
  assert.equal(selectOwnerWorkModel("gpt-5.6-luna", context, rollbackEnv), "gpt-5.6-sol");
  assert.equal(selectOwnerWorkModel("gpt-5.6-luna", { ...context, personaId: 3 }, {}), "gpt-6-luna");
  assert.equal(selectOwnerWorkModel("gpt-6-luna", { ...context, personaId: 3 }, {}), "gpt-6-luna");
  assert.equal(selectOwnerWorkModel("gpt-5.6-luna", { ...context, personaId: 3 }, { CHAT_LUNA_DEFAULT_DISABLED: "1" }), "gpt-5.6-sol");
  assert.equal(selectOwnerWorkModel("claude-sonnet-5", context, {}), "claude-sonnet-5");
});

test("tenant boundaries and reversible off switches retain the saved choice", () => {
  const saved = "deepseek/deepseek-v4.1-flash";
  assert.equal(selectOwnerWorkModel(saved, { ...owner, tenantId: 3 }, {}), saved);
  assert.equal(selectOwnerWorkModel(saved, { ...owner, enabled: false }, {}), saved);
  assert.equal(selectOwnerWorkModel(saved, { ...owner, tenantId: 0, ownerTenantId: 0 }, {}), saved);
});

test("Spark expert routes default to gpt-6-luna via OpenAI direct and restore Profundo/Replit under rollback", () => {
  const defaultLanes = getFelixExpertLanes({ ...owner, source: "api-v1", model: "gpt-5.6-luna" }, {})!;
  assert.deepEqual(defaultLanes.map(lane => [lane.modelId, lane.providerLane, lane.reasoningEffort]), [
    ["gpt-6-luna", "openai-api", "high"],
    ["gpt-5.6-luna", "profundo", undefined],
    ["gpt-5.4", "replit", undefined],
  ]);
  const rollbackRoutine = getFelixExpertLanes({ ...owner, source: "api-v1", model: "gpt-5.6-luna" }, rollbackEnv)!;
  assert.deepEqual(rollbackRoutine.map(lane => [lane.modelId, lane.providerLane]), [
    ["gpt-5.6-luna", "profundo"], ["gpt-5.4", "replit"],
  ]);
  const rollbackHard = getFelixExpertLanes({ ...owner, source: "a2a", content: "Comprehensive security audit of tenant isolation" }, rollbackEnv)!;
  assert.equal(rollbackHard[0].modelId, "gpt-5.6-sol");
  assert.equal(rollbackRoutine.some(lane => ["xai", "openrouter", "openai-api"].includes(lane.providerLane)), false);
  assert.equal(getFelixExpertLanes({ ...owner, source: "api-v1", model: "claude-sonnet-5" }, {}), null);
});
