import test from "node:test";
import assert from "node:assert/strict";
import { getAllToolDefinitions } from "../../server/tools";
import { routeTools, MAX_ROUTED_TOOLS_PER_TURN } from "../../server/tool-router";

test("exact package request survives Felix's capped menu and is hidden from other tenants/personas", async () => {
  const tools = await getAllToolDefinitions();
  const messages = [{ role: "user", content: "Use inspect_playbook_package with the exact grant I provided to inspect this approved playbook package." }];
  const result = await routeTools(tools, messages, { tenantId: 1, personaId: 2, maxTools: MAX_ROUTED_TOOLS_PER_TURN });
  assert.ok(result.tools.some(t => t.function.name === "inspect_playbook_package"));
  for (const scope of [{ tenantId: 2, personaId: 2 }, { tenantId: 1, personaId: 3 }, { tenantId: 1, personaId: 1 }]) {
    const denied = await routeTools(tools, messages, { ...scope, maxTools: MAX_ROUTED_TOOLS_PER_TURN });
    assert.ok(!denied.tools.some(t => t.function.name === "inspect_playbook_package"));
  }
});
