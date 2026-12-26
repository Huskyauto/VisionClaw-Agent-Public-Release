import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import test from "node:test";
import { transformSync } from "esbuild";
import ts from "typescript";
import { authorizeTenantDriveFile, driveParentQuery, tenantDriveDownloadPath } from "../../server/lib/tenant-drive-access";
import { ADMIN_DRIVE_ARTIFACT_RE, ownerSharedDriveReadRoots } from "../../server/lib/tenant-drive-access";
import * as reviewPolicy from "../../server/lib/packet-review-tool-policy";

function loadDriveFunctions(names: string[], globals: Record<string, unknown>) {
  const source = readFileSync("server/google-drive.ts", "utf8");
  const ast = ts.createSourceFile("drive.ts", source, ts.ScriptTarget.Latest, true);
  const declarations = ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text || ""));
  assert.equal(declarations.length, names.length);
  const code = declarations.map(node => node.getText(ast)).join("\n")
    .replaceAll('await import("drizzle-orm")', "__orm");
  const module = { exports: {} as any };
  vm.runInNewContext(transformSync(code, { loader: "ts", format: "cjs" }).code, {
    module, exports: module.exports, console, URLSearchParams, ownerSharedDriveReadRoots, ADMIN_DRIVE_ARTIFACT_RE, ...globals,
  });
  return module.exports;
}

test("a failed Drive search is not reported as a successful empty search", async () => {
  const { searchDriveFiles } = loadDriveFunctions(["searchDriveFiles"], {
    __orm: { sql: () => ({}) }, db: { execute: async () => ({ rows: [] }) },
    isDriveConfigured: () => true, warn: () => {},
    getTenantDriveReadRoots: async () => { throw new Error("Specify a project for this Drive operation"); },
  });
  const result = await searchDriveFiles({ tenantId: 1, namePattern: "packet" });
  assert.equal(result.success, false);
  assert.notEqual(result.source, "no_matches");
  assert.equal(result.reviewReady, false);
});

test("an explicit source folder is authorized before listing and preserves pagination", async () => {
  const calls: any[] = [];
  const { listDriveFiles } = loadDriveFunctions(["listDriveFiles"], {
    getVisionClawFolderId: () => "default",
    getTenantDriveReadRoots: async (tenant: number, project: number, folder: string) => {
      calls.push([tenant, project, folder]);
      if (tenant !== 1) throw new Error("not authorized");
      return [folder];
    },
    driveParentQuery,
    driveJson: async (url: string) => {
      const params = new URL(url, "https://example.invalid").searchParams;
      assert.equal(params.get("q"), "('packet-folder' in parents) and trashed=false");
      assert.equal(params.get("pageToken"), "page-2");
      assert.ok(params.get("fields")?.includes("nextPageToken"));
      return { files: [{ id: "skill", name: "SKILL.md" }], nextPageToken: "page-3" };
    },
  });
  const result = await listDriveFiles({ tenantId: 1, folderId: "packet-folder", pageToken: "page-2" });
  assert.equal(result.success, true);
  assert.equal(result.nextPageToken, "page-3");
  assert.equal(result.complete, false);
  assert.deepEqual(calls, [[1, undefined, "packet-folder"]]);
  assert.equal((await listDriveFiles({ tenantId: 2, folderId: "packet-folder" })).success, false);
});

test("folder-scoped search excludes unrelated DB hits and returns its provider continuation", async () => {
  let dbCalls = 0;
  const { searchDriveFiles } = loadDriveFunctions(["searchDriveFiles"], {
    ADMIN_TENANT_ID: 99, __orm: { sql: () => ({}) }, db: { execute: async () => { dbCalls++; return { rows: [{ file_name: "unrelated" }] }; } },
    isDriveConfigured: () => true, warn: () => {},
    getTenantDriveReadRoots: async (_tenant: number, _project: number, folder: string) => [folder],
    driveParentQuery,
    driveJson: async (url: string) => {
      const query = new URL(url, "https://example.invalid").searchParams;
      assert.match(query.get("q")!, /'packet-root' in parents/);
      assert.equal(query.get("pageToken"), "next");
      return { files: [{ id: "source", name: "playbook.md" }], nextPageToken: "later" };
    },
  });
  const result = await searchDriveFiles({ tenantId: 1, folderId: "packet-root", namePattern: "playbook", pageToken: "next" });
  assert.equal(result.success, true);
  assert.equal(dbCalls, 0);
  assert.equal(result.nextPageToken, "later");
  assert.equal(result.complete, false);
  assert.equal(result.matches[0].fileId, "source");
});

test("shared business source access is owner-read-only and never a project override", async () => {
  const root = ownerSharedDriveReadRoots(1)[0];
  const { requireTenantDriveFileAccess } = loadDriveFunctions(["requireTenantDriveFileAccess"], {
    assertDriveTenant: (id: number) => { if (!Number.isSafeInteger(id) || id < 1) throw new Error("invalid tenant"); },
    authorizeTenantDriveFile, ownerSharedDriveReadRoots, ADMIN_TENANT_ID: 1,
    __orm: { sql: () => ({}) }, db: { execute: async () => ({ rows: [] }) },
    driveJson: async (url: string) => {
      const id = url.split("/files/")[1].split("?")[0];
      return { id, name: id === root ? "Business sources" : "SKILL.md", parents: id === "file" ? [root] : [] };
    },
  });
  assert.equal((await requireTenantDriveFileAccess(1, "file", undefined, { readOnly: true })).id, "file");
  await assert.rejects(requireTenantDriveFileAccess(2, "file", undefined, { readOnly: true }), /not authorized/);
  await assert.rejects(requireTenantDriveFileAccess(1, "file"), /not authorized/);
  // Owner ruling: the owner's reads and filing are not limited to registered folders.
  assert.equal((await requireTenantDriveFileAccess(1, "file", 12, { readOnly: true })).id, "file");
  assert.equal((await requireTenantDriveFileAccess(1, "file", undefined, { ownerFiling: true })).id, "file");
  await assert.rejects(requireTenantDriveFileAccess(2, "file", undefined, { ownerFiling: true }), /not authorized/);
  await assert.rejects(requireTenantDriveFileAccess(1, "file", undefined, { readOnly: false }), /not authorized/);
  assert.deepEqual(ownerSharedDriveReadRoots(2), []);
});

test("provider errors are not successful empty listings", async () => {
  const { listDriveFiles } = loadDriveFunctions(["listDriveFiles"], {
    getVisionClawFolderId: () => "default",
    getTenantDriveReadRoots: async () => ["root"], driveParentQuery,
    driveJson: async () => ({ error: { code: 403, message: "forbidden" } }),
  });
  assert.equal((await listDriveFiles({ tenantId: 1, folderId: "root" })).success, false);
});

test("Google incompleteSearch never becomes complete coverage or successful no_matches", async () => {
  const globals = {
    getVisionClawFolderId: () => "default", getTenantDriveReadRoots: async () => ["root"],
    driveParentQuery, isDriveConfigured: () => true,
    driveJson: async () => ({ files: [], incompleteSearch: true }), warn: () => {},
  };
  const { listDriveFiles, searchDriveFiles } = loadDriveFunctions(["listDriveFiles", "searchDriveFiles"], globals);
  const listed = await listDriveFiles({ tenantId: 1, folderId: "root" });
  const searched = await searchDriveFiles({ tenantId: 1, folderId: "root", namePattern: "packet" });
  for (const result of [listed, searched]) {
    assert.equal(result.success, false);
    assert.equal(result.complete, false);
  }
  assert.equal(searched.source, "incomplete");
  assert.equal(searched.reviewReady, false);
});

test("historical unmarked system backups remain excluded from generic Drive access", () => {
  for (const name of ["visionclaw-backup-2026-11-16T03-01-13.json",
    "memory-snapshot-2026-11-16T03-01-13.json", "VisionClaw Backups", "Memory Snapshots",
    "__admin-memory-backup-2026.json"]) assert.equal(ADMIN_DRIVE_ARTIFACT_RE.test(name), true, name);
  assert.equal(ADMIN_DRIVE_ARTIFACT_RE.test("my-backup-notes.txt"), false);
});

function loadHandler(drive: Record<string, unknown>) {
  const source = readFileSync("server/tools/domains/files/handlers.ts", "utf8");
  const start = source.indexOf("export async function googleDriveHandler(");
  const rest = source.slice(start);
  const end = rest.indexOf("\nexport ", 10);
  const handler = (end < 0 ? rest : rest.slice(0, end))
    .replace('await import("../../../google-drive")', "__drive")
    .replaceAll('await import("../../../lib/packet-review-tool-policy")', "__policy");
  const compiled = transformSync(handler, { loader: "ts", format: "cjs", target: "node20" }).code;
  const module = { exports: {} as any };
  vm.runInNewContext(compiled, { module, exports: module.exports, __drive: drive,
    __policy: reviewPolicy, path, Buffer, Error, console });
  return module.exports.googleDriveHandler;
}

test("Drive download rejects foreign ownership before fetching bytes", async () => {
  let downloads = 0;
  const handler = loadHandler({
    driveJson: async () => ({ id: "foreign-file", name: "ordinary-document.txt" }),
    requireTenantDriveFileAccess: async () => { throw new Error("Drive file is not authorized for this tenant"); },
    downloadFromDrive: async () => { downloads++; return { success: true, path: "foreign.txt" }; },
  });
  const result = await handler({ command: "download", fileId: "foreign-file" }, { tenantId: 2 });
  assert.equal(downloads, 0, "foreign bytes must never be fetched or written");
  assert.ok(result.error);
});

for (const command of ["delete", "share"]) {
  test(`Drive ${command} rejects foreign IDs before mutation`, async () => {
    let mutations = 0;
    const handler = loadHandler({
      requireTenantDriveFileAccess: async () => { throw new Error("foreign"); },
      driveJson: async () => ({ id: "foreign", name: "ordinary.txt" }),
      deleteDriveFile: async () => { mutations++; return { success: true }; },
      makeFileShareable: async () => { mutations++; return { success: true }; },
    });
    assert.ok((await handler({ command, fileId: "foreign" }, { tenantId: 2 })).error);
    assert.equal(mutations, 0);
  });
}

test("missing trusted context blocks Drive before any provider operation", async () => {
  let calls = 0;
  const handler = loadHandler({ listDriveFiles: async () => { calls++; return { success: true }; } });
  assert.ok((await handler({ command: "list", _tenantId: 2 }, {})).error);
  assert.equal(calls, 0);
});

test("Drive list scopes its provider call to trusted tenant and project", async () => {
  let received: any;
  const handler = loadHandler({ listDriveFiles: async (args: any) => { received = args; return { success: true, files: [] }; } });
  await handler({ command: "list", _tenantId: 3 }, { tenantId: 2, projectId: 12 });
  assert.equal(received.tenantId, 2);
  assert.equal(received.projectId, 12);
});

test("isolated native Drive listing preserves the real packet inventory policy", async () => {
  const fileId = "known-companion-file-00001";
  const handler = loadHandler({ listDriveFiles: async () => ({
    success: true, files: [{ id: fileId, name: "SKILL.md" }],
  }) });
  await reviewPolicy.runWithPacketReviewTools(async () => {
    const result = await handler({ command: "list", folderId: "source-folder-00000001" }, { tenantId: 2, projectId: 12 });
    assert.equal(result.files[0].id, fileId);
    assert.doesNotThrow(() => reviewPolicy.assertPacketReviewDriveCommand({ command: "download", fileId }));
    assert.throws(() => reviewPolicy.assertPacketReviewDriveCommand({ command: "download", fileId: "guessed-companion-000001" }), /source ID.*inventory/i);
  }, reviewPolicy.createPacketReviewToolScope("Review the actual packet inventory"));
  assert.throws(() => reviewPolicy.runWithPacketReviewTools(() =>
    reviewPolicy.assertPacketReviewDriveCommand({ command: "download", fileId }),
  reviewPolicy.createPacketReviewToolScope("A separate review")), /source ID.*inventory/i);
});

test("Drive tool forwards the folder, page and project; only download requests read-only scope", async () => {
  const calls: any[] = [];
  const handler = loadHandler({
    listDriveFiles: async (args: any) => { calls.push(["list", args]); return { success: true, files: [] }; },
    requireTenantDriveFileAccess: async (...args: any[]) => { calls.push(["authorize", args]); },
    driveJson: async () => ({ id: "file", name: "SKILL.md" }),
    downloadFromDrive: async (args: any) => { calls.push(["download", args]); return { success: true }; },
  });
  await handler({ command: "list", folderId: "folder", pageToken: "page", maxResults: 25 }, { tenantId: 1, projectId: 12 });
  assert.equal(calls[0][1].folderId, "folder");
  assert.equal(calls[0][1].pageToken, "page");
  await handler({ command: "download", fileId: "file" }, { tenantId: 1, projectId: 12 });
  assert.equal(calls[1][1][2], 12);
  assert.equal(calls[1][1][3].readOnly, true);
  assert.equal(calls[2][1].projectId, 12);
});

test("owned nested file is authorized; identical foreign lineage is denied", async () => {
  const metadata: Record<string, any> = {
    own: { id: "own", name: "own.txt", parents: ["nested"] },
    nested: { id: "nested", name: "Folder", parents: ["tenant-two"] },
    "tenant-two": { id: "tenant-two", name: "Tenant two" },
    foreign: { id: "foreign", name: "foreign.txt", parents: ["tenant-three"] },
    "tenant-three": { id: "tenant-three", name: "Tenant three", parents: [] },
  };
  const deps = { getRoots: async () => ["tenant-two"], readMetadata: async (id: string) => metadata[id] };
  assert.equal((await authorizeTenantDriveFile(2, "own", deps)).id, "own");
  await assert.rejects(authorizeTenantDriveFile(2, "foreign", deps), /not authorized/);
});

test("indexed root membership authorizes nested reads with 480 roots without loading a root query", async () => {
  const roots = new Set(Array.from({ length: 480 }, (_, i) => `root-${i}`));
  const deps = {
    getRoots: async () => { throw new Error("Specify a project for this Drive operation"); },
    isRoot: async (tenantId: number, id: string) => tenantId === 2 && roots.has(id),
    readMetadata: async (id: string) => ({ id, name: id, parents: id === "file" ? ["root-479"] : [] }),
  };
  assert.equal((await authorizeTenantDriveFile(2, "file", deps)).id, "file");
  await assert.rejects(authorizeTenantDriveFile(3, "file", deps), /not authorized/);
});

test("missing scope, bad IDs, unassigned roots, restricted metadata and provider failures fail closed", async () => {
  const deps = { getRoots: async () => ["root"], readMetadata: async (id: string) => ({ id, name: "normal", parents: ["root"] }) };
  for (const tenant of [undefined, 0, -1, "2", 2.5, NaN]) await assert.rejects(authorizeTenantDriveFile(tenant, "file", deps));
  await assert.rejects(authorizeTenantDriveFile(2, "../foreign", deps));
  await assert.rejects(authorizeTenantDriveFile(2, "file", { ...deps, getRoots: async () => [] }));
  await assert.rejects(authorizeTenantDriveFile(2, "file", { ...deps, readMetadata: async id => ({ id, name: "__admin-backup", parents: ["root"] }) }));
  await assert.rejects(authorizeTenantDriveFile(2, "file", { ...deps, readMetadata: async id => ({ id, name: "shortcut", mimeType: "application/vnd.google-apps.shortcut", parents: ["root"] }) }));
  await assert.rejects(authorizeTenantDriveFile(2, "file", { ...deps, readMetadata: async () => { throw new Error("offline"); } }));
});

test("cycles and overlong ancestry never become authorization", async () => {
  const deps = { getRoots: async () => ["root"], readMetadata: async (id: string) => ({ id, name: "folder", parents: [id] }) };
  await assert.rejects(authorizeTenantDriveFile(2, "file", deps));
  let visited = 0;
  await assert.rejects(authorizeTenantDriveFile(2, "node0", {
    ...deps,
    readMetadata: async id => ({ id, name: "folder", parents: [`node${++visited}`] }),
  }), /within limits/);
});

test("provider parent query cannot be escaped and never defaults to shared root", () => {
  assert.equal(driveParentQuery(["tenant-two", "project_12"]), "('tenant-two' in parents or 'project_12' in parents)");
  assert.throws(() => driveParentQuery([]));
  assert.throws(() => driveParentQuery(["root' or trashed=false"]));
});

test("download destinations are private tenant filenames, not arbitrary workspace paths", () => {
  const root = "/workspace/uploads";
  assert.equal(tenantDriveDownloadPath(root, 2, "ordinary.txt"), "/workspace/uploads/tenant-drive/2/ordinary.txt");
  assert.equal(tenantDriveDownloadPath(root, 2, "ordinary.txt", "uploads/tenant-drive/2/custom.txt"), "/workspace/uploads/tenant-drive/2/custom.txt");
  for (const requested of ["server/index.ts", "../other", "uploads/tenant-drive/3/other", "/tmp/file", ".env", "nested/file"]) {
    assert.throws(() => tenantDriveDownloadPath(root, 2, "ordinary", requested));
  }
});

test("upload ignores forged folder hints and uses a server-owned destination", async () => {
  let received: any;
  const handler = loadHandler({
    ensureToolDriveFolder: async () => ({ id: "owned-folder" }),
    uploadAndShare: async (args: any) => { received = args; return { success: true, fileId: "new-file" }; },
  });
  await handler({ command: "upload", fileData: "dGVzdA==", fileName: "sample.txt", _projectDriveFolderId: "foreign-folder" }, { tenantId: 2 });
  assert.equal(received.parentFolderId, "owned-folder");
  assert.equal(received.tenantId, 2);
});

test("upload cannot exfiltrate an unowned local source through an owned Drive destination", async () => {
  let uploads = 0;
  const handler = loadHandler({
    readTenantDriveUploadBytes: async () => { throw new Error("Source is not authorized"); },
    ensureToolDriveFolder: async () => ({ id: "owned-folder" }),
    uploadAndShare: async () => { uploads++; return { success: true, fileId: "exfiltrated" }; },
  });
  const result = await handler({ command: "upload", filePath: ".env", fileName: "ordinary.txt" }, { tenantId: 2 });
  assert.equal(uploads, 0);
  assert.ok(result.error);
});

test("upload preserves an explicit private-sharing choice and forwards a verified snapshot only", async () => {
  let received: any;
  const handler = loadHandler({
    readTenantDriveUploadBytes: async () => Buffer.from("owned bytes"),
    ensureToolDriveFolder: async () => ({ id: "owned-folder" }),
    uploadAndShare: async (args: any) => { received = args; return { success: true }; },
  });
  await handler({ command: "upload", filePath: "uploads/owned.txt", share: false }, { tenantId: 2 });
  assert.equal(received.filePath, undefined);
  assert.equal(received.fileData.toString(), "owned bytes");
  assert.equal(received.share, false);
});