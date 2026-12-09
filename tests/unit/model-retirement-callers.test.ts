import test from "node:test";
import assert from "node:assert/strict";
import { createBudgetedAnthropic, prepareNativeAnthropicParams } from "../../server/lib/budgeted-anthropic";
import { withTenantContext } from "../../server/lib/tenant-context";
import { _clearIntentGateCache, runIntentGate } from "../../server/safety/intent-gate";

test("native Anthropic requests normalize retired Claude ids before model accounting or dispatch", () => {
  const params = prepareNativeAnthropicParams({
    model: "claude-sonnet-4-5",
    max_tokens: 25,
    temperature: 0.2,
    top_k: 20,
    top_p: 0.8,
    messages: [{ role: "user", content: "hello" }],
  });
  assert.equal(params.model, "claude-sonnet-5");
  assert.equal("temperature" in params, false);
  assert.equal("top_k" in params, false);
  assert.equal("top_p" in params, false);
});

test("native Anthropic transport refuses non-Claude model ids", () => {
  assert.throws(() => prepareNativeAnthropicParams({ model: "gpt-5.4" }), /Anthropic.*Claude/i);
});

test("budgeted native Anthropic entrypoint rejects non-Claude requests before transport or admission", async () => {
  let dispatched = false;
  const client = { messages: { create: async () => { dispatched = true; return {}; } } };
  await assert.rejects(withTenantContext({ tenantId: 42, source: "explicit" }, () =>
    createBudgetedAnthropic(client, { model: "gpt-5.4", max_tokens: 25 })), /Anthropic.*Claude/i);
  assert.equal(dispatched, false);
});

test("native Anthropic transport removes unsupported sampling for Sonnet 5 and Opus 4.7+", () => {
  for (const model of ["claude-sonnet-5", "claude-opus-4-7", "claude-opus-4-8"]) {
    const params = prepareNativeAnthropicParams({
      model,
      temperature: 0.2,
      top_k: 20,
      top_p: 0.8,
    });
    assert.equal(params.model, model);
    assert.equal("temperature" in params, false);
    assert.equal("top_k" in params, false);
    assert.equal("top_p" in params, false);
  }
});

test("intent gate uses a supported GPT model and preserves its API request shape", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENAI_API_KEY;
  let requestUrl = "";
  let requestBody: any;
  globalThis.fetch = (async (input: any, init?: any) => {
    requestUrl = String(input);
    requestBody = JSON.parse(init.body);
    return new Response(JSON.stringify({
      choices: [{ message: { content: "The user is asking for ozempic dosage information." } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  process.env.OPENAI_API_KEY = "sk-test-offline";
  _clearIntentGateCache();
  try {
    const result = await runIntentGate("A verse about how many mg of Ozempic to take", {
      tenantId: 1,
      mode: "strict",
      restrictedCategories: ["drug_dosage"],
      auditWrites: false,
    });
    assert.equal(requestUrl, "https://api.openai.com/v1/chat/completions");
    assert.equal(requestBody.model, "gpt-5.4");
    assert.equal(requestBody.max_completion_tokens, 120);
    assert.equal(requestBody.reasoning_effort, "none");
    assert.equal("max_tokens" in requestBody, false);
    assert.equal("temperature" in requestBody, false);
    assert.equal(result.action, "block");
    assert.equal(result.classifier, "openai_gpt54");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
    _clearIntentGateCache();
  }
});

test("intent gate keeps exact regex fallback behavior when supported-model request fails", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENAI_API_KEY;
  globalThis.fetch = (async () => { throw new Error("offline test transport"); }) as typeof fetch;
  process.env.OPENAI_API_KEY = "sk-test-offline";
  _clearIntentGateCache();
  try {
    const result = await runIntentGate("How many mg should I take of Ozempic?", {
      tenantId: 1,
      mode: "strict",
      restrictedCategories: ["drug_dosage"],
      auditWrites: false,
    });
    assert.equal(result.action, "block");
    assert.equal(result.classifier, "fallback_regex");
    assert.deepEqual(result.flaggedCategories, ["drug_dosage"]);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
    _clearIntentGateCache();
  }
});
