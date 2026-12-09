import { test } from "node:test";
import assert from "node:assert/strict";
import { withTenantContext, runWithTenant } from "../../server/lib/tenant-context";
import { withProtectedWorkflowQuota, PROTECTED_ATTEMPT_PATTERN } from "../../server/lib/protected-workflow-quota";
import { runSharedCompletionBudget } from "../../server/lib/shared-completion-budget";
import { emptyWorkspace, meetingPilot } from "../../shared/playbooks";
import { applyAction, parseAction } from "../../server/playbooks/actions";
import { createRunner } from "../../server/playbooks/runner";
import { createModelResolver } from "../../server/playbooks/models";
import type { Repository } from "../../server/playbooks/store";
import { ownerBudgetSubject } from "../../server/playbooks/owner-budget";
import { verifyOwnerBudgetReceipt } from "../../server/lib/owner-budget-receipt";
import {
  reserveAggregateAiSpend,
  settleAggregateAiSpend,
  type AggregateAiBudgetStore,
  type AggregateAiBudgetTransaction,
  type AggregateAiReservation,
} from "../../server/agentic/aggregate-ai-spend-budget";

class MemoryStore implements AggregateAiBudgetStore {
  paused = false;
  private rows: AggregateAiReservation[] = [];
  private tail: Promise<void> = Promise.resolve();
  private nextId = 1;

  async transaction<T>(work: (tx: AggregateAiBudgetTransaction) => Promise<T>): Promise<T> {
    let release!: () => void;
    const previous = this.tail;
    this.tail = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      return await work({
        paidPaused: async () => this.paused,
        sumForUtcDay: async (day) => this.rows
          .filter((row) => row.utcDay === day && !(row.tenantId === 1 && new RegExp(PROTECTED_ATTEMPT_PATTERN).test(row.attemptKey)))
          .reduce((sum, row) => sum + (row.state === "reserved" ? row.reservedCents : row.actualCents!), 0),
        findAttempt: async (tenantId, attemptKey, candidates = [attemptKey]) =>
          this.rows.find((row) => row.tenantId === tenantId && candidates.includes(row.attemptKey)),
        insertReservation: async (row) => {
          const inserted = { ...row, id: this.nextId++ };
          this.rows.push(inserted);
          return inserted;
        },
        findReservation: async (tenantId, id, attemptKey, candidates = [attemptKey]) =>
          this.rows.find((row) => row.tenantId === tenantId && row.id === id && candidates.includes(row.attemptKey)),
        settleReservation: async (tenantId, id, attemptKey, actualCents) => {
          const row = this.rows.find((candidate) => candidate.tenantId === tenantId
            && candidate.id === id && candidate.attemptKey === attemptKey && candidate.state === "reserved");
          if (!row) return false;
          row.state = "settled";
          row.actualCents = actualCents;
          return true;
        },
      });
    } finally {
      release();
    }
  }
}

test("an actual owner action survives the durable playbook queue and reserves beyond a full ordinary day", async () => {
  // This test process is isolated. Never read or use an inherited signing key.
  process.env.SESSION_SECRET = "offline-owner-budget-fixture-signing-key";
  const store = new MemoryStore();
  for (const attemptKey of ["queue-day-one", "queue-day-two"])
    await reserveAggregateAiSpend({ tenantId: 1, attemptKey, maximumCostCents: 1500 }, { store });
  let state = emptyWorkspace(), calls = 0;
  const repo: Repository = {
    async update(_tenant, fn) {
      const next = structuredClone(state), result = fn(next);
      state = next; return structuredClone(result);
    },
    async artifact() { throw new Error("Not used"); },
  };
  let queued!: Promise<void>;
  runWithTenant(1, "api-key", () => { queued = repo.update(1, s => {
    applyAction(1, s, parseAction({ action: "create", data: { document: {
      ...meetingPilot.document, steps: [{ id: "draft", operation: "draft_text",
        instruction: "Return fixture", input: "input", dependsOn: [], output: "text", requiredKeys: [] }],
      checks: [{ kind: "contains", value: "fixture" }],
    } } }));
    applyAction(1, s, parseAction({ action: "enable", data: { enabled: true } }));
    const b = s.books[0];
    applyAction(1, s, parseAction({ action: "run", bookId: b.id,
      expectedRevisionId: b.currentRevisionId, expectedSuiteId: b.currentSuiteId,
      data: { mode: "manual", input: "Synthetic owner-requested review." } }));
  }); });
  await queued;
  const granted = state.books[0], authorizedRun = granted.runs[0];
  assert.ok(verifyOwnerBudgetReceipt(authorizedRun.ownerBudgetAuthorization, ownerBudgetSubject(granted, authorizedRun)));
  for (const change of [
    (b: typeof granted) => { b.runs[0].id += "-copied"; },
    (b: typeof granted) => { b.runs[0].parentId += "-other-parent"; },
    (b: typeof granted) => { b.runs[0].input = "Changed input"; },
    (b: typeof granted) => { b.revisions[0].document.steps[0].instruction = "Changed source"; },
  ]) {
    const changed = structuredClone(granted); change(changed);
    assert.equal(verifyOwnerBudgetReceipt(authorizedRun.ownerBudgetAuthorization,
      ownerBudgetSubject(changed, changed.runs[0])), false);
  }
  const resolver = createModelResolver(async () => ({
    getClient: async (_model, _tenant, options) => {
      if (options.providerLane !== "replit") throw new Error("Included fixture unavailable");
      return { actualModelId: "fixture", client: { chat: { completions: { create: async () => {
        calls++;
        return { model: "fixture", choices: [{ message: { content: "fixture" } }],
          usage: { prompt_tokens: 1, completion_tokens: 1 } };
      } } } } };
    },
    maximumCost: () => .01,
    budget: {
      reserveAggregateAiSpend: a => reserveAggregateAiSpend(a, { store }),
      settleAggregateAiSpend: a => settleAggregateAiSpend(a, { store }),
      retainAggregateAiObservedOverrun: async () => { throw new Error("No fixture overrun"); },
    },
  }));
  // A startup worker has no browser/API AsyncLocalStorage. It must verify the
  // exact durable handoff, not rely on running this test inside authentication.
  await createRunner(repo, resolver)(1);
  assert.ok(calls > 0, "Owner-started queued work was stopped by ordinary daily admission");
  assert.equal(state.books[0].runs[0].status, "passed");
  await assert.rejects(reserveAggregateAiSpend({ tenantId: 2, attemptKey: "queue-ordinary-full", maximumCostCents: 1 }, { store }), /budget exhausted/);
  delete process.env.SESSION_SECRET;
});

test("authenticated owner work can reserve above a full ordinary day without releasing holds or allowing duplicate spend", async () => {
  const store = new MemoryStore();
  for (const attemptKey of ["ordinary-hold-one", "ordinary-hold-two"]) {
    await reserveAggregateAiSpend({ tenantId: 1, attemptKey, maximumCostCents: 1500 }, { store });
  }
  const attemptKey = "owner-started-review";
  let work!: Promise<AggregateAiReservation>;
  runWithTenant(1, "api-key", () => { work = (async () => {
    const result = await reserveAggregateAiSpend({ tenantId: 1, attemptKey, maximumCostCents: 50 }, { store });
    assert.match(result.attemptKey, /^protected-quota:owner-directed:[a-f0-9]{64}$/);
    await assert.rejects(reserveAggregateAiSpend({ tenantId: 1, attemptKey, maximumCostCents: 50 }, { store }), /already used/);
    store.paused = true;
    await assert.rejects(reserveAggregateAiSpend({ tenantId: 1, attemptKey: "stopped-owner", maximumCostCents: 1 }, { store }), /admission unavailable/);
    store.paused = false;
    await assert.rejects(reserveAggregateAiSpend({ tenantId: 1, attemptKey: "unbounded-owner", maximumCostCents: 3001 }, { store }));
    return result;
  })(); });
  const held = await work;
  await assert.rejects(reserveAggregateAiSpend({ tenantId: 1, attemptKey: "ordinary-still-full", maximumCostCents: 1 }, { store }), /budget exhausted/);
  await assert.rejects(settleAggregateAiSpend({ tenantId: 2, reservationId: held.id, attemptKey, actualCostCents: 1 }, { store }), /not found/);
  const settled = await settleAggregateAiSpend({ tenantId: 1, reservationId: held.id, attemptKey, actualCostCents: 20 }, { store });
  assert.equal(settled.actualCents, 20);
  assert.equal(settled.state, "settled");
  await assert.rejects(reserveAggregateAiSpend({ tenantId: 1, attemptKey: "ordinary-remains-full", maximumCostCents: 1 }, { store }), /budget exhausted/);
});

test("protected owner workflows reserve and settle separately when the ordinary day is full", async () => {
  const store = new MemoryStore();
  await reserveAggregateAiSpend({ tenantId: 2, attemptKey: "ordinary-full", maximumCostCents: 3000 }, { store });
  for (const workload of ["bwb-weekly", "daily-ai-insights", "storefront-build-insights"] as const) {
    const held = await withTenantContext({ tenantId: 1, source: "explicit" }, () =>
      withProtectedWorkflowQuota(workload, () =>
        reserveAggregateAiSpend({ tenantId: 1, attemptKey: workload, maximumCostCents: 50 }, { store })));
    assert.match(held.attemptKey, new RegExp(PROTECTED_ATTEMPT_PATTERN));
    // Actual adapters may retain the original key; settlement survives scope exit.
    const settled = await settleAggregateAiSpend({ tenantId: 1, reservationId: held.id,
      attemptKey: workload, actualCostCents: 20 }, { store });
    assert.equal(settled.actualCents, 20);
    await assert.rejects(reserveAggregateAiSpend({ tenantId: 1, attemptKey: workload, maximumCostCents: 1 }, { store }), /already used/);
  }
  await assert.rejects(reserveAggregateAiSpend({ tenantId: 1, attemptKey: "still-ordinary", maximumCostCents: 1 }, { store }), /budget exhausted/);
});

test("protected holds, pause, request bounds and tenant-bound settlement remain enforced", async () => {
  const store = new MemoryStore();
  await reserveAggregateAiSpend({ tenantId: 1, attemptKey: "ordinary", maximumCostCents: 2980 }, { store });
  const held = await withTenantContext({ tenantId: 1, source: "explicit" }, () =>
    withProtectedWorkflowQuota("bwb-weekly", async () => {
      store.paused = true;
      await assert.rejects(reserveAggregateAiSpend({ tenantId: 1, attemptKey: "paused-exempt", maximumCostCents: 50 }, { store }), /admission unavailable/);
      store.paused = false;
      await assert.rejects(reserveAggregateAiSpend({ tenantId: 1, attemptKey: "too-large-exempt", maximumCostCents: 3001 }, { store }));
      return reserveAggregateAiSpend({ tenantId: 1, attemptKey: "uncertain-exempt", maximumCostCents: 50 }, { store });
    }));
  await reserveAggregateAiSpend({ tenantId: 2, attemptKey: "remaining-20", maximumCostCents: 20 }, { store });
  await assert.rejects(reserveAggregateAiSpend({ tenantId: 1, attemptKey: held.attemptKey, maximumCostCents: 1 }, { store }), /namespace/);
  await assert.rejects(settleAggregateAiSpend({ tenantId: 2, reservationId: held.id, attemptKey: held.attemptKey, actualCostCents: 0 }, { store }), /not found/);
  await assert.rejects(settleAggregateAiSpend({ tenantId: 1, reservationId: held.id, attemptKey: "uncertain-exempt", actualCostCents: 51 }, { store }));
  assert.equal(held.state, "reserved");
});

test("the real shared wrapper keeps nonzero protected reservations and settles a stream outside its original scope", async () => {
  const store = new MemoryStore();
  await reserveAggregateAiSpend({ tenantId: 1, attemptKey: "full-day", maximumCostCents: 3000 }, { store });
  let held: AggregateAiReservation | undefined, settled: AggregateAiReservation | undefined;
  const stream = await withTenantContext({ tenantId: 1, source: "explicit" }, () =>
    withProtectedWorkflowQuota("daily-ai-insights", () => runSharedCompletionBudget({
      tenantId: 1, model: "gpt-5.4", provider: "llm.openai", operation: "chat",
      params: { model: "gpt-5.4", messages: [{ role: "user", content: "fixture" }], max_completion_tokens: 100, stream: true },
      invoke: async () => (async function* () {
        yield { usage: { prompt_tokens: 3, completion_tokens: 2 }, choices: [] };
      })(),
    }, {
      estimate: async (_model, input, output) => (input + output) / 1000,
      reserve: async args => held = await reserveAggregateAiSpend(args, { store }),
      settle: async args => { settled = await settleAggregateAiSpend(args, { store }); },
    })));
  for await (const _event of stream) { /* consume after host scope has exited */ }
  assert.ok(held && held.reservedCents > 0);
  assert.ok(settled && settled.actualCents! > 0);
  assert.match(settled!.attemptKey, new RegExp(PROTECTED_ATTEMPT_PATTERN));
});

test("the independent owner pause blocks aggregate admission and resume restores it", async () => {
  const store = new MemoryStore();
  store.paused = true;
  await assert.rejects(reserveAggregateAiSpend({ tenantId: 1, attemptKey: "paused", maximumCostCents: 5 }, { store }),
    /admission unavailable/);
  store.paused = false;
  const admitted = await reserveAggregateAiSpend({ tenantId: 1, attemptKey: "resumed", maximumCostCents: 5 }, { store });
  assert.equal(admitted.reservedCents, 5);
});

test("concurrent tenants cannot reserve more than the global UTC-day ceiling", async () => {
  const store = new MemoryStore();
  const now = () => new Date("2026-09-30T23:59:59.900Z");
  const results = await Promise.allSettled([
    reserveAggregateAiSpend({ tenantId: 1, attemptKey: "attempt-a", maximumCostCents: 2_000 }, { store, now }),
    reserveAggregateAiSpend({ tenantId: 2, attemptKey: "attempt-b", maximumCostCents: 2_000 }, { store, now }),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
});

test("settlement after UTC midnight preserves the admission day and the next day has a fresh limit", async () => {
  const store = new MemoryStore();
  const reservation = await reserveAggregateAiSpend(
    { tenantId: 7, attemptKey: "midnight-attempt", maximumCostCents: 1_500 },
    { store, now: () => new Date("2026-09-30T23:59:59.900Z") },
  );
  const settled = await settleAggregateAiSpend({
    tenantId: 7,
    reservationId: reservation.id,
    attemptKey: "midnight-attempt",
    actualCostCents: 1_200,
  }, { store, now: () => new Date("2026-10-01T00:00:00.100Z") });
  assert.equal(settled.utcDay, "2026-09-30");
  assert.equal(settled.actualCents, 1_200);
  const nextDay = await reserveAggregateAiSpend(
    { tenantId: 8, attemptKey: "new-utc-day", maximumCostCents: 1_500 },
    { store, now: () => new Date("2026-10-01T00:00:00.100Z") },
  );
  assert.equal(nextDay.utcDay, "2026-10-01");
});

test("an admission waiting for the global lock uses the UTC day after the wait", async () => {
  const store = new MemoryStore();
  let unlock!: () => void;
  let markHeld!: () => void;
  const isHeld = new Promise<void>((resolve) => { markHeld = resolve; });
  const held = store.transaction(async () => {
    markHeld();
    await new Promise<void>((resolve) => { unlock = resolve; });
  });
  await isHeld;
  let currentTime = new Date("2026-09-30T23:59:59.900Z");
  const pending = reserveAggregateAiSpend(
    { tenantId: 7, attemptKey: "waited-across-midnight", maximumCostCents: 100 },
    { store, now: () => currentTime },
  );
  currentTime = new Date("2026-10-01T00:00:00.100Z");
  unlock();
  await held;
  const admitted = await pending;
  assert.equal(admitted.utcDay, "2026-10-01");
});

test("tenant-bound keys prevent cross-tenant settlement and uncertain reservations remain held", async () => {
  const store = new MemoryStore();
  const day = () => new Date("2026-10-01T12:00:00Z");
  const first = await reserveAggregateAiSpend(
    { tenantId: 1, attemptKey: "shared-visible-key", maximumCostCents: 1_500 },
    { store, now: day },
  );
  await assert.rejects(
    settleAggregateAiSpend({
      tenantId: 2,
      reservationId: first.id,
      attemptKey: "shared-visible-key",
      actualCostCents: 0,
    }, { store, now: day }),
    /not found for this tenant/,
  );
  const second = await reserveAggregateAiSpend(
    { tenantId: 2, attemptKey: "shared-visible-key", maximumCostCents: 1_500 },
    { store, now: day },
  );
  assert.equal(second.tenantId, 2);
  await assert.rejects(
    reserveAggregateAiSpend(
      { tenantId: 1, attemptKey: "shared-visible-key", maximumCostCents: 100 },
      { store, now: day },
    ),
    /already used/,
  );
  await assert.rejects(
    reserveAggregateAiSpend(
      { tenantId: 3, attemptKey: "would-overreserve", maximumCostCents: 1 },
      { store, now: day },
    ),
    /budget exhausted/,
  );
});

test("$30 is admitted exactly, but another cent or an oversized request is refused", async () => {
  const store = new MemoryStore();
  const deps = { store, now: () => new Date("2026-10-01T12:00:00Z") };
  await assert.rejects(reserveAggregateAiSpend(
    { tenantId: 1, attemptKey: "oversized", maximumCostCents: 3_001 }, deps,
  ), /\$30 UTC-day ceiling/);
  const held = await reserveAggregateAiSpend(
    { tenantId: 1, attemptKey: "exact-limit", maximumCostCents: 3_000 }, deps,
  );
  assert.equal(held.reservedCents, 3_000);
  await assert.rejects(reserveAggregateAiSpend(
    { tenantId: 2, attemptKey: "one-more-cent", maximumCostCents: 1 }, deps,
  ), /\$30 UTC-day metered-AI budget exhausted/);
});

test("fractional-cent bounds and settlement above the reservation are refused", async () => {
  const store = new MemoryStore();
  const deps = { store, now: () => new Date("2026-10-01T12:00:00Z") };
  await assert.rejects(
    reserveAggregateAiSpend(
      { tenantId: 1, attemptKey: "fractional", maximumCostCents: 12.5 },
      deps,
    ),
    /positive integer number of cents/,
  );
  const reservation = await reserveAggregateAiSpend(
    { tenantId: 1, attemptKey: "bounded", maximumCostCents: 400 },
    deps,
  );
  await assert.rejects(
    settleAggregateAiSpend({
      tenantId: 1,
      reservationId: reservation.id,
      attemptKey: "bounded",
      actualCostCents: 401,
    }, deps),
    /exceeds the reserved maximum/,
  );
  const settled = await settleAggregateAiSpend({
    tenantId: 1,
    reservationId: reservation.id,
    attemptKey: "bounded",
    actualCostCents: 350,
  }, deps);
  assert.equal(settled.actualCents, 350);
  await assert.rejects(
    settleAggregateAiSpend({
      tenantId: 1,
      reservationId: reservation.id,
      attemptKey: "bounded",
      actualCostCents: 350,
    }, deps),
    /duplicate settlement is forbidden/,
  );
});