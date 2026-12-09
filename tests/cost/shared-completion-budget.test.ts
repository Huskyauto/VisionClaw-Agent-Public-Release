import assert from "node:assert/strict";
import test from "node:test";
import { runSharedCompletionBudget, completionBudgetLane, SharedBudgetUnavailable } from "../../server/lib/shared-completion-budget";
import { withTenantContext } from "../../server/lib/tenant-context";

// Native paid admission requires a host-established tenant; never use the
// ambient owner environment or live provider credentials in these fixtures.
const admit: typeof runSharedCompletionBudget = (request, deps) =>
  withTenantContext({ tenantId: 1, source: "explicit" }, () => runSharedCompletionBudget(request, deps));

const params = { model: "gpt-5.4", messages: [{ role: "user", content: "hello" }], max_completion_tokens: 100 };
function setup(invoke: (p: any, o: any) => Promise<any> = async () => ({ usage: { prompt_tokens: 1, completion_tokens: 1 } })) {
  const events: any[] = [];
  return {
    events,
    request: { tenantId: 1, model: "gpt-5.4", provider: "llm.openai", operation: "chat" as const, params, invoke },
    deps: {
      estimate: async (_m: string, input: number, output: number) => (input + output) / 100000,
      reserve: async (args: any) => { events.push(["reserve", args.maximumCostCents]); return { id: 1, attemptKey: args.attemptKey }; },
      settle: async (args: any) => { events.push(["settle", args.actualCostCents]); },
    },
  };
}

test("a generic paid request reserves before dispatch and settles exactly once", async () => {
  const events: string[] = [];
  const result = await admit({
    tenantId: 1, model: "gpt-5.4", provider: "llm.openai", operation: "chat",
    params: { model: "gpt-5.4", messages: [{ role: "user", content: "hello" }], max_completion_tokens: 100 },
    invoke: async (_params, options) => {
      assert.equal(options.maxRetries, 0); events.push("dispatch");
      return { usage: { prompt_tokens: 5, completion_tokens: 8 }, choices: [] };
    },
  }, {
    estimate: async (_model, input, output) => (input + output) / 100000,
    reserve: async args => { assert.ok(args.maximumCostCents > 0); events.push("reserve"); return { id: 1, attemptKey: args.attemptKey }; },
    settle: async () => { events.push("settle"); },
  });
  assert.ok(result);
  assert.deepEqual(events, ["reserve", "dispatch", "settle"]);
});

test("included and pre-reserved dedicated adapters never double reserve", async () => {
  for (const provider of ["llm.profundo", "llm.standard-compute", "llm.meta-direct", "llm.mammouth", "llm.cheaperinference"]) {
    const f = setup();
    await admit({ ...f.request, provider }, f.deps);
    assert.deepEqual(f.events, []);
  }
  assert.equal(completionBudgetLane("llm.anthropic:flagship", "claude-fable-5-1"), "shared");
  assert.equal(completionBudgetLane("llm.anthropic.native", "claude-sonnet-4-5"), "shared");
  assert.equal(completionBudgetLane("llm.profundo-pretend", "claude-sonnet-5"), "shared");
});

test("unknown prices, model substitution, bad limits and unbounded media dispatch nothing", async () => {
  let calls = 0;
  for (const changed of [{ n: 2 }, { max_completion_tokens: "100" }, { max_tokens: 100 },
    { max_completion_tokens: Infinity }, { model: "expensive-model" },
    { previous_response_id: "retained-context" }, { conversation: "retained-context" }, { prompt: { id: "hosted-template" } },
    { messages: [{ content: [{ type: "input_file", file_id: "file-reference" }] }] }]) {
    const f = setup(async () => { calls++; return {}; });
    await assert.rejects(admit({ ...f.request, params: { ...params, ...changed } }, f.deps));
    assert.deepEqual(f.events, []);
  }
  const f = setup(async () => { calls++; return {}; });
  await assert.rejects(admit(f.request, { ...f.deps, estimate: async () => { throw new Error("unknown tariff"); } }));
  assert.equal(calls, 0);
});

test("one exact operation can admit before its durable claim without a second reservation", async () => {
  const f = setup();
  let calls = 0;
  const response = await admit({ ...f.request, nestedBudgetedInvocation: true, invoke: async () => {
    f.events.push(["operation-claim"]);
    return runSharedCompletionBudget({ ...f.request, invoke: async (_p, opts) => {
      calls++; assert.equal(opts.maxRetries, 0); return { usage: { prompt_tokens: 1, completion_tokens: 1 } };
    } }, { ...f.deps, reserve: async () => { throw new Error("must not double reserve"); } });
  } }, f.deps);
  assert.ok(response.usage);
  assert.equal(calls, 1);
  assert.deepEqual(f.events.map(v => v[0]), ["reserve", "operation-claim", "settle"]);
});

test("a nested operation refuses a different subject before its physical dispatch", async () => {
  const f = setup();
  let calls = 0;
  await assert.rejects(admit({ ...f.request, nestedBudgetedInvocation: true, invoke: async () =>
    runSharedCompletionBudget({ ...f.request, params: { ...params, messages: [{ role: "user", content: "changed" }] },
      invoke: async () => { calls++; return {}; } }, f.deps),
  }, f.deps), /differs from its single authorized/);
  assert.equal(calls, 0);
  assert.equal(f.events.length, 1); // Do not assume an opaque operation callback did no work.
});

test("native stream receipts merge input/cache and final output usage only after message_stop", async () => {
  for (const complete of [false, true]) {
    const f = setup(async () => (async function* () {
      yield { type: "message_start", message: { usage: { input_tokens: 2, cache_read_input_tokens: 3 } } };
      yield { type: "message_delta", usage: { output_tokens: 4 } };
      if (complete) yield { type: "message_stop" };
    })());
    const stream = await admit(f.request, f.deps);
    for await (const _ of stream) {}
    assert.equal(f.events.length, complete ? 2 : 1);
  }
});

test("paid admission refuses a different trusted tenant before reserving", async () => {
  const f = setup();
  await withTenantContext({ tenantId: 2, source: "explicit" }, async () => {
    await assert.rejects(runSharedCompletionBudget(f.request, f.deps), /matching trusted tenant context/);
  });
  assert.deepEqual(f.events, []);
});

test("request options cannot override a priced request body, endpoint or billing credentials", async () => {
  for (const options of [{ body: { model: "other" } }, { query: { model: "other" } },
    { path: "/responses" }, { headers: new Headers({ authorization: "synthetic-fixture" }) }]) {
    const f = setup();
    await assert.rejects(admit({ ...f.request, options }, f.deps), /overrides/);
    assert.deepEqual(f.events, []);
  }
});

test("budget denial carries a durable next eligibility and dispatches nothing", async () => {
  let calls = 0;
  const f = setup(async () => { calls++; return {}; });
  await assert.rejects(admit(f.request, {
    ...f.deps, reserve: async () => { throw new Error("$30 UTC-day metered-AI budget exhausted"); },
  }), (error: any) => error instanceof SharedBudgetUnavailable && error.dispatched === false && error.retryAt > Date.now());
  assert.equal(calls, 0);
});

test("a confirmed rejection settles zero; an ambiguous failure or partial output retains the hold", async () => {
  for (const error of [{ status: 429 }, { code: "ETIMEDOUT" }, { status: 429, usage: {} }]) {
    const f = setup(async () => { throw error; });
    await assert.rejects(admit(f.request, f.deps));
    assert.equal(f.events.length, "status" in error && error.status === 429 && !("usage" in error) ? 2 : 1);
    if (f.events.length === 2) assert.deepEqual(f.events[1], ["settle", 0]);
  }
});

test("fully consumed streams settle once; interrupted streams retain admission", async () => {
  for (const interrupted of [false, true]) {
    const f = setup(async () => (async function* () {
      yield { choices: [{ delta: { content: "hello" } }] };
      yield { usage: { prompt_tokens: 1, completion_tokens: 2 } };
    })());
    const stream = await admit({ ...f.request, params: { ...params, stream: true } }, f.deps);
    for await (const _ of stream) { if (interrupted) break; }
    assert.equal(f.events.length, interrupted ? 1 : 2);
  }
});
