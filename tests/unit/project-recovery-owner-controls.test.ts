import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { validateRecoveryControl, renewedProjectPayload, projectApprovalSnapshot } from "../../server/lib/project-recovery-control";
import { ProjectProcessingWindowExpired, isProjectProcessingWindowExpired } from "../../server/lib/project-processing-window";
import { holdProjectForApproval } from "../../server/lib/project-job-recovery";
import { PROTECTED_WORKFLOWS, PROTECTED_ATTEMPT_PATTERN, PROTECTED_LEDGER_PATTERN } from "../../server/lib/protected-workflow-quota";

test("expired processing authority stops dispatch but does not discard fenced received results", async () => {
  const text = fs.readFileSync("server/lib/company-report-package.ts", "utf8");
  const source = ts.createSourceFile("package.ts", text, ts.ScriptTarget.Latest, true);
  const fn = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "advanceCompanyReportPackage") as ts.FunctionDeclaration;
  const names = new Set(["assertLease", "live", "checkpoint"]);
  const declarations = fn.body!.statements.filter(node => ts.isVariableStatement(node) &&
    node.declarationList.declarations.some(value => names.has(value.name.getText(source))));
  assert.equal(declarations.length, 3);
  const js = ts.transpileModule(`(async () => { let leaseLost=false;
    ${declarations.map(node => node.getText(source)).join("\n")}
    return { live, checkpoint }; })()`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  let expired = false, lease = true, writes = 0;
  const state = { phase: "drafting", received: "saved native output" };
  const context = {
    state, job: { id: 9, attempts: 2, payload: { processingWindowStartedAt: "fixed" } }, tenantId: 1,
    PACKAGE_JOB_KIND: "company_report_package", process: { env: {} }, ProjectProcessingWindowExpired,
    packageWindowOpen: () => !expired, rows: (result: any) => result.rows,
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join("?"), values }),
    db: { execute: async (query: any) => {
      assert.match(query.text, /tenant_id=/); assert.match(query.text, /attempts=/);
      assert.match(query.text, /lease_until>NOW\(\)/);
      if (query.text.includes("UPDATE")) {
        writes++;
        assert.ok(query.values.includes(JSON.stringify(state)));
      }
      return { rows: lease ? [{ id: 9 }] : [] };
    } },
  };
  const host = await vm.runInNewContext(js, context);
  await host.live(); // The operation was admitted before its result arrived.
  expired = true;
  await host.checkpoint();
  assert.equal(writes, 1);
  await assert.rejects(host.live(), (error: unknown) => error instanceof ProjectProcessingWindowExpired);
  lease = false;
  await assert.rejects(host.checkpoint(), /lease lost/);
  assert.equal(writes, 1, "expiry does not permit a reclaimed worker to write");
});

test("the actual expiry handler confirms a void-returning hold and propagates failed fencing", async () => {
  const text = fs.readFileSync("server/lib/company-report-package.ts", "utf8");
  const source = ts.createSourceFile("package.ts", text, ts.ScriptTarget.Latest, true);
  const fn = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "advanceCompanyReportPackage") as ts.FunctionDeclaration;
  const attempt = fn.body!.statements.find(ts.isTryStatement)!;
  const branch = attempt.catchClause!.block.statements.find(node => ts.isIfStatement(node) &&
    node.expression.getText(source).startsWith("isProjectProcessingWindowExpired"))!;
  const body = branch.getText(source).replace('await import("./project-job-recovery")', "moduleForFixture");
  const js = ts.transpileModule(`(async () => { ${body} throw error; })()`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  for (const owned of [true, false]) {
    let retained = 0, holds = 0;
    const run = () => vm.runInNewContext(js, {
      error: new ProjectProcessingWindowExpired(), isProjectProcessingWindowExpired,
      job: { id: 9, kind: "company_report_package", tenantId: 1, attempts: 2 },
      checkpoint: async () => { retained++; },
      moduleForFixture: { holdProjectForApproval: (job: any) => holdProjectForApproval(job, async () => {
        holds++; return { rows: owned ? [{ id: 9 }] : [] };
      }) },
    });
    if (owned) assert.equal((await run()).deferred, true);
    else await assert.rejects(run(), /lost its live claim/);
    assert.equal(retained, 1); assert.equal(holds, 1);
  }
});

function fixture(routeFailure: boolean | "hang" = false, protectedBuckets = false, ownerMode?: string) {
  const text = fs.readFileSync("server/routes/persona-cost.ts", "utf8");
  const source = ts.createSourceFile("routes.ts", text, ts.ScriptTarget.Latest, true);
  const fn = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "registerPersonaCostRoutes")!;
  const js = ts.transpileModule(fn.getText(source).replace(/^export /, ""), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const handlers = new Map<string, any[]>();
  const changes: boolean[] = [];
  const renewed: { id: number; snapshot: string }[] = [];
  let databaseCalls = 0;
  const context = vm.createContext({
    Date, Math, Number, setTimeout, clearTimeout,
    process: { env: { OWNER_DIRECTED_BUDGET_MODE: ownerMode } },
    PROTECTED_WORKFLOWS, PROTECTED_ATTEMPT_PATTERN, PROTECTED_LEDGER_PATTERN,
    db: { execute: async (query: string) => {
      databaseCalls++;
      if (query.includes("agent_cost_ledger")) {
        assert.match(query, /WHERE tenant_id=1/);
        if (routeFailure === "hang") return new Promise(() => {});
        if (routeFailure) throw new Error("Optional telemetry unavailable");
        if (query.includes("GROUP BY 1")) return { rows: [
          { workflow: "bwb-weekly", recordedUsd: 8.125 },
          { workflow: "daily-ai-insights", recordedUsd: .25 },
           { workflow: "storefront-build-insights", recordedUsd: .125 },
          { workflow: "owner-directed", recordedUsd: 2.5 },
        ] };
        return { rows: [{ id: 8, provider: "llm.profundo", model: "claude-sonnet-5" }] };
      }
      if (query.includes("FROM agent_jobs")) return { rows: [] };
      return { rows: protectedBuckets ? [
        { bucket: "ordinary", held: 1000, settled: 2000 },
        { bucket: "bwb-weekly", held: 120, settled: 400 },
        { bucket: "daily-ai-insights", held: 50, settled: 30 },
         { bucket: "storefront-build-insights", held: 25, settled: 10 },
        { bucket: "owner-directed", held: 50, settled: 120 },
      ] : [{ held: 5, settled: 10 }] };
    } },
    sql: (parts: any) => parts.join("?"),
    paidRequestsPaused: async () => false,
    setPaidRequestsPaused: async (paused: boolean) => { changes.push(paused); },
    projectApprovalSnapshot: (_payload: any) => "a".repeat(64),
    renewProjectApproval: async (id: number, snapshot: string) => { renewed.push({ id, snapshot }); },
  });
  vm.runInContext(`${js};globalThis.register=registerPersonaCostRoutes;`, context);
  (context as any).register({
    get: (path: string, ...stack: any[]) => handlers.set(`GET ${path}`, stack),
    post: (path: string, ...stack: any[]) => handlers.set(`POST ${path}`, stack),
  }, {
    authMiddleware: (req: any, res: any, next: any) => req.authenticated ? next() : res.status(401).json({ error: "auth" }),
    requirePlatformAdmin: (req: any, res: any) => req.admin ? true : (res.status(403).json({ error: "admin" }), false),
  });
  return {
    changes, renewed, databaseCalls: () => databaseCalls,
    async request(method: string, req: any, path = method === "POST" ? "/api/admin/project-recovery/pause" : "/api/admin/project-recovery") {
      let status = 200; let body: any;
      const res: any = { status: (value: number) => { status = value; return res; }, json: (value: any) => { body = value; return res; } };
      const [auth, handler] = handlers.get(`${method} ${path}`)!;
      let authenticated = false;
      auth(req, res, () => { authenticated = true; });
      if (authenticated) await handler(req, res);
      return { status, body };
    },
  };
}

test("owner status separates protected holds and costs without spending ordinary headroom twice", async () => {
  const result = await fixture(false, true).request("GET", { authenticated: true, admin: true, tenantId: 1 });
  assert.equal(result.status, 200);
  assert.equal(result.body.heldCents, 1000);
  assert.equal(result.body.settledCents, 2000);
  assert.equal(result.body.remainingCents, 0);
  const protectedRows = JSON.parse(JSON.stringify(result.body.protectedWorkflows));
  assert.deepEqual(protectedRows, [
    { workflow: "bwb-weekly", heldCents: 120, settledCents: 400, recordedUsd: 8.125 },
    { workflow: "daily-ai-insights", heldCents: 50, settledCents: 30, recordedUsd: .25 },
    { workflow: "storefront-build-insights", heldCents: 25, settledCents: 10, recordedUsd: .125 },
    { workflow: "owner-directed", heldCents: 50, settledCents: 120, recordedUsd: 2.5 },
  ]);
  const failed = await fixture(true, true).request("GET", { authenticated: true, admin: true, tenantId: 1 });
  assert.equal(failed.status, 200);
  assert.ok(failed.body.protectedWorkflows.every((row: any) => row.recordedUsd === null));
});
test("owner telemetry reports capped and malformed operator modes without hiding controls", async () => {
  for (const mode of ["capped", "unknown", ""]) {
    const result = await fixture(false, false, mode).request("GET", { authenticated: true, admin: true, tenantId: 1 });
    assert.equal(result.status, 200);
    assert.match(result.body.scope, /currently capped by operator policy/);
    assert.equal(result.body.paused, false);
  }
});

test("owner controls deny anonymous, non-admin and other-tenant callers without DB access", async () => {
  for (const method of ["GET", "POST"]) {
    const f = fixture();
    for (const req of [{}, { authenticated: true, tenantId: 1 },
      { authenticated: true, admin: true, tenantId: 2, body: { tenantId: 1, paused: false } }]) {
      assert.ok([401, 403].includes((await f.request(method, req)).status));
    }
    assert.equal(f.databaseCalls(), 0);
    assert.deepEqual(f.changes, []);
  }
});

test("renewal route checks owner scope and exact target before changing project approval", async () => {
  const f = fixture(), route = "/api/admin/project-recovery/:id/renew";
  for (const req of [{}, { authenticated: true, tenantId: 1 },
    { authenticated: true, admin: true, tenantId: 2, params: { id: "12" }, body: { snapshot: "a".repeat(64) } }]) {
    assert.ok([401, 403].includes((await f.request("POST", req, route)).status));
  }
  for (const id of ["x", "0", "1.2"]) {
    assert.equal((await f.request("POST", { authenticated: true, admin: true, tenantId: 1,
      params: { id }, body: { snapshot: "a".repeat(64) } }, route)).status, 400);
  }
  const response = await f.request("POST", { authenticated: true, admin: true, tenantId: 1,
    params: { id: "12" }, body: { snapshot: "a".repeat(64) } }, route);
  assert.equal(response.status, 200); assert.equal(response.body.renewed, true);
  assert.deepEqual(f.renewed, [{ id: 12, snapshot: "a".repeat(64) }]);
});

test("owner pause accepts only explicit booleans and confirms the saved state", async () => {
  const f = fixture();
  for (const paused of ["true", 1, null, undefined]) {
    assert.equal((await f.request("POST", { authenticated: true, admin: true, tenantId: 1, body: { paused } })).status, 400);
  }
  for (const paused of [true, false]) {
    const result = await f.request("POST", { authenticated: true, admin: true, tenantId: 1, body: { paused } });
    assert.equal(result.status, 200); assert.equal(result.body.paused, paused);
  }
  assert.deepEqual(f.changes, [true, false]);
});

test("optional adapter history is owner scoped and cannot hide budget controls on failure", async () => {
  for (const failure of [false, true, "hang"] as const) {
    const f = fixture(failure);
    const result = await f.request("GET", { authenticated: true, admin: true, tenantId: 1 });
    assert.equal(result.status, 200); assert.equal(result.body.paused, false);
    assert.equal(result.body.remainingCents, 2985);
    assert.equal(result.body.routeStatus, failure ? "unavailable" : "recorded");
    assert.equal(result.body.recentRoutes.length, failure ? 0 : 1);
  }
});

test("malformed stored pause controls fail closed, not silently unpaused", () => {
  assert.equal(validateRecoveryControl(undefined), false);
  assert.equal(validateRecoveryControl({ paused: true }), true);
  assert.equal(validateRecoveryControl({ paused: false }), false);
  for (const payload of [null, {}, { paused: "false" }, { paused: 0 }]) assert.throws(() => validateRecoveryControl(payload));
});

test("renewal binds the current exact subject and preserves all spend claims and completed work", () => {
  const payload = { processingWindowStartedAt: "2026-11-29T00:00:00Z",
    modelBudgetMicros: 5000000, packageSpend: { compiled: 20 },
    state: { phase: "drafting", compilation: { slots: { author: { phase: "complete", text: "retained" } } } },
    projectRecovery: { reason: "approval_expired", attentionRequired: true } };
  const snapshot = projectApprovalSnapshot(payload), now = Date.UTC(2026, 10, 30, 12);
  const next = renewedProjectPayload("company_report_package", payload, snapshot, now);
  assert.deepEqual(next.state, payload.state);
  assert.deepEqual(next.packageSpend, payload.packageSpend);
  assert.equal(next.modelBudgetMicros, payload.modelBudgetMicros);
  assert.equal(next.processingWindowStartedAt, new Date(now).toISOString());
  assert.equal(payload.projectRecovery.reason, "approval_expired");
  assert.equal(next.projectRecovery.reason, "owner_renewed");
  assert.throws(() => renewedProjectPayload("company_report_package", { ...payload, modelBudgetMicros: 9 }, snapshot, now));
  assert.throws(() => renewedProjectPayload("send_email", payload, snapshot, now));
});

test("owner panel masks cached results using current identity and gates mutations on confirmation", () => {
  const source = fs.readFileSync("client/src/components/project-recovery-status.tsx", "utf8");
  assert.match(source, /tenant\?\.id === 1 && tenant\.isAdmin/);
  assert.ok(source.indexOf("if (!owner) return null") < source.indexOf("return <Card"));
  assert.match(source, /result\.paused !== !data\.paused/);
});
