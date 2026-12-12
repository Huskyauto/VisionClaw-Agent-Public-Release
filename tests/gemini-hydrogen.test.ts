import test from "node:test";
import assert from "node:assert/strict";
import {
  HYDROGEN_MODEL,
  HYDROGEN_MIN_MAX_TOKENS,
  adaptHydrogenParams,
  getGeminiHydrogenKey,
  hasGeminiHydrogenKey,
  isHydrogenAvailableSync,
  isHydrogenRateLimitOrTransient,
  markHydrogenUnavailable,
  resetHydrogenCooldownForTest,
} from "../server/lib/gemini-hydrogen";

test("getGeminiHydrogenKey respects GEMINI_HYDROGEN_DISABLED=1 kill switch", () => {
  const prevKey = process.env.GEMINI_HYDROGEN_API_KEY;
  const prevDisabled = process.env.GEMINI_HYDROGEN_DISABLED;
  try {
    process.env.GEMINI_HYDROGEN_API_KEY = "test-hydrogen-key";
    delete process.env.GEMINI_HYDROGEN_DISABLED;
    assert.equal(hasGeminiHydrogenKey(), true);
    assert.equal(getGeminiHydrogenKey(), "test-hydrogen-key");

    process.env.GEMINI_HYDROGEN_DISABLED = "1";
    assert.equal(hasGeminiHydrogenKey(), false);
    assert.equal(getGeminiHydrogenKey(), null);
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_HYDROGEN_API_KEY;
    else process.env.GEMINI_HYDROGEN_API_KEY = prevKey;
    if (prevDisabled === undefined) delete process.env.GEMINI_HYDROGEN_DISABLED;
    else process.env.GEMINI_HYDROGEN_DISABLED = prevDisabled;
  }
});

test("adaptHydrogenParams lifts tiny max_tokens to thinking-safe floor and defaults reasoning_effort to low", () => {
  const adapted = adaptHydrogenParams({
    model: "anything",
    messages: [{ role: "user", content: "hi" }],
    max_tokens: 64,
  });
  assert.equal(adapted.model, HYDROGEN_MODEL);
  assert.equal(adapted.max_tokens, HYDROGEN_MIN_MAX_TOKENS);
  assert.equal(adapted.reasoning_effort, "low");
});

test("adaptHydrogenParams preserves larger max_tokens and explicit reasoning_effort", () => {
  const adapted = adaptHydrogenParams({
    model: HYDROGEN_MODEL,
    messages: [{ role: "user", content: "hi" }],
    max_tokens: 4096,
    max_completion_tokens: 2048,
    reasoning_effort: "high",
  });
  assert.equal(adapted.max_tokens, 4096);
  assert.equal(adapted.max_completion_tokens, 2048);
  assert.equal(adapted.reasoning_effort, "high");
});

test("isHydrogenRateLimitOrTransient classifies 429, 5xx, shutdown/billing errors, quota messages, and resets", () => {
  assert.equal(isHydrogenRateLimitOrTransient({ status: 429 }), true);
  assert.equal(isHydrogenRateLimitOrTransient({ status: 503 }), true);
  assert.equal(isHydrogenRateLimitOrTransient({ status: 401 }), true);
  assert.equal(isHydrogenRateLimitOrTransient({ status: 402 }), true);
  assert.equal(isHydrogenRateLimitOrTransient({ status: 404 }), true);
  assert.equal(isHydrogenRateLimitOrTransient({ status: 410 }), true);
  assert.equal(isHydrogenRateLimitOrTransient({ message: "API_KEY_INVALID: API key not valid" }), true);
  assert.equal(isHydrogenRateLimitOrTransient({ message: "RESOURCE_EXHAUSTED: quota exceeded" }), true);
  assert.equal(isHydrogenRateLimitOrTransient({ message: "Billing must be enabled for this model" }), true);
  assert.equal(isHydrogenRateLimitOrTransient({ code: "ETIMEDOUT" }), true);
  assert.equal(isHydrogenRateLimitOrTransient({ status: 400, message: "Invalid argument" }), false);
});

test("markHydrogenUnavailable triggers immediate 1-strike failover cooldown", () => {
  const prevKey = process.env.GEMINI_HYDROGEN_API_KEY;
  const prevDisabled = process.env.GEMINI_HYDROGEN_DISABLED;
  try {
    process.env.GEMINI_HYDROGEN_API_KEY = "test-hydrogen-key";
    delete process.env.GEMINI_HYDROGEN_DISABLED;
    resetHydrogenCooldownForTest();
    assert.equal(isHydrogenAvailableSync(1_000), true);
    markHydrogenUnavailable({ status: 429 }, 1_000);
    assert.equal(isHydrogenAvailableSync(1_500), false);
    assert.equal(isHydrogenAvailableSync(1_000 + 3 * 60 * 1000), true);
  } finally {
    resetHydrogenCooldownForTest();
    if (prevKey === undefined) delete process.env.GEMINI_HYDROGEN_API_KEY;
    else process.env.GEMINI_HYDROGEN_API_KEY = prevKey;
    if (prevDisabled === undefined) delete process.env.GEMINI_HYDROGEN_DISABLED;
    else process.env.GEMINI_HYDROGEN_DISABLED = prevDisabled;
  }
});
