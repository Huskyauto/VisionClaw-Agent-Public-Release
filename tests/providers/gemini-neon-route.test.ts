import { test } from "node:test";
import assert from "node:assert/strict";
import { neonCreate, neonGoogleCreate, withThinkingTokens } from "../../server/lib/gemini-neon-route";

const ok = (from: string) => async () => ({ from });
const fail = (error: object) => async () => { throw Object.assign(new Error("x"), error); };

test("Google is used first and OpenRouter only after a definite refusal", async () => {
  assert.equal((await neonCreate(ok("google"), ok("router"))({})).from, "google");
  for (const error of [{ status: 429 }, { status: 500 }, { cause: { code: "ENOTFOUND" } }])
    assert.equal((await neonCreate(fail(error), ok("router"))({})).from, "router");
  assert.equal((await neonCreate(null, ok("router"))({})).from, "router");
});

test("a timeout or cancelled call is never bought a second time", async () => {
  let backups = 0;
  const backup = async () => { backups++; return {}; };
  await assert.rejects(neonCreate(fail({ name: "APIConnectionTimeoutError" }), backup)({}));
  const abort = new AbortController(); abort.abort();
  await assert.rejects(neonCreate(fail({ status: 500 }), backup)({}, { signal: abort.signal }));
  assert.equal(backups, 0);
});

test("thinking tokens are counted as output", async () => {
  assert.equal(withThinkingTokens({ prompt_tokens: 54, completion_tokens: 4, total_tokens: 216 }).completion_tokens, 162);
  let sent: any;
  const response = await neonGoogleCreate(async (p) => { sent = p; return { model: "gemini-4-neon" }; })({ model: "google/gemini-4-neon" });
  assert.equal(sent.model, "gemini-4-neon");
  assert.equal(response.model, "google/gemini-4-neon");
});
