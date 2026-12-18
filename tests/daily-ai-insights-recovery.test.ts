import assert from "node:assert/strict";
import test from "node:test";
import { runSynthesisRecovery, SynthesisRejected } from "../server/daily-ai-insights/recovery";
import { initialState, admit, deferRejectedSynthesis, recordDayHistory, MAX_RECOVERY_ROUNDS, MAX_HISTORY_DAYS } from "../server/daily-ai-insights/store";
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

test("timeouts, partial output, non-retryable HTTP errors, malformed successes and pause failures never trigger another route", async () => {
  for (const error of [
    new Error("timeout"),
    Object.assign(new Error("partial"), { status: 429, usage: { total_tokens: 4 } }),
    Object.assign(new Error("partial"), { status: 429, choices: [{ text: "started" }] }),
    Object.assign(new Error("partial 503"), { status: 503, usage: { total_tokens: 4 } }),
    Object.assign(new Error("internal error"), { status: 500 }),
    Object.assign(new Error("bad request"), { status: 400 }),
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

test("rejected rounds wait durably and stop after six without quarantining known rejections", () => {
  const s = initialState();
  const day = "2026-11-30";
  let now = 1000;
  for (let round = 1; round <= MAX_RECOVERY_ROUNDS; round++) {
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
  assert.match(s.last!.detail ?? "", /^synthesis: upstream_http_429; diagnostic [0-9a-f]{12};/);
  assert.ok(admit(s, "2026-12-01", now));
  assert.equal(s.uncertainInputs?.length ?? 0, 0);
});

test("upstream HTTP 502/503/504 fail over across lanes and enter bounded recovery with diagnostic format on exhaustion", async () => {
  for (const status of [502, 503, 504] as const) {
    const lanes: string[] = [];
    const recovered = await runSynthesisRecovery(1, new AbortController().signal,
      async work => work(), async lane => {
        lanes.push(lane);
        return {
          actualModelId: lane === "replit" ? "gpt-5.4" : "claude-sonnet-5",
          create: async () => {
            if (lane === "replit") throw Object.assign(new Error(`http ${status}`), { status });
            return "recovered-answer";
          },
        };
      });
    assert.equal(recovered.value, "recovered-answer");
    assert.deepEqual(lanes, ["replit", "profundo"]);
    assert.deepEqual(recovered.attempts, [
      { lane: "replit", outcome: `rejected_${status}`, model: "gpt-5.4", origin: `upstream_http_${status}` },
      { lane: "profundo", outcome: "completed", model: "claude-sonnet-5" },
    ]);
  }

  let rejectedErr: SynthesisRejected | undefined;
  try {
    await runSynthesisRecovery(1, new AbortController().signal, async work => work(), async lane => ({
      actualModelId: lane === "replit" ? "gpt-5.4" : "claude-sonnet-5",
      create: async () => {
        throw Object.assign(new Error("service unavailable"), { status: 503, headers: { "retry-after": "1200" } });
      },
    }));
  } catch (e) {
    if (e instanceof SynthesisRejected) rejectedErr = e;
    else throw e;
  }
  assert.ok(rejectedErr instanceof SynthesisRejected);
  assert.equal(rejectedErr.retryAfterMs, 1200_000);
  assert.deepEqual(rejectedErr.attempts, [
    { lane: "replit", outcome: "rejected_503", model: "gpt-5.4", origin: "upstream_http_503" },
    { lane: "profundo", outcome: "rejected_503", model: "claude-sonnet-5", origin: "upstream_http_503" },
  ]);

  const s = initialState();
  const day = "2026-12-15";
  let now = 1000;
  for (let round = 1; round <= MAX_RECOVERY_ROUNDS; round++) {
    const token = admit(s, day, now)!;
    assert.ok(token, `round ${round} should be admitted`);
    s.active!.calls = 1;
    deferRejectedSynthesis(s, token, rejectedErr.attempts, 0, now);
    assert.equal(s.recovery!.day, day);
    assert.equal(s.recovery!.rounds, round);
    assert.equal(s.last!.status, round < MAX_RECOVERY_ROUNDS ? "waiting_provider_retry" : "providers_exhausted");
    now += 15 * 60_000;
  }
  assert.equal(admit(s, day, now), null, "exhausted after 6 rounds");
  assert.match(s.last!.detail ?? "", /^synthesis: upstream_http_503; diagnostic [0-9a-f]{12};/);
});

test("local-only admission rejections do not consume recovery rounds and retry on the 5-minute tick while upstream failures exhaust at 6", () => {
  const s = initialState();
  const day = "2026-12-16";
  let now = 10_000;

  const localOnlyAttempts = [
    { lane: "replit" as const, outcome: "rejected_429" as const, model: "gpt-5.4", origin: "local_replit_admission" as const },
    { lane: "profundo" as const, outcome: "unavailable_before_dispatch" as const },
  ];

  // Two consecutive local-only rounds leave rounds at 0 and schedule 5-minute retries.
  for (let i = 0; i < 2; i++) {
    const token = admit(s, day, now)!;
    assert.ok(token);
    s.active!.calls = 1;
    deferRejectedSynthesis(s, token, localOnlyAttempts, 0, now);
    assert.equal(s.recovery!.rounds, 0, "local-only rejection must not consume an upstream recovery round");
    assert.equal(s.recovery!.nextAt, now + 5 * 60_000);
    assert.equal(s.last!.status, "waiting_provider_retry");
    assert.match(s.last!.detail ?? "", /replit=local_admission_busy/);
    assert.doesNotMatch(s.last!.detail ?? "", /upstream_http_429/);
    assert.equal(admit(s, day, now + 4 * 60_000), null);
    now += 5 * 60_000;
  }

  // Now run 6 upstream failure rounds with an interleaved local-only round after round 2.
  const upstreamAttempts = [
    { lane: "replit" as const, outcome: "rejected_503" as const, model: "gpt-5.4", origin: "upstream_http_503" as const },
    { lane: "profundo" as const, outcome: "rejected_503" as const, model: "claude-sonnet-5", origin: "upstream_http_503" as const },
  ];
  for (let round = 1; round <= 6; round++) {
    const token = admit(s, day, now)!;
    assert.ok(token, `upstream round ${round} must be admitted`);
    s.active!.calls = 1;
    deferRejectedSynthesis(s, token, upstreamAttempts, 0, now);
    assert.equal(s.recovery!.rounds, round);
    assert.equal(s.recovery!.nextAt, now + 15 * 60_000);
    assert.equal(s.last!.status, round < 6 ? "waiting_provider_retry" : "providers_exhausted");
    now += 15 * 60_000;

    if (round === 2) {
      const localToken = admit(s, day, now)!;
      assert.ok(localToken);
      s.active!.calls = 1;
      deferRejectedSynthesis(s, localToken, localOnlyAttempts, 0, now);
      assert.equal(s.recovery!.rounds, 2, "interleaved local-only round must leave rounds at 2");
      assert.equal(s.recovery!.nextAt, now + 5 * 60_000);
      assert.equal(s.last!.status, "waiting_provider_retry");
      now += 5 * 60_000;
    }
  }
  assert.equal(admit(s, day, now), null, "exhausted after 6 upstream rounds");
  assert.equal(s.last!.status, "providers_exhausted");
});

test("mixed-origin deferral and exhaustion details report true per-lane origins and never label local admission as upstream_http_429", () => {
  const s = initialState();
  const day = "2026-12-16";
  let now = 50_000;
  const mixedAttempts = [
    { lane: "replit" as const, outcome: "rejected_429" as const, model: "gpt-5.4", origin: "local_replit_admission" as const },
    { lane: "profundo" as const, outcome: "rejected_503" as const, model: "claude-sonnet-5", origin: "upstream_http_503" as const },
  ];
  for (let round = 1; round <= 6; round++) {
    const token = admit(s, day, now)!;
    assert.ok(token);
    s.active!.calls = 1;
    deferRejectedSynthesis(s, token, mixedAttempts, 0, now);
    const detail = s.last!.detail ?? "";
    assert.match(detail, /replit=local_admission_busy/);
    assert.match(detail, /profundo=upstream_http_503/);
    assert.doesNotMatch(detail, /upstream_http_429/, "local admission rejection must never be labeled upstream_http_429");
    now += 15 * 60_000;
  }
  assert.equal(s.last!.status, "providers_exhausted");
  assert.match(s.last!.detail ?? "", /^synthesis: upstream_http_503; diagnostic [0-9a-f]{12};/);
});

test("terminal transitions append summaries to bounded 14-day history while preserving live state fields", () => {
  const s = initialState();
  let now = Date.parse("2026-12-01T14:00:00Z");
  for (let d = 1; d <= 16; d++) {
    const day = `2026-12-${String(d).padStart(2, "0")}`;
    if (d % 2 === 1) {
      for (let round = 1; round <= 6; round++) {
        const token = admit(s, day, now)!;
        s.active!.calls = 1;
        deferRejectedSynthesis(s, token, [
          { lane: "replit", outcome: "rejected_429", model: "gpt-5.4", origin: "local_replit_admission" },
          { lane: "profundo", outcome: "rejected_503", model: "claude-sonnet-5", origin: "upstream_http_503" },
        ], 0, now);
        now += 15 * 60_000;
      }
    } else {
      recordDayHistory(s, {
        day,
        status: "reviewed_advisory",
        at: new Date(now).toISOString(),
        lanes: [{ lane: "replit", outcome: "completed", model: "gpt-5.4" }],
        rounds: 0,
        reviewId: d,
        outputId: `out-${d}`,
      });
      now += 60_000;
    }
  }
  assert.equal(s.history!.length, MAX_HISTORY_DAYS);
  assert.equal(s.history![0].day, "2026-12-03", "oldest days beyond 14 must be trimmed");
  assert.equal(s.history![13].day, "2026-12-16");
  const exhaustedEntry = s.history!.find(h => h.day === "2026-12-15")!;
  assert.equal(exhaustedEntry.status, "providers_exhausted");
  assert.equal(exhaustedEntry.rounds, 6);
  assert.equal(exhaustedEntry.lanes[0].origin, "local_admission_busy");
  assert.equal(exhaustedEntry.lanes[1].origin, "upstream_http_503");
  assert.ok(exhaustedEntry.detail?.includes("profundo=upstream_http_503"));
  // Existing live fields stay intact.
  assert.equal(s.lastDay, "2026-12-15");
  assert.equal(s.last!.status, "providers_exhausted");
  assert.equal(s.recovery!.rounds, 6);
});
