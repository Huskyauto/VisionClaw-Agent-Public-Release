import test from "node:test";
import assert from "node:assert/strict";
import { isSafeModelRejection, recoverBackgroundCompletion, PROJECT_RECOVERY_RECEIPT } from "../../server/lib/project-model-recovery";

test("only explicit rejection without evidence authorizes another model", () => {
  assert.equal(isSafeModelRejection({ status: 429 }), true);
  for (const err of [{ status: 500 }, { code: "ETIMEDOUT" }, { status: 429, usage: {} },
    { status: 429, choices: [] }, { status: 429, response: { data: { output: [] } } },
    { code: "SHARED_AI_BUDGET_UNAVAILABLE", dispatched: false }]) {
    assert.equal(isSafeModelRejection(err), false);
  }
});

test("a background quota rejection tries a pinned included route before paid recovery", async () => {
  const requests: any[] = [];
  let dispatches = 0;
  const result = await recoverBackgroundCompletion({ model: "gpt-5.4", messages: [] }, 1,
    async (model, _tenant, options) => {
      requests.push({ model, options });
      return { actualModelId: model, client: { chat: { completions: { create: async (_p: any, o: any) => {
        assert.equal(o.maxRetries, 0);
        if (++dispatches === 1) throw Object.assign(new Error("quota"), { status: 429 });
        return { model, choices: [{ message: { content: "complete" } }] };
      } } } } };
    }, true);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].options.providerLane, "replit");
  assert.equal(requests[0].options.forbidMeteredFallback, true);
  assert.equal(requests[1].options.providerLane, "profundo");
  assert.equal(result[PROJECT_RECOVERY_RECEIPT][1].outcome, "completed");
});

test("explicit model pins are never converted to ordinary background recovery", async () => {
  let calls = 0;
  await assert.rejects(recoverBackgroundCompletion({ model: "claude-fable-5-2" }, 1,
    async () => { calls++; throw new Error("must not resolve"); }, true), /limited to standard/);
  assert.equal(calls, 0);
});

test("an already rejected resolved included route is not dispatched again as the default", async () => {
  const calls: string[] = [];
  await assert.rejects(recoverBackgroundCompletion({ model: "gpt-5.4" }, 1, async (model, _tenant, options) => {
    const route = options?.providerLane ?? "replit";
    return { route, actualModelId: model, client: { chat: { completions: { create: async () => {
      calls.push(route); throw Object.assign(new Error("quota"), { status: 429 });
    } } } } };
  }, false));
  assert.deepEqual(calls, ["replit", "profundo"]);
});

for (const err of [Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }),
  Object.assign(new Error("partial"), { status: 429, usage: {} })]) {
  test(`background recovery does not replay ${err.message}`, async () => {
    let calls = 0;
    await assert.rejects(recoverBackgroundCompletion({ model: "gpt-5.4" }, 1, async () => ({
      actualModelId: "gpt-5.4", client: { chat: { completions: { create: async () => { calls++; throw err; } } } },
    }), true), error => error === err);
    assert.equal(calls, 1);
  });
}
