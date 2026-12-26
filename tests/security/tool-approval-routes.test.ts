import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createOwnerOnlyGate } from "../../server/lib/owner-only-access";
import { executeGuardedTool, type GuardedExecContext } from "../../server/guarded-tool-executor";
import { sql } from "drizzle-orm";
import { db } from "../../server/db";
import { agentApprovals } from "../../shared/schema";
import { requestToolApproval } from "../../server/agentic/approvals";
import { requirePlatformAdmin } from "../../server/auth";
import { registerOwnerKeyApprovalRoutes, registerToolApprovalRoutes } from "../../server/routes/tool-approvals";

test("approve screen routes reject anonymous callers, API keys and non-owners", async (t) => {
  const app = express();
  app.use(express.json());
  // Stands in for the session lookup; the owner decision itself is the real guard.
  registerToolApprovalRoutes(app, {
    requirePlatformAdmin,
    authMiddleware: (req: any, res, next) => {
      const who = req.header("x-test");
      if (!who && !req.header("authorization")) return void res.status(401).json({ error: "Authentication required" });
      if (who === "customer") Object.assign(req, { tenantId: 7, _validatedSession: { tenantId: 7, isAdmin: true } });
      else Object.assign(req, { tenantId: 1, _validatedSession: { tenantId: 1, isAdmin: who !== "member" }, apiKeyId: who ? undefined : 5 });
      next();
    },
  });
  const server = app.listen(0);
  t.after(() => { server.close(); });
  const base = `http://127.0.0.1:${(server.address() as any).port}/api/admin/tool-approvals`;
  const calls: [string, RequestInit][] = [
    [base, {}],
    [`${base}/1/decision`, { method: "POST", body: JSON.stringify({ approved: true }) }],
  ];
  for (const [url, init] of calls) {
    const status = async (headers: Record<string, string>) =>
      (await fetch(url, { ...init, headers: { "content-type": "application/json", ...headers } })).status;
    assert.equal(await status({}), 401);
    assert.equal(await status({ authorization: "Bearer vc_owner_key" }), 403);
    assert.equal(await status({ "x-test": "customer" }), 403);
    assert.equal(await status({ "x-test": "member" }), 403);
  }
  // Owner session passes the guard; a malformed decision is refused before any write.
  const bad = await fetch(`${base}/1/decision`, {
    method: "POST", headers: { "content-type": "application/json", "x-test": "owner" },
    body: JSON.stringify({ approved: "yes" }),
  });
  assert.equal(bad.status, 400);
});

test("the owner sees pending spend requests; pending non-spend requests are hidden as moot", { skip: !process.env.DATABASE_URL }, async (t) => {
  const thread = 1_800_000_000 + (process.pid % 100_000);
  const clear = () => db.delete(agentApprovals).where(sql`${agentApprovals.context}->>'conversationId' = ${String(thread)}`);
  await clear();
  const spend = await requestToolApproval({ tenantId: 1, toolName: "stripe_refund", conversationId: thread, args: { charge: "ch_test_only" } });
  const moot = await requestToolApproval({ tenantId: 1, toolName: "exec", conversationId: thread, args: { command: "ls" } });
  const app = express();
  registerToolApprovalRoutes(app, {
    requirePlatformAdmin,
    authMiddleware: (req: any, _res, next) => { Object.assign(req, { tenantId: 1, _validatedSession: { tenantId: 1, isAdmin: true } }); next(); },
  });
  const server = app.listen(0);
  t.after(async () => { server.close(); await clear(); });
  const body: any = await (await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/admin/tool-approvals`)).json();
  const ids = body.requests.map((r: any) => r.id);
  assert.ok(ids.includes(spend));
  assert.ok(!ids.includes(moot));
});

test("owner-key API: a queued Felix spend is listed, approval runs it once, rejection keeps it blocked", { skip: !process.env.DATABASE_URL }, async (t) => {
  const thread = 1_700_000_000 + (process.pid % 100_000);
  const clear = () => db.delete(agentApprovals).where(sql`${agentApprovals.context}->>'conversationId' = ${String(thread)}`);
  await clear();
  const previous = process.env.OWNER_APPROVAL_KEY;
  const key = "test-only-owner-approval-key-".padEnd(48, "x");
  const app = express();
  app.use(express.json());
  // The private-app gate that runs first in production, with no other sign-in.
  app.use(createOwnerOnlyGate(async () => false, () => true));
  registerOwnerKeyApprovalRoutes(app);
  const server = app.listen(0);
  t.after(async () => {
    server.close(); await clear();
    if (previous === undefined) delete process.env.OWNER_APPROVAL_KEY; else process.env.OWNER_APPROVAL_KEY = previous;
  });
  const base = `http://127.0.0.1:${(server.address() as any).port}/api/v1/admin/approvals`;
  const api = async (path: string, token: string | null, body?: unknown) => {
    const response = await fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", ...(token === null ? {} : { Authorization: `Bearer ${token}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() as any };
  };
  const ctx: GuardedExecContext = {
    tenantId: 1, personaId: 2, personaName: "Felix", conversationId: thread,
    invokedVia: "chat_engine", humanApprovalRoute: true,
  };
  // stripe_refund has no handler, so nothing can move.
  const spend = (charge: string) => {
    let ran = false;
    return executeGuardedTool("stripe_refund", { charge }, { ...ctx, onDispatch: () => { ran = true; } }).then(() => ran);
  };
  const pending = async () => (await api("", key)).body.requests.filter((r: any) => r.conversationId === thread);

  delete process.env.OWNER_APPROVAL_KEY;
  assert.equal((await api("", key)).status, 503, "unset key fails closed");
  process.env.OWNER_APPROVAL_KEY = "short";
  assert.equal((await api("", "short")).status, 503, "weak key fails closed");
  process.env.OWNER_APPROVAL_KEY = key;

  assert.equal(await spend("ch_approve"), false);
  assert.equal(await spend("ch_reject"), false);
  const [first, second] = (await pending()).sort((a: any, b: any) => a.id - b.id);
  assert.equal(first.toolName, "stripe_refund");
  assert.deepEqual(first.args, { charge: "ch_approve" });
  assert.equal(first.tenantId, 1);
  assert.ok(first.expiresAt);

  for (const token of [null, "wrong", `vc_${"a".repeat(64)}`, `${key}y`]) {
    assert.equal((await api("", token)).status, 401, String(token));
    assert.equal((await api(`/${first.id}/decision`, token, { approved: true })).status, 401, String(token));
  }
  // The decision must be stated; nothing else can stand in for it.
  for (const body of [{}, { approved: "true" }, { autoApprove: true }, { approved: true, autoApprove: true }])
    assert.equal((await api(`/${first.id}/decision`, key, body)).status, 400, JSON.stringify(body));
  assert.equal(await spend("ch_approve"), false);

  const approved = await api(`/${first.id}/decision`, key, { approved: true });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.request.decidedBy, "owner-approval-key:api-v1");
  assert.equal((await api(`/${first.id}/decision`, key, { approved: false })).status, 409);
  assert.equal(await spend("ch_approve"), true, "approved call runs");
  assert.equal(await spend("ch_approve"), false, "and only once");

  assert.equal((await api(`/${second.id}/decision`, key, { approved: false })).status, 200);
  assert.equal(await spend("ch_reject"), false);
  assert.ok(!(await pending()).some((r: any) => r.id === second.id));
});

test.after(() => { setTimeout(() => process.exit(process.exitCode ?? 0), 500); });
