import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import { transformSync } from "esbuild";
import * as operations from "../../server/lib/drive-operation";
import { createServer } from "node:http";

// Execute the real Drive functions with offline collaborators. No credentials,
// database, repair reporters, or paid generation are imported by this fixture.
function fixture(fetcher: typeof fetch, token = async () => "fixture-token", realAuth = false) {
  const source = fs.readFileSync("server/google-drive.ts", "utf8");
  const exports = [
    ...(realAuth ? [source.slice(source.indexOf("export async function setDriveToken("),
      source.indexOf("async function verifyTokenWithApi("))] : []),
    source.slice(source.indexOf("export async function driveRequest("), source.indexOf("export async function driveJson(")),
    source.slice(source.indexOf("export async function uploadToDrive("), source.indexOf("async function findDriveFileByDurableArtifactKey(")),
    source.slice(source.indexOf("async function findDriveFileByDurableArtifactKey("), source.indexOf("/** Tool-only source authorization.")),
    source.slice(source.indexOf("export async function readDriveFileBytes("), source.indexOf("export async function deleteDriveFile(")),
  ].join("\n");
  const context: any = {
    module: { exports: {} }, require: createRequire(import.meta.url),
    Buffer, Response, AbortController, AbortSignal, DOMException, setTimeout, clearTimeout,
    DRIVE_API: "https://www.googleapis.com", VISIONCLAW_FOLDER_NAME: "fixture",
    _cachedToken: "", _tokenExpiry: 0, log() {}, warn() {},
    getAccessToken: token, fetchWithTimeout: fetcher,
    fullRefreshCascade: async () => token(),
    buildDriveMultipartUploadBody: ({ fileBuffer }: any) => fileBuffer,
    notePacketReviewFilingReceipt() {},
    findDriveFileByDurableArtifactKey: async () => null,
    driveArtifactPropertyValue: (key: string) => key,
    process: { env: { REPLIT_CONNECTORS_HOSTNAME: "connector.fixture", REPL_IDENTITY: "synthetic-identity" } },
    URL, URLSearchParams, GDRIVE_PROVIDER_KEY: "fixture", providerKeys: { provider: "provider" },
    eq() {}, encryptApiKey: (v: string) => v, decryptApiKey: (v: string) => v,
    logSilentCatch() {}, errorMessage: (e: Error) => e.message,
    ...operations,
    driveFetch: (url: string, opts: any) => operations.requestDriveResponse(opts, () => fetcher(url, opts)),
  };
  vm.createContext(context);
  vm.runInContext(transformSync(exports, { loader: "ts", format: "cjs" }).code, context);
  return context;
}

const params = {
  fileData: Buffer.from("exact fixture bytes"), fileName: "exact-master.mp4",
  mimeType: "video/mp4", parentFolderId: "private-fixture", skipSubfolder: true, share: false,
  timeoutMs: 25,
};

test("stalled upload response is cancelled, stays uncertain, and never retries POST", async () => {
  let posts = 0;
  let cancelled = 0;
  const ctx = fixture(async () => {
    posts++;
    return new Response(new ReadableStream({ cancel() { cancelled++; } }));
  });
  const result = await Promise.race([
    ctx.module.exports.uploadToDrive(params),
    new Promise(resolve => setTimeout(() => resolve("hung"), 180)),
  ]);
  assert.notEqual(result, "hung", "upload body must have an end-to-end deadline");
  assert.equal((result as any).success, false);
  assert.equal((result as any).completionUncertain, true);
  assert.equal(posts, 1);
  assert.equal(cancelled, 1);
});

test("authentication wait expires before media dispatch and a late token cannot start it", async () => {
  let release!: (token: string) => void;
  let requests = 0;
  const ctx = fixture(async () => { requests++; return Response.json({}); },
    () => new Promise<string>(resolve => { release = resolve; }));
  const result = await Promise.race([
    ctx.module.exports.driveRequest("/drive/v3/files/exact_fixture_id?alt=media", { timeoutMs: 25 })
      .then(() => "unexpected response", (error: Error) => error.name),
    new Promise(resolve => setTimeout(() => resolve("hung"), 180)),
  ]);
  release("late-fixture");
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(result, "TimeoutError");
  assert.equal(requests, 0);
});

test("media body has a deadline, cancels its reader, and returns no partial bytes", async () => {
  let cancelled = 0;
  const ctx = fixture(async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array([1, 2])); },
    cancel() { cancelled++; },
  })));
  const result = await Promise.race([
    ctx.module.exports.readDriveFileBytes("exact_fixture_id", { timeoutMs: 25 })
      .then(() => "unexpected bytes", (error: Error) => error.name),
    new Promise(resolve => setTimeout(() => resolve("hung"), 180)),
  ]);
  assert.equal(result, "TimeoutError");
  assert.equal(cancelled, 1);
});

test("a confirmed 401 retries the same upload bytes and folder, not upload preparation", async () => {
  const bodies: unknown[] = [];
  let folderCreations = 0;
  const ctx = fixture(async (_url, options) => {
    bodies.push(options?.body);
    return bodies.length === 1
      ? new Response(null, { status: 401 })
      : Response.json({ id: "exact_remote_file" });
  });
  ctx.createSubfolder = async () => ({ id: `folder-${++folderCreations}`, webViewLink: "fixture" });
  ctx.getVisionClawFolderId = () => "root-fixture";
  const result = await ctx.module.exports.uploadToDrive({
    ...params, timeoutMs: 500, skipSubfolder: false, parentFolderId: undefined,
  });
  assert.equal(result.success, true);
  assert.equal(folderCreations, 1, "authentication retry must not change destination identity");
  assert.equal(bodies.length, 2);
  assert.strictEqual(bodies[0], bodies[1], "reuse the exact multipart body");
});

test("connector authentication cancels its stalled body and never falls through or saves late credentials", async () => {
  let cancelled = 0;
  let calls = 0;
  const ctx = fixture(async () => {
    calls++;
    return new Response(new ReadableStream({ cancel() { cancelled++; } }));
  }, undefined, true);
  const result = await ctx.module.exports.uploadToDrive(params);
  assert.equal(result.success, false);
  assert.equal(result.completionUncertain, undefined, "no multipart request was dispatched");
  assert.match(result.error, /deadline/);
  assert.equal(calls, 1, "no second connector environment or upload after cancellation");
  assert.equal(cancelled, 1);
  assert.equal(ctx._cachedToken, "", "no late cache mutation");
});

test("caller cancellation before upload sends no bytes; late authentication cannot submit POST", async () => {
  let requests = 0;
  let release!: (token: string) => void;
  const ctx = fixture(async () => { requests++; return Response.json({ id: "must-not-exist" }); },
    () => new Promise<string>(resolve => { release = resolve; }));
  const controller = new AbortController();
  const pending = ctx.module.exports.uploadToDrive({ ...params, signal: controller.signal, timeoutMs: 500 });
  controller.abort(new DOMException("fixture cancelled", "AbortError"));
  const result = await pending;
  release("late-token");
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(result.success, false);
  assert.equal(result.completionUncertain, undefined);
  assert.equal(requests, 0);
});

test("sharing cancellation retains the known file ID and never exposes unverified links", async () => {
  let calls = 0;
  const ctx = fixture(async () => { calls++; return Response.json({ id: "exact_uploaded_id", webViewLink: "unsafe-link" }); });
  let release!: (value: unknown) => void;
  ctx.makeFileShareable = () => new Promise(resolve => { release = resolve; });
  const result = await ctx.module.exports.uploadToDrive({ ...params, share: true });
  assert.equal(result.success, false);
  assert.equal(result.completionUncertain, true);
  assert.equal(result.fileId, "exact_uploaded_id");
  assert.equal(result.webViewLink, undefined);
  assert.equal(calls, 1);
  release({ success: true, webViewLink: "late-link" });
});

test("a 503 or malformed upload body remains unknown with exactly one POST", async () => {
  for (const response of [
    Response.json({ error: { message: "upstream unavailable" } }, { status: 503 }),
    new Response("{invalid"),
  ]) {
    let calls = 0;
    const ctx = fixture(async () => { calls++; return response; });
    const result = await ctx.module.exports.uploadToDrive({ ...params, timeoutMs: 500 });
    assert.equal(result.success, false);
    assert.equal(result.completionUncertain, true);
    assert.equal(calls, 1);
  }
});

test("an unreadable recovery lookup is not proof of absence and must never start another upload", async () => {
  for (const payload of ["broken-json", JSON.stringify({}), JSON.stringify({ files: [], incompleteSearch: true })]) {
    const methods: string[] = [];
    const ctx = fixture(async (_url, options) => {
      methods.push(options?.method ?? "GET");
      return methods.length === 1 ? new Response(payload) : Response.json({ id: "duplicate-upload" });
    });
    const result = await ctx.module.exports.uploadToDrive({
      ...params, timeoutMs: 500, durableArtifactKey: "artifact:exact_fixture_content",
    });
    assert.equal(result.success, false);
    assert.equal(result.completionUncertain, true);
    assert.deepEqual(methods, ["GET"], "unknown discovery outcome must not dispatch POST");
  }
});

test("real fetch cancels a socket stalled after upload headers without a duplicate POST", async () => {
  let posts = 0;
  let closed!: () => void;
  const connectionClosed = new Promise<void>(resolve => { closed = resolve; });
  const server = createServer((request, response) => {
    posts++;
    request.resume();
    response.writeHead(200, { "Content-Type": "application/json" });
    response.write('{"id":');
    response.on("close", closed);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  try {
    const ctx = fixture(fetch);
    ctx.driveFetch = operations.driveFetch;
    ctx.DRIVE_API = `http://127.0.0.1:${address.port}`;
    const result = await ctx.module.exports.uploadToDrive({ ...params, timeoutMs: 150 });
    assert.equal(result.success, false);
    assert.equal(result.completionUncertain, true);
    await Promise.race([
      connectionClosed,
      new Promise((_, reject) => setTimeout(() => reject(new Error("socket remained open")), 500)),
    ]);
    assert.equal(posts, 1);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
