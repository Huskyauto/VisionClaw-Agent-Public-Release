import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import vm from "node:vm";
import { transformSync } from "esbuild";
import { getCurrentToolAbortSignal, runWithToolAbortSignal } from "../../server/lib/tool-abort-context";

// Execute the real limiter with a deterministic clock and timer queue, without
// importing the application's DB/auth graph or any provider credentials.
function fixture() {
  const source = fs.readFileSync("server/tool-rate-limiter.ts", "utf8")
    .replace(/^import .*;\n/gm, "");
  let now = 1_000_000;
  const timers: { at: number; fn: () => void }[] = [];
  const module = { exports: {} as any };
  vm.runInNewContext(transformSync(source, { loader: "ts", format: "cjs" }).code, {
    module, exports: module.exports, ADMIN_TENANT_ID: 1, Map, Set, Promise, Math,
    Date: { now: () => now }, performance: { now: () => now }, console: { warn() {} },
    setTimeout(fn: () => void, ms: number) {
      const timer = { at: now + ms, fn }; timers.push(timer); return timer;
    },
    clearTimeout(timer: any) { const i = timers.indexOf(timer); if (i >= 0) timers.splice(i, 1); },
  });
  return {
    api: module.exports,
    middleware() {
      const middleware = { exports: {} as any };
      const text = fs.readFileSync("server/tools/middleware/rate-limit.ts", "utf8").replaceAll("import(", "__import(");
      vm.runInNewContext(transformSync(text, { loader: "ts", format: "cjs" }).code, {
        module: middleware, exports: middleware.exports,
        __import: async (name: string) => name.endsWith("tool-abort-context")
          ? { getCurrentToolAbortSignal } : module.exports,
        console: { warn() {}, error() {} }, Set,
      });
      return middleware.exports.enforceRateLimitGate;
    },
    get pending() { return timers.length; },
    async tick(ms: number) {
      now += ms;
      for (const t of [...timers]) if (t.at <= now) {
        timers.splice(timers.indexOf(t), 1); t.fn();
      }
      await Promise.resolve(); await Promise.resolve();
    },
  };
}

test("parallel Drive admissions count atomically instead of overshooting 10/minute", async () => {
  const f = fixture();
  assert.equal(typeof f.api.reserveDriveToolUsage, "function");
  let admitted = 0;
  const calls = Array.from({ length: 12 }, () =>
    f.api.reserveDriveToolUsage(991100).then((r: any) => {
      if (r.allowed) admitted++; return r;
    }));
  await Promise.resolve();
  assert.equal(admitted, 10);
  assert.equal(f.api.getToolUsageStats(991100).google_drive.lastMinute, 10);
  assert.equal(f.pending, 2);
  await f.tick(60_800);
  const results = await Promise.all(calls);
  assert.equal(results.every(r => r.allowed), true);
  assert.equal(admitted, 12);
  assert.equal(f.api.getToolUsageStats(991100).google_drive.lastHour, 12);
  assert.equal(f.pending, 0);
});

test("a cancelled Drive waiter never reserves or dispatches and removes its timer", async () => {
  const f = fixture();
  for (let i = 0; i < 10; i++) f.api.recordToolUsage(991101, "google_drive");
  const controller = new AbortController();
  const wait = f.api.reserveDriveToolUsage(991101, controller.signal);
  assert.equal(f.pending, 1);
  controller.abort();
  const result = await wait;
  assert.equal(result.allowed, false);
  assert.match(result.reason, /cancelled/i);
  assert.equal(f.api.getToolUsageStats(991101).google_drive.lastHour, 10);
  assert.equal(f.pending, 0);
});

test("parallel backlog stops within the total pacing bound without counting rejected work", async () => {
  const f = fixture();
  const calls = Array.from({ length: 30 }, () => f.api.reserveDriveToolUsage(991102));
  await f.tick(60_800);
  const results = await Promise.all(calls);
  assert.equal(results.filter(r => r.allowed).length, 20);
  assert.equal(results.filter(r => !r.allowed && r.window === "minute").length, 10);
  assert.equal(f.api.getToolUsageStats(991102).google_drive.lastHour, 20);
  assert.equal(f.pending, 0);
});

test("hour/day exhaustion does not wait behind a full minute; tenants stay isolated", async () => {
  for (const [n, window] of [[60, "hour"], [200, "day"]] as const) {
    const f = fixture();
    for (let i = 0; i < n; i++) f.api.recordToolUsage(991103, "google_drive");
    const result = await f.api.reserveDriveToolUsage(991103);
    assert.equal(result.allowed, false);
    assert.equal(result.window, window);
    assert.equal(f.pending, 0);
    assert.equal((await f.api.reserveDriveToolUsage(991104)).allowed, true);
  }
});

test("real dispatcher middleware reserves direct Drive calls and honors the guarded handshake", async () => {
  const f = fixture();
  const gate = f.middleware();
  const params = Array.from({ length: 12 }, () => ({ _tenantId: 991105 }));
  const calls = params.map(p => gate("google_drive", p));
  // Drain both call-time imports and admission continuations, not an assumed
  // count of microtasks (the middleware also loads trusted cancellation ALS).
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(f.api.getToolUsageStats(991105).google_drive.lastMinute, 10);
  await f.tick(60_800);
  assert.equal((await Promise.all(calls)).every(r => r === null), true);
  for (const p of params) {
    assert.equal((p as any)._rateLimitChecked, true);
    assert.equal(await gate("google_drive", p), null);
  }
  assert.equal(f.api.getToolUsageStats(991105).google_drive.lastHour, 12);
});

test("a delayed timer wake cannot reserve after the absolute pacing deadline", async () => {
  const f = fixture();
  for (let i = 0; i < 10; i++) f.api.recordToolUsage(991106, "google_drive");
  const wait = f.api.reserveDriveToolUsage(991106);
  await f.tick(71_000);
  const result = await wait;
  assert.equal(result.allowed, false);
  assert.match(result.reason, /deadline|bound/i);
  assert.equal(f.api.getToolUsageStats(991106).google_drive.lastHour, 10);
});

test("direct dispatcher honors trusted host abort while waiting, not model-supplied flags", async () => {
  const f = fixture();
  for (let i = 0; i < 10; i++) f.api.recordToolUsage(991107, "google_drive");
  const controller = new AbortController();
  const gate = f.middleware();
  const params = { _tenantId: 991107, _abortSignal: "untrusted-model-value" };
  const wait = runWithToolAbortSignal(controller.signal, () => gate("google_drive", params));
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(f.pending, 1);
  controller.abort();
  await f.tick(60_800);
  const result = await wait;
  assert.match(result?.error || "", /cancel|deadline/i);
  assert.equal(f.api.getToolUsageStats(991107).google_drive.lastHour, 10);
  assert.equal((params as any)._rateLimitChecked, undefined);
  assert.equal(f.pending, 0);
});
