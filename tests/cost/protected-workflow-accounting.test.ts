import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { withTenantContext } from "../../server/lib/tenant-context";
import { quotaLedgerOperation, withProtectedWorkflowQuota, protectedAttemptCandidates, PROTECTED_ATTEMPT_PATTERN, PROTECTED_LEDGER_PATTERN } from "../../server/lib/protected-workflow-quota";

function sourceFunction(file: string, name: string): string {
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const fn = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)!;
  assert.ok(fn, `Missing real function ${name}`);
  return ts.transpileModule(fn.getText(source).replace(/^export /, ""),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
}
test("the actual ledger writer stamps host scope, refuses forged labels and preserves truthful costs", async () => {
  const rows: any[] = [];
  const run = vm.runInNewContext(sourceFunction("server/agentic/cost-ledger.ts", "recordCost") + "; recordCost;", {
    currentMissionCostId: () => null, quotaLedgerOperation, noteModelSpend() {}, console, sql,
    agentCostLedger: { tenantId: "tenant_id", idempotencyKey: "key" },
    db: { insert: () => ({ values: (row: any) => ({ onConflictDoNothing: async () => { rows.push(row); } }) }) },
  });
  await withTenantContext({ tenantId: 1, source: "explicit" }, async () => {
    for (const workflow of ["bwb-weekly", "daily-ai-insights", "storefront-build-insights"] as const) {
      assert.equal(await withProtectedWorkflowQuota(workflow, () =>
        run({ tenantId: 1, toolName: "llm.fixture", operation: "chat", costUsd: .125, tokensIn: 8 })), true);
    }
    await run({ tenantId: 1, toolName: "llm.fixture", operation: "protected-quota/bwb-weekly|forged", costUsd: .25, costExempt: true });
  });
  assert.deepEqual(rows.map(row => row.operation), [
    "protected-quota/bwb-weekly|chat", "protected-quota/daily-ai-insights|chat",
    "protected-quota/storefront-build-insights|chat", "reserved-quota-label-refused",
  ]);
  assert.deepEqual(rows.map(row => row.costUsd), ["0.125000", "0.125000", "0.125000", "0.250000"]);
  assert.equal(rows[0].tokensIn, 8);
  assert.ok(rows.every(row => row.tenantId === 1));
});
test("production transaction SQL binds receipt aliases and excludes only canonical owner protected rows", async () => {
  const queries: ReturnType<PgDialect["sqlToQuery"]>[] = [];
  const dialect = new PgDialect();
  const create = vm.runInNewContext(sourceFunction("server/agentic/aggregate-ai-spend-budget.ts", "createDatabaseTransaction") +
    ";createDatabaseTransaction;", { sql, PROTECTED_ATTEMPT_PATTERN,
      rowsOf: (value: any) => value.rows ?? value, dbReservation: () => { throw new Error("No fixture row"); },
      paidRequestsPaused: async () => false });
  const tx = create({ execute: async (query: any) => {
    const built = dialect.sqlToQuery(query);
    queries.push(built);
    return { rows: built.sql.includes("total_cents") ? [{ total_cents: "3000" }] : [] };
  } });
  await tx.sumForUtcDay("2026-11-30");
  const candidates = protectedAttemptCandidates(1, "quote'key");
  await tx.findAttempt(1, "quote'key", candidates);
  await tx.findReservation(1, 7, "quote'key", candidates);
  assert.match(queries[0].sql, /NOT \(tenant_id=1 AND attempt_key ~ \$2\)/);
  assert.equal(queries[0].params[1], PROTECTED_ATTEMPT_PATTERN);
  for (const query of queries.slice(1)) {
    assert.match(query.sql, /tenant_id = \$1/);
    assert.equal(candidates.length, 5);
    assert.match(query.sql, /attempt_key IN \(\$\d+, \$\d+, \$\d+, \$\d+, \$\d+\)/);
    assert.doesNotMatch(query.sql, /quote'key|ANY\(\(/);
    assert.equal(query.params[0], 1);
    assert.ok(query.params.includes("quote'key"));
    for (const candidate of candidates) assert.ok(query.params.includes(candidate));
  }
});
test("both actual legacy ledger sums exclude protected operations without altering other providers' limits", async () => {
  const queries: string[] = [];
  const dialect = new PgDialect();
  const execute = async (query: any) => {
    const built = dialect.sqlToQuery(query);
    queries.push(built.sql);
    if (built.sql.includes("agent_cost_ledger")) assert.ok(built.params.includes(PROTECTED_LEDGER_PATTERN));
    return { rows: [{ total: 0, spent: 0, claimed: 0, id: 5 }] };
  };
  const js = sourceFunction("server/agentic/autonomous-budget.ts", "defaultGetSpendToday") +
    sourceFunction("server/agentic/autonomous-budget.ts", "defaultClaim") + ";({defaultGetSpendToday,defaultClaim});";
  const api = vm.runInNewContext(js, {
    db: { execute, transaction: (fn: any) => fn({ execute }) }, sql, PROTECTED_LEDGER_PATTERN,
    PUBLIC_CHAT_BUDGET_LABEL: "public", FELIX_GROK_CLAIM_LABEL: "grok",
  });
  await api.defaultGetSpendToday(1);
  await api.defaultClaim({ tenantId: 1, estimatedUsd: 1, capUsd: 30, ttlMinutes: 30, label: "ordinary" });
  assert.equal(queries.filter(query => query.includes("agent_cost_ledger") &&
    /NOT \(tenant_id=1 AND COALESCE\(operation, ''\) ~ \$\d+\)/.test(query)).length, 2);
});
