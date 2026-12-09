import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import * as driveOperations from "../../server/lib/drive-operation";
import test from "node:test";
import { transformSync } from "esbuild";
import { assertDriveTenant, tenantDriveDownloadPath } from "../../server/lib/tenant-drive-access";
import { resolveTenantDriveUploadSource, assertCurrentDriveSourceBytes } from "../../server/lib/tenant-drive-source";
import { tenantFileAccessFilter, isPrivateOwnerApplicationFile } from "../../server/lib/private-business-pilot-files";

const sourceBytes = Buffer.from("private tenant drive download\nsecond line");

test("recovery refuses stale or unverified cached bytes under the same Drive ID", async () => {
  const f = await fixture();
  try {
    const cachedPath = tenantDriveDownloadPath(f.uploadsRoot, 2, "drive-id-source.txt");
    await mkdir(path.dirname(cachedPath), { recursive: true });
    await writeFile(cachedPath, Buffer.from("old body"));
    const drive = loadDownloadFromDrive(f.uploadsRoot, {
      metadata: { id: "drive-id", name: "source.txt", size: 8,
        md5Checksum: createHash("md5").update("new body").digest("hex") },
      body: Buffer.from("new body"),
    }, f.reader);
    const result = await drive.download({ fileId: "drive-id", tenantId: 2, reuseExisting: true });
    assert.equal(result.success, false);
    assert.match(result.error, /cache|checksum|current source/i);
    assert.equal(drive.mediaCalls(), 0, "never silently overwrite/re-fetch a cache");
    assert.equal((await readFile(cachedPath)).toString(), "old body");
  } finally { await f.dispose(); }
});

test("empty or size-inconsistent HTTP-success bodies never become saved source receipts", async () => {
  const f = await fixture();
  try {
    for (const body of [Buffer.alloc(0), Buffer.from("short")]) {
      const drive = loadDownloadFromDrive(f.uploadsRoot, {
        metadata: { id: "drive-id", name: "source.txt", size: 20 }, body,
      });
      const result = await drive.download({ fileId: "drive-id", tenantId: 2 });
      assert.equal(result.success, false);
      assert.equal(fs.existsSync(tenantDriveDownloadPath(f.uploadsRoot, 2, "drive-id-source.txt")), false);
    }
  } finally { await f.dispose(); }
});

test("a cancelled media read cannot write a late successful download", async () => {
  const f = await fixture();
  try {
    let release!: (bytes: Buffer) => void;
    const lateBody = new Promise<Buffer>(resolve => { release = resolve; });
    const drive = loadDownloadFromDrive(f.uploadsRoot, {
      metadata: { id: "drive-id", name: "source.txt", size: sourceBytes.length,
        md5Checksum: createHash("md5").update(sourceBytes).digest("hex") },
      body: lateBody,
    });
    const result = await drive.download({ fileId: "drive-id", tenantId: 2, timeoutMs: 25 });
    assert.equal(result.success, false);
    assert.match(result.error, /deadline/);
    release(sourceBytes);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(fs.existsSync(tenantDriveDownloadPath(f.uploadsRoot, 2, "drive-id-source.txt")), false);
    assert.equal(drive.mediaCalls(), 1);
  } finally { await f.dispose(); }
});

function extractFunction(source: string, startMarker: string, nextMarker: string): string {
  const start = source.indexOf(startMarker);
  assert.ok(start >= 0, `missing source function ${startMarker}`);
  const end = source.indexOf(nextMarker, start + startMarker.length);
  assert.ok(end > start, `missing function end marker ${nextMarker}`);
  return source.slice(start, end);
}

function loadDownloadFromDrive(
  uploadsRoot: string,
  provider: { metadata: any; body: Buffer | Promise<Buffer> },
  tenantDriveReader: (sourcePath: string, tenantId: number) => Promise<Buffer> = async () => {
    throw new Error("Cached source reader was not configured");
  },
) {
  const source = fs.readFileSync("server/google-drive.ts", "utf8");
  const functionSource = extractFunction(source, "export async function downloadFromDrive(", "\nexport ");
  const compiled = transformSync(functionSource, { loader: "ts", format: "cjs", target: "node20" }).code;
  const module = { exports: {} as any };
  let mediaCalls = 0;
  vm.runInNewContext(compiled, {
    ...driveOperations,
    module,
    exports: module.exports,
    Buffer,
    console,
    process,
    fs,
    path,
    UPLOADS_DIR: uploadsRoot,
    MAX_TENANT_DRIVE_SOURCE_BYTES: 100 * 1024 * 1024,
    tenantDriveDownloadPath,
    assertCurrentDriveSourceBytes,
    // Explicit authorization fixture: only the supplied metadata object is in
    // scope. Production root/ancestry checks have their own access-boundary suite.
    requireTenantDriveFileAccess: async (tenantId: number, fileId: string) => {
      assertDriveTenant(tenantId);
      assert.equal(fileId, provider.metadata.id);
      return provider.metadata;
    },
    readTenantDriveUploadBytes: tenantDriveReader,
    isPathWithin(root: string, candidate: string) {
      const relative = path.relative(root, candidate);
      return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
    },
    resolveUploadsChild(relative: string) { return path.resolve(uploadsRoot, relative); },
    driveJson: async () => provider.metadata,
    driveRequest: async () => {
      mediaCalls++;
      return { ok: true, arrayBuffer: async () => Uint8Array.from(await provider.body).buffer };
    },
  });
  return {
    download: module.exports.downloadFromDrive as (params: any) => Promise<any>,
    mediaCalls: () => mediaCalls,
  };
}

function loadReadFileHandler(
  workspaceRoot: string,
  uploadsRoot: string,
  tenantDriveReader: (sourcePath: string, tenantId: number) => Promise<Buffer>,
  recoveryMocks: {
    projectRows?: any[];
    googleDrive?: Record<string, any>;
  } = {},
) {
  const source = fs.readFileSync("server/tools/domains/files/handlers.ts", "utf8");
  const functionSource = extractFunction(source, "export async function readFileHandler(", "\nexport async function googleDriveHandler(")
    .replaceAll('await import("node:fs")', "__fs")
    .replaceAll('await import("node:path")', "__path")
    .replaceAll('await import("../../../lib/silent-catch")', "__silent")
    .replaceAll('await import("../../../lib/private-business-pilot-files")', "__privateFiles")
    .replaceAll('await import("../../../google-drive")', "__googleDrive")
    .replaceAll('await import("../../../db")', "__dbModule")
    .replaceAll('await import("@shared/schema")', "__schema")
    .replaceAll('await import("drizzle-orm")', "__drizzle")
    .replaceAll('"/home/runner/workspace"', "__workspaceRoot");
  const jailStart = source.indexOf("function isPathInsideRoot(");
  assert.ok(jailStart >= 0, "read_file path-jail helper must remain present");
  const jailEnd = source.indexOf("\n}", jailStart) + 2;
  const compiled = transformSync(
    `${functionSource}\n${source.slice(jailStart, jailEnd)}`,
    { loader: "ts", format: "cjs", target: "node20" },
  ).code;
  const module = { exports: {} as any };
  let selectCount = 0;
  const projectRows = recoveryMocks.projectRows || [];
  const fakeDb = {
    select() {
      const queryIndex = selectCount++;
      const query: any = {
        from() { return query; },
        innerJoin() { return query; },
        where() { return query; },
        orderBy() { return query; },
        limit() { return queryIndex === 0 ? [] : projectRows; },
      };
      return query;
    },
  };
  vm.runInNewContext(compiled, {
    module,
    exports: module.exports,
    Buffer,
    console,
    __fs: fs,
    __path: path,
    path,
    __silent: { logSilentCatch() {} },
    __privateFiles: { tenantFileAccessFilter, isPrivateOwnerApplicationFile },
    __googleDrive: { readTenantDriveUploadBytes: tenantDriveReader, ...(recoveryMocks.googleDrive || {}) },
    __dbModule: { db: fakeDb },
    __schema: {
      fileStorage: { id: "id", filename: "filename", originalName: "originalName", tenantId: "tenantId" },
      projectFiles: { fileName: "fileName", filePath: "filePath", fileUrl: "fileUrl", projectId: "projectId", createdAt: "createdAt" },
      projects: { id: "id", tenantId: "tenantId" },
    },
    __drizzle: { eq() {}, desc() {}, or() {}, and() {} },
    __workspaceRoot: workspaceRoot,
    UPLOADS_ROOT: uploadsRoot,
    UPLOADS_ROOT_WITH_SEP: uploadsRoot + path.sep,
    WORKSPACE_ROOT: workspaceRoot,
  });
  return module.exports.readFileHandler as (params: any, ctx: any) => Promise<any>;
}

function loadGoogleDriveUploadByteResolver(uploadsRoot: string) {
  const source = fs.readFileSync("server/google-drive.ts", "utf8");
  const functionSource = extractFunction(
    source,
    "export async function readTenantDriveUploadBytes(",
    "\nexport ",
  ).replace('await import("drizzle-orm")', "__drizzle");
  const compiled = transformSync(functionSource, { loader: "ts", format: "cjs", target: "node20" }).code;
  const module = { exports: {} as any };
  vm.runInNewContext(compiled, {
    module,
    exports: module.exports,
    Buffer,
    assertDriveTenant,
    resolveTenantDriveUploadSource,
    MAX_TENANT_DRIVE_SOURCE_BYTES: 100 * 1024 * 1024,
    UPLOADS_DIR: uploadsRoot,
    __drizzle: { sql() { throw new Error("Database SQL is not expected for the private namespace"); } },
    db: { execute: async () => { throw new Error("Database is not expected for the private namespace"); } },
  });
  return module.exports.readTenantDriveUploadBytes as (sourcePath: string, tenantId: number) => Promise<Buffer>;
}

async function fixture(detachedUploads = false) {
  const root = await mkdtemp(path.join(os.tmpdir(), "drive-private-flow-"));
  const workspaceRoot = path.join(root, "workspace");
  const uploadsRoot = path.join(root, detachedUploads ? "runtime" : "workspace", "uploads");
  await mkdir(workspaceRoot, { recursive: true });
  await mkdir(uploadsRoot, { recursive: true });
  const reader = loadGoogleDriveUploadByteResolver(uploadsRoot);
  return { workspaceRoot, uploadsRoot, reader, dispose: () => rm(root, { recursive: true, force: true }) };
}

test("production Drive download is readable when uploads live outside the workspace", async () => {
  const f = await fixture(true);
  try {
    const drive = loadDownloadFromDrive(f.uploadsRoot, {
      metadata: { id: "drive-id", name: "protocol.md", size: sourceBytes.length },
      body: sourceBytes,
    });
    const downloaded = await drive.download({ fileId: "drive-id", tenantId: 2 });
    assert.equal(downloaded.success, true, JSON.stringify(downloaded));
    const reader = loadReadFileHandler(f.workspaceRoot, f.uploadsRoot, f.reader);
    const result = await reader({ path: downloaded.path, maxLines: 4000 }, { tenantId: 2 });
    assert.equal(result.success, true, JSON.stringify(result));
    assert.equal(result.content, sourceBytes.toString("utf8"));
    assert.equal(result.truncated, false);
    assert.equal(result.size, sourceBytes.length);
  } finally { await f.dispose(); }
});

test("production upload namespace keeps tenant, shadow-file and path-escape protections", async () => {
  const f = await fixture(true);
  try {
    const drive = loadDownloadFromDrive(f.uploadsRoot, {
      metadata: { id: "drive-id", name: "protocol.md", size: sourceBytes.length },
      body: sourceBytes,
    });
    const downloaded = await drive.download({ fileId: "drive-id", tenantId: 2 });
    assert.equal(downloaded.success, true);
    const shadow = path.join(f.workspaceRoot, downloaded.path);
    await mkdir(path.dirname(shadow), { recursive: true });
    await writeFile(shadow, "stale workspace copy must not be read");
    const reader = loadReadFileHandler(f.workspaceRoot, f.uploadsRoot, f.reader);
    const current = await reader({ path: downloaded.path }, { tenantId: 2 });
    assert.equal(current.content, sourceBytes.toString("utf8"));
    assert.ok((await reader({ path: downloaded.path }, { tenantId: 3 })).error);
    assert.ok((await reader({ path: downloaded.path }, {})).error);
    const escaped = await reader({ path: `uploads/${shadow}` }, { tenantId: 2 });
    assert.ok(escaped.error, "an upload path must not escape into a workspace file");
    const linked = path.join(f.uploadsRoot, "tenant-drive", "2", "linked.md");
    await symlink(shadow, linked);
    assert.ok((await reader({ path: "uploads/tenant-drive/2/linked.md" }, { tenantId: 2 })).error);
    const workspaceArtifact = path.join(f.workspaceRoot, "uploads", "generated", "nested.md");
    await mkdir(path.dirname(workspaceArtifact), { recursive: true });
    await writeFile(workspaceArtifact, "existing workspace-generated artifact");
    const ordinary = await reader({ path: "uploads/generated/nested.md" }, { tenantId: 1 });
    assert.equal(ordinary.content, "existing workspace-generated artifact");
  } finally { await f.dispose(); }
});

test("a missing private Drive cache never substitutes same-named workspace content", async () => {
  const f = await fixture(true);
  try {
    const drive = loadDownloadFromDrive(f.uploadsRoot, {
      metadata: { id: "drive-id", name: "protocol.md", size: sourceBytes.length },
      body: sourceBytes,
    });
    const downloaded = await drive.download({ fileId: "drive-id", tenantId: 2 });
    assert.equal(downloaded.success, true);
    await rm(path.join(f.uploadsRoot, "tenant-drive", "2", "drive-id-protocol.md"));
    await mkdir(path.join(f.workspaceRoot, "data"), { recursive: true });
    await writeFile(path.join(f.workspaceRoot, "data", "drive-id-protocol.md"),
      Buffer.alloc(sourceBytes.length, "x"));
    const reader = loadReadFileHandler(f.workspaceRoot, f.uploadsRoot, f.reader);
    const result = await reader({ path: downloaded.path }, { tenantId: 2 });
    assert.ok(result.error, "must refuse a missing exact source, not certify unrelated same-sized bytes");
    assert.equal(result.content, undefined);
  } finally { await f.dispose(); }
});

test("Drive download path is the exact private file read_file and upload-source resolver consume", async () => {
  const f = await fixture();
  try {
    const drive = loadDownloadFromDrive(f.uploadsRoot, {
      metadata: { id: "drive-id", name: "report.txt", size: sourceBytes.length },
      body: sourceBytes,
    });
    const downloaded = await drive.download({ fileId: "drive-id", tenantId: 2 });
    assert.equal(downloaded.success, true, JSON.stringify(downloaded));
    assert.equal(downloaded.path, "uploads/tenant-drive/2/drive-id-report.txt");
    const absolutePath = path.join(f.uploadsRoot, "tenant-drive", "2", "drive-id-report.txt");
    assert.deepEqual(await readFile(absolutePath), sourceBytes);

    const readFileHandler = loadReadFileHandler(f.workspaceRoot, f.uploadsRoot, f.reader);
    const readResult = await readFileHandler({ path: downloaded.path }, { tenantId: 2 });
    assert.equal(readResult.success, true);
    assert.equal(readResult.content, sourceBytes.toString("utf8"));

    const uploadBytes = await f.reader(downloaded.path, 2);
    assert.deepEqual(uploadBytes, sourceBytes);
    assert.equal(drive.mediaCalls(), 1);
  } finally {
    await f.dispose();
  }
});

test("another tenant cannot read a private Drive download", async () => {
  const f = await fixture();
  try {
    const drive = loadDownloadFromDrive(f.uploadsRoot, {
      metadata: { id: "drive-id", name: "report.txt", size: sourceBytes.length },
      body: sourceBytes,
    });
    const downloaded = await drive.download({ fileId: "drive-id", tenantId: 2 });
    const readFileHandler = loadReadFileHandler(f.workspaceRoot, f.uploadsRoot, f.reader);
    const readResult = await readFileHandler({ path: downloaded.path }, { tenantId: 3 });
    assert.ok(readResult.error);
    await assert.rejects(f.reader(downloaded.path, 3));
  } finally {
    await f.dispose();
  }
});

test("overwrite and invalid workspace destinations are rejected before Drive media bytes are fetched", async () => {
  const f = await fixture();
  try {
    const existingPath = tenantDriveDownloadPath(f.uploadsRoot, 2, "drive-id-existing.txt", "uploads/tenant-drive/2/existing.txt");
    await mkdir(path.dirname(existingPath), { recursive: true });
    await writeFile(existingPath, "keep existing");
    const drive = loadDownloadFromDrive(f.uploadsRoot, {
      metadata: { id: "drive-id", name: "report.txt", size: sourceBytes.length },
      body: sourceBytes,
    });
    const overwritten = await drive.download({
      fileId: "drive-id", tenantId: 2, savePath: "uploads/tenant-drive/2/existing.txt",
    });
    assert.equal(overwritten.success, false);
    assert.equal(drive.mediaCalls(), 0);
    assert.equal(await readFile(existingPath, "utf8"), "keep existing");

    const invalid = await drive.download({ fileId: "drive-id", tenantId: 2, savePath: "../workspace/.env" });
    assert.equal(invalid.success, false);
    assert.equal(drive.mediaCalls(), 0);
  } finally {
    await f.dispose();
  }
});

test("private read_file rejects a symlinked downloaded source", async () => {
  const f = await fixture();
  const outsideRoot = await mkdtemp(path.join(os.tmpdir(), "drive-private-outside-"));
  try {
    const tenantDir = path.join(f.uploadsRoot, "tenant-drive", "2");
    await mkdir(tenantDir, { recursive: true });
    const outsideFile = path.join(outsideRoot, "secret.txt");
    await writeFile(outsideFile, "must not be read");
    await symlink(outsideFile, path.join(tenantDir, "linked.txt"));
    const readFileHandler = loadReadFileHandler(f.workspaceRoot, f.uploadsRoot, f.reader);
    const result = await readFileHandler({ path: "uploads/tenant-drive/2/linked.txt" }, { tenantId: 2 });
    assert.ok(result.error);
    await assert.rejects(f.reader("uploads/tenant-drive/2/linked.txt", 2));
  } finally {
    await f.dispose();
    await rm(outsideRoot, { recursive: true, force: true });
  }
});

test("a tenant-owned project row with a foreign Drive URL is not authority to download", async () => {
  const f = await fixture();
  try {
    const events: string[] = [];
    let mediaDownloads = 0;
    const readFileHandler = loadReadFileHandler(f.workspaceRoot, f.uploadsRoot, f.reader, {
      projectRows: [{
        fileName: "recover-me.txt",
        filePath: null,
        fileUrl: "https://drive.google.com/file/d/foreign-drive-id/view",
        projectId: 42,
      }],
      googleDrive: {
        extractDriveFileId: () => "foreign-drive-id",
        requireTenantDriveFileAccess: async (tenantId: number, driveId: string, projectId: number) => {
          events.push(`authorize:${tenantId}:${driveId}:${projectId}`);
          throw new Error("Drive file is not authorized for this tenant");
        },
        downloadFromDrive: async () => { mediaDownloads++; throw new Error("must not download"); },
      },
    });
    const result = await readFileHandler({ path: "uploads/recover-me.txt" }, { tenantId: 2 });
    assert.ok(result.error);
    assert.deepEqual(events, ["authorize:2:foreign-drive-id:42"]);
    assert.equal(mediaDownloads, 0);
  } finally {
    await f.dispose();
  }
});

test("recovery reauthorizes before reusing an exact private cache and keeps tenant/symlink scope", async () => {
  const f = await fixture();
  try {
    const events: string[] = [];
    const recoveredBytes = Buffer.from("authorized project recovery bytes\n");
    const downloader = loadDownloadFromDrive(f.uploadsRoot, {
      metadata: { id: "authorized-drive-id", name: "source.txt", size: recoveredBytes.length,
        md5Checksum: createHash("md5").update(recoveredBytes).digest("hex") },
      body: recoveredBytes,
    }, f.reader);
    const readFileHandler = loadReadFileHandler(f.workspaceRoot, f.uploadsRoot, f.reader, {
      projectRows: [{
        fileName: "recover-me.txt",
        filePath: null,
        fileUrl: "https://drive.google.com/file/d/authorized-drive-id/view",
        projectId: 42,
      }],
      googleDrive: {
        extractDriveFileId: () => "authorized-drive-id",
        requireTenantDriveFileAccess: async (tenantId: number, driveId: string, projectId: number) => {
          events.push(`authorize:${tenantId}:${driveId}:${projectId}`);
          if (tenantId !== 2) throw new Error("Drive file is not authorized for this tenant");
        },
        downloadFromDrive: async (args: any) => {
          events.push(`download:${args.fileId}:${args.tenantId}:${args.reuseExisting}`);
          return downloader.download(args);
        },
      },
    });
    const firstRead = await readFileHandler({ path: "uploads/recover-me.txt" }, { tenantId: 2 });
    const secondRead = await readFileHandler({ path: "uploads/recover-me.txt" }, { tenantId: 2 });
    assert.deepEqual(events, [
      "authorize:2:authorized-drive-id:42",
      "download:authorized-drive-id:2:true",
      "authorize:2:authorized-drive-id:42",
      "download:authorized-drive-id:2:true",
    ]);
    for (const result of [firstRead, secondRead]) {
      assert.equal(result.success, true);
      assert.equal(result.content, recoveredBytes.toString("utf8"));
    }
    assert.equal(downloader.mediaCalls(), 1, "repeat recovery should reuse verified bytes without a second media fetch");
    assert.deepEqual(await readFile(path.join(f.uploadsRoot, "tenant-drive", "2", "authorized-drive-id-source.txt")), recoveredBytes);

    const tenantThreeRead = await readFileHandler({ path: "uploads/recover-me.txt" }, { tenantId: 3 });
    assert.ok(tenantThreeRead.error, "tenant 3 must not reuse tenant 2's project recovery");
    assert.equal(downloader.mediaCalls(), 1);

    const tenantThreeCache = tenantDriveDownloadPath(f.uploadsRoot, 3, "authorized-drive-id-source.txt");
    await mkdir(path.dirname(tenantThreeCache), { recursive: true });
    await symlink(path.join(f.uploadsRoot, "tenant-drive", "2", "authorized-drive-id-source.txt"), tenantThreeCache);
    const symlinkReuse = await downloader.download({
      fileId: "authorized-drive-id",
      tenantId: 3,
      reuseExisting: true,
    });
    assert.equal(symlinkReuse.success, false, "symlinked cache must not be returned as a verified hit");
    assert.equal(downloader.mediaCalls(), 1);
  } finally {
    await f.dispose();
  }
});

test("owning project metadata cannot authorize reading a local alias to a secret upload source", async () => {
  const f = await fixture();
  try {
    const privateReadAttempts: string[] = [];
    const secretFile = path.join(f.uploadsRoot, ".env");
    await writeFile(secretFile, "SECRET_DO_NOT_EXPOSE");
    const actualReader = f.reader;
    const readFileHandler = loadReadFileHandler(f.workspaceRoot, f.uploadsRoot, async (sourcePath, tenantId) => {
      privateReadAttempts.push(`${tenantId}:${sourcePath}`);
      return actualReader(sourcePath, tenantId);
    }, {
      projectRows: [{
        fileName: "friendly-alias.txt",
        filePath: "uploads/.env",
        fileUrl: null,
        projectId: 42,
      }],
    });
    const result = await readFileHandler({ path: "uploads/friendly-alias.txt" }, { tenantId: 2 });
    assert.ok(result.error);
    assert.deepEqual(privateReadAttempts, [`2:${secretFile}`]);
    assert.equal(JSON.stringify(result).includes("SECRET_DO_NOT_EXPOSE"), false);
  } finally {
    await f.dispose();
  }
});