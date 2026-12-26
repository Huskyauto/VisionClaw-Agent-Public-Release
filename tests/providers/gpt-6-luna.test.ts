import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { MODEL_REGISTRY, getMaxOutputTokens, isOwnerOnlyFinalDecisionModel } from "../../server/model-registry";
import { estimateCostUsd, verifiedMaximumCompletionCost } from "../../server/agentic/cost-ledger";
import { getContextWindow } from "../../server/context-window-guard";
import { getAvailableModelsForTenant, getClientForModel, providerLaneCanServeModel } from "../../server/providers";
import {
  GPT_6_LUNA_CONTEXT_WINDOW,
  GPT_6_LUNA_MAX_OUTPUT_TOKENS,
  GPT_6_LUNA_MODEL_ID,
  GPT_6_LUNA_REASONING_EFFORTS,
  gpt6LunaReady,
  isGpt6LunaDisabled,
  prepareGpt6LunaRequest,
  wrapGpt6LunaClient,
} from "../../server/lib/gpt-6-luna";
import { storage } from "../../server/storage";
import { db } from "../../server/db";

test("gpt-6-luna registry, limits, context window guard, and cost ledger match verified facts", () => {
  const entry = MODEL_REGISTRY.find((m) => m.id === GPT_6_LUNA_MODEL_ID);
  assert.ok(entry, "gpt-6-luna must exist in MODEL_REGISTRY");
  assert.equal(entry.provider, "openai");
  assert.equal(entry.costClass, "cheap");
  assert.equal(isOwnerOnlyFinalDecisionModel(GPT_6_LUNA_MODEL_ID), false, "gpt-6-luna must NOT be owner-only");
  assert.equal(getMaxOutputTokens(GPT_6_LUNA_MODEL_ID), GPT_6_LUNA_MAX_OUTPUT_TOKENS);
  assert.equal(getMaxOutputTokens(GPT_6_LUNA_MODEL_ID), 128_000);
  assert.equal(getContextWindow(GPT_6_LUNA_MODEL_ID), GPT_6_LUNA_CONTEXT_WINDOW);
  assert.equal(getContextWindow(GPT_6_LUNA_MODEL_ID), 1_050_000);
  assert.equal(providerLaneCanServeModel("openai-api", GPT_6_LUNA_MODEL_ID), true);

  // Verified short-context rates (<= 272K input): $0.10/M input, $0.01/M cached input, $0.125/M cache write, $0.50/M output
  assert.equal(Number(estimateCostUsd(GPT_6_LUNA_MODEL_ID, 100_000, 0).toFixed(6)), 0.01);
  assert.equal(Number(estimateCostUsd(GPT_6_LUNA_MODEL_ID, 100_000, 0, 100_000, 0).toFixed(6)), 0.001);
  assert.equal(Number(estimateCostUsd(GPT_6_LUNA_MODEL_ID, 100_000, 0, 0, 100_000).toFixed(6)), 0.0125);
  assert.equal(Number(estimateCostUsd(GPT_6_LUNA_MODEL_ID, 0, 100_000).toFixed(6)), 0.05);

  // Boundary <= 272K stays short-context; > 272K applies 2x input and 1.5x output
  assert.equal(Number(estimateCostUsd(GPT_6_LUNA_MODEL_ID, 272_000, 100_000).toFixed(6)), 0.0772);
  assert.equal(Number(estimateCostUsd(GPT_6_LUNA_MODEL_ID, 300_000, 100_000).toFixed(6)), 0.135);
  assert.equal(Number(estimateCostUsd(GPT_6_LUNA_MODEL_ID, 1_000_000, 0).toFixed(6)), 0.2);
  assert.ok(verifiedMaximumCompletionCost(GPT_6_LUNA_MODEL_ID, 10_000, 4_096) > 0);
});

test("gpt-6-luna Standard tier and reasoning effort validation accept none/low/medium/high/xhigh/max and reject invalid values", () => {
  for (const effort of GPT_6_LUNA_REASONING_EFFORTS) {
    const prepared = prepareGpt6LunaRequest({
      model: GPT_6_LUNA_MODEL_ID,
      messages: [{ role: "user", content: "hello" }],
      reasoning_effort: effort,
      max_tokens: 4096,
    });
    assert.equal(prepared.service_tier, "default");
    assert.equal(prepared.reasoning_effort, effort);
    assert.equal(prepared.max_completion_tokens, 4096);
    assert.equal("max_tokens" in prepared, false);
  }
  assert.deepEqual([...GPT_6_LUNA_REASONING_EFFORTS], ["none", "low", "medium", "high", "xhigh", "max"]);

  assert.throws(
    () => prepareGpt6LunaRequest({ model: GPT_6_LUNA_MODEL_ID, reasoning_effort: "ultra" }),
    /reasoning_effort/,
  );
  assert.throws(
    () => prepareGpt6LunaRequest({ model: GPT_6_LUNA_MODEL_ID, service_tier: "priority" }),
    /Standard service_tier/,
  );
  assert.throws(
    () => prepareGpt6LunaRequest({ model: GPT_6_LUNA_MODEL_ID, max_completion_tokens: 128_001 }),
    /128000/,
  );
});

test("OPENAI_GPT_6_LUNA_DISABLED kill switch fails closed at discovery, client resolution, and dispatch", async () => {
  const prevDisabled = process.env.OPENAI_GPT_6_LUNA_DISABLED;
  const prevKey = process.env.OPENAI_API_KEY;
  const originalList = storage.getProviderKeys;
  const originalTenantKey = storage.getTenantProviderKey;
  const originalExecute = db.execute;

  storage.getProviderKeys = (async () => [
    { provider: "openai", enabled: true, apiKey: "encrypted-stub" },
  ] as unknown as Awaited<ReturnType<typeof originalList>>);
  storage.getTenantProviderKey = (async () => null);
  db.execute = (async () => ({ rows: [] })) as unknown as typeof originalExecute;
  process.env.OPENAI_API_KEY = "sk-fake-offline-test";

  try {
    delete process.env.OPENAI_GPT_6_LUNA_DISABLED;
    assert.equal(isGpt6LunaDisabled(), false);
    assert.equal(gpt6LunaReady(), true);

    // Visible to BOTH admin and non-admin tenants when OpenAI is enabled (not owner-only).
    const adminModels = await getAvailableModelsForTenant(1, true);
    const tenantModels = await getAvailableModelsForTenant(2, false);
    assert.ok(adminModels.some((m) => m.id === GPT_6_LUNA_MODEL_ID));
    assert.ok(tenantModels.some((m) => m.id === GPT_6_LUNA_MODEL_ID));

    // Toggle kill switch ON -> fails closed everywhere.
    process.env.OPENAI_GPT_6_LUNA_DISABLED = "1";
    assert.equal(isGpt6LunaDisabled(), true);
    assert.equal(gpt6LunaReady(), false);

    const adminAfter = await getAvailableModelsForTenant(1, true);
    const tenantAfter = await getAvailableModelsForTenant(2, false);
    assert.equal(adminAfter.some((m) => m.id === GPT_6_LUNA_MODEL_ID), false);
    assert.equal(tenantAfter.some((m) => m.id === GPT_6_LUNA_MODEL_ID), false);

    await assert.rejects(
      () => getClientForModel(GPT_6_LUNA_MODEL_ID, 1, { meteredOverride: true }),
      /OPENAI_GPT_6_LUNA_DISABLED/,
    );
    await assert.rejects(
      () => getClientForModel(`openai/${GPT_6_LUNA_MODEL_ID}`, 1, { meteredOverride: true }),
      /OPENAI_GPT_6_LUNA_DISABLED/,
    );
    await assert.rejects(
      () => getClientForModel(GPT_6_LUNA_MODEL_ID, 1, { providerLane: "openai-api", meteredOverride: true }),
      /OPENAI_GPT_6_LUNA_DISABLED/,
    );

    // Dispatch-time kill switch re-check on a previously constructed facade.
    let networkCalled = false;
    let disabledFlag = false;
    const fakeClient = {
      chat: {
        completions: {
          create: async (params: any) => {
            networkCalled = true;
            return { model: params.model, service_tier: params.service_tier };
          },
        },
      },
    } as any;
    const wrapped = wrapGpt6LunaClient(fakeClient, () => disabledFlag);
    disabledFlag = true;
    await assert.rejects(
      () => wrapped.chat.completions.create({ model: GPT_6_LUNA_MODEL_ID, messages: [{ role: "user", content: "hi" }] }),
      /OPENAI_GPT_6_LUNA_DISABLED/,
    );
    assert.equal(networkCalled, false);

    disabledFlag = false;
    const ok: any = await wrapped.chat.completions.create({
      model: GPT_6_LUNA_MODEL_ID,
      messages: [{ role: "user", content: "hi" }],
      reasoning_effort: "high",
    } as any);
    assert.equal(networkCalled, true);
    assert.equal(ok.service_tier, "default");
  } finally {
    storage.getProviderKeys = originalList;
    storage.getTenantProviderKey = originalTenantKey;
    db.execute = originalExecute;
    if (prevDisabled === undefined) delete process.env.OPENAI_GPT_6_LUNA_DISABLED;
    else process.env.OPENAI_GPT_6_LUNA_DISABLED = prevDisabled;
    if (prevKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevKey;
  }
});

test("GPT-6 Luna documentation states plainly that it is a general metered workhorse and not owner-only", () => {
  const doc = readFileSync("docs/gpt-6-luna.md", "utf8");
  assert.match(doc, /general metered workhorse/i);
  assert.match(doc, /not owner-only/i);
  assert.match(doc, /OPENAI_GPT_6_LUNA_DISABLED/);
  assert.match(doc, /FELIX_LUNA_DEFAULT_DISABLED/);
  assert.match(doc, /\$0\.25\/day/);
});

test("tool-bearing Luna requests run with reasoning off; others keep their effort", async () => {
  const { prepareGpt6LunaRequest } = await import("../../server/lib/gpt-6-luna");
  const tools = [{ type: "function", function: { name: "read_file" } }];
  assert.equal(prepareGpt6LunaRequest({ tools, reasoning_effort: "high" } as any).reasoning_effort, "none");
  assert.equal(prepareGpt6LunaRequest({ tools } as any).reasoning_effort, "none");
  assert.equal(prepareGpt6LunaRequest({ reasoning_effort: "high" } as any).reasoning_effort, "high");
});
