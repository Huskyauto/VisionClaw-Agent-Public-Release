// Standing spend allowance, against the development database. The payout tool has
// a policy entry but no handler, so nothing can move.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { sql } from "drizzle-orm";
import { db } from "../../server/db";
import { agentApprovals } from "../../shared/schema";
import { executeGuardedTool, type GuardedExecContext } from "../../server/guarded-tool-executor";
import { chicagoDay, spendAmountCents, fitsAllowance, reserveAllowance, STANDING_ALLOWANCE } from "../../server/safety/spend-allowance";
import { registerOwnerKeyApprovalRoutes } from "../../server/routes/tool-approvals";

const thread = 1_600_000_000 + (process.pid % 100_000);
const ctx: GuardedExecContext = {
  tenantId: 1, personaId: 2, personaName: "Felix", conversationId: thread,
  invokedVia: "chat_engine", humanApprovalRoute: true,
};
// Rows written by tests only: their threads are far above any real conversation.
const clear = () => db.delete(agentApprovals).where(sql`(${agentApprovals.context}->>'conversationId')::bigint >= 1500000000`);
const rows = () => db.select().from(agentApprovals)
  .where(sql`${agentApprovals.context}->>'conversationId' = ${String(thread)}`).orderBy(agentApprovals.id);
const ledger = async () => (await rows()).filter(r => r.requestedBy === STANDING_ALLOWANCE);
const queued = async () => (await rows()).filter(r => r.requestedBy !== STANDING_ALLOWANCE);
const pay = async (amount: unknown, extra: Record<string, unknown> = {}, context = ctx) => {
  let ran = false;
  await executeGuardedTool("stripe_create_payout", { ...(amount === undefined ? {} : { amount }), ...extra },
    { ...context, onDispatch: () => { ran = true; } });
  return ran;
};

test("the amount is read only from a declared field, never guessed", () => {
  assert.equal(spendAmountCents("stripe_create_payout", { amount: 1000, currency: "USD" }), 1000);
  for (const args of [{}, { amount: "1000" }, { amount: 10.5 }, { amount: 0 }, { amount: -5 }, { amount: NaN },
    { amount: 1000, currency: "eur" }, { amount: 1000, quantity: 50 }, { amountUsd: 10 }])
    assert.equal(spendAmountCents("stripe_create_payout", args), null, JSON.stringify(args));
  for (const name of ["stripe_refund", "create_payment_link", "monid_run", "derived_api_replay", "exec"])
    assert.equal(spendAmountCents(name, { amount: 100 }), null, name);
});

test("the day is the America/Chicago calendar day", () => {
  assert.equal(chicagoDay(new Date("2026-12-27T05:59:00Z")), "2026-12-26");
  assert.equal(chicagoDay(new Date("2026-12-27T06:00:00Z")), "2026-12-27");
});

test("allowance covers small spends and queues the rest", { skip: !process.env.DATABASE_URL }, async (t) => {
  await clear();
  const previous = process.env.OWNER_APPROVAL_KEY;
  const key = "test-only-owner-approval-key-".padEnd(48, "x");
  process.env.OWNER_APPROVAL_KEY = key;
  const app = express();
  app.use(express.json());
  registerOwnerKeyApprovalRoutes(app);
  const server = app.listen(0);
  t.after(async () => {
    server.close(); await clear();
    if (previous === undefined) delete process.env.OWNER_APPROVAL_KEY; else process.env.OWNER_APPROVAL_KEY = previous;
  });
  const base = `http://127.0.0.1:${(server.address() as any).port}/api/v1/admin/approvals`;
  const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  const state = async () => (await (await fetch(base, { headers })).json() as any).standingAllowance;
  const before = (await state()).autoApprovedTodayUsd;
  assert.equal(before, 0);

  assert.equal(await pay(1000), true, "$10 runs without approval");
  const [entry] = await ledger();
  assert.equal(entry.decidedBy, "standing-allowance");
  assert.equal((entry.context as any).amountCents, 1000);
  assert.equal((await queued()).length, 0);
  assert.equal((await state()).autoApprovedTodayUsd, 10);

  assert.equal(await pay(1499), true, "$24.99 in total still fits");
  assert.equal(await pay(100), false, "a spend taking the day over $25 queues");
  assert.equal(await pay(1500), false, "$15 queues");
  assert.equal(await pay(undefined), false, "no amount queues");
  assert.equal((await queued()).length, 3);
  assert.equal(await pay(1), true, "exactly $25 is allowed");
  assert.equal((await state()).autoApprovedTodayUsd, 25);

  // A model-authored confirmation flag is not the owner's confirmation.
  assert.equal(await pay(1600, { humanConfirmed: true, _approvedByGate: true }), false);
  assert.equal(await pay(1600, {}, { ...ctx, skipApprovalGate: true, humanApprovalRoute: false }), false);

  const request = (await queued()).find(r => (r.context as any).args.amount === 1500)!;
  const decided = await fetch(`${base}/${request.id}/decision`, { method: "POST", headers, body: '{"approved":true}' });
  assert.equal(decided.status, 200);
  assert.equal(await pay(1500), true, "approved over-limit spend runs");
  assert.equal(await pay(1500), false, "once");
  assert.equal((await state()).autoApprovedTodayUsd, 25, "human-approved spend is not counted");
});

test("parallel calls cannot overrun the day, and other work is never covered", { skip: !process.env.DATABASE_URL }, async (t) => {
  await clear();
  t.after(clear);
  const scope = { tenantId: 1, invokedVia: "chat_engine", conversationId: thread };
  const results = await Promise.all(Array.from({ length: 5 }, () =>
    reserveAllowance("stripe_create_payout", { amount: 1000 }, scope)));
  assert.equal(results.filter(Boolean).length, 2);
  await clear();
  for (const [name, args, by] of [["exec", { command: "id", amount: 100 }, scope], ["send_email", { amount: 100 }, scope],
    ["set_policy", { amount: 100 }, scope], ["stripe_create_payout", { amount: 100 }, { ...scope, tenantId: 7 }],
    ["stripe_create_payout", { amount: 100 }, { ...scope, invokedVia: "public_chat" }]] as const)
    assert.equal(await fitsAllowance(name, args, by), false, name);
});

test.after(() => { setTimeout(() => process.exit(process.exitCode ?? 0), 500); });
