import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { type AddressInfo } from "node:net";
import { registerPlaybookRoutes } from "../../server/routes/playbooks";
import { createCsrfMiddleware, generateCsrfToken, getCsrfSessionKey } from "../../server/validation";
import { emptyWorkspace, meetingPilot } from "../../shared/playbooks";
import type { Repository } from "../../server/playbooks/store";

test("real owner routes reject unauthenticated, other tenant, tenant-one nonadmin, CSRF and forged downloads", async () => {
  const app = express();
  let state = emptyWorkspace(), accessed = 0;
  const repo: Repository = {
    async update(tenant, fn) { assert.equal(tenant, 1); accessed++; const copy = structuredClone(state); const result = fn(copy); state = copy; return structuredClone(result); },
    async artifact() { throw Error("must not reach artifact"); },
  };
  const tenant = (req: express.Request) => req.headers.authorization === "Bearer customer" ? 2 :
    ["Bearer owner", "Bearer tenant-one-member"].includes(String(req.headers.authorization)) ? 1 : null;
  app.use(express.json(), createCsrfMiddleware(tenant));
  registerPlaybookRoutes(app, {
    ADMIN_TENANT_ID: 1, getTenantFromRequest: tenant,
    authMiddleware: (req: express.Request, res: express.Response, next: express.NextFunction) => tenant(req) ? next() : res.sendStatus(401),
    isAdminRequest: req => req.headers.authorization === "Bearer owner",
  }, { repo, startWorker: () => undefined });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/admin/playbooks`;
  try {
    assert.equal((await fetch(base)).status, 401);
    assert.equal((await fetch(base, { headers: { authorization: "Bearer customer" } })).status, 403);
    assert.equal((await fetch(base, { headers: { authorization: "Bearer tenant-one-member" } })).status, 403);
    assert.equal(accessed, 0);
    assert.equal((await fetch(`${base}/action`, { method: "POST", headers: { authorization: "Bearer owner", "content-type": "application/json" },
      body: JSON.stringify({ action: "enable", data: { enabled: true } }) })).status, 403);
    const headers = { authorization: "Bearer owner", "content-type": "application/json",
      "x-csrf-token": generateCsrfToken(getCsrfSessionKey({ headers: { authorization: "Bearer owner" } } as express.Request, 1)) };
    const create = await fetch(`${base}/action`, { method: "POST", headers,
      body: JSON.stringify({ action: "create", data: { ...meetingPilot, source: "" } }) });
    assert.equal(create.status, 200);
    const saved: any = await create.json();
    assert.equal(saved.books.length, 1);
    assert.equal(saved.enabled, false);
    assert.equal(saved.books[0].suites[0].reviewed, false);
    const launch = JSON.stringify({ action: "launch", bookId: saved.books[0].id,
      expectedRevisionId: saved.books[0].currentRevisionId,
      expectedSuiteId: saved.books[0].currentSuiteId,
      data: { operation: "withdraw", version: 0 } });
    const beforeLaunch = accessed;
    for (const authorization of ["Bearer customer", "Bearer tenant-one-member"]) {
      assert.equal((await fetch(`${base}/action`, { method: "POST",
        headers: { ...headers, authorization }, body: launch })).status, 403);
    }
    assert.equal((await fetch(`${base}/action`, { method: "POST",
      headers: { authorization: "Bearer owner", "content-type": "application/json" },
      body: launch })).status, 403);
    assert.equal(accessed, beforeLaunch, "Rejected launch actions must not read or write owner storage");
    const withdrawn = await fetch(`${base}/action`, { method: "POST", headers, body: launch });
    assert.equal(withdrawn.status, 200);
    assert.equal((await withdrawn.json()).books[0].launchStatus.ready, false);
    const forged = "00000000-0000-4000-8000-000000000000";
    assert.equal((await fetch(`${base}/${saved.books[0].id}/exports/${forged}`, { headers })).status, 404);
    const prior = accessed;
    assert.equal((await fetch(`${base}/${saved.books[0].id}/exports/${forged}`, { headers: { authorization: "Bearer customer" } })).status, 403);
    assert.equal(accessed, prior);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
