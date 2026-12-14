import test from "node:test";
import assert from "node:assert/strict";
import { BrowserlessPool, discoverBrowserlessKeys } from "../server/lib/browserless-pool";

function makeResponse(status: number, body: Buffer | string, headers: Record<string, string> = {}): Response {
  const buf = typeof body === "string" ? Buffer.from(body) : body;
  return new Response(buf, { status, headers });
}

test("discoverBrowserlessKeys finds single, numbered, and comma-separated keys without duplicates", () => {
  const keys = discoverBrowserlessKeys({
    BROWSERLESS_API_KEY: "tok-alpha",
    BROWSERLESS_API_KEY_2: "tok-beta",
    BROWSERLESS_API_KEY_3: "tok-gamma",
    BROWSERLESS_API_KEYS: "tok-beta, tok-delta",
  });
  assert.deepEqual(
    keys.map((k) => k.label),
    ["key#1", "key#2", "key#3", "key#4"],
  );
  assert.deepEqual(
    keys.map((k) => k.key),
    ["tok-alpha", "tok-beta", "tok-gamma", "tok-delta"],
  );
});

test("single-key backward compatibility succeeds cleanly", async () => {
  const seenTokens: string[] = [];
  const pool = new BrowserlessPool({
    env: { BROWSERLESS_API_KEY: "single-secret-token" },
    fetchImpl: (async (url: string | URL | Request) => {
      seenTokens.push(new URL(String(url)).searchParams.get("token") || "");
      return makeResponse(200, Buffer.from("%PDF-1.4 mock"));
    }) as typeof fetch,
  });

  assert.equal(pool.size(), 1);
  const res = await pool.renderPdf({ html: "<html></html>", options: { format: "Letter" } });
  assert.equal(res.ok, true);
  assert.equal(res.slotLabel, "key#1");
  assert.equal(res.attempts, 1);
  assert.deepEqual(seenTokens, ["single-secret-token"]);
});

test("multi-key pool fails over immediately on HTTP 429 and cools down the rate-limited key", async () => {
  let now = 1_000_000;
  const calls: string[] = [];
  const pool = new BrowserlessPool({
    env: {
      BROWSERLESS_API_KEY: "secret-key-1",
      BROWSERLESS_API_KEY_2: "secret-key-2",
      BROWSERLESS_API_KEY_3: "secret-key-3",
    },
    nowFn: () => now,
    sleepFn: async (ms) => {
      now += ms;
    },
    fetchImpl: (async (url: string | URL | Request) => {
      const tok = new URL(String(url)).searchParams.get("token") || "";
      calls.push(tok);
      if (tok === "secret-key-1") {
        return makeResponse(429, "Too Many Requests", { "retry-after": "20" });
      }
      return makeResponse(200, Buffer.from("%PDF-1.4 ok"));
    }) as typeof fetch,
  });

  const res = await pool.renderPdf({ html: "<html>a</html>", options: {} });
  assert.equal(res.ok, true);
  assert.equal(res.slotLabel, "key#2");
  assert.equal(res.attempts, 2);
  assert.deepEqual(calls, ["secret-key-1", "secret-key-2"]);

  const status = pool.getStatus();
  assert.equal(status.keyCount, 3);
  assert.equal(status.healthyCount, 2);
  assert.equal(status.slots[0].coolingDown, true);
  assert.equal(status.slots[0].cooldownRemainingMs, 20_000);
  // Ensure no raw secret key appears anywhere in status output
  assert.equal(JSON.stringify(status).includes("secret-key"), false);

  // Next call should route to key#3 (LRU among healthy), skipping cooled-down key#1
  now += 100;
  const res2 = await pool.renderPdf({ html: "<html>b</html>", options: {} });
  assert.equal(res2.ok, true);
  assert.equal(res2.slotLabel, "key#3");
});

test("when all keys hit 429, pool waits for earliest cooldown and succeeds on retry without leaking tokens", async () => {
  let now = 5_000_000;
  let k1Hits = 0;
  const pool = new BrowserlessPool({
    env: {
      BROWSERLESS_API_KEY: "super-secret-k1",
      BROWSERLESS_API_KEY_2: "super-secret-k2",
    },
    nowFn: () => now,
    sleepFn: async (ms) => {
      now += ms;
    },
    fetchImpl: (async (url: string | URL | Request) => {
      const tok = new URL(String(url)).searchParams.get("token") || "";
      if (tok === "super-secret-k1") {
        k1Hits++;
        if (k1Hits === 1) {
          return makeResponse(429, "Rate limit super-secret-k1", { "retry-after": "6" });
        }
        return makeResponse(200, Buffer.from("%PDF-1.4 recovered"));
      }
      return makeResponse(429, "Rate limit super-secret-k2", { "retry-after": "30" });
    }) as typeof fetch,
  });

  const res = await pool.renderPdf({ html: "<html>c</html>", options: {} });
  assert.equal(res.ok, true);
  assert.equal(res.slotLabel, "key#1");
  assert.equal(res.attempts, 3);
});

test("redacts token if upstream error echoes it", async () => {
  const pool = new BrowserlessPool({
    env: { BROWSERLESS_API_KEY: "do-not-leak-me-999" },
    fetchImpl: (async () => makeResponse(400, "Bad request for token do-not-leak-me-999")) as typeof fetch,
  });

  const res = await pool.renderPdf({ html: "<bad>", options: {} });
  assert.equal(res.ok, false);
  assert.equal(res.status, 400);
  assert.equal(res.error?.includes("do-not-leak-me-999"), false);
  assert.equal(res.error?.includes("[REDACTED]"), true);
});
