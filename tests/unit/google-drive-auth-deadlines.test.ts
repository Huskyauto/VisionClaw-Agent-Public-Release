import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { transformSync } from "esbuild";
import * as operations from "../../server/lib/drive-operation";

// Real OAuth fallback functions, scoped to the Drive operation, with entirely
// synthetic connector configuration and in-memory database/network collaborators.
function authFixture(fetcher: typeof fetch, execute: (sql: string) => Promise<unknown>) {
  const source = fs.readFileSync("server/oauth-subscriptions.ts", "utf8");
  const functions = source.slice(source.indexOf("function isGoogleProvider("),
    source.indexOf("export async function getSubscriptionStatus("));
  const context: any = {
    ...operations,
    module: { exports: {} }, URL, URLSearchParams,
    process: { env: { REPLIT_CONNECTORS_HOSTNAME: "synthetic.fixture", REPL_IDENTITY: "fake-identity" } },
    console: { log() {}, warn() {}, error() {} },
    isPlatformGoogleConnectorTenant: () => true,
    OAUTH_PROVIDERS: { google: { tokenUrl: "https://oauth.fixture/token", clientId: "fake" } },
    db: { execute }, sql: (parts: TemplateStringsArray) => parts.join("?"),
    encryptApiKey: (v: string) => v, decryptApiKey: (v: string) => v,
    logSilentCatch() {}, syncGoogleTokenToDrive: () => assert.fail("late Drive cache write"),
    fetch: fetcher,
    driveFetch: (url: string, options: any) =>
      operations.requestDriveResponse(options ?? {}, () => fetcher(url, { ...options, signal: operations.driveOperationSignal() })),
  };
  vm.createContext(context);
  vm.runInContext(transformSync(functions, { loader: "ts", format: "cjs" }).code, context);
  return context.module.exports;
}

test("Drive OAuth connector cancellation stops before token database writes", async () => {
  let cancelled = 0;
  let calls = 0;
  let writes = 0;
  const auth = authFixture(async (_url, options) => {
    calls++;
    assert.ok(options?.signal);
    return new Response(new ReadableStream({ cancel() { cancelled++; } }));
  }, async () => { writes++; return { rows: [] }; });
  await assert.rejects(operations.runDriveOperation("fixture auth", { timeoutMs: 25 }, 500,
    () => auth.connectGoogleViaReplit(1)), { name: "TimeoutError" });
  assert.equal(calls, 1);
  assert.equal(writes, 0);
  assert.equal(cancelled, 1);
});

test("late OAuth database reads cannot refresh, deactivate, or save credentials", async () => {
  let release!: (value: unknown) => void;
  let queries = 0;
  let fetches = 0;
  const auth = authFixture(async () => { fetches++; throw new Error("unexpected network"); },
    () => { queries++; return new Promise(resolve => { release = resolve; }); });
  await assert.rejects(operations.runDriveOperation("fixture auth", { timeoutMs: 25 }, 500,
    () => auth.getSubscriptionAccessToken("google", 1)), { name: "TimeoutError" });
  release({ rows: [{ access_token: "late-token", refresh_token: "late-refresh", expires_at: 0 }] });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(queries, 1);
  assert.equal(fetches, 0);
});

test("standard Google refresh cancels its token response body without an UPDATE or fallback", async () => {
  let cancelled = 0;
  let posts = 0;
  const queries: string[] = [];
  const auth = authFixture(async (url) => {
    if (String(url).includes("synthetic.fixture")) return Response.json({ items: [] });
    posts++;
    return new Response(new ReadableStream({ cancel() { cancelled++; } }));
  }, async query => {
    queries.push(query);
    return { rows: [{ refresh_token: "synthetic-refresh", consecutive_failures: 0 }] };
  });
  await assert.rejects(operations.runDriveOperation("fixture auth", { timeoutMs: 100 }, 500,
    () => auth.refreshAccessToken("google", 1)), { name: "TimeoutError" });
  assert.equal(posts, 1);
  assert.equal(cancelled, 1);
  assert.equal(queries.length, 1);
  assert.match(queries[0], /SELECT/);
});

test("cancelling one authentication owner does not abort a different owner's refresh", async () => {
  let posts = 0;
  const auth = authFixture(async url => {
    if (String(url).includes("synthetic.fixture")) return Response.json({ items: [] });
    posts++;
    return new Response(new ReadableStream({}));
  }, async () => ({ rows: [{ refresh_token: "synthetic-refresh" }] }));
  const first = new AbortController();
  const second = new AbortController();
  const a = operations.runDriveOperation("first", { signal: first.signal }, 500, () => auth.refreshAccessToken("google", 1));
  const b = operations.runDriveOperation("second", { signal: second.signal }, 500, () => auth.refreshAccessToken("google", 1));
  // Attach rejection handlers before either owner is cancelled.
  const settled = Promise.allSettled([a, b]);
  await new Promise(resolve => setTimeout(resolve, 30));
  first.abort(new Error("first cancelled"));
  await assert.rejects(a, /first cancelled/);
  assert.equal(second.signal.aborted, false);
  second.abort(new Error("second cancelled"));
  await settled;
  assert.equal(posts, 2, "different cancellation owners must not join a shared refresh");
});
