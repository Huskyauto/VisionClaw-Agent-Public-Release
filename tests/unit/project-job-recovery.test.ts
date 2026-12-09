import test from "node:test";
import assert from "node:assert/strict";
import { planProjectDeferral } from "../../server/lib/project-job-recovery";
import { deferCheckpointedProject } from "../../server/lib/project-job-recovery";
import { PgDialect } from "drizzle-orm/pg-core";
import { SharedBudgetUnavailable } from "../../server/lib/shared-completion-budget";

test("checkpointed jobs wait for the shared daily budget without refunding attempts", () => {
  const now = Date.UTC(2026, 10, 30, 12);
  const retryAt = Date.UTC(2026, 11, 1);
  const result = planProjectDeferral("company_report_package", new SharedBudgetUnavailable(retryAt, "daily_cap"), {}, now)!;
  assert.equal(result.retryAt, retryAt);
  assert.equal(result.reason, "daily_cap");
  assert.equal(result.rounds, 1);
  assert.equal("attempts" in result, false);
});

test("unknown handlers, uncertain calls and sends are not automatically replayed", () => {
  for (const kind of ["send_email", "charge_customer", "unregistered"]) {
    assert.equal(planProjectDeferral(kind, new SharedBudgetUnavailable(Date.now(), "daily_cap"), {}), null);
  }
  assert.equal(planProjectDeferral("company_report_package", { code: "ETIMEDOUT" }, {}), null);
  assert.equal(planProjectDeferral("company_report_package", { status: 429, usage: {} }, {}), null);
});

test("real defer function fences the live attempt and merges only metadata into newest payload", async () => {
  const dialect = new PgDialect();
  const retained = { state: { phase: "authors", slots: { complete: "saved" } },
    packageSpend: { compiler: 13 }, projectRecovery: { reservedProof: "retained" } };
  let updates = 0;
  const store = { transaction: async <T>(work: (tx: any) => Promise<T>) => work({ execute: async (query: any) => {
    const statement = dialect.sqlToQuery(query);
    assert.match(statement.sql, /tenant_id=/);
    assert.match(statement.sql, /attempts=/);
    assert.match(statement.sql, /lease_until>NOW\(\)/);
    if (statement.sql.includes("SELECT payload->'projectRecovery'")) return { rows: [{ recovery: retained.projectRecovery }] };
    if (statement.sql.includes("UPDATE agent_jobs")) {
      updates++;
      assert.match(statement.sql, /jsonb_set\(payload/);
      assert.doesNotMatch(statement.sql, /SET payload=/);
      assert.match(statement.sql, /status='pending'/);
      const plan = JSON.parse(statement.params.find((value: unknown) =>
        typeof value === "string" && value.includes('"reason":"daily_cap"')) as string);
      retained.projectRecovery = { ...retained.projectRecovery, ...plan };
      return { rows: [{ id: 9 }] };
    }
    throw new Error("Unexpected query");
  } }) };
  const error = new SharedBudgetUnavailable(Date.now() + 900000, "daily_cap");
  assert.equal(await deferCheckpointedProject({ id: 9, kind: "company_report_package", tenantId: 1, attempts: 3 },
    error, "compilation-preclaim", store), true);
  assert.equal(updates, 1);
  assert.equal(retained.state.slots.complete, "saved");
  assert.equal(retained.packageSpend.compiler, 13);
  assert.equal(retained.projectRecovery.reservedProof, "retained");
  assert.equal(await deferCheckpointedProject({ id: 9, kind: "company_report_package", tenantId: 1, attempts: 3 },
    error, undefined, store), false);
  assert.equal(updates, 1);
});

test("a stale or reclaimed attempt cannot defer the replacement worker", async () => {
  let queries = 0;
  const store = { transaction: async <T>(work: (tx: any) => Promise<T>) =>
    work({ execute: async () => { queries++; return { rows: [] }; } }) };
  assert.equal(await deferCheckpointedProject({ id: 9, kind: "company_report_package", tenantId: 1, attempts: 3 },
    new SharedBudgetUnavailable(Date.now() + 900000, "daily_cap"), "compilation-preclaim", store), false);
  assert.equal(queries, 1, "no UPDATE after a failed live-attempt lookup");
});

test("exhausted rounds retain work until the next day, not terminal failure", () => {
  const now = Date.UTC(2026, 10, 30, 12);
  const result = planProjectDeferral("business_report_review", { status: 429 }, {
    day: "2026-11-30", rounds: 3,
  }, now)!;
  assert.equal(result.retryAt, Date.UTC(2026, 11, 1));
  assert.equal(result.attentionRequired, true);
});
