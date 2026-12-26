import test from "node:test";
import assert from "node:assert/strict";
import { enforceToolPolicy } from "../../server/safety/destructive-tool-policy";
import { ADMIN_TENANT_ID } from "../../server/auth";

const as = (tool: string, invokedVia: string, tenantId = ADMIN_TENANT_ID) =>
  enforceToolPolicy(tool, {}, { tenantId, personaName: "Neptune", invokedVia } as any);

test("any persona may use restricted tools in the owner's own chat", async () => {
  for (const tool of ["jury_triage", "query_trace", "spark_send_message"]) {
    assert.equal((await as(tool, "main_chat")).action, "allow", tool);
  }
});

test("delegated work, other tenants and spend approval stay restricted", async () => {
  assert.equal((await as("query_trace", "delegate_task")).action, "block");
  assert.equal((await as("query_trace", "main_chat", ADMIN_TENANT_ID + 1)).action, "block");
  // Spend-only ruling (2026-12-26): only money-moving calls still need approval.
  assert.equal((await as("delete_persona", "main_chat")).action, "allow");
  assert.equal((await as("create_payment_link", "main_chat")).action, "block");
});
