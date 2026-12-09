import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { transformSync } from "esbuild";
import { createHash } from "node:crypto";
import { assertCurrentDriveSourceBytes } from "../../server/lib/tenant-drive-source";
import { assertPacketReviewDriveCommand, runWithPacketReviewTools } from "../../server/lib/packet-review-tool-policy";
import * as reviewPolicy from "../../server/lib/packet-review-tool-policy";
import { getToolFailureRetryPolicy } from "../../server/lib/tool-failure-retry-policy";
import { PacketReviewEvidence } from "../../server/lib/packet-review-evidence";

const ROOT = "1DIoxMTB5BY-QAVBKELwO3k9s0L8K5cKA";

test("the real outer tool timeout preserves private-filing uncertainty and durable receipt", async () => {
  const source = fs.readFileSync("server/tools.ts", "utf8");
  const ast = ts.createSourceFile("tools.ts", source, ts.ScriptTarget.Latest, true);
  const fn = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === "executeToolWithTimeout")!;
  const module = { exports: {} as any };
  let calls = 0;
  const params = { command: "upload", folderId: ROOT, fileName: "review.md", fileData: "payload", fileEncoding: "utf8", share: false };
  const code = transformSync(fn.getText(ast), { loader: "ts", format: "cjs" }).code.replace(/\bimport\(/g, "__import(");
  vm.runInNewContext(code, {
    module, exports: module.exports, AbortController, setTimeout, clearTimeout, Error,
    currentToolAuthority: () => ({ tenantId: 1 }), snapshotToolAuthority: (a: any) => a,
    prepareToolInvocation: (p: any) => p, getToolTimeoutMs: () => 5, getNetworkTools: () => new Set(),
    console: { log() {}, error() {}, warn() {} }, errorMessage: () => "timeout", logSilentCatch() {},
    packetReviewUploadFailure: reviewPolicy.packetReviewUploadFailure,
    __import: async (id: string) => {
      if (id.endsWith("tool-abort-context")) return { runWithToolAbortSignal: (_signal: unknown, cb: () => unknown) => cb() };
      throw Error("Unexpected recovery import: " + id);
    },
    executeTool: async () => {
      calls++;
      reviewPolicy.notePacketReviewFilingReceipt({
        fileName: params.fileName, parentFolderId: ROOT, bytes: Buffer.from("payload"), artifactId: 57, fileId: "already-created-file",
      });
      return new Promise(() => {});
    },
  });
  const result = await runWithPacketReviewTools(() => module.exports.executeToolWithTimeout("google_drive", params))
    .catch((error: Error) => ({ error: error.message }));
  assert.equal(result.requiresReconciliation, true);
  assert.equal(result.outcomeUnknown, true);
  assert.equal(result.artifactId, 57);
  assert.equal(result.fileId, "already-created-file");
  assert.equal(calls, 1);
  assert.equal(getToolFailureRetryPolicy("google_drive", result).suppressAdaptiveRetry, true);
});

test("malformed or mismatched metadata cannot be returned as successful file info", async () => {
  const source = fs.readFileSync("server/google-drive.ts", "utf8");
  const ast = ts.createSourceFile("drive.ts", source, ts.ScriptTarget.Latest, true);
  const fn = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === "getDriveFileInfo")!;
  for (const body of [null, {}, { id: "other-file-id" }, { id: "requested-file-id", name: "source.md" }]) {
    const module = { exports: {} as any };
    vm.runInNewContext(transformSync(fn.getText(ast), { loader: "ts", format: "cjs" }).code, {
      module, exports: module.exports, driveJsonStrict: async () => body,
    });
    const result = await module.exports.getDriveFileInfo("requested-file-id");
    assert.equal(result.success, body?.id === "requested-file-id");
  }
});

test("uncertain receipt lookup binds exact bytes and cannot trust a supplied artifact ID or escape scope", () => {
  const params = { command: "upload", folderId: ROOT, fileName: "review.md", fileData: "first", fileEncoding: "utf8" };
  runWithPacketReviewTools(() => {
    reviewPolicy.notePacketReviewFilingReceipt({ fileName: params.fileName, parentFolderId: ROOT,
      bytes: Buffer.from("first"), artifactId: 57, fileId: "first-file" });
    reviewPolicy.notePacketReviewFilingReceipt({ fileName: params.fileName, parentFolderId: ROOT,
      bytes: Buffer.from("second"), artifactId: 58, fileId: "second-file" });
    assert.equal(reviewPolicy.packetReviewUploadFailure("google_drive", { ...params, artifactId: 999 }, Error("timeout"))?.artifactId, 57);
    assert.equal(reviewPolicy.packetReviewUploadFailure("google_drive", { ...params, fileData: "second" }, Error("timeout"))?.artifactId, 58);
    assert.equal(reviewPolicy.packetReviewUploadFailure("google_drive", { ...params, fileData: "third", artifactId: 999 }, Error("timeout"))?.artifactId, undefined);
    assert.equal(reviewPolicy.packetReviewUploadFailure("google_drive", { ...params, command: "list" }, Error("timeout")), undefined);
  });
  assert.equal(reviewPolicy.packetReviewUploadFailure("google_drive", params, Error("timeout")), undefined);
});

test("a resolved uncertain upload with no Drive ID retains its native artifact through the collector", async () => {
  const handler = handlerFixture({
    ensureToolDriveFolder: async () => ({ id: ROOT, reviewFiling: true }),
    uploadAndShare: async () => ({ success: false, completionUncertain: true, artifactId: 91, error: "Unreadable POST response" }),
  });
  const input = { command: "upload", folderId: ROOT, fileName: "review.md", fileData: "# review", fileEncoding: "utf8", share: false };
  const output = await handler(input, { tenantId: 1 });
  assert.equal(output.artifactId, 91);
  const evidence = new PacketReviewEvidence(`Review packets 1-1 and file to ${ROOT}`);
  evidence.record([{ name: "google_drive", input, output }]);
  assert.equal(evidence.summary().uncertainFilings[0].artifactId, 91);
  assert.ok(evidence.summary().requiresReconciliation);
});
function handlerFixture(gd: Record<string, any>) {
  const source = fs.readFileSync("server/tools/domains/files/handlers.ts", "utf8");
  const ast = ts.createSourceFile("files.ts", source, ts.ScriptTarget.Latest, true);
  const handler = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === "googleDriveHandler")!;
  const module = { exports: {} as any };
  const code = handler.getText(ast).replaceAll('await import("../../../google-drive")', "__drive")
    .replaceAll('await import("../../../lib/packet-review-tool-policy")', "__policy");
  vm.runInNewContext(transformSync(code, { loader: "ts", format: "cjs" }).code, {
    module, exports: module.exports, __drive: gd, path, Buffer, Error,
    __policy: reviewPolicy, ADMIN_DRIVE_ARTIFACT_RE: /^__admin-/,
  });
  return module.exports.googleDriveHandler;
}

test("native source inventory binds real returned IDs before subsequent authorized reads", async () => {
  let ownershipChecks = 0;
  const handler = handlerFixture({
    listDriveFiles: async () => ({ success: true, complete: true, files: [
      { id: "actual-skill-file-id-000001", name: "SKILL.md" },
      { id: "hidden-admin-file-id-000001", name: "__admin-private.md" },
    ] }),
    requireTenantDriveFileAccess: async () => { ownershipChecks++; return {}; },
    getDriveFileInfo: async (id: string) => ({ success: true, file: { id, name: "SKILL.md" } }),
  });
  await runWithPacketReviewTools(async () => {
    const listed = await handler({ command: "list", folderId: "source-folder-id-0000001" }, { tenantId: 1 });
    assert.equal(listed.files.length, 1);
    const good = await handler({ command: "info", fileId: "actual-skill-file-id-000001" }, { tenantId: 1 });
    assert.equal(good.success, true);
    assert.equal(ownershipChecks, 1, "inventory binding never replaces tenant ownership");
    for (const id of ["invented-file-id-0000001", "hidden-admin-file-id-000001"]) {
      const bad = await handler({ command: "info", fileId: id }, { tenantId: 1 });
      assert.equal(bad.success, false);
      assert.match(bad.error, /source ID.*inventory/i);
    }
    assert.equal(ownershipChecks, 1, "invented/hidden IDs refuse before provider requests");
  }, reviewPolicy.createPacketReviewToolScope("Read packet from source-folder-id-0000001"));
});
test("review-scoped Drive execution refuses deletion, sharing and default uploads before any side effect", async () => {
  let calls = 0;
  const handler = handlerFixture({
    requireTenantDriveFileAccess: async () => { calls++; },
    deleteFromDrive: async () => { calls++; },
    makeFileShareable: async () => { calls++; },
    getDriveFileInfo: async () => ({ success: true, file: { id: "owned-file" } }),
  });
  for (const params of [{ command: "delete", fileId: "owned-file" }, { command: "share", fileId: "owned-file" },
    { command: "upload", fileData: "text", share: true }, { command: "upload", folderId: "other", share: false }]) {
    const result = await runWithPacketReviewTools(() => handler(params, { tenantId: 1 }));
    assert.match(result.error, /Packet-review Drive policy/);
  }
  assert.equal(calls, 0);
  const ordinary = await handler({ command: "info", fileId: "owned-file" }, { tenantId: 1 });
  assert.equal(ordinary.success, true, "restriction must not escape its own asynchronous worker");
});

test("private review filings do not make an unverified secondary OneDrive copy", () => {
  const source = fs.readFileSync("server/google-drive.ts", "utf8");
  const ast = ts.createSourceFile("drive.ts", source, ts.ScriptTarget.Latest, true);
  let statement: ts.Statement | undefined;
  function visit(n: ts.Node) {
    if (ts.isCallExpression(n) && n.expression.getText(ast) === "backupToOneDrive") {
      let node: ts.Node = n;
      while (!ts.isStatement(node)) node = node.parent;
      statement = ts.isIfStatement(node.parent) ? node.parent : node as ts.Statement;
    }
    ts.forEachChild(n, visit);
  }
  visit(ast);
  assert.ok(statement);
  let copies = 0;
  const module = { exports: {} as any };
  vm.runInNewContext(transformSync(`export function copy(params) { ${statement!.getText(ast)} }`,
    { loader: "ts", format: "cjs" }).code, { module, exports: module.exports, DAILY_REVIEW_ROOT: ROOT,
    backupToOneDrive: () => { copies++; return Promise.resolve(); } });
  module.exports.copy({ parentFolderId: ROOT, share: false });
  assert.equal(copies, 0);
  module.exports.copy({ parentFolderId: "ordinary-folder", share: false });
  assert.equal(copies, 1, "ordinary backup behavior stays intact");
});

test("Drive info inspects the supplied file ID under tenant read authorization, never the default folder", async () => {
  const calls: string[] = [];
  const handler = handlerFixture({
    requireTenantDriveFileAccess: async (tenant: number, id: string, project: number | undefined, options: any) => {
      assert.equal(tenant, 1); assert.equal(id, "governing-request-id"); assert.equal(project, 15);
      assert.equal(options.readOnly, true); calls.push("authorize");
    },
    getDriveFileInfo: async (id: string) => { calls.push("metadata"); return { success: true, file: { id, name: "Governing request.md" } }; },
    getDriveFolderInfo: async () => { throw new Error("must not silently substitute the default folder"); },
  });
  const result = await handler({ command: "info", fileId: "governing-request-id" }, { tenantId: 1, projectId: 15 });
  assert.equal(result.file.id, "governing-request-id");
  assert.deepEqual(calls, ["authorize", "metadata"]);
});

test("explicit review uploads never ignore the requested folder and return only verified receipts", async () => {
  let chosen: any;
  let verified = 0;
  const handler = handlerFixture({
    ensureToolDriveFolder: async (...args: any[]) => {
      chosen = args;
      assert.equal(args[2]?.folderId, ROOT, "destination must reach the authorization boundary");
      return { id: ROOT, reviewFiling: true };
    },
    uploadAndShare: async (args: any) => {
      assert.equal(args.parentFolderId, ROOT);
      assert.equal(args.share, false);
      assert.equal(args.generatedArtifact.idempotencyKey, `review-filing:1:${ROOT}:2026-12-05__felix__review__batch__v001.md`);
      return { success: true, fileId: "verified-review-id", viewUrl: "https://drive.google.com/file/d/verified-review-id/view" };
    },
    verifyToolDriveFiling: async (args: any) => {
      verified++;
      assert.equal(args.folderId, ROOT);
      assert.equal(Buffer.from(args.bytes).toString(), "# review\n");
      return { fileId: args.fileId, folderId: ROOT, size: 9, sha256: "a".repeat(64) };
    },
  });
  const result = await handler({
    command: "upload", folderId: ROOT, fileName: "2026-12-05__felix__review__batch__v001.md",
    fileData: Buffer.from("# review\n").toString("base64"), share: false,
  }, { tenantId: 1 });
  assert.equal(result.success, true);
  assert.ok(chosen);
  assert.equal(verified, 1);
  assert.equal(result.verifiedFiling.fileId, "verified-review-id");
});

test("explicit review filing cannot accidentally enable public sharing", async () => {
  let effects = 0;
  const handler = handlerFixture({
    ensureToolDriveFolder: async () => { effects++; return { id: ROOT }; },
    uploadAndShare: async () => { effects++; return { success: false, error: "not reached" }; },
  });
  const result = await handler({
    command: "upload", folderId: ROOT, fileName: "review.md",
    fileData: Buffer.from("# review").toString("base64"), share: true,
  }, { tenantId: 1 });
  assert.equal(effects, 0);
  assert.match(result.error, /private|share/i);
});

test("review Markdown can be sent verbatim without asking a model to invent base64", async () => {
  const expected = "# Review\nQuoted evidence — exact UTF-8.\n";
  const handler = handlerFixture({
    ensureToolDriveFolder: async () => ({ id: ROOT }),
    uploadAndShare: async (input: any) => {
      assert.equal(Buffer.from(input.fileData, "base64").toString("utf8"), expected);
      return { success: true, fileId: "verified-review-id" };
    },
    verifyToolDriveFiling: async (input: any) => {
      assert.equal(input.bytes.toString("utf8"), expected);
      return { fileId: input.fileId, folderId: ROOT, size: input.bytes.length, sha256: createHash("sha256").update(input.bytes).digest("hex") };
    },
  });
  const result = await handler({ command: "upload", fileData: expected, fileEncoding: "utf8",
    fileName: "2026-12-05__felix__review__batch__v001.md", folderId: ROOT, share: false }, { tenantId: 1 });
  assert.equal(result.success, true);
});

function driveFixture(overrides: Record<string, any>) {
  const source = fs.readFileSync("server/google-drive.ts", "utf8");
  const ast = ts.createSourceFile("drive.ts", source, ts.ScriptTarget.Latest, true);
  const functions = ast.statements.filter(n => ts.isFunctionDeclaration(n) &&
    ["ensureToolDriveFolder", "verifyToolDriveFiling", "assertReviewFilingNotPublic"].includes(n.name?.text || ""));
  const module = { exports: {} as any };
  vm.runInNewContext(transformSync(functions.map(n => n.getText(ast)).join("\n"), { loader: "ts", format: "cjs" }).code, {
    module, exports: module.exports, createHash, assertCurrentDriveSourceBytes,
    assertDriveTenant: (id: number) => { if (!Number.isSafeInteger(id) || id < 1) throw Error("tenant"); },
    listAllDrivePermissions: async () => [{ id: "owner", type: "user", role: "owner" }],
    ...overrides,
  });
  return module.exports;
}

test("exact-folder authorization rejects missing or mismatched metadata identity", async () => {
  for (const id of [undefined, "wrong-folder-id"]) {
    const f = driveFixture({
      ownerDirectedRequestTenantId: () => 1,
      requireTenantDriveFileAccess: async () => ({ id, mimeType: "application/vnd.google-apps.folder" }),
    });
    await assert.rejects(f.ensureToolDriveFolder(1, undefined, {
      folderId: ROOT, fileName: "2026-12-05__felix__review__batch__v001.md", share: false, size: 32,
    }), /metadata|identity|requested/i);
  }
});

test("the private review grant requires a real owner request and cannot override bound projects", async () => {
  let owner: number | undefined = 1;
  const f = driveFixture({
    ownerDirectedRequestTenantId: () => owner,
    requireTenantDriveFileAccess: async (_tenant: number, id: string, _project: number, options: any) => {
      if (options.readOnly !== true) throw Error("no existing write grant");
      return { id, mimeType: "application/vnd.google-apps.folder" };
    },
  });
  const destination = { folderId: ROOT, fileName: "2026-12-05__felix__review__group1__v001.md", share: false, size: 32 };
  assert.equal((await f.ensureToolDriveFolder(1, undefined, destination)).id, ROOT);
  await assert.rejects(f.ensureToolDriveFolder(2, undefined, destination));
  await assert.rejects(f.ensureToolDriveFolder(1, 15, destination));
  await assert.rejects(f.ensureToolDriveFolder(1, undefined, { ...destination, fileName: "../../review.md" }));
  await assert.rejects(f.ensureToolDriveFolder(1, undefined, { ...destination, share: true }));
  await assert.rejects(f.ensureToolDriveFolder(1, undefined, { ...destination, size: 3 * 1024 * 1024 }));
  owner = undefined;
  await assert.rejects(f.ensureToolDriveFolder(1, undefined, destination));
});

test("public, domain, empty and unverifiable destination permissions cannot receive private reviews", async () => {
  for (const permissions of [
    [{ id: "public", type: "anyone", role: "reader" }],
    [{ id: "domain", type: "domain", role: "reader", permissionDetails: [{ inherited: true }] }], [],
  ]) {
    const f = driveFixture({
      ownerDirectedRequestTenantId: () => 1,
      requireTenantDriveFileAccess: async (_tenant: number, id: string) => ({ id, mimeType: "application/vnd.google-apps.folder" }),
      listAllDrivePermissions: async () => permissions,
    });
    await assert.rejects(f.ensureToolDriveFolder(1, undefined, {
      folderId: ROOT, fileName: "2026-12-05__felix__review__batch__v001.md", share: false, size: 32,
    }), /permission|public|private/i);
  }
});

test("filing receipts fail closed on wrong parents, names, bytes and unavailable metadata", async () => {
  const bytes = Buffer.from("# exact private review\n");
  const good = { id: "verified-review-id", name: "review.md", parents: [ROOT], size: bytes.length,
    md5Checksum: createHash("md5").update(bytes).digest("hex") };
  let metadata: any = good;
  const f = driveFixture({ driveJson: async () => metadata });
  const input = { fileId: good.id, folderId: ROOT, fileName: good.name, bytes };
  assert.equal((await f.verifyToolDriveFiling(input)).size, bytes.length);
  for (const changed of [{ parents: ["elsewhere"] }, { name: "another.md" }, { md5Checksum: "0".repeat(32) },
    { error: { message: "unavailable" } }, { trashed: true }, { size: 0 }, { id: "another-file" }]) {
    metadata = { ...good, ...changed };
    await assert.rejects(f.verifyToolDriveFiling(input));
  }
});

test("an upload followed by verification failure preserves its ID without creating a second file", async () => {
  let uploads = 0;
  const handler = handlerFixture({
    ensureToolDriveFolder: async () => ({ id: ROOT }),
    uploadAndShare: async () => { uploads++; return { success: true, fileId: "uncertain-review" }; },
    verifyToolDriveFiling: async () => { throw Error("network interrupted"); },
  });
  const result = await handler({ command: "upload", folderId: ROOT, fileName: "review.md",
    fileData: Buffer.from("review").toString("base64"), share: false }, { tenantId: 1 });
  assert.equal(result.requiresReconciliation, true);
  assert.equal(result.fileId, "uncertain-review");
  assert.equal(result.success, undefined);
  assert.equal(uploads, 1);
});
