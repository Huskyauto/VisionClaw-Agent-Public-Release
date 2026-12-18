import assert from "node:assert/strict";
import test from "node:test";
import type { Pool } from "pg";
import { createReplitAdmissionFetch, replitRetryDelay } from "../../server/lib/replit-admission";
import { createReplitSessionAcquirer } from "../../server/lib/replit-admission-postgres";
import { withTenantContext } from "../../server/lib/tenant-context";

test("429 pauses subsequent requests without issuing another inference call", async () => {
  let calls = 0;
  let held = false;
  let release: (() => void) | undefined;
  let scheduledMs = 0;
  const transport = createReplitAdmissionFetch({
    queueMs: 0,
    acquire: async () => {
      if (held) return null;
      held = true;
      return async () => { held = false; };
    },
    schedule: (fn, ms) => { release = fn; scheduledMs = ms; },
    fetch: async () => {
      calls++;
      return new Response('{"error":{"code":"RATELIMIT_EXCEEDED"}}', {
        status: 429, headers: { "retry-after": "75" },
      });
    },
  });
  const first = await transport("https://example.test/v1/chat/completions", { method: "POST" });
  assert.equal(first.status, 429);
  assert.equal(scheduledMs, 75_000);
  const second = await transport("https://example.test/v1/chat/completions", { method: "POST" });
  assert.equal(second.status, 429);
  assert.equal(calls, 1);
  release!();
  await Promise.resolve();
  assert.equal(held, false);
});

test("retry header accepts date, seconds, and SDK millisecond form without timer overflow", () => {
  assert.equal(replitRetryDelay(new Headers({ "retry-after-ms": "2500" })), 2500);
  assert.equal(replitRetryDelay(new Headers({ "retry-after": "Fri, 30 Oct 2026 12:01:00 GMT" }),
    Date.parse("2026-10-30T12:00:00Z")), 60_000);
  assert.equal(replitRetryDelay(new Headers({ "retry-after": "invalid" })), 60_000);
  assert.equal(replitRetryDelay(new Headers({ "retry-after": "9999999999" })), 2_147_000_000);
});

test("a durable cooldown releases the short session instead of pinning a socket for Retry-After", async () => {
  let saved = 0, releaseDelay = 0;
  const lease = Object.assign(async () => {}, { cooldown: async (ms: number) => { saved = ms; } });
  const transport = createReplitAdmissionFetch({
    acquire: async () => lease,
    schedule: (_fn, ms) => { releaseDelay = ms; },
    fetch: async () => new Response("", { status: 429, headers: { "retry-after": "120" } }),
  });
  assert.equal((await transport("https://example.test/v1/chat/completions", { method: "POST" })).status, 429);
  assert.equal(saved, 120_000);
  assert.equal(releaseDelay, 500);
});

test("cancellation after acquisition never sends; network errors still release the session", async () => {
  const controller = new AbortController();
  let calls = 0, releases = 0;
  const pending: (() => void)[] = [];
  const transport = createReplitAdmissionFetch({
    queueMs: 0, schedule: fn => { pending.push(fn); },
    acquire: async () => { controller.abort(); return async () => { releases++; }; },
    fetch: async () => { calls++; return new Response("unexpected"); },
  });
  await assert.rejects(() => transport("https://example.test/v1/chat/completions", {
    method: "POST", signal: controller.signal,
  }), { name: "AbortError" });
  assert.equal(calls, 0);
  pending.forEach(fn => fn());
  await Promise.resolve();
  assert.equal(releases, 1);
  const failure = createReplitAdmissionFetch({
    schedule: fn => fn(), acquire: async () => async () => { releases++; },
    fetch: async () => { throw new Error("network failure"); },
  });
  await assert.rejects(() => failure("https://example.test/v1/responses", { method: "POST" }), /network failure/);
  assert.equal(releases, 2);
});

test("streams pass through untouched and admission failures do not dispatch", async () => {
  let calls = 0;
  const body = "data: {\"usage\":{\"prompt_tokens\":2}}\n\ndata: [DONE]\n\n";
  const transport = createReplitAdmissionFetch({
    schedule: fn => fn(), acquire: async () => async () => {},
    fetch: async () => { calls++; return new Response(body, { headers: { "content-type": "text/event-stream" } }); },
  });
  assert.equal(await (await transport("https://example.test/v1/chat/completions", { method: "POST" })).text(), body);
  const unavailable = createReplitAdmissionFetch({
    acquire: async () => { throw new Error("private DB detail"); },
    fetch: async () => { calls++; return new Response("unexpected"); },
  });
  const response = await unavailable("https://example.test/v1/embeddings", { method: "POST" });
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /private DB detail/);
  assert.equal(calls, 1);
});

test("cron-source admission survives a ~600 ms cold Postgres checkout and still rejects genuine contention", async () => {
  let connectCount = 0;
  let locked = false;
  let upstreamCalls = 0;
  const coldPool = {
    connect: async () => {
      const n = ++connectCount;
      if (n === 1) await new Promise(r => setTimeout(r, 600));
      let holds = false;
      return {
        release: (destroy?: boolean) => { if (destroy && holds) locked = false; },
        query: async (config: { text: string }) => {
          if (config.text.includes("pg_try_advisory_lock")) {
            if (locked) return { rows: [{ acquired: false }] };
            locked = holds = true;
            return { rows: [{ acquired: true }] };
          }
          if (config.text.includes("pg_advisory_unlock")) { locked = holds = false; return { rows: [] }; }
          return { rows: [] };
        },
      };
    },
  } as unknown as Pick<Pool, "connect">;

  const acquire = createReplitSessionAcquirer(coldPool);
  const transport = createReplitAdmissionFetch({
    acquire,
    schedule: fn => fn(),
    fetch: async () => { upstreamCalls++; return new Response('{"ok":true}', { status: 200 }); },
  });

  // Cron source survives the 600 ms cold checkout (first 500 ms race warms the pool, retry acquires lock).
  const cronRes = await withTenantContext({ tenantId: 1, source: "cron" }, () =>
    transport("https://example.test/v1/chat/completions", { method: "POST" }),
  );
  assert.equal(cronRes.status, 200);
  assert.equal(upstreamCalls, 1);
  assert.equal(locked, false, "advisory lock must be released after dispatch");

  // Genuine contention beyond the admission budget still rejects locally with REPLIT_ADMISSION_BUSY.
  locked = true;
  const contended = createReplitAdmissionFetch({
    acquire,
    queueMs: 250,
    schedule: fn => fn(),
    fetch: async () => { upstreamCalls++; return new Response("unexpected", { status: 200 }); },
  });
  const busyRes = await withTenantContext({ tenantId: 1, source: "cron" }, () =>
    contended("https://example.test/v1/chat/completions", { method: "POST" }),
  );
  assert.equal(busyRes.status, 429);
  const busyBody = await busyRes.json() as any;
  assert.equal(busyBody?.error?.code, "REPLIT_ADMISSION_BUSY");
  assert.equal(upstreamCalls, 1, "contended request must not dispatch upstream");
});
