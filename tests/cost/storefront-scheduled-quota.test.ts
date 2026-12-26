import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import crypto from "node:crypto";
import ts from "typescript";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import * as tenants from "../../server/lib/tenant-context";
import * as hostFiling from "../../server/lib/storefront-host-filing";
import * as quota from "../../server/lib/protected-workflow-quota";
import { computeNextRecurringRun } from "../../server/lib/recurring-next-run";
import { runClaimedRecurringOccurrence } from "../../server/lib/recurring-claim";
import { checkAutonomousBudget } from "../../server/agentic/autonomous-budget";

const prompts = ["Fixture: fresh storefront contribution", "Fixture: complete storefront folder review"];
const jobs = () => [11533, 11534].map((id, i) => ({
  id, tenant_id: 1, title: "fixture", source: "user",
  content: JSON.stringify({ cron: `0 ${i ? 8 : 6} * * *`, prompt: prompts[i],
    expandViaPersona: 2, target: { channel: "web" }, status: "active", nextRunAt: "2000-01-01T00:00:00Z" }),
}));
function load(source: string, require: (id: string) => unknown): any {
  const exports = {};
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  vm.runInNewContext(code, { exports, require, console, Date });
  return exports;
}
function fixtureHost() {
  let index = 0;
  // Substitute only registered prompt hashes, not validation or scope logic.
  // Private production guide bytes are not CI fixtures. The real production
  // hashes are separately checked against API readback by the owner operator.
  const source = fs.readFileSync("server/lib/storefront-scheduled-quota.ts", "utf8")
    .replace(/hash: "[a-f0-9]{64}"/g, () =>
      `hash: "${crypto.createHash("sha256").update(prompts[index++]).digest("hex")}"`);
  assert.equal(index, 2);
  return load(source, id => {
    if (id === "node:crypto") return crypto;
    if (id === "../tenant-constants") return { ADMIN_TENANT_ID: 1 };
    if (id === "./tenant-context") return tenants;
    if (id === "./protected-workflow-quota") return quota;
    throw new Error(`Unexpected host dependency ${id}`);
  });
}
test("both exact owner stages bypass only ordinary quota and retain accounting and async isolation", async () => {
  const host = fixtureHost();
  for (const row of jobs()) {
    await host.withStorefrontScheduledQuota(row, JSON.parse(row.content), async () => {
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(tenants.currentTenantId(), 1);
      assert.equal(quota.protectedWorkflowFor(1), "storefront-build-insights");
      const admitted = await checkAutonomousBudget({ tenantId: 1, capUsd: 30 }, {
        getSpendToday: async () => 99, paidPaused: async () => false,
      });
      assert.equal(admitted.ok, true);
      assert.equal(quota.quotaLedgerOperation(1, "chat"), "protected-quota/storefront-build-insights|chat");
      const stopped = await checkAutonomousBudget({ tenantId: 1, capUsd: 30 }, {
        getSpendToday: async () => 99, paidPaused: async () => true,
      });
      assert.equal(stopped.ok, false);
    });
    assert.equal(tenants.currentTenantId(), null);
    assert.equal(quota.protectedWorkflowFor(1), undefined);
  }
  await tenants.withTenantContext({ tenantId: 1, source: "explicit" }, async () => {
    const row = { ...jobs()[0], id: 99999, costExempt: true, workflow: "storefront-build-insights" };
    const ordinary = await host.withStorefrontScheduledQuota(row, JSON.parse(row.content), () =>
      checkAutonomousBudget({ tenantId: 1, capUsd: 30, label: "storefront-build-insights" }, {
        getSpendToday: async () => 99, log() {},
      }));
    assert.equal(ordinary.ok, false);
  });
});
test("changed prompt, cron, persona, target, status or tenant cannot acquire the exception", () => {
  const host = fixtureHost(), row = jobs()[0], p = JSON.parse(row.content);
  for (const altered of [{ prompt: p.prompt + " do other work" }, { cron: "* * * * *" },
    { expandViaPersona: 3 }, { target: { channel: "web", recipient: "elsewhere" } }, { status: "paused" }]) {
    assert.throws(() => host.withStorefrontScheduledQuota(row, { ...p, ...altered }, () =>
      assert.fail("Must not execute")), /binding changed/);
  }
  assert.throws(() => host.withStorefrontScheduledQuota({ ...row, tenant_id: 2 }, p, () => null), /binding changed/);
  tenants.withTenantContext({ tenantId: 2, source: "explicit" }, () => {
    assert.throws(() => host.withStorefrontScheduledQuota(row, p, () => null), /another tenant/);
  });
});
async function runActualRunner(options: { claim?: boolean; failGeneration?: boolean; generation?: unknown; rows?: ReturnType<typeof jobs> } = {}) {
  const host = fixtureHost(), rows = options.rows ?? jobs();
  let claims = 0, generations = 0, deliveries = 0;
  const filed: string[] = [];
  const report = `---\nschema_version: "storefront-build-insights/1.0"\n---\n${"Fixture idea. ".repeat(60)}`;
  const dialect = new PgDialect();
  const db = { execute: async (query: any) => {
    const q = dialect.sqlToQuery(query).sql;
    if (q.includes("SELECT id, title, content")) return { rows };
    if (q.includes("SELECT id FROM conversations")) {
      assert.match(q, /persona_id = \$/);
      return { rows: [{ id: 501 }] };
    }
    if (q.includes("UPDATE agent_knowledge")) {
      if (q.includes("updated_at = NOW()")) { claims++; return { rows: options.claim === false ? [] : [{ id: 1 }] }; }
      return { rows: [{ id: 1 }] };
    }
    throw new Error(`Unexpected fixture query ${q}`);
  } };
  const runner = load(fs.readFileSync("server/recurring-messages.ts", "utf8"), id => {
    if (id === "./db") return { db };
    if (id === "drizzle-orm") return { sql };
    if (id === "./messaging-gateway") return { deliverMessage: async () => {
      deliveries++; return { success: true, messageId: "fixture-receipt" };
    } };
    if (id === "./lib/silent-catch") return { logSilentCatch() {} };
    if (id === "./storage-helpers/pii-redaction-guard" || id === "./memory/tombstones") return {};
    if (id === "./lib/recurring-next-run") return { computeNextRecurringRun };
    if (id === "./lib/recurring-claim") return { runClaimedRecurringOccurrence };
    if (id === "./lib/owner-comms-batch") return { isOwnerCommsSchedule: () => false };
    if (id === "./agentic/autonomous-budget") return { ownerTenantId: () => 1 };
    if (id === "./lib/storefront-scheduled-quota") return host;
    if (id === "./chat-engine") return { processMessage: async () => {
      generations++;
      assert.ok(claims > 0, "Claim must precede generation");
      assert.equal(quota.protectedWorkflowFor(1), "storefront-build-insights");
      if (options.failGeneration) throw new Error("Fixture stop");
      if ("generation" in options) return options.generation;
      return { response: report };
    } };
    if (id === "./lib/storefront-slot-watchdog") return { getChicagoClock: () => ({ date: "2026-12-24" }) };
    if (id === "./lib/storefront-drive-scope") return {
      resolveStorefrontDayFolder: async () => ({ ok: true, dayFolderId: "day" }),
      buildScopedStorefrontPromptContext: () => "",
    };
    if (id === "./lib/storefront-host-filing") return { ...hostFiling, driveFilingDeps: () => ({
      list: async () => [], read: async () => "",
      file: async (_folder: string, name: string) => { filed.push(name); return { fileId: name, url: name }; },
    }) };
    throw new Error(`Unexpected runner dependency ${id}`);
  });
  return { result: await runner.runDueScheduledMessages(), claims, generations, deliveries, filed };
}
test("actual recurring runner scopes both persona generations only after successful claims", async () => {
  const result = await runActualRunner();
  assert.equal(result.result.fired, 2);
  assert.equal(result.generations, 2);
  assert.equal(result.deliveries, 2);
  const lost = await runActualRunner({ claim: false });
  assert.equal(lost.generations, 0);
  assert.equal(lost.deliveries, 0);
});
test("actual runner rejects changed bindings before claiming and never sends instructions after generation failure", async () => {
  const rows = jobs();
  const p = JSON.parse(rows[0].content); p.prompt += " injected";
  rows[0].content = JSON.stringify(p);
  const changed = await runActualRunner({ rows: rows.slice(0, 1) });
  assert.equal(changed.claims, 0);
  assert.equal(changed.result.errors, 1);
  const failed = await runActualRunner({ failGeneration: true });
  assert.equal(failed.result.errors, 2);
  assert.equal(failed.generations, 2);
  assert.equal(failed.deliveries, 0);
  assert.equal(failed.filed.length, 2);
  assert.ok(failed.filed.every(name => name.includes("__fallback-v001.md")));
});
test("protected empty, malformed or echoed generations cannot be reported as successful delivery", async () => {
  for (const generation of [undefined, {}, { response: "" }, { response: "   " },
    { response: 42 }, { message: "not the chat response contract" }, { response: prompts[0] }]) {
    const result = await runActualRunner({ generation, rows: jobs().slice(0, 1) });
    assert.equal(result.generations, 1);
    assert.equal(result.result.errors, 1);
    assert.equal(result.deliveries, 0);
  }
});
