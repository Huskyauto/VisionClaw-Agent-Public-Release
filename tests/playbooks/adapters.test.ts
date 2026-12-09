import test from "node:test";
import assert from "node:assert/strict";
import AdmZip from "adm-zip";
import { createModelResolver, type ModelDependencies } from "../../server/playbooks/models";
import { copyExportToDrive } from "../../server/playbooks/delivery";
import { emptyWorkspace } from "../../shared/playbooks";
import { shaBytes } from "../../server/playbooks/core";
import type { Repository } from "../../server/playbooks/store";
import { runWithTenant } from "../../server/lib/tenant-context";
import { protectedWorkflowFor } from "../../server/lib/protected-workflow-quota";

function modelFixture() {
  const events: any[] = [];
  let outputUsage = { prompt_tokens: 1, completion_tokens: 1 };
  const deps: ModelDependencies = {
    getClient: async (_m, tenant, options) => {
      assert.equal(tenant, 1); assert.equal(options.forbidMeteredFallback, true);
      return { actualModelId: "fixture", client: { chat: { completions: { create: async (_params: any, request: any) => {
        events.push({ event: "request" }); assert.equal(request.maxRetries, 0);
        return { choices: [{ message: { content: "returned" } }], model: "fixture", usage: outputUsage };
      } } } } };
    },
    maximumCost: (_m, input, output) => input > 1000 ? .02 : output > 500 ? .05 : .01,
    budget: {
      reserveAggregateAiSpend: async a => { events.push({ event: "reserve", ...a }); return { id: 7 }; },
      settleAggregateAiSpend: async a => { events.push({ event: "settle", ...a }); },
      retainAggregateAiObservedOverrun: async a => { events.push({ event: "overrun", ...a }); },
    },
  };
  return { deps, events, setUsage: (u: typeof outputUsage) => { outputUsage = u; } };
}
test("owner-started playbook model calls retain authenticated scope through their inline adapter", async () => {
  const f = modelFixture();
  const reserve = f.deps.budget.reserveAggregateAiSpend;
  f.deps.budget.reserveAggregateAiSpend = async args => {
    assert.equal(protectedWorkflowFor(1), "owner-directed");
    return reserve(args);
  };
  let completed!: Promise<void>;
  runWithTenant(1, "api-key", () => { completed = (async () => {
    const route = await createModelResolver(async () => f.deps)("replit", "input", 1);
    await route.invoke("input", new AbortController().signal, async () => {});
  })(); });
  await completed;
  assert.deepEqual(f.events.map(e => e.event), ["reserve", "request", "settle"]);
});
test("real model adapter reserves before request and settles proven pre-dispatch cancellation to zero", async () => {
  const f = modelFixture();
  const route = await createModelResolver(async () => f.deps)("replit", "input", 1);
  await assert.rejects(() => route.invoke("input", new AbortController().signal, async () => { throw Error("cancelled"); }), (e: any) => e.dispatched === false);
  assert.deepEqual(f.events.map(e => e.event), ["reserve", "settle"]);
  assert.equal(f.events[1].actualCostCents, 0); assert.equal(f.events[1].reservationId, 7);
});
test("real adapter records observed overrun against the exact reservation identity", async () => {
  const f = modelFixture(); f.setUsage({ prompt_tokens: 1, completion_tokens: 1000 });
  const route = await createModelResolver(async () => f.deps)("replit", "input", 1);
  await route.invoke("input", new AbortController().signal, async admission => {
    assert.equal(admission?.reservationId, 7);
  });
  const overrun = f.events.find(e => e.event === "overrun");
  assert.equal(overrun.reservationId, 7); assert.equal(overrun.observedCostCents, 5);
});
test("unknown tariffs refuse before any request; included route does not invent token usage", async () => {
  const f = modelFixture();
  f.deps.maximumCost = () => { throw Error("no verified tariff"); };
  await assert.rejects(() => createModelResolver(async () => f.deps)("replit", "input", 1));
  assert.equal(f.events.length, 0);
  await assert.rejects(() => createModelResolver(async () => f.deps)("profundo", "input", 2));
});
function deliveryFixture(failCheckpoint = false) {
  const zip = new AdmZip();
  const files = { "01-playbook.md": "test", "03-worked-example.md": "synthetic", "04-fix-log.md": "no changes", "evidence.json": "{}" };
  Object.entries(files).forEach(([name, content]) => zip.addFile(name, Buffer.from(content)));
  zip.addFile("manifest.json", Buffer.from(JSON.stringify({ format: "visionclaw-playbook-package-v1",
    hashes: Object.fromEntries(Object.entries(files).map(([n, c]) => [n, shaBytes(c)])) })));
  const data = zip.toBuffer(), state = emptyWorkspace();
  state.books.push({ id: "book", exports: [{ id: "export", sha256: shaBytes(data) }] } as any);
  let failed = false;
  const repo: Repository = {
    async update(_t, fn) {
      const next = structuredClone(state), result = fn(next);
      if (failCheckpoint && !failed && next.books[0].exports[0].driveAttempt?.fileId) { failed = true; throw Error("injected write failure"); }
      Object.assign(state, next); return structuredClone(result);
    },
    async artifact() { return { id: "export", bookId: "book", data, sha256: shaBytes(data) }; },
  };
  return { repo, state, data };
}
test("Drive failure keeps received file identity and never blindly resends", async () => {
  for (const failCheckpoint of [false, true]) {
    const f = deliveryFixture(failCheckpoint); let uploads = 0;
    const load = async () => ({
      uploadToDrive: async () => { uploads++; return { success: false, completionUncertain: true, fileId: "retained_file_12345" }; },
      verifyConfidentialBackupAccess: async () => undefined, readDriveFileBytes: async () => f.data,
    });
    await assert.rejects(() => copyExportToDrive(1, "book", "export", f.repo, load));
    assert.equal(f.state.books[0].exports[0].driveAttempt?.fileId, "retained_file_12345");
    assert.equal(f.state.books[0].exports[0].driveAttempt?.state, "uncertain");
    await assert.rejects(() => copyExportToDrive(1, "book", "export", f.repo, load));
    assert.equal(uploads, 1);
  }
});
test("workshop backup stays owner-private, verifies access and bytes, and never grants sale approval", async () => {
  const f = deliveryFixture();
  let uploads = 0, accessChecks = 0, byteReads = 0;
  const load = async () => ({
    uploadToDrive: async (options: any) => {
      uploads++;
      assert.equal(options.share, false);
      assert.equal(options.confidentialBackup, true);
      assert.equal(options.mimeType, "application/zip");
      assert.equal(shaBytes(options.fileData), shaBytes(f.data));
      return { success: true, fileId: "private_backup_12345" };
    },
    verifyConfidentialBackupAccess: async (id: string) => {
      assert.equal(id, "private_backup_12345"); accessChecks++;
    },
    readDriveFileBytes: async (id: string) => {
      assert.equal(id, "private_backup_12345"); byteReads++; return f.data;
    },
  });
  await assert.rejects(() => copyExportToDrive(2, "book", "export", f.repo, load));
  assert.equal(uploads, 0);
  await copyExportToDrive(1, "book", "export", f.repo, load);
  assert.deepEqual([uploads, accessChecks, byteReads], [1, 1, 1]);
  assert.equal(f.state.books[0].exports[0].driveAttempt?.state, "verified");
  assert.equal(f.state.books[0].launch, undefined);
  await assert.rejects(() => copyExportToDrive(1, "book", "export", f.repo, load));
  assert.equal(uploads, 1);
});
test("workshop backup refuses unsafe inherited sharing and mismatched retained bytes", async () => {
  for (const failure of ["access", "bytes"]) {
    const f = deliveryFixture(); let uploads = 0, reads = 0;
    const load = async () => ({
      uploadToDrive: async () => { uploads++; return { success: true, fileId: "rejected_backup_12345" }; },
      verifyConfidentialBackupAccess: async () => { if (failure === "access") throw Error("Public ancestor"); },
      readDriveFileBytes: async () => { reads++; return Buffer.from("wrong bytes"); },
    });
    await assert.rejects(() => copyExportToDrive(1, "book", "export", f.repo, load));
    const e = f.state.books[0].exports[0];
    assert.equal(e.driveAttempt?.state, "uncertain");
    assert.equal(e.driveAttempt?.fileId, "rejected_backup_12345");
    assert.equal(e.drive, undefined);
    assert.equal(reads, failure === "access" ? 0 : 1);
    await assert.rejects(() => copyExportToDrive(1, "book", "export", f.repo, load));
    assert.equal(uploads, 1);
  }
});
