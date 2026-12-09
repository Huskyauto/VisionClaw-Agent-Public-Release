import assert from "node:assert/strict";
import test from "node:test";
import { runSynthesisRecovery, SynthesisRejected } from "../server/daily-ai-insights/recovery";
import { initialState, admit, deferRejectedSynthesis } from "../server/daily-ai-insights/store";
import { reserveSynthesis } from "../server/daily-ai-insights/store";

test("an explicit primary 429 uses the independent flat lane once and records the served route", async () => {
  const lanes: string[] = [];
  const result = await runSynthesisRecovery(1, new AbortController().signal,
    async work => work(), async lane => {
      lanes.push(lane);
      return { actualModelId: lane === "replit" ? "gpt-5.4" : "claude-sonnet-5",
        create: async () => {
          if (lane === "replit") throw Object.assign(new Error("rate limited"), { status: 429 });
          return "answer";
        } };
    });
  assert.equal(result.value, "answer");
  assert.deepEqual(lanes, ["replit", "profundo"]);
  assert.deepEqual(result.attempts, [
    { lane: "replit", outcome: "rejected_429", model: "gpt-5.4", origin: "unattributed_429" },
    { lane: "profundo", outcome: "completed", model: "claude-sonnet-5" },
  ]);
});

test("timeouts, partial output, malformed successes and pause failures never trigger another route", async () => {
  for (const error of [
    new Error("timeout"),
    Object.assign(new Error("partial"), { status: 429, usage: { total_tokens: 4 } }),
    Object.assign(new Error("partial"), { status: 429, choices: [{ text: "started" }] }),
    Object.assign(new Error("unavailable"), { status: 503 }),
  ]) {
    let calls = 0;
    await assert.rejects(runSynthesisRecovery(1, new AbortController().signal, async work => work(),
      async () => { calls++; return { actualModelId: "m", create: async () => { throw error; } }; }), e => e === error);
    assert.equal(calls, 1);
  }
  let sent = 0;
  await assert.rejects(runSynthesisRecovery(1, new AbortController().signal,
    async () => { throw new Error("paused"); },
    async () => ({ actualModelId: "m", create: async () => { sent++; return "answer"; } })), /paused/);
  assert.equal(sent, 0);
  const bad = await runSynthesisRecovery(1, new AbortController().signal, async work => work(),
    async () => ({ actualModelId: "m", create: async () => "invalid JSON" }));
  assert.equal(bad.value, "invalid JSON", "validation occurs once after transport; no repair replay");
  assert.equal(bad.attempts.length, 1);
});

test("all rejections preserve Retry-After and resolver failure can use the other authorized lane", async () => {
  let attempts = 0;
  await assert.rejects(runSynthesisRecovery(1, new AbortController().signal, async work => work(),
    async () => ({ actualModelId: "m", create: async () => {
      attempts++; throw Object.assign(new Error("limited"), { status: 429, headers: { "retry-after": "3600" } });
    } })), (error: any) => error instanceof SynthesisRejected && error.retryAfterMs === 3600_000);
  assert.equal(attempts, 2);
  const recovered = await runSynthesisRecovery(1, new AbortController().signal, async work => work(),
    async lane => {
      if (lane === "replit") throw new Error("lane not configured");
      return { actualModelId: "claude-sonnet-5", create: async () => "ok" };
    });
  assert.equal(recovered.attempts[0].outcome, "unavailable_before_dispatch");
  assert.equal(recovered.value, "ok");
});

test("owner, abort and durable pause gates remain binding on rejection recovery", async () => {
  let calls = 0;
  const resolver = async () => { calls++; return { actualModelId: "m", create: async () => "ok" }; };
  await assert.rejects(runSynthesisRecovery(2, new AbortController().signal, async work => work(), resolver), /owner/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(runSynthesisRecovery(1, controller.signal, async work => work(), resolver));
  assert.equal(calls, 0);
  const s = initialState(); const token = admit(s, "2026-11-30", 1000)!;
  s.active!.calls = 1; s.paused = true;
  assert.throws(() => deferRejectedSynthesis(s, token, [], 0, 2000), /paused/);
});

test("a retry's pre-dispatch failure stays recoverable, but reserving its model removes that authority", () => {
  const s = initialState(), day = "2026-11-30";
  const first = admit(s, day, 1000)!;
  s.active!.calls = 1;
  deferRejectedSynthesis(s, first, [
    { lane: "replit", outcome: "rejected_429" }, { lane: "profundo", outcome: "rejected_429" },
  ], 0, 1000);
  const retry = admit(s, day, 901000)!;
  assert.ok(retry);
  s.active!.until = 0; // failed Drive discovery; no synthesis reserved
  const resumed = admit(s, day, 902000)!;
  assert.ok(resumed, "a pre-dispatch failure must not strand the admitted retry");
  reserveSynthesis(s, resumed, [{ id: "f", digest: "uncertain" }], 902000);
  s.active!.until = 0;
  assert.equal(admit(s, day, 903000), null, "uncertain work cannot inherit rejection permission");
  assert.ok(admit(s, "2026-12-01", 904000));
  assert.deepEqual(s.uncertainInputs, [{ id: "f", digest: "uncertain" }]);
});

test("rejected rounds wait durably and stop after three without quarantining known rejections", () => {
  const s = initialState();
  const day = "2026-11-30";
  let now = 1000;
  for (let round = 1; round <= 3; round++) {
    const token = admit(s, day, now)!;
    assert.ok(token);
    s.active!.calls = 1;
    s.active!.inputs = [{ id: "f", digest: "rejected-not-uncertain" }];
    deferRejectedSynthesis(s, token, [
      { lane: "replit", outcome: "rejected_429" },
      { lane: "profundo", outcome: "rejected_429" },
    ], 0, now);
    assert.equal(s.active!.calls, 1, "dispatch history is not refunded");
    assert.equal(s.recovery!.rounds, round);
    assert.equal(admit(s, day, now + 1), null);
    now += 15 * 60_000;
  }
  assert.equal(admit(s, day, now), null);
  assert.equal(s.last!.status, "providers_exhausted");
  assert.ok(admit(s, "2026-12-01", now));
  assert.equal(s.uncertainInputs?.length ?? 0, 0);
});
