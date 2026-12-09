import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { registerLegionRecoveryRoutes } from "../../server/routes/legion-recovery";
import { createCsrfMiddleware } from "../../server/validation";
import { LegionRecoveryRefused } from "../../server/legion/recovery";

test("recovery HTTP routes deny API credentials and non-owner admins before inspecting or stopping", async t => {
  let calls = 0;
  const app = express();
  app.use(express.json());
  const auth = (req: any, _res: any, next: any) => {
    req.tenantId = req.header("x-fixture-tenant") === "owner" ? 1 : 2;
    if (req.header("authorization")) req.apiKeyId = 1;
    next();
  };
  registerLegionRecoveryRoutes(app, {
    authMiddleware: auth,
    requirePlatformAdmin: (req: any, res: any) => {
      if (req.tenantId === 1) return true;
      res.status(403).json({ error: "Forbidden" }); return false;
    },
  }, {
    inspect: async () => { calls++; return {} as any; },
    execute: async () => { calls++; return {} as any; },
  });
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  for (const headers of [{ "x-fixture-tenant": "other" },
    { "x-fixture-tenant": "owner", authorization: "Bearer synthetic-api-key" }]) {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/admin/local-maintenance/recovery`, { headers });
    assert.equal(response.status, 403);
  }
  assert.equal(calls, 0);
});

test("the real CSRF gate refuses session recovery without a token", async () => {
  let next = false;
  let code = 0;
  await createCsrfMiddleware(async () => 1)({
    method: "POST", path: "/api/admin/local-maintenance/recovery",
    headers: { authorization: "Bearer synthetic-owner-session" }, session: {},
  } as any, { status(value: number) { code = value; return this; }, json() {} } as any,
  () => { next = true; });
  assert.equal(code, 403);
  assert.equal(next, false);
});

test("owner HTTP recovery validates the exact confirmation shape and preserves refusal/uncertainty", async t => {
  const calls: unknown[] = [];
  let refusal: "none" | "conflict" | "uncertain" = "none";
  const app = express();
  app.use(express.json());
  registerLegionRecoveryRoutes(app, {
    authMiddleware: (_req, _res, next) => next(),
    requirePlatformAdmin: () => true,
  }, {
    inspect: async () => ({ snapshot: "a".repeat(64) }),
    execute: async request => {
      calls.push(request);
      if (refusal === "conflict") throw new LegionRecoveryRefused("Connection changed; inspect again");
      if (refusal === "uncertain") throw Error("synthetic internal failure not for response");
      return { auditId: 9000, releasedRequestIds: [5438], supervisorRestart: "requested" };
    },
  });
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/api/admin/local-maintenance/recovery`;
  const request = { expectedSnapshot: "a".repeat(64),
    confirmedPreviousServerStopped: true, confirmedLenovoStopped: true };
  const post = (body: unknown) => fetch(url, { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await post({ ...request, confirmedLenovoStopped: false })).status, 400);
  assert.equal((await post({ ...request, force: true })).status, 400);
  assert.equal(calls.length, 0);
  const saved = await post(request);
  assert.equal(saved.status, 200);
  assert.equal(saved.headers.get("cache-control"), "no-store");
  assert.equal((await saved.json()).auditId, 9000);
  refusal = "conflict";
  assert.equal((await post(request)).status, 409);
  refusal = "uncertain";
  const unknown = await post(request);
  assert.equal(unknown.status, 503);
  const message = (await unknown.json()).error;
  assert.match(message, /unconfirmed.*Read current state/);
  assert.equal(message.includes("synthetic internal failure"), false);
  assert.equal(calls.length, 3);
});
