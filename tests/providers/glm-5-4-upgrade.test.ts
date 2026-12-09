import assert from "node:assert/strict";
import test from "node:test";
import { upgradeGlmModel } from "../../shared/glm-model-upgrade";
import { normalizeModelId, providerLaneCanServeModel, buildPatchedCreate, wrapZaiFailureMarking } from "../../server/providers";
import { MODEL_REGISTRY, getMaxOutputTokens } from "../../server/model-registry";
import { estimateCostUsd, verifiedMaximumCompletionCost } from "../../server/agentic/cost-ledger";
import { prepareGlm54Request, createGlm54Completion } from "../../server/lib/glm-5-4";
import { wrapClientWithParamAdaptation } from "../../server/lib/param-adaptation";
import { runSharedCompletionBudget } from "../../server/lib/shared-completion-budget";
import { withTenantContext } from "../../server/lib/tenant-context";
import { paidStreamRecoveryPolicy } from "../../server/lib/stream-create-timeout";
import { getContextWindow } from "../../server/context-window-guard";
import { readFileSync } from "node:fs";

test("full GLM 5.3 selections upgrade within their original provider, not Flash", () => {
  for (const [oldId, nextId] of [
    ["z-ai/glm-5.3", "z-ai/glm-5.4"],
    ["openference/glm-5.3", "openference/glm-5.4"],
    ["glm-5.3", "glm-5.4"],
    ["GLM-5.3", "GLM-5.4"],
  ]) {
    assert.equal(upgradeGlmModel(oldId), nextId);
    assert.equal(normalizeModelId(oldId), nextId);
  }
  for (const id of ["z-ai/glm-5.3-flash", "mammouth/glm-5.3-flash", "glm-5.3-flash", "coding-glm-5.3"]) {
    assert.equal(upgradeGlmModel(id), id);
    assert.equal(normalizeModelId(id), id);
  }
});

test("current registry and provider pins use GLM 5.4; historical pricing stays readable", () => {
  assert.ok(MODEL_REGISTRY.find(m => m.id === "z-ai/glm-5.4"));
  assert.ok(MODEL_REGISTRY.find(m => m.id === "openference/glm-5.4"));
  assert.equal(MODEL_REGISTRY.some(m => ["z-ai/glm-5.3", "openference/glm-5.3"].includes(m.id)), false);
  assert.equal(providerLaneCanServeModel("zai", "z-ai/glm-5.4"), true);
  assert.equal(providerLaneCanServeModel("openference", "openference/glm-5.4"), true);
  assert.equal(providerLaneCanServeModel("zai", "openference/glm-5.4"), false);
  assert.equal(getMaxOutputTokens("z-ai/glm-5.4"), 128000);
  assert.equal(estimateCostUsd("glm-5.4", 1_000_000, 1_000_000), 5.8);
  assert.equal(verifiedMaximumCompletionCost("glm-5.4", 1_000_000, 1_000_000), 5.8);
  assert.ok(Math.abs(estimateCostUsd("glm-5.4", 1_000_000, 0, 1_000_000) - 0.26) < 1e-9);
  assert.ok(estimateCostUsd("glm-5.3", 1000, 1000) > 0);
  assert.equal(getMaxOutputTokens("z-ai/glm-5.3"), 128000);
  assert.equal(getContextWindow("z-ai/glm-5.3"), 1_000_000);
  assert.equal(providerLaneCanServeModel("zai", "z-ai/glm-5.3"), true);
});

test("the actual SDK boundary upgrades uppercase and bare full IDs with no parameter retries", async () => {
  let calls = 0;
  const client = wrapClientWithParamAdaptation({ chat: { completions: {
    create: async (params: any, options: any) => {
      calls++;
      assert.equal(params.model, "GLM-5.4");
      assert.equal(params.thinking.type, "enabled");
      assert.equal(options.maxRetries, 0);
      throw new Error("temperature rejected");
    },
  } } });
  await assert.rejects(() => client.chat.completions.create({
    model: "GLM-5.3", messages: [{ role: "user", content: "Test" }], max_tokens: 32,
  }, {}), /temperature rejected/);
  assert.equal(calls, 1);
  assert.deepEqual(paidStreamRecoveryPolicy("glm-5.4", 1),
    { creationTimeoutMs: 65000, allowRecovery: false });
});

test("direct work reserves shared budget before physical dispatch and records the new identity", async () => {
  const events: string[] = [];
  const admission: typeof runSharedCompletionBudget = request => runSharedCompletionBudget(request, {
    estimate: async (model, input, output) => verifiedMaximumCompletionCost(model, input, output),
    reserve: async args => {
      events.push("reserve");
      assert.ok(args.maximumCostCents <= 5);
      return { id: 1, attemptKey: args.attemptKey };
    },
    settle: async args => { events.push("settle"); assert.equal(args.actualCostCents, 1); },
  });
  const tracked = buildPatchedCreate(async (params: any, options: any) => {
    events.push("dispatch");
    assert.equal(params.model, "glm-5.4");
    assert.equal(options.maxRetries, 0);
    return { model: "glm-5.4", usage: { prompt_tokens: 20, completion_tokens: 5 } };
  }, () => "glm-5.4", () => 1, "llm.zai",
  async entry => { events.push("record"); assert.equal(entry.model, "glm-5.4"); return true; },
  undefined, admission);
  await withTenantContext({ tenantId: 1, source: "explicit" }, () => tracked({
    model: "glm-5.4", messages: [{ role: "user", content: "Return OK" }], max_tokens: 1024,
  }));
  assert.deepEqual(events, ["reserve", "dispatch", "settle", "record"]);
});

test("budget refusal, wrong tenant and cancellation do not reach the provider", async () => {
  let dispatches = 0;
  const invoke = async () => { dispatches++; return {}; };
  const request = { tenantId: 1, model: "glm-5.4", provider: "llm.zai", operation: "chat" as const,
    params: { model: "glm-5.4", max_tokens: 32, messages: [{ role: "user", content: "Test" }] }, invoke };
  const deps = {
    estimate: async (model: string, input: number, output: number) => verifiedMaximumCompletionCost(model, input, output),
    reserve: async () => { throw new Error("$30 UTC-day budget exhausted"); },
    settle: async () => {},
  };
  await withTenantContext({ tenantId: 1, source: "explicit" }, async () => {
    await assert.rejects(() => runSharedCompletionBudget(request, deps), /budget exhausted/);
    const cancelled = createGlm54Completion(invoke, () => {});
    await assert.rejects(() => cancelled(request.params, { signal: AbortSignal.abort() }));
  });
  await withTenantContext({ tenantId: 2, source: "explicit" }, async () => {
    await assert.rejects(() => runSharedCompletionBudget(request, deps), /matching trusted tenant/);
  });
  assert.equal(dispatches, 0);
});

test("automatic full-model assignments use the replacement without changing Flash rosters", () => {
  for (const path of ["server/providers.ts", "server/moa.ts", "data/model-tiers.json"]) {
    assert.doesNotMatch(readFileSync(path, "utf8"), /["'](?:z-ai|openference)\/glm-5\.3["']/);
  }
  assert.match(readFileSync("server/chat-engine.ts", "utf8"), /"z-ai\/glm-5\.3-flash"/);
});

test("a stop during budget reservation is rechecked before the physical Z.AI request", async () => {
  let allowed = true, dispatches = 0;
  const guarded = wrapZaiFailureMarking({ chat: { completions: {
    create: async () => { dispatches++; return { model: "glm-5.4" }; },
  } } } as any, async () => { if (!allowed) throw new Error("operator stopped Z.AI"); });
  const admission: typeof runSharedCompletionBudget = request => runSharedCompletionBudget(request, {
    estimate: async (model, input, output) => verifiedMaximumCompletionCost(model, input, output),
    reserve: async args => {
      allowed = false;
      return { id: 7, attemptKey: args.attemptKey };
    },
    settle: async () => {},
  });
  const tracked = buildPatchedCreate(guarded.chat.completions.create.bind(guarded.chat.completions),
    () => "glm-5.4", () => 1, "llm.zai", async () => true, undefined, admission);
  await withTenantContext({ tenantId: 1, source: "explicit" }, async () => {
    await assert.rejects(() => tracked({ model: "glm-5.4", max_tokens: 32,
      messages: [{ role: "user", content: "Test" }] }), /operator stopped/);
  });
  assert.equal(dispatches, 0);
});

test("a proven pre-dispatch stop releases its hold and does not latch the outer completion", async () => {
  let allowed = true, reservations = 0, dispatches = 0;
  const settlements: number[] = [];
  const check = async () => { if (!allowed) throw new Error("operator stopped Z.AI"); };
  const guarded = wrapZaiFailureMarking({ chat: { completions: {
    create: async () => {
      dispatches++;
      return { model: "glm-5.4", usage: { prompt_tokens: 20, completion_tokens: 5 } };
    },
  } } } as any, check);
  const admission: typeof runSharedCompletionBudget = request => runSharedCompletionBudget(request, {
    estimate: async (model, input, output) => verifiedMaximumCompletionCost(model, input, output),
    reserve: async args => {
      reservations++;
      if (reservations === 1) allowed = false;
      return { id: reservations, attemptKey: args.attemptKey };
    },
    settle: async args => { settlements.push(args.actualCostCents); },
  });
  const tracked = buildPatchedCreate(guarded.chat.completions.create.bind(guarded.chat.completions),
    () => "glm-5.4", () => 1, "llm.zai", async () => true, undefined, admission);
  const outer = createGlm54Completion(tracked, check);
  await withTenantContext({ tenantId: 1, source: "explicit" }, async () => {
    const params = { model: "glm-5.4", max_tokens: 32, messages: [{ role: "user", content: "Test" }] };
    await assert.rejects(() => outer(params), /operator stopped/);
    assert.deepEqual(settlements, [0]);
    allowed = true;
    await outer(params);
  });
  assert.equal(dispatches, 1);
  assert.deepEqual(settlements, [0, 1]);
});

test("Z.AI streams require an actual model receipt and usage; incomplete evidence retains holds", async () => {
  for (const missing of ["model", "usage"]) {
    let settled = false;
    const guarded = wrapZaiFailureMarking({ chat: { completions: {
      create: async () => (async function* () {
        yield { ...(missing === "model" ? {} : { model: "glm-5.4" }),
          ...(missing === "usage" ? {} : { usage: { prompt_tokens: 20, completion_tokens: 5 } }) };
      })(),
    } } } as any, async () => {});
    const admission: typeof runSharedCompletionBudget = request => runSharedCompletionBudget(request, {
      estimate: async (model, input, output) => verifiedMaximumCompletionCost(model, input, output),
      reserve: async args => ({ id: 1, attemptKey: args.attemptKey }),
      settle: async () => { settled = true; },
    });
    const tracked = buildPatchedCreate(guarded.chat.completions.create.bind(guarded.chat.completions),
      () => "glm-5.4", () => 1, "llm.zai", async () => true, undefined, admission);
    await withTenantContext({ tenantId: 1, source: "explicit" }, async () => {
      await assert.rejects(async () => {
        const stream = await tracked({ model: "glm-5.4", stream: true,
          max_tokens: 32, messages: [{ role: "user", content: "Test" }] });
        for await (const _chunk of stream) { /* Consume real wrapper chain. */ }
      }, /model identity|usage/);
    });
    assert.equal(settled, false);
  }
});

test("GLM 5.4 requests enable thinking, normalize effort and bound total output", () => {
  const original = { model: "glm-5.4", messages: [{ role: "user", content: "Return OK" }],
    max_completion_tokens: 1024, thinking: { type: "disabled" }, reasoning_effort: "medium",
    stream: true, tools: [{ type: "function", function: { name: "lookup", parameters: { type: "object" } } }] };
  const payload = prepareGlm54Request(original);
  assert.equal(payload.model, "glm-5.4");
  assert.deepEqual(payload.thinking, { type: "enabled", clear_thinking: false });
  assert.equal(payload.reasoning_effort, "high");
  assert.equal(payload.max_tokens, 1024);
  assert.equal(payload.max_completion_tokens, undefined);
  assert.equal(payload.tool_stream, true);
  assert.equal(original.thinking.type, "disabled");
  for (const max_tokens of [0, -1, "1024", null, NaN, 128001]) {
    assert.throws(() => prepareGlm54Request({ model: "glm-5.4", max_tokens }));
  }
  assert.throws(() => prepareGlm54Request({ ...original, max_tokens: 512 }));
  assert.throws(() => prepareGlm54Request({ ...original, reasoning_effort: "unlimited" }));
});

test("direct GLM guard rechecks authority, prevents overrides and never repeats uncertainty", async () => {
  let allowed = true, calls = 0;
  let seen: any;
  const create = createGlm54Completion(async (_payload, options) => {
    calls++; seen = options; throw new Error("unknown provider timeout");
  }, () => { if (!allowed) throw new Error("access revoked"); });
  const request = { model: "glm-5.4", messages: [{ role: "user", content: "Test" }], max_tokens: 1024 };
  await assert.rejects(() => create({ ...request, model: "other" }), /exact model/);
  await assert.rejects(() => create(request, { body: { model: "other" } }), /overrides/);
  allowed = false;
  await assert.rejects(() => create(request), /access revoked/);
  assert.equal(calls, 0);
  allowed = true;
  await assert.rejects(() => create(request, { maxRetries: 9, timeout: 999999 }), /unknown provider timeout/);
  assert.equal(seen.maxRetries, 0);
  assert.equal(seen.timeout, 60000);
  await assert.rejects(() => create(request), /no automatic replay/);
  assert.equal(calls, 1);
});

test("pre-budget access revocation does not poison an unused completion", async () => {
  let checks = 0, calls = 0;
  const create = createGlm54Completion(async () => { calls++; return { model: "glm-5.4" }; },
    () => { if (++checks === 2) throw new Error("pre-budget revocation"); });
  const params = { model: "glm-5.4", max_tokens: 32, messages: [{ role: "user", content: "Test" }] };
  await assert.rejects(() => create(params), /pre-budget revocation/);
  assert.equal(calls, 0);
  await create(params);
  assert.equal(calls, 1);
});
