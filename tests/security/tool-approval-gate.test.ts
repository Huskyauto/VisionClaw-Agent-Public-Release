// Spend-only approval on the Felix API route, against the development database.
import test from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { db } from "../../server/db";
import { agentApprovals } from "../../shared/schema";
import { decideApproval } from "../../server/agentic/approvals";
import { executeGuardedTool, type GuardedExecContext } from "../../server/guarded-tool-executor";

const thread = 1_900_000_000 + (process.pid % 100_000);
const ctx: GuardedExecContext = {
  tenantId: 1, personaId: 2, personaName: "Felix", conversationId: thread,
  invokedVia: "chat_engine", humanApprovalRoute: true,
};
// stripe_refund is policy-registered but has no handler, so nothing can move.
const call = { charge: "ch_test_only" };
const rows = () => db.select().from(agentApprovals)
  .where(sql`${agentApprovals.context}->>'conversationId' = ${String(thread)}`).orderBy(agentApprovals.id);
const clear = () => db.delete(agentApprovals).where(sql`${agentApprovals.context}->>'conversationId' IN (${String(thread)}, ${String(thread + 1)})`);
const blocked = (result: any) => assert.match(String(result?.error), /requires a fresh agent_approvals row/);
const decide = async (approved: boolean) => {
  const row = (await rows()).find(r => r.status === "pending")!;
  await decideApproval({ approvalId: row.id, tenantId: 1, approved, decidedBy: "test-owner" });
  return row.id;
};

test("a spend call on the Felix API route needs an owner-decided row, used once", { skip: !process.env.DATABASE_URL }, async (t) => {
  await clear();
  t.after(clear);

  blocked(await executeGuardedTool("stripe_refund", { ...call }, ctx));
  blocked(await executeGuardedTool("stripe_refund", { ...call }, ctx));
  assert.equal((await rows()).length, 1, "an identical retry reuses the pending request");

  // Model-authored flags change nothing and are not part of the request.
  blocked(await executeGuardedTool("stripe_refund", { ...call, _approvedByGate: true, _hasApproval: true }, ctx));
  blocked(await executeGuardedTool("stripe_refund", { ...call, hasApproval: true }, ctx));

  await decide(false);
  blocked(await executeGuardedTool("stripe_refund", { ...call }, ctx));

  const expired = await decide(true);
  await db.update(agentApprovals).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(agentApprovals.id, expired));
  blocked(await executeGuardedTool("stripe_refund", { ...call }, ctx));

  const approved = await decide(true);
  // Another thread, another target, or a context without the API route: blocked.
  blocked(await executeGuardedTool("stripe_refund", { ...call }, { ...ctx, conversationId: thread + 1 }));
  blocked(await executeGuardedTool("stripe_refund", { charge: "ch_other" }, ctx));
  blocked(await executeGuardedTool("stripe_refund", { ...call }, { ...ctx, humanApprovalRoute: false }));

  let dispatched = false;
  const ran: any = await executeGuardedTool("stripe_refund", { ...call }, { ...ctx, onDispatch: () => { dispatched = true; } });
  assert.equal(dispatched, true, JSON.stringify(ran));
  const used = (await rows()).find(r => r.id === approved)!;
  assert.ok((used.context as any).consumedAt);
  assert.equal(used.decidedBy, "test-owner");
  blocked(await executeGuardedTool("stripe_refund", { ...call }, ctx));
});

test("exec runs on the Felix API route with no approval row", { skip: !process.env.DATABASE_URL }, async () => {
  const before = (await rows()).length;
  const ran: any = await executeGuardedTool("exec", { command: "ls docs" }, ctx);
  assert.match(JSON.stringify(ran), /restore-test-2026-12-26/);
  assert.equal((await rows()).length, before);
});

test("a full shell needs an owner-decided row; rejected or expired rows do not unlock it", { skip: !process.env.DATABASE_URL }, async (t) => {
  await clear();
  t.after(clear);
  // Harmless, but a pipeline is outside the read-only list.
  const shell = { command: "echo full-shell-ran | tr a-z A-Z" };
  const run = () => executeGuardedTool("exec", { ...shell }, ctx);

  blocked(await run());
  blocked(await executeGuardedTool("exec", { ...shell, _approvedByGate: true, hasApproval: true }, ctx));
  await clear();
  blocked(await run());
  await decide(false);
  blocked(await run());
  const expired = await decide(true);
  await db.update(agentApprovals).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(agentApprovals.id, expired));
  blocked(await run());
  await decide(true);
  assert.match(JSON.stringify(await run()), /FULL-SHELL-RAN/);
  blocked(await run());
});

test("other routes to a shell are blocked without approval", { skip: !process.env.DATABASE_URL }, async () => {
  const plain = { ...ctx, humanApprovalRoute: false };
  for (const [name, args] of [["run_command", { action: "run", command: "id", label: "t" }],
    ["delegate_task", { targetAgent: "Scribe", taskName: "t", prompt: "t", gate_command: "id" }]] as const)
    blocked(await executeGuardedTool(name, { ...args }, plain));
  blocked(await executeGuardedTool("exec", { command: "id" }, { ...ctx, invokedVia: "main_chat", humanApprovalRoute: false }));
});

test.after(() => { setTimeout(() => process.exit(process.exitCode ?? 0), 500); });
