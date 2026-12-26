import assert from "node:assert/strict";
import test from "node:test";
import { MODEL_REGISTRY, getMaxOutputTokens, isOwnerOnlyFinalDecisionModel } from "../../server/model-registry";
import { estimateCostUsd } from "../../server/agentic/cost-ledger";
import { getAvailableModelsForTenant, getClientForModel } from "../../server/providers";
import { paidStreamRecoveryPolicy } from "../../server/lib/stream-create-timeout";
import { createGpt63Completion, type Gpt63ModelId } from "../../server/lib/gpt-6-3";
import { withTenantContext } from "../../server/lib/tenant-context";
import { storage } from "../../server/storage";
import { db } from "../../server/db";
import { readFileSync } from "node:fs";

const ASTRA_63: Gpt63ModelId = "gpt-6.3-astra";
const request = (model: Gpt63ModelId) => ({
  model, messages: [{ role: "user", content: "Summarize the provided text." }], max_tokens: 4096,
});
const grants = { explicitOwnerSelection: true, platformAdminVerified: true, meteredOverride: true };

test("GPT-6.3 Astra is a budgeted owner choice, not a recoverable paid default", async () => {
  const model = MODEL_REGISTRY.find(entry => entry.id === ASTRA_63);
  assert.equal(model?.label, "GPT-6.3 Astra");
  assert.equal(model?.provider, "openai");
  assert.equal(model?.tier, "powerful");
  assert.equal(model?.costClass, "paid");
  assert.equal(isOwnerOnlyFinalDecisionModel(ASTRA_63), true);
  assert.equal(getMaxOutputTokens(ASTRA_63), 128000);
  assert.equal(estimateCostUsd(ASTRA_63, 100000, 100000), 4.8);
  assert.equal(estimateCostUsd(ASTRA_63, 300000, 100000), 10.8);
  assert.deepEqual(paidStreamRecoveryPolicy(ASTRA_63, 100), { creationTimeoutMs: 305_000, allowRecovery: false });
  // Owner-authorized standing frontier jury seat 2 (Bob 2026-12-21): gpt-6.3-astra
  // is present in data/model-tiers.json under the owner-only openai-api jury lane.
  assert.equal(readFileSync("data/model-tiers.json", "utf8").includes(ASTRA_63), true);
  await assert.rejects(() => getClientForModel(ASTRA_63, 2, grants), /explicit owner selection/);
});

test("the owner model picker exposes GPT-6.3 Astra and the kill switch or missing key hides it", async () => {
  const originalList = storage.getProviderKeys;
  const originalExecute = db.execute;
  const key = process.env.OPENAI_API_KEY;
  const disabled = process.env.OPENAI_GPT_63_DISABLED;
  const cheaper = process.env.CHEAPER_INFERENCE_ENABLED;
  storage.getProviderKeys = (async () => [{ provider: "anthropic", enabled: true }] as Awaited<ReturnType<typeof originalList>>);
  db.execute = (async () => ({ rows: [] })) as unknown as typeof originalExecute;
  process.env.OPENAI_API_KEY = "sk-fake-no-network";
  process.env.CHEAPER_INFERENCE_ENABLED = "0";
  delete process.env.OPENAI_GPT_63_DISABLED;
  const discover = async (tenant: number, admin: boolean) => (await getAvailableModelsForTenant(tenant, admin))
    .filter(model => model.id === ASTRA_63).map(model => model.id);
  try {
    assert.deepEqual(await discover(1, true), [ASTRA_63]);
    assert.deepEqual(await discover(1, false), []);
    assert.deepEqual(await discover(2, false), []);
    assert.deepEqual(await discover(2, true), []);
    process.env.OPENAI_GPT_63_DISABLED = "1";
    assert.deepEqual(await discover(1, true), []);
    delete process.env.OPENAI_GPT_63_DISABLED;
    delete process.env.OPENAI_API_KEY;
    assert.deepEqual(await discover(1, true), []);
  } finally {
    storage.getProviderKeys = originalList;
    db.execute = originalExecute;
    for (const [name, value] of [["OPENAI_API_KEY", key], ["OPENAI_GPT_63_DISABLED", disabled],
      ["CHEAPER_INFERENCE_ENABLED", cheaper]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("verified owner gets an exact chat-only client; denied, foreign, disabled and keyless requests cannot dispatch", async () => {
  const key = process.env.OPENAI_API_KEY;
  const disabled = process.env.OPENAI_GPT_63_DISABLED;
  process.env.OPENAI_API_KEY = "sk-fake-no-network";
  delete process.env.OPENAI_GPT_63_DISABLED;
  const unlimited = process.env.OWNER_UNLIMITED_MODE;
  try {
    // Unlimited mode opens this to the owner tenant only.
    process.env.OWNER_UNLIMITED_MODE = "1";
    assert.equal((await getClientForModel(ASTRA_63, 1, {})).actualModelId, ASTRA_63);
    await assert.rejects(() => getClientForModel(ASTRA_63, 2, {}), /explicit owner selection/);
    delete process.env.OWNER_UNLIMITED_MODE;
    for (const options of [
      {}, { ...grants, costExemptLane: true }, { ...grants, forbidMeteredFallback: true },
      { ...grants, providerLane: "openai-api" as const }, { ...grants, allowMeteredFallback: false },
    ]) await assert.rejects(() => getClientForModel(ASTRA_63, 1, options), /explicit owner selection/);
    const selected = await getClientForModel(ASTRA_63, 1, grants);
    assert.equal(selected.actualModelId, ASTRA_63);
    assert.deepEqual(Object.keys(selected.client), ["chat"]);
    await assert.rejects(() => withTenantContext({ tenantId: 2, source: "explicit" },
      () => selected.client.chat.completions.create(request(ASTRA_63) as any) as any), /current owner tenant/);
    process.env.OPENAI_GPT_63_DISABLED = "1";
    await assert.rejects(() => getClientForModel(ASTRA_63, 1, grants), /disabled/);
    await assert.rejects(() => withTenantContext({ tenantId: 1, source: "explicit" },
      () => selected.client.chat.completions.create(request(ASTRA_63) as any) as any), /enabled direct OpenAI/);
    delete process.env.OPENAI_GPT_63_DISABLED;
    delete process.env.OPENAI_API_KEY;
    await assert.rejects(() => getClientForModel(ASTRA_63, 1, grants), /unavailable/);
    await assert.rejects(() => withTenantContext({ tenantId: 1, source: "explicit" },
      () => selected.client.chat.completions.create(request(ASTRA_63) as any) as any), /enabled direct OpenAI/);
  } finally {
    for (const [name, value] of [["OPENAI_API_KEY", key], ["OPENAI_GPT_63_DISABLED", disabled],
      ["OWNER_UNLIMITED_MODE", unlimited]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

function fixture(model: Gpt63ModelId, failure?: "wrong-model" | "ledger" | "usage" | "budget" | "overrun" | "disabled") {
  const events: string[] = [];
  const completion = createGpt63Completion(model, 1, {
    checkAccess() {
      if (failure === "disabled" && events.includes("reserve")) throw new Error("disabled while reserving");
    },
    async reserve({ maximumCostCents }) {
      events.push("reserve");
      assert.ok(maximumCostCents > 0 && maximumCostCents < 100);
      if (failure === "budget") throw new Error("budget exhausted");
      return { id: 1, attemptKey: "test" };
    },
    async create(payload, options) {
      events.push("dispatch");
      assert.equal(payload.model, model);
      assert.equal(payload.service_tier, "default");
      assert.equal(payload.max_completion_tokens, 4096);
      assert.equal("max_tokens" in payload || "temperature" in payload, false);
      assert.equal(options.maxRetries, 0);
      assert.equal("headers" in options, false);
      const identity = failure === "wrong-model" ? "gpt-6.2-astra" : model;
      const usage = failure === "usage" ? undefined : {
        prompt_tokens: 100, completion_tokens: failure === "overrun" ? 128000 : 25,
        prompt_tokens_details: { cached_tokens: 50, cache_write_tokens: 10 },
      };
      if (!payload.stream) return {
        model: identity, choices: [{ message: { content: "answer" }, finish_reason: "stop" }], usage,
      };
      assert.deepEqual(payload.stream_options, { include_usage: true });
      return (async function* () {
        yield { model: identity, choices: [{ delta: { content: "answer" }, finish_reason: null }] };
        yield { model: identity, choices: [{ delta: {}, finish_reason: "stop" }] };
        yield { model: identity, choices: [], usage };
      })();
    },
    estimate: estimateCostUsd,
    async record(entry) {
      events.push("record");
      assert.equal(entry.tenantId, 1);
      assert.equal(entry.model, model);
      assert.ok(entry.costUsd > 0);
      return failure !== "ledger";
    },
    async settle({ actualCostCents }) {
      assert.equal(actualCostCents, failure === "disabled" ? 0 : 1);
      events.push("settle");
    },
    async observeOverrun({ observedCostCents }) {
      assert.ok(observedCostCents > 0);
      events.push("overrun");
    },
  });
  return { events, completion };
}

test("streamed and nonstreamed answers are released only after reservation, exact dispatch and settlement", async () => {
  const nonstream = fixture(ASTRA_63);
  const response = await nonstream.completion({ ...request(ASTRA_63), temperature: 0.2 });
  assert.equal(response.model, ASTRA_63);
  assert.deepEqual(nonstream.events, ["reserve", "dispatch", "record", "settle"]);
  const streamed = fixture(ASTRA_63);
  const stream = await streamed.completion({ ...request(ASTRA_63), stream: true });
  assert.deepEqual(streamed.events, nonstream.events);
  const chunks = [];
  for await (const part of stream) chunks.push(part);
  assert.equal(chunks.length, 3);
});

test("invalid spending and model overrides never reach reservation or transport", async () => {
  const f = fixture(ASTRA_63);
  for (const invalid of [
    { model: "gpt-6.2-astra" }, { max_tokens: Infinity }, { max_completion_tokens: 128001 },
    { n: 2 }, { service_tier: "priority" }, { reasoning_effort: "none" },
    { extra_body: { model: "gpt-6.2-astra" } }, { tools: [{ type: "web_search" }] },
  ]) await assert.rejects(() => f.completion({ ...request(ASTRA_63), ...invalid }));
  assert.deepEqual(f.events, []);
});

test("denied or ambiguous paid work releases no output and never replays its dispatch", async () => {
  for (const failure of ["wrong-model", "ledger", "usage", "budget", "overrun", "disabled"] as const) {
    const f = fixture(ASTRA_63, failure);
    await assert.rejects(() => f.completion({ ...request(ASTRA_63), stream: true }));
    if (failure === "budget" || failure === "disabled") {
      assert.deepEqual(f.events, failure === "budget" ? ["reserve"] : ["reserve", "settle"]);
    } else {
      await assert.rejects(() => f.completion(request(ASTRA_63)), /no replay/);
      assert.equal(f.events.filter(e => e === "dispatch").length, 1);
      assert.equal(f.events.includes("settle"), failure === "wrong-model");
      assert.equal(f.events.includes("overrun"), failure === "overrun");
    }
  }
});
