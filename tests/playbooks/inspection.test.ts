import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { applyInspection, inspectPackage } from "../../server/playbooks/inspection";
import { meetingPilot, emptyWorkspace, type Playbook } from "../../shared/playbooks";
import { revise, digest, identity } from "../../server/playbooks/core";
import { makeBundle } from "../../server/playbooks/exports";
import type { Repository } from "../../server/playbooks/store";
import express from "express";
import type { AddressInfo } from "node:net";
import { registerPlaybookInspectionApi } from "../../server/routes/playbook-inspection";
import { inspectForFelix } from "../../server/playbooks/inspection-agent";
import { authorizePilotInvocation } from "../../server/lib/business-pilot-invocation";
import { applyAction, parseAction } from "../../server/playbooks/actions";

function fixture() {
  const revision = revise(meetingPilot.document);
  const suite = { id: randomUUID(), suite: meetingPilot.suite, digest: digest(meetingPilot.suite),
    reviewed: true, createdAt: revision.createdAt };
  const runId = randomUUID(), execution = identity(revision.digest, suite.digest);
  const book: Playbook = { id: randomUUID(), archived: false, source: "PRIVATE_SOURCE_SENTINEL",
    revisions: [revision], suites: [suite], currentRevisionId: revision.id, currentSuiteId: suite.id,
    corrections: [], exports: [], runs: [{ id: runId, parentId: runId, operation: "suite",
      revisionId: revision.id, suiteId: suite.id, identity: execution, status: "passed",
      calls: 5, cashReservedCents: 0, createdAt: revision.createdAt, updatedAt: revision.createdAt,
      input: "PRIVATE_INPUT_SENTINEL", steps: suite.suite.cases.map(c => ({
        key: c.id, caseId: c.id, stepId: "extract", phase: "checked", startedAt: revision.createdAt,
        output: "PRIVATE_OUTPUT_SENTINEL", checks: [{ label: "PRIVATE_CHECK_SENTINEL", passed: true }],
        receipt: { route: "offline-fixture", model: "offline", inputTokens: 1, outputTokens: 1,
          usageStatus: "reported", cashCents: 0 },
      })) }] };
  const bundle = makeBundle(book, runId), exportId = randomUUID();
  book.exports.push({ id: exportId, runId, identity: execution, sha256: bundle.sha256,
    bytes: bundle.bytes.length, createdAt: revision.createdAt });
  const state = { ...emptyWorkspace(), books: [book] };
  let artifactReads = 0;
  const repo: Repository = {
    async update(tenant, fn) { assert.equal(tenant, 1); return structuredClone(fn(state)); },
    async artifact(tenant, bookId, id) { artifactReads++; assert.equal(tenant, 1);
      assert.equal(bookId, book.id); assert.equal(id, exportId);
      return { id, bookId, sha256: bundle.sha256, data: bundle.bytes }; },
  };
  const grant = () => applyInspection(book, { operation: "grant", exportId,
    sha256: bundle.sha256, recipient: { channel: "api_key", apiKeyId: 17 },
    confirmation: "Allow read-only inspection of this exact package" });
  const target = () => ({ bookId: book.id, exportId, sha256: bundle.sha256,
    grantId: book.inspectionGrants!.at(-1)!.id });
  return { book, state, repo, grant, target, artifactReads: () => artifactReads };
}
test("inspection is opt-in and binds the exact authorized API credential without exposing source values", async () => {
  const f = fixture();
  const request = { bookId: f.book.id, exportId: f.book.exports[0].id,
    sha256: f.book.exports[0].sha256, grantId: randomUUID() };
  await assert.rejects(inspectPackage(1, { channel: "api_key", apiKeyId: 17 }, request, f.repo));
  assert.equal(f.artifactReads(), 0);
  f.grant();
  const result = await inspectPackage(1, { channel: "api_key", apiKeyId: 17 }, f.target(), f.repo);
  assert.equal(result.readOnly, true);
  assert.equal(result.exportId, request.exportId);
  assert.equal(result.sha256, request.sha256);
  assert.equal(result.tests.caseCount, 5);
  assert.equal(JSON.stringify(result).includes("PRIVATE_"), false);
  await assert.rejects(inspectPackage(1, { channel: "api_key", apiKeyId: 18 }, f.target(), f.repo));
  await assert.rejects(inspectPackage(2, { channel: "api_key", apiKeyId: 17 }, f.target(), f.repo));
  assert.equal(f.state.enabled, false);
});
test("owner grant actions require exact current version, deduplicate retries, and allow revocation while archived", async () => {
  const f = fixture();
  const action = parseAction({ action: "inspection", bookId: f.book.id,
    expectedRevisionId: f.book.currentRevisionId, expectedSuiteId: f.book.currentSuiteId,
    data: { operation: "grant", exportId: f.book.exports[0].id, sha256: f.book.exports[0].sha256,
      recipient: { channel: "api_key", apiKeyId: 17 }, confirmation: "Allow read-only inspection of this exact package" } });
  assert.throws(() => applyAction(2, f.state, action));
  assert.throws(() => applyAction(1, f.state, { ...action, expectedRevisionId: randomUUID() }));
  applyAction(1, f.state, action); applyAction(1, f.state, action);
  assert.equal(f.book.inspectionGrants!.length, 1);
  const before = JSON.stringify(f.state);
  await inspectPackage(1, { channel: "api_key", apiKeyId: 17 }, f.target(), f.repo);
  assert.equal(JSON.stringify(f.state), before, "inspection must not mutate, launch, or approve");
  f.book.archived = true;
  applyAction(1, f.state, parseAction({ action: "inspection", bookId: f.book.id,
    data: { operation: "revoke", grantId: f.target().grantId } }));
  f.book.archived = false;
  await assert.rejects(inspectPackage(1, { channel: "api_key", apiKeyId: 17 }, f.target(), f.repo));
});
test("expiry, changed version, latest failed suite, replacement export and wrong digest deny inspection", async () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.book.inspectionGrants![0].expiresAt = "2000-01-01"; },
    (f: ReturnType<typeof fixture>) => { f.book.currentRevisionId = randomUUID(); },
    (f: ReturnType<typeof fixture>) => { f.book.runs.push({ ...f.book.runs[0], id: randomUUID(), status: "failed" }); },
    (f: ReturnType<typeof fixture>) => { f.book.exports.push({ ...f.book.exports[0], id: randomUUID() }); },
    (f: ReturnType<typeof fixture>) => { f.book.exports[0].sha256 = "f".repeat(64); },
  ]) {
    const f = fixture(); f.grant();
    const request = f.target(); mutate(f);
    await assert.rejects(inspectPackage(1, { channel: "api_key", apiKeyId: 17 }, request, f.repo));
  }
});
test("byte corruption and grant revocation during artifact retrieval fail closed", async () => {
  for (const mode of ["corrupt", "revoke"]) {
    const f = fixture(); f.grant();
    const repo: Repository = { ...f.repo, async artifact(...args) {
      const value = await f.repo.artifact(...args);
      if (mode === "corrupt") value.data = Buffer.from("corrupt bytes");
      else applyInspection(f.book, { operation: "revoke", grantId: f.target().grantId });
      return value;
    } };
    await assert.rejects(inspectPackage(1, { channel: "api_key", apiKeyId: 17 }, f.target(), repo));
  }
});
test("real inspection route requires API identity/scope, refuses revoked keys, and binds recipient independently of caller fields", async () => {
  const f = fixture(); f.grant(); let revoked = false;
  const app = express();
  registerPlaybookInspectionApi(app, (req, res, next) => {
    const key = req.headers.authorization;
    if (key === "Bearer fixture-session") { (req as any).fixtureTenant = 1; return next(); }
    if (revoked || !["Bearer fixture-owner", "Bearer fixture-other", "Bearer fixture-customer"].includes(String(key)))
      return res.sendStatus(401);
    Object.assign(req, { apiKeyId: key === "Bearer fixture-other" ? 18 : 17,
      apiKeyScopes: ["read"], fixtureTenant: key === "Bearer fixture-customer" ? 2 : 1 });
    next();
  }, (req, res, next) => (req as any).apiKeyScopes ? next() : res.sendStatus(401),
  req => (req as any).fixtureTenant ?? null, f.repo);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(r => server.once("listening", r));
  const t = f.target(), url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/playbooks/${t.bookId}/exports/${t.exportId}/inspection?grantId=${t.grantId}&sha256=${t.sha256}`;
  try {
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(url, { headers: { authorization: "Bearer fixture-session" } })).status, 401);
    assert.equal((await fetch(url, { headers: { authorization: "Bearer fixture-customer" } })).status, 403);
    assert.equal((await fetch(url, { headers: { authorization: "Bearer fixture-other", "x-api-key-id": "17" } })).status, 404);
    assert.equal(f.artifactReads(), 0);
    const response = await fetch(url, { headers: { authorization: "Bearer fixture-owner" } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control")!, /no-store/);
    assert.equal((await response.json()).readOnly, true);
    revoked = true;
    assert.equal((await fetch(url, { headers: { authorization: "Bearer fixture-owner" } })).status, 401);
    assert.equal(f.artifactReads(), 1);
  } finally { await new Promise<void>(r => server.close(() => r())); }
});
test("Felix requires the host receipt plus its own grant; MCP/direct/background/other-persona claims refuse", async () => {
  const f = fixture(); f.grant();
  const ctx = { tenantId: 1, personaId: 2, conversationId: 123, invokedVia: "main_chat" };
  const request = f.target();
  assert.ok((await inspectForFelix(request, ctx, f.repo)).error);
  authorizePilotInvocation(request, ctx);
  assert.ok((await inspectForFelix(request, ctx, f.repo)).error, "API grant is not a Felix grant");
  applyInspection(f.book, { operation: "grant", exportId: request.exportId, sha256: request.sha256,
    recipient: { channel: "felix" }, confirmation: "Allow read-only inspection of this exact package" });
  const felixRequest = f.target(); authorizePilotInvocation(felixRequest, ctx);
  assert.equal((await inspectForFelix(felixRequest, ctx, f.repo)).readOnly, true);
  assert.ok((await inspectForFelix(felixRequest, { ...ctx, personaId: 3 }, f.repo)).error);
  assert.ok((await inspectForFelix(felixRequest, { ...ctx, invokedVia: "mcp" }, f.repo)).error);
  assert.ok((await inspectForFelix({ ...felixRequest, _tenantId: 1, _personaId: 2 }, ctx, f.repo)).error);
  felixRequest.sha256 = "e".repeat(64);
  assert.ok((await inspectForFelix(felixRequest, ctx, f.repo)).error, "post-receipt target tampering refused");
});
