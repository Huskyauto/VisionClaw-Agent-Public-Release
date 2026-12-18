import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import { transformSync } from "esbuild";
import * as operations from "../../server/lib/drive-operation";
import {
  formatChicagoDate,
  researchDigestNightKey,
  enqueueNightlyResearchDigestJob,
} from "../../server/research-engine";

// Execute the real uploadToDrive + research-digest lookup helpers offline with
// a simulated Google Drive store (no network, DB, or credentials).
function createDriveUploadFixture() {
  const source = fs.readFileSync("server/google-drive.ts", "utf8");
  const slice = [
    source.slice(source.indexOf("export async function uploadToDrive("), source.indexOf("async function findDriveFileByDurableArtifactKey(")),
    source.slice(source.indexOf("async function findDriveFileByDurableArtifactKey("), source.indexOf("/** Tool-only source authorization.")),
  ].join("\n");

  const files = new Map<string, {
    id: string;
    name: string;
    parents: string[];
    appProperties: Record<string, string>;
    bytes: Buffer;
  }>();
  const requests: Array<{
    method: string;
    url: string;
    metadata?: Record<string, any>;
    fileBytes?: Buffer;
  }> = [];
  let nextId = 1;
  let folderCreations = 0;

  const fetcher = async (url: string | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = String(url);
    const method = (init?.method || "GET").toUpperCase();

    // Drive files.list lookup by visionclawDigestKey
    if (method === "GET" && urlStr.includes("/drive/v3/files?")) {
      requests.push({ method, url: urlStr });
      const parsed = new URL(urlStr);
      const q = parsed.searchParams.get("q") || "";
      const match = /key='visionclawDigestKey' and value='([^']+)'/.exec(q);
      const matches = match
        ? [...files.values()].filter((f) => f.appProperties.visionclawDigestKey === match[1])
        : [];
      return Response.json({
        files: matches.map((f) => ({
          id: f.id,
          webViewLink: `https://drive.google.com/file/d/${f.id}/view`,
          webContentLink: `https://drive.google.com/uc?export=download&id=${f.id}`,
          parents: f.parents,
        })),
        incompleteSearch: false,
      });
    }

    // Drive multipart POST (create) or PATCH (update in place)
    if ((method === "POST" || method === "PATCH") && urlStr.includes("/upload/drive/v3/files")) {
      const payload = JSON.parse(Buffer.from(init?.body as Uint8Array).toString("utf8"));
      const metadata = payload.metadata as Record<string, any>;
      const fileBytes = Buffer.from(payload.fileBase64, "base64");
      requests.push({ method, url: urlStr, metadata, fileBytes });

      if (method === "POST") {
        const id = `drive-file-${nextId++}`;
        files.set(id, {
          id,
          name: metadata.name,
          parents: Array.isArray(metadata.parents) ? metadata.parents : [],
          appProperties: { ...(metadata.appProperties || {}) },
          bytes: fileBytes,
        });
        return Response.json({
          id,
          name: metadata.name,
          webViewLink: `https://drive.google.com/file/d/${id}/view`,
          webContentLink: `https://drive.google.com/uc?export=download&id=${id}`,
        });
      }

      // PATCH must never send parents in the metadata body (Drive returns 403 fieldNotWritable).
      assert.equal("parents" in metadata, false, "Drive PATCH must not include parents in metadata");
      const idMatch = /\/upload\/drive\/v3\/files\/([^?]+)/.exec(urlStr);
      assert.ok(idMatch, "PATCH URL must target an existing file ID");
      const targetId = decodeURIComponent(idMatch[1]);
      const existing = files.get(targetId);
      assert.ok(existing, `PATCH target ${targetId} must exist`);
      existing.name = metadata.name || existing.name;
      existing.appProperties = { ...existing.appProperties, ...(metadata.appProperties || {}) };
      existing.bytes = fileBytes;
      return Response.json({
        id: existing.id,
        name: existing.name,
        webViewLink: `https://drive.google.com/file/d/${existing.id}/view`,
        webContentLink: `https://drive.google.com/uc?export=download&id=${existing.id}`,
      });
    }

    throw new Error(`Unexpected Drive request: ${method} ${urlStr}`);
  };

  const context: any = {
    module: { exports: {} },
    require: createRequire(import.meta.url),
    Buffer, Response, AbortController, AbortSignal, DOMException, setTimeout, clearTimeout,
    URL, URLSearchParams,
    DRIVE_API: "https://www.googleapis.com",
    VISIONCLAW_FOLDER_NAME: "VisionClaw",
    _cachedToken: "", _tokenExpiry: 0,
    log() {}, warn() {},
    getAccessToken: async () => "fixture-token",
    fullRefreshCascade: async () => "fixture-token",
    getVisionClawFolderId: () => "root-folder",
    findOrCreateNestedFolder: async () => ({
      id: `digests-folder-${++folderCreations}`,
      webViewLink: "https://drive.google.com/drive/folders/digests-folder",
    }),
    createSubfolder: async () => ({
      id: `sub-${++folderCreations}`,
      webViewLink: "https://drive.google.com/drive/folders/sub",
    }),
    makeFileShareable: async (fileId: string) => ({
      success: true,
      webViewLink: `https://drive.google.com/file/d/${fileId}/view`,
      directDownloadLink: `https://drive.google.com/uc?export=download&id=${fileId}`,
      folderId: files.get(fileId)?.parents[0],
    }),
    buildDriveMultipartUploadBody: ({ metadata, fileBuffer }: any) =>
      Buffer.from(JSON.stringify({ metadata, fileBase64: fileBuffer.toString("base64") }), "utf8"),
    notePacketReviewFilingReceipt() {},
    driveArtifactPropertyValue: (key: string) => key,
    ...operations,
    driveFetch: (url: string, opts: any) => operations.requestDriveResponse(opts, () => fetcher(url, opts)),
  };

  vm.createContext(context);
  vm.runInContext(transformSync(slice, { loader: "ts", format: "cjs" }).code, context);
  return {
    uploadToDrive: context.module.exports.uploadToDrive as (params: Record<string, any>) => Promise<any>,
    files,
    requests,
  };
}

test("formatChicagoDate and researchDigestNightKey handle CST/CDT midnight rollover accurately", () => {
  // Winter (CST = UTC-6): 05:59:59Z is 23:59:59 Chicago on Dec 16; 06:00:00Z is 00:00:00 Dec 17.
  assert.equal(formatChicagoDate(new Date("2026-12-17T05:59:59.000Z")), "2026-12-16");
  assert.equal(formatChicagoDate(new Date("2026-12-17T06:00:00.000Z")), "2026-12-17");
  assert.equal(
    researchDigestNightKey(7, new Date("2026-12-17T05:59:59.000Z")),
    "research-digest:7:2026-12-16",
  );
  assert.equal(
    researchDigestNightKey(7, new Date("2026-12-17T06:00:00.000Z")),
    "research-digest:7:2026-12-17",
  );

  // Summer (CDT = UTC-5): 04:59:59Z is 23:59:59 Chicago on Jul 16; 05:00:00Z is 00:00:00 Jul 17.
  assert.equal(formatChicagoDate(new Date("2026-07-17T04:59:59.000Z")), "2026-07-16");
  assert.equal(formatChicagoDate(new Date("2026-07-17T05:00:00.000Z")), "2026-07-17");
  assert.equal(
    researchDigestNightKey(42, new Date("2026-07-17T04:59:59.000Z")),
    "research-digest:42:2026-07-16",
  );
  assert.equal(
    researchDigestNightKey(42, new Date("2026-07-17T05:00:00.000Z")),
    "research-digest:42:2026-07-17",
  );

  assert.throws(() => researchDigestNightKey(0), /positive integer tenantId/);
  assert.throws(() => researchDigestNightKey(-3), /positive integer tenantId/);
});

test("two session completions in one Chicago night enqueue one digest job; post-midnight enqueues the next", async () => {
  const uniqueQueue = new Map<string, number>();
  let nextJobId = 100;
  const fakeEnqueueUnique = async (
    kind: string,
    dedupeKey: string,
    payload: Record<string, any>,
    opts: { tenantId: number; delayMs?: number; maxAttempts?: number },
  ) => {
    assert.equal(kind, "research_digest");
    assert.equal(payload.tenantId, opts.tenantId);
    assert.equal(opts.delayMs, 10_000);
    assert.equal(opts.maxAttempts, 2);
    const slot = `${kind}:${opts.tenantId}:${dedupeKey}`;
    const existing = uniqueQueue.get(slot);
    if (existing !== undefined) return existing;
    const id = nextJobId++;
    uniqueQueue.set(slot, id);
    return id;
  };

  // Two completions for tenant 1 in the same America/Chicago night (Dec 16 CST)
  const first = await enqueueNightlyResearchDigestJob(1, {
    now: new Date("2026-12-17T03:15:00.000Z"), // 21:15 CST Dec 16
    enqueueUnique: fakeEnqueueUnique,
  });
  const second = await enqueueNightlyResearchDigestJob(1, {
    now: new Date("2026-12-17T05:45:00.000Z"), // 23:45 CST Dec 16
    enqueueUnique: fakeEnqueueUnique,
  });

  assert.equal(first.dedupeKey, "research-digest:1:2026-12-16");
  assert.equal(second.dedupeKey, "research-digest:1:2026-12-16");
  assert.equal(second.jobId, first.jobId, "second same-night completion must reuse the existing job");
  assert.equal(uniqueQueue.size, 1);

  // Another tenant on the same night gets its own job
  const otherTenant = await enqueueNightlyResearchDigestJob(2, {
    now: new Date("2026-12-17T05:45:00.000Z"),
    enqueueUnique: fakeEnqueueUnique,
  });
  assert.equal(otherTenant.dedupeKey, "research-digest:2:2026-12-16");
  assert.notEqual(otherTenant.jobId, first.jobId);
  assert.equal(uniqueQueue.size, 2);

  // Tenant 1 after America/Chicago midnight (Dec 17 CST) gets a distinct next-night job
  const nextNight = await enqueueNightlyResearchDigestJob(1, {
    now: new Date("2026-12-17T06:05:00.000Z"), // 00:05 CST Dec 17
    enqueueUnique: fakeEnqueueUnique,
  });
  assert.equal(nextNight.dedupeKey, "research-digest:1:2026-12-17");
  assert.notEqual(nextNight.jobId, first.jobId);
  assert.equal(uniqueQueue.size, 3);
});

test("DB failure during nightly digest enqueue falls back to durable disk spool with dedupeKey", async () => {
  const spooled: Array<{ kind: string; payload: Record<string, any>; opts: any }> = [];
  const res = await enqueueNightlyResearchDigestJob(5, {
    now: new Date("2026-12-17T04:00:00.000Z"),
    enqueueUnique: async () => {
      throw new Error("connection refused");
    },
    spool: async (kind, payload, opts) => {
      spooled.push({ kind, payload, opts });
      return "spool-file.json";
    },
  });

  assert.equal(res.spooled, true);
  assert.equal(res.jobId, -1);
  assert.equal(res.dedupeKey, "research-digest:5:2026-12-16");
  assert.equal(spooled.length, 1);
  assert.equal(spooled[0].kind, "research_digest");
  assert.deepEqual(spooled[0].payload, { tenantId: 5, dedupeKey: "research-digest:5:2026-12-16" });
  assert.equal(spooled[0].opts.tenantId, 5);
});

test("Drive digest upload creates once per Chicago night, updates in place on forced rerun, and creates a new file after midnight", async () => {
  const { uploadToDrive, files, requests } = createDriveUploadFixture();
  const night1Key = researchDigestNightKey(1, new Date("2026-12-17T03:30:00.000Z")); // Dec 16 CST
  const night1RerunKey = researchDigestNightKey(1, new Date("2026-12-17T05:50:00.000Z")); // Still Dec 16 CST
  const night2Key = researchDigestNightKey(1, new Date("2026-12-17T06:10:00.000Z")); // Dec 17 CST

  assert.equal(night1Key, night1RerunKey);
  assert.notEqual(night1Key, night2Key);

  // 1) First upload of Dec 16 night -> POST creates drive-file-1
  const run1 = await uploadToDrive({
    fileData: Buffer.from("# Digest v1\nGenerated: 2026-12-17T03:30:00.000Z\n", "utf8"),
    fileName: "VisionClaw_Research_Digest_2026-12-17.md",
    mimeType: "text/markdown",
    folderLabel: "VisionClaw Research/Digests",
    share: true,
    researchDigestUpdateKey: night1Key,
    durableArtifactKey: "artifact:1:101:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  });
  assert.equal(run1.success, true);
  assert.equal(run1.fileId, "drive-file-1");
  assert.equal(files.size, 1);

  // 2) Forced same-night regeneration with new timestamp/findings -> PATCH updates drive-file-1 in place
  const updatedBytes = Buffer.from("# Digest v2\nGenerated: 2026-12-17T05:50:00.000Z\nMore findings\n", "utf8");
  const run2 = await uploadToDrive({
    fileData: updatedBytes,
    fileName: "VisionClaw_Research_Digest_2026-12-17.md",
    mimeType: "text/markdown",
    folderLabel: "VisionClaw Research/Digests",
    share: true,
    researchDigestUpdateKey: night1RerunKey,
    durableArtifactKey: "artifact:1:102:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  });
  assert.equal(run2.success, true);
  assert.equal(run2.fileId, "drive-file-1", "same-night rerun must update the existing Drive file in place");
  assert.equal(files.size, 1, "same-night rerun must not create a second Drive file");
  assert.deepEqual(files.get("drive-file-1")?.bytes, updatedBytes);

  // 3) Post-midnight completion (Dec 17 CST) -> POST creates distinct drive-file-2
  const night2Bytes = Buffer.from("# Digest next night\nGenerated: 2026-12-17T06:10:00.000Z\n", "utf8");
  const run3 = await uploadToDrive({
    fileData: night2Bytes,
    fileName: "VisionClaw_Research_Digest_2026-12-17.md",
    mimeType: "text/markdown",
    folderLabel: "VisionClaw Research/Digests",
    share: true,
    researchDigestUpdateKey: night2Key,
    durableArtifactKey: "artifact:1:103:cccccccccccccccccccccccccccccccc",
  });
  assert.equal(run3.success, true);
  assert.equal(run3.fileId, "drive-file-2", "post-midnight run must create a distinct Drive file");
  assert.equal(files.size, 2);
  assert.deepEqual(files.get("drive-file-2")?.bytes, night2Bytes);

  const writeMethods = requests.filter((r) => r.method === "POST" || r.method === "PATCH").map((r) => r.method);
  assert.deepEqual(writeMethods, ["POST", "PATCH", "POST"]);
});

test("non-digest Drive uploads remain unchanged and invalid digest keys are rejected", async () => {
  const { uploadToDrive, files, requests } = createDriveUploadFixture();

  // Ordinary upload without researchDigestUpdateKey never queries visionclawDigestKey
  const ordinary = await uploadToDrive({
    fileData: Buffer.from("ordinary payload", "utf8"),
    fileName: "report.pdf",
    mimeType: "application/pdf",
    folderLabel: "deliverables",
    share: false,
  });
  assert.equal(ordinary.success, true);
  assert.equal(requests.some((r) => r.method === "GET"), false);
  assert.equal(files.get(ordinary.fileId)?.appProperties.visionclawDigestKey, undefined);

  // Malformed or injection-attempt key fails closed before any Drive call
  const beforeCount = requests.length;
  const bad = await uploadToDrive({
    fileData: Buffer.from("digest", "utf8"),
    fileName: "VisionClaw_Research_Digest_2026-12-17.md",
    mimeType: "text/markdown",
    share: false,
    researchDigestUpdateKey: "research-digest:1:2026-12-16' or trashed = false",
  });
  assert.equal(bad.success, false);
  assert.match(bad.error || "", /Invalid research digest update key/);
  assert.equal(requests.length, beforeCount, "invalid key must not dispatch any Drive request");
});

test("uploadAndShare restricts researchDigestUpdateKey to research_digest artifacts and matching tenant", () => {
  const driveSource = fs.readFileSync("server/google-drive.ts", "utf8");
  const uploadAndShareSlice = driveSource.slice(driveSource.indexOf("export async function uploadAndShare("));
  assert.match(uploadAndShareSlice, /params\.generatedArtifact\?\.artifactKind !== "research_digest"/);
  assert.match(uploadAndShareSlice, /researchDigestUpdateKey tenant scope mismatch/);

  const proposalSource = fs.readFileSync("server/research-proposals.ts", "utf8");
  assert.match(proposalSource, /const nightKey = researchDigestNightKey\(tenantId\);/);
  assert.match(proposalSource, /researchDigestUpdateKey: nightKey,/);
  assert.match(proposalSource, /fileName: `VisionClaw_Research_Digest_\$\{dateStr\}\.md`/);
  assert.match(proposalSource, /folderLabel: "VisionClaw Research\/Digests"/);
});
