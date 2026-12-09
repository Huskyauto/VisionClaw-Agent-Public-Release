import test from "node:test";
import assert from "node:assert/strict";
import { createBwbRecovery, restoreBwbRecovery, mergeRecoveryInventories } from "../../scripts/lib/bwb-drive-recovery";
import { assertPrivateRecoveryMetadata, recoveryArtifactKey, recoveryUploadFailureReason } from "../../scripts/lib/bwb-drive-recovery-transport";
import { driveArtifactPropertyValue } from "../../server/lib/drive-artifact-property";
import { extractWeeklyDriveTranscripts } from "../../scripts/lib/drive-discover";
import { assertVideoRecoveryBatch } from "../../server/lib/video-recovery-guard";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { createRequire } from "node:module";
import { transformSync } from "esbuild";
import { currentTenantId, withTenantContext } from "../../server/lib/tenant-context";
import { runWithPreparationDeadline } from "../../server/lib/preparation-deadline";
import * as driveOperations from "../../server/lib/drive-operation";

test("a Drive 401 refreshes only the recovery read, preserving its destination and privacy check", async () => {
  const transportSource = fs.readFileSync("scripts/lib/bwb-drive-recovery-transport.ts", "utf8")
    .replace('await import("../../server/google-drive")', "__drive")
    .replace('await import("../../server/lib/tenant-context")', "__tenant");
  const driveSource = fs.readFileSync("server/google-drive.ts", "utf8");
  const request = driveSource.slice(driveSource.indexOf("export async function driveRequest("),
    driveSource.indexOf("export async function driveJson("));
  const code = (source: string) => transformSync(source, { loader: "ts", format: "cjs" }).code;
  const fileId = "fixture_file_1234";
  const folderId = "fixture_folder";
  const bytes = Buffer.from("exact bytes");
  const reads: { url: string; redirect?: string; token: string }[] = [];
  let refreshes = 0;
  let mediaReads = 0;
  let privateFile = true;
  const fetchFixture = async (url: string, options: { headers: Record<string, string>; redirect?: string }) => {
    assert.equal(currentTenantId(), 1);
    reads.push({ url, redirect: options.redirect, token: options.headers.Authorization });
    if (reads.length === 1) return new Response(null, { status: 401 });
    return Response.json({
      size: String(bytes.length), ownedByMe: true, trashed: false, parents: [folderId],
      permissions: [privateFile ? { type: "user", role: "owner" } : { type: "anyone", role: "reader" }],
    });
  };
  const context = {
    ...driveOperations,
    module: { exports: {} as { driveRequest?: unknown; createOwnerRecoveryTransport?: typeof import("../../scripts/lib/bwb-drive-recovery-transport").createOwnerRecoveryTransport } },
    require: createRequire(new URL("../../scripts/lib/bwb-drive-recovery-transport.ts", import.meta.url)),
    AbortSignal, fetch: fetchFixture, fetchWithTimeout: fetchFixture,
    DRIVE_API: "https://www.googleapis.com",
    _cachedToken: "", _tokenExpiry: 0, log() {},
    getAccessToken: async () => refreshes ? "renewed-fixture" : "expired-fixture",
    fullRefreshCascade: async () => { refreshes++; return "renewed-fixture"; },
    __drive: {} as Record<string, unknown>,
    __tenant: { withTenantContext },
  };
  vm.createContext(context);
  vm.runInContext(code(request), context);
  context.__drive = {
    driveRequest: context.module.exports.driveRequest, getAccessToken: context.getAccessToken,
    readDriveFileBytes: async (id: string) => { assert.equal(id, fileId); mediaReads++; return bytes; },
    uploadToDrive: () => assert.fail("Recovery verification must not reupload"),
  };
  context.module.exports = {};
  vm.runInContext(code(transportSource), context);
  const transport = await context.module.exports.createOwnerRecoveryTransport!("fixture");
  await transport.verify({ fileId, folderId }, bytes);
  assert.equal(refreshes, 1);
  assert.equal(mediaReads, 1);
  assert.deepEqual(reads.map(r => [new URL(r.url).origin, new URL(r.url).pathname, r.redirect, r.token]), [
    ["https://www.googleapis.com", `/drive/v3/files/${fileId}`, "error", "Bearer expired-fixture"],
    ["https://www.googleapis.com", `/drive/v3/files/${fileId}`, "error", "Bearer renewed-fixture"],
  ]);
  privateFile = false;
  await assert.rejects(transport.verify({ fileId, folderId }, bytes), /owner-private/);
  assert.equal(mediaReads, 1);
});

test("a failed Drive backup stops progression and a retry preserves exact bytes", async () => {
  const remote = new Map<string, Buffer>();
  let available = false;
  const recovery = createBwbRecovery("fixture-video", {
    async put(name, bytes) {
      if (!available) throw new Error("Drive unavailable");
      remote.set(name, Buffer.from(bytes));
      return { fileId: name, folderId: "private-folder" };
    },
    async verify(receipt, bytes) {
      assert.deepEqual(remote.get(receipt.fileId), bytes);
    },
  });
  await assert.rejects(recovery.save("script.json", Buffer.from("exact script")), /Drive unavailable/);
  available = true;
  const receipt = await recovery.save("script.json", Buffer.from("exact script"));
  assert.ok(receipt.sha256);
  assert.deepEqual(remote.get(receipt.fileId), Buffer.from("exact script"));
});

test("an uncertain recovery upload reconciles exact private bytes without submitting another upload", async () => {
  const source = fs.readFileSync("scripts/lib/bwb-drive-recovery-transport.ts", "utf8")
    .replace('await import("../../server/google-drive")', "__drive")
    .replace('await import("../../server/lib/tenant-context")', "__tenant")
    .replace('import { runWithPreparationDeadline } from "../../server/lib/preparation-deadline";',
      "const { runWithPreparationDeadline } = __deadline;");
  const folderId = "fixture_recovery_folder";
  const bytes = Buffer.from("retained scene bytes");
  const uploads: string[] = [];
  const searches: string[] = [];
  const verified: string[] = [];
  let reconciliationTimeout = 30_000;
  const context = {
    module: { exports: {} as { createOwnerRecoveryTransport: typeof import("../../scripts/lib/bwb-drive-recovery-transport").createOwnerRecoveryTransport } },
    require: createRequire(new URL("../../scripts/lib/bwb-drive-recovery-transport.ts", import.meta.url)),
    Buffer, URLSearchParams, setTimeout, clearTimeout, performance,
    __tenant: { withTenantContext },
    __deadline: {
      runWithPreparationDeadline: <T>(operation: (signal: AbortSignal) => Promise<T>, options: { timeoutMs: number; label: string }) =>
        runWithPreparationDeadline(operation, { ...options, timeoutMs: reconciliationTimeout }),
    },
    __drive: {
      uploadToDrive: async (params: { fileName: string }) => {
        assert.equal(currentTenantId(), 1);
        uploads.push(params.fileName);
        return params.fileName === "RECOVERY-START.json"
          ? { success: true, fileId: "fixture_seed_file", customerFolderId: folderId }
          : { success: false, completionUncertain: true, error: "Drive upload response could not be read; outcome is uncertain" };
      },
      driveRequest: async (url: string, _options?: { signal?: AbortSignal }) => {
        assert.equal(currentTenantId(), 1);
        if (url.startsWith("/drive/v3/files?")) {
          searches.push(url);
          return Response.json({ files: [{ id: "fixture_recovered_file" }], incompleteSearch: false });
        }
        return Response.json({
          ownedByMe: true, size: String(url.includes("fixture_seed_file")
            ? Buffer.byteLength(JSON.stringify({ version: 1, videoId: "fixture", purpose: "Private BWB recovery" }))
            : bytes.length),
          parents: [folderId], permissions: [{ type: "user", role: "owner" }],
        });
      },
      readDriveFileBytes: async (id: string, _options?: { signal?: AbortSignal }) => {
        verified.push(id);
        return id === "fixture_seed_file"
          ? Buffer.from(JSON.stringify({ version: 1, videoId: "fixture", purpose: "Private BWB recovery" }))
          : bytes;
      },
    },
  };
  const drive = context.__drive;
  context.__drive = {
    uploadToDrive: (...args) => drive.uploadToDrive(...args),
    driveRequest: (...args) => drive.driveRequest(...args),
    readDriveFileBytes: (...args) => drive.readDriveFileBytes(...args),
  };
  vm.createContext(context);
  vm.runInContext(transformSync(source, { loader: "ts", format: "cjs" }).code, context);
  const transport = await context.module.exports.createOwnerRecoveryTransport("fixture");
  const receipt = await transport.put("scene-12.png", bytes, "fixture-exact-content-key");
  assert.equal(receipt.fileId, "fixture_recovered_file");
  assert.equal(receipt.folderId, folderId);
  assert.equal(uploads.length, 2, "Only seed and original artifact POSTs are allowed");
  assert.equal(searches.length, 1);
  const query = new URLSearchParams(searches[0].split("?")[1]).get("q")!;
  assert.ok(query.includes(`'${folderId}' in parents`));
  assert.ok(query.includes(driveArtifactPropertyValue(recoveryArtifactKey("fixture-exact-content-key"))));
  assert.ok(verified.includes("fixture_recovered_file"));
  const ordinaryRead = drive.driveRequest;
  const refusedLookups = [
    { files: [] },
    { files: [{ id: "fixture_recovered_file" }, { id: "another_file" }] },
    { files: [{ id: "fixture_recovered_file" }], incompleteSearch: true },
    { files: [{ id: "fixture_recovered_file" }], incompleteSearch: "false" },
    { files: [{ id: "fixture_recovered_file" }], nextPageToken: "more" },
    { files: [{ id: "fixture_recovered_file" }], nextPageToken: false },
    { files: [{ id: "fixture_recovered_file" }], nextPageToken: 0 },
  ];
  for (const payload of refusedLookups) {
    drive.driveRequest = async url => url.startsWith("/drive/v3/files?")
      ? Response.json(payload) : ordinaryRead(url);
    const postsBefore = uploads.length;
    await assert.rejects(transport.put("scene-12.png", bytes, "fixture-exact-content-key"),
      /artifact="scene-12.png".*reconciliation=unresolved/);
    assert.equal(uploads.length, postsBefore + 1, "Reconciliation must never repeat the original upload");
  }
  for (const override of [
    { ownedByMe: false }, { parents: ["wrong_folder"] }, { size: "1" },
    { permissions: [{ type: "anyone", role: "reader" }] },
  ]) {
    drive.driveRequest = async url => {
      const response = await ordinaryRead(url);
      return url.startsWith("/drive/v3/files?") ? response
        : Response.json({ ...await response.json(), ...override });
    };
    await assert.rejects(transport.put("scene-12.png", bytes, "fixture-exact-content-key"), /reconciliation=unresolved/);
  }
  drive.driveRequest = ordinaryRead;
  drive.readDriveFileBytes = async () => Buffer.from("wrong bytes");
  await assert.rejects(transport.put("scene-12.png", bytes, "fixture-exact-content-key"), /reconciliation=unresolved/);
  reconciliationTimeout = 20;
  let cancelled = false;
  drive.driveRequest = async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(Buffer.from('{"files":')); },
    cancel() { cancelled = true; },
  }));
  await assert.rejects(transport.put("scene-12.png", bytes, "fixture-exact-content-key"), /reconciliation=unresolved:deadline/);
  assert.equal(cancelled, true, "A stalled lookup body must be cancelled, not left streaming");
  drive.driveRequest = async () => Response.json({ error: "secret-fixture" }, { status: 401 });
  await assert.rejects(transport.put("scene-12.png", bytes, "fixture-exact-content-key"), /reconciliation=unresolved:lookup-http-401/);
  drive.driveRequest = async () => {
    throw new Error("Google Drive authentication failed after exhausting all token sources. Please reconnect Google Drive in Settings or the Replit integrations panel.");
  };
  await assert.rejects(transport.put("scene-12.png", bytes, "fixture-exact-content-key"),
    /reconciliation=unresolved:lookup-request:authentication/);
  let releaseMetadata: (() => void) | undefined;
  let lateMediaReads = 0;
  drive.readDriveFileBytes = async () => { lateMediaReads++; return bytes; };
  drive.driveRequest = async url => {
    const response = await ordinaryRead(url);
    if (url.startsWith("/drive/v3/files?")) return response;
    return new Promise<Response>(resolve => { releaseMetadata = () => resolve(response); });
  };
  await assert.rejects(transport.put("scene-12.png", bytes, "fixture-exact-content-key"), /reconciliation=unresolved:deadline/);
  assert.ok(releaseMetadata);
  releaseMetadata();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lateMediaReads, 0, "Metadata arriving after the deadline must not start a media download");
  drive.driveRequest = ordinaryRead;
  let mediaSignal: AbortSignal | undefined;
  drive.readDriveFileBytes = async (_id, options) => {
    mediaSignal = options?.signal;
    assert.ok(mediaSignal, "the reconciliation owner must reach the real media operation");
    return new Promise<Buffer>((_resolve, reject) => {
      mediaSignal!.addEventListener("abort", () => reject(mediaSignal!.reason), { once: true });
    });
  };
  await assert.rejects(transport.put("scene-12.png", bytes, "fixture-exact-content-key"), /reconciliation=unresolved:deadline/);
  assert.equal(mediaSignal?.aborted, true, "pausing reconciliation must cancel an already-started media read");
  let attemptedLookup = false;
  drive.uploadToDrive = async () => ({
    success: false, completionUncertain: false, error: "HTTP 403 permission denied Bearer secret-fixture",
  }) as any;
  drive.driveRequest = async () => {
    attemptedLookup = true;
    throw new Error("A definite refusal must not trigger reconciliation");
  };
  await assert.rejects(transport.put("scene-12.png", bytes, "fixture-exact-content-key"), error => {
    const message = String(error);
    assert.match(message, /reason=permissions/);
    assert.ok(!message.includes("secret-fixture"));
    return true;
  });
  assert.equal(attemptedLookup, false);
});

test("recovery diagnostics use bounded categories rather than echoing provider credentials", () => {
  assert.equal(recoveryUploadFailureReason("HTTP 429 too many requests"), "provider-quota-or-rate-limit");
  assert.equal(recoveryUploadFailureReason("token expired: secret-fixture"), "authentication");
  assert.equal(recoveryUploadFailureReason("fetch failed"), "transport");
  assert.equal(recoveryUploadFailureReason(undefined), "missing-receipt");
  assert.equal(recoveryUploadFailureReason("arbitrary provider body secret-fixture"), "provider-or-receipt-failure");
});

test("restore verifies exact bytes and never traverses or overwrites different local work", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bwb-restore-"));
  try {
    const bytes = Buffer.from("original image");
    const artifact = { fileId: "drive-file", folderId: "folder", name: "data/youtube/scenes/fixture/scene-2.png",
      sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
    const inventory = { version: 1, videoId: "fixture", artifacts: [artifact] };
    await assert.rejects(restoreBwbRecovery(inventory, async () => Buffer.from("wrong bytes"), root), /integrity/);
    await restoreBwbRecovery(inventory, async () => bytes, root);
    const target = path.join(root, artifact.name);
    assert.deepEqual(fs.readFileSync(target), bytes);
    fs.writeFileSync(target, "newer work");
    await assert.rejects(restoreBwbRecovery(inventory, async () => bytes, root), /overwrite/);
    await assert.rejects(restoreBwbRecovery({ ...inventory, artifacts: [{ ...artifact, name: "../outside" }] }, async () => bytes, root), /Unsafe/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("unchanged artifacts are reverified without another content upload", async () => {
  const uploads: string[] = [];
  let checks = 0;
  let missing = false;
  const recovery = createBwbRecovery("fixture", {
    async put(name) { uploads.push(name); return { fileId: name, folderId: "folder" }; },
    async verify() { checks++; if (missing) throw new Error("remote missing"); },
  });
  await recovery.save("image.png", Buffer.from("image"));
  await recovery.save("image.png", Buffer.from("image"));
  assert.equal(uploads.filter(n => n === "image.png").length, 1);
  assert.equal(uploads.filter(n => n === "RECOVERY-INVENTORY.json").length, 1);
  assert.equal(checks, 4);
  missing = true;
  await assert.rejects(recovery.save("image.png", Buffer.from("image")), /remote missing/);
  for (const name of ["../secrets", ".env", "/outside", "x/../y", "x\\y", "credentials/file"]) {
    await assert.rejects(recovery.save(name, Buffer.from("x")), /Unsafe/);
  }
});

test("recovery refuses public, shared, incomplete and wrong-folder Drive files", () => {
  const metadata = { ownedByMe: true, trashed: false, size: "4", parents: ["folder"], permissions: [{ type: "user", role: "owner" }] };
  assert.doesNotThrow(() => assertPrivateRecoveryMetadata(metadata, "folder", 4));
  for (const changed of [
    { ownedByMe: false }, { trashed: true }, { size: "3" }, { parents: ["other"] },
    { permissions: [] }, { permissions: [{ type: "anyone", role: "reader" }] },
    { permissions: [{ type: "user", role: "writer" }] },
  ]) assert.throws(() => assertPrivateRecoveryMetadata({ ...metadata, ...changed }, "folder", 4), /owner-private/);
});

test("durable recovery keys conform to the real Drive uploader contract", () => {
  const key = recoveryArtifactKey("bwb-recovery-v1:fixture:image.png:hash");
  assert.equal(driveArtifactPropertyValue(key), key);
  assert.equal(key, recoveryArtifactKey("bwb-recovery-v1:fixture:image.png:hash"));
  assert.notEqual(key, recoveryArtifactKey("bwb-recovery-v1:other:image.png:hash"));
});

test("a transcript backup outage stops before the next clip and preserves the cached result", async () => {
  const ids = ["first_clip_1234567890", "second_clip_1234567890"];
  const visited: string[] = [];
  const clips = ids.map(fileId => ({ fileId, name: `${fileId}.mp4`, durationSeconds: 30 })) as any;
  await assert.rejects(extractWeeklyDriveTranscripts(clips, async () => {
    throw new Error("BWB recovery paused: Drive unavailable");
  }, url => {
    visited.push(url);
    return { url, videoId: ids[0], title: "original", transcript: "retained words", durationSeconds: 30 };
  }), /BWB recovery paused/);
  assert.equal(visited.length, 1);
});

test("restoring a folder merges immutable inventories across process restarts", () => {
  const first = { fileId: "first", folderId: "folder", name: "image.png", size: 1, sha256: "a".repeat(64) };
  const later = { ...first, fileId: "second", name: "audio.mp3" };
  const versions = [
    { version: 1, videoId: "fixture", artifacts: [first] },
    { version: 1, videoId: "fixture", artifacts: [later] },
  ];
  assert.deepEqual(mergeRecoveryInventories(versions).artifacts, [first, later]);
  assert.throws(() => mergeRecoveryInventories([...versions, { ...versions[0], videoId: "another" }]), /identity/);
});

test("local chapter batches propagate backup failures before starting another batch", () => {
  let started = 0;
  assert.throws(() => {
    for (let batch = 0; batch < 3; batch++) {
      started++;
      assertVideoRecoveryBatch([{ status: "rejected", reason: new Error("BWB recovery paused: Drive outage") }]);
    }
  }, /BWB recovery paused/);
  assert.equal(started, 1);
  assert.throws(() => assertVideoRecoveryBatch([
    { status: "fulfilled", value: { result: { error: "BWB recovery paused: audio backup failed" } } },
  ]), /audio backup failed/);
});
