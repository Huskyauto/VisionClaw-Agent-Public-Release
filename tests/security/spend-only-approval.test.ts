import test from "node:test";
import assert from "node:assert/strict";
import { humanApprovalRequired, isFullShell, isSpendAction } from "../../server/safety/spend-tools";
import { classifyToolRisk } from "../../server/tool-mutation";

const api = { tenantId: 1, invokedVia: "chat_engine" };

test("money-moving calls are spend actions", () => {
  for (const name of ["stripe_create_payout", "stripe_create_transfer", "stripe_refund", "coinbase_create_charge",
    "create_payment_link", "monid_run", "reveal_secret", "derived_api_replay", "buy_domain"])
    assert.equal(isSpendAction(name), true, name);
  assert.equal(isSpendAction("exec", { command: "curl https://api.stripe.com/v1/payouts" }), true);
  assert.equal(isSpendAction("exec", { command: "cat /proc/1/environ" }), true);
  assert.equal(isSpendAction("stealth_browse_camofox", { action: "click" }), true);
  for (const name of ["delegate_task", "exec", "charge_task_force", "web_search", "send_email"])
    assert.equal(isSpendAction(name, { command: "ls docs" }), false, name);
});

test("only spend, email and approval-rule changes still need a human for the owner", () => {
  for (const name of ["delegate_task", "create_tool", "delete_persona"])
    assert.equal(humanApprovalRequired(name, {}, api, true), false, name);
  assert.equal(humanApprovalRequired("exec", { command: "ls docs" }, api, true), false);
  assert.equal(classifyToolRisk("delegate_task", {}, api).requiresConfirmation, false);
  assert.equal(classifyToolRisk("stripe_refund", {}, api).requiresConfirmation, true);
  for (const [name, args] of [["send_email", {}], ["set_policy", {}], ["google_workspace", { service: "gmail", action: "send" }]] as const)
    assert.equal(humanApprovalRequired(name, args, api, true), true, name);
});

test("outside callers, other tenants and unknown scope keep the earlier rules", () => {
  for (const scope of [undefined, { tenantId: 1 }, { tenantId: 7, invokedVia: "chat_engine" },
    { tenantId: 1, invokedVia: "public_chat" }, { tenantId: 1, invokedVia: "mcp-server" }, { tenantId: 1, invokedVia: "glasses_gateway" }])
    assert.equal(humanApprovalRequired("exec", { command: "ls" }, scope, true), true, JSON.stringify(scope));
  assert.equal(classifyToolRisk("delegate_task").requiresConfirmation, true);
});

test("only fixed read-only commands count as something other than a full shell", () => {
  for (const command of ["ls docs", "cat package.json", "head -n 5 server/exec-tool.ts", "grep -n export server/exec-tool.ts",
    "df -h", "uptime", "date", "node --version"])
    assert.equal(isFullShell("exec", { command }), false, command);
  for (const command of ["rm -rf tmp", "ls docs | wc -l", "echo hi > x", "node -e 1", "node --version && id", "curl example.com",
    "cat .env", "cat /proc/1/environ", "npm install", "git push", "find . -delete", "", undefined])
    assert.equal(isFullShell("exec", { command }), true, String(command));
  assert.equal(isFullShell("exec_command", { command: "id" }), true);
  assert.equal(isFullShell("run_command", { action: "RUN", command: "ls" }), true);
  assert.equal(isFullShell("run_command", { action: "get_output" }), false);
  assert.equal(isFullShell("slash_command", { action: "run", name: "check" }), true);
  assert.equal(isFullShell("slash_command", { action: "list" }), false);
  assert.equal(isFullShell("delegate_task", { gate_command: "true" }), true);
  assert.equal(isFullShell("delegate_task", { prompt: "write" }), false);
  for (const [name, args] of [["run_command", { action: "run", command: "id" }], ["delegate_task", { gate_command: "id" }],
    ["slash_command", { action: "run" }], ["exec", { command: "id" }]] as const)
    assert.equal(classifyToolRisk(name, args, { tenantId: 1, invokedVia: "main_chat" }).requiresConfirmation, true, name);
});
