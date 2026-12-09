import test from "node:test";
import assert from "node:assert/strict";
import { withTenantContext, runWithTenant, captureOwnerBudgetReceipt, withOwnerBudgetReceipt } from "../../server/lib/tenant-context";
import { signOwnerBudgetReceipt } from "../../server/lib/owner-budget-receipt";
import { withProtectedWorkflowQuota, protectedWorkflowFor, quotaLedgerOperation } from "../../server/lib/protected-workflow-quota";
import { checkAutonomousBudget, claimAutonomousBudget } from "../../server/agentic/autonomous-budget";

const owner = <T>(work: () => T) => withTenantContext({ tenantId: 1, source: "explicit" }, work);
test("a queue receipt is exact, expiring, non-transitive and cannot exempt another tenant or changed subject", () => {
  process.env.SESSION_SECRET = "offline-owner-budget-authorization-fixture";
  const subject = "a".repeat(64);
  let receipt: string | undefined;
  assert.equal(captureOwnerBudgetReceipt(subject), undefined);
  runWithTenant(1, "api-key", () => { receipt = captureOwnerBudgetReceipt(subject); });
  assert.ok(receipt);
  const check = (token: unknown, actualSubject = subject, tenantId = 1) =>
    withTenantContext({ tenantId, source: "background-job" }, () =>
      withOwnerBudgetReceipt(token, actualSubject, () => protectedWorkflowFor(tenantId)));
  assert.equal(check(receipt), "owner-directed");
  assert.equal(check(receipt, "b".repeat(64)), undefined);
  assert.equal(check(receipt, subject, 2), undefined);
  const mode = process.env.OWNER_DIRECTED_BUDGET_MODE;
  process.env.OWNER_DIRECTED_BUDGET_MODE = "capped";
  assert.equal(check(receipt), undefined);
  if (mode === undefined) delete process.env.OWNER_DIRECTED_BUDGET_MODE;
  else process.env.OWNER_DIRECTED_BUDGET_MODE = mode;
  for (const token of [true, {}, [], receipt + "0", receipt.replace(/.$/, "z"),
    signOwnerBudgetReceipt(subject, Date.now() - 8 * 24 * 60 * 60 * 1000)]) {
    assert.equal(check(token), undefined);
  }
  withTenantContext({ tenantId: 1, source: "background-job" }, () =>
    withOwnerBudgetReceipt(receipt, subject, () => {
      assert.equal(captureOwnerBudgetReceipt("b".repeat(64)), undefined, "A worker cannot authorize another run");
      withTenantContext({ tenantId: 2, source: "explicit" }, () =>
        withTenantContext({ tenantId: 1, source: "explicit" }, () =>
          assert.equal(protectedWorkflowFor(1), undefined)));
    }));
  process.env.SESSION_SECRET = "different-offline-owner-budget-fixture-key";
  assert.equal(check(receipt), undefined);
  delete process.env.SESSION_SECRET;
  assert.equal(check(receipt), undefined);
});
test("authenticated owner requests and same-tenant delegated work are outside the ordinary daily cap", async () => {
  for (const source of ["api-key", "session", "replit-oidc", "agentid-oidc"] as const) {
    let completed!: Promise<void>;
    runWithTenant(1, source, () => { completed = (async () => {
      await Promise.resolve();
      await withTenantContext({ tenantId: 1, source: "explicit" }, async () => {
        assert.equal(protectedWorkflowFor(1), "owner-directed");
        assert.equal(quotaLedgerOperation(1, "review"), "protected-quota/owner-directed|review");
        const result = await claimAutonomousBudget({ tenantId: 1, capUsd: 30 }, {
          getSpendToday: async () => 99, paidPaused: async () => false,
          claim: async () => { throw new Error("Must not consume ordinary allowance"); },
        });
        assert.equal(result.ok, true);
      });
    })(); });
    await completed;
  }
  assert.equal(protectedWorkflowFor(1), undefined);
});
test("request authority cannot be forged, cross tenants, leak to concurrent work or survive a new worker host", async () => {
  const request = (tenantId: number, source: Parameters<typeof runWithTenant>[1], work: () => Promise<void>) => {
    let done!: Promise<void>;
    runWithTenant(tenantId, source, () => { done = work(); });
    return done;
  };
  await Promise.all([
    request(1, "session", async () => {
      await Promise.resolve();
      assert.equal(protectedWorkflowFor(1), "owner-directed");
      for (const source of ["cron", "background-job"] as const) {
        await withTenantContext({ tenantId: 1, source }, async () => {
          assert.equal(protectedWorkflowFor(1), undefined);
          await withTenantContext({ tenantId: 1, source: "explicit" }, async () =>
            assert.equal(protectedWorkflowFor(1), undefined));
        });
      }
      await withTenantContext({ tenantId: 2, source: "explicit" }, async () => {
        assert.equal(protectedWorkflowFor(2), undefined);
        await withTenantContext({ tenantId: 1, source: "explicit" }, async () =>
          assert.equal(protectedWorkflowFor(1), undefined));
      });
      assert.equal(protectedWorkflowFor(1), "owner-directed");
    }),
    request(2, "api-key", async () => {
      await Promise.resolve();
      assert.equal(protectedWorkflowFor(1), undefined);
      assert.equal(protectedWorkflowFor(2), undefined);
    }),
    owner(async () => {
      await Promise.resolve();
      assert.equal(protectedWorkflowFor(1), undefined);
      assert.throws(() => withProtectedWorkflowQuota("owner-directed", () => null), /trusted owner/);
    }),
    withTenantContext({ tenantId: 1, source: "explicit", ownerDirected: true } as any, async () =>
      assert.equal(protectedWorkflowFor(1), undefined)),
  ]);
});
test("owner-request admission still honors paid stops and the operator's capped or invalid mode", async () => {
  const original = process.env.OWNER_DIRECTED_BUDGET_MODE;
  let done!: Promise<void>;
  try {
    runWithTenant(1, "api-key", () => { done = (async () => {
      for (const paidPaused of [async () => true, async () => { throw new Error("unavailable"); }]) {
        const result = await checkAutonomousBudget({ tenantId: 1, capUsd: 30 },
          { getSpendToday: async () => 99, paidPaused, log: () => {} });
        assert.equal(result.ok, false);
        assert.match(result.reason!, /pause/);
      }
      for (const mode of ["capped", "", "SEPARATE", "unknown"]) {
        process.env.OWNER_DIRECTED_BUDGET_MODE = mode;
        assert.equal(protectedWorkflowFor(1), undefined);
        const result = await checkAutonomousBudget({ tenantId: 1, capUsd: 30 },
          { getSpendToday: async () => 99, log: () => {} });
        assert.equal(result.ok, false);
      }
    })(); });
    await done;
  } finally {
    if (original === undefined) delete process.env.OWNER_DIRECTED_BUDGET_MODE;
    else process.env.OWNER_DIRECTED_BUDGET_MODE = original;
  }
});
test("only a trusted owner host scope grants exemption; labels, flags and other tenants cannot", async () => {
  assert.throws(() => withProtectedWorkflowQuota("bwb-weekly", () => null), /trusted owner/);
  await withTenantContext({ tenantId: 2, source: "explicit" }, async () => {
    assert.throws(() => withProtectedWorkflowQuota("bwb-weekly", () => null), /trusted owner/);
    assert.equal(protectedWorkflowFor(1), undefined);
  });
  await owner(async () => {
    assert.equal(protectedWorkflowFor(1), undefined);
    assert.throws(() => withProtectedWorkflowQuota("something-else" as any, () => null), /trusted owner/);
    assert.equal(quotaLedgerOperation(1, "protected-quota/bwb-weekly|fake"), "reserved-quota-label-refused");
    assert.equal((await checkAutonomousBudget({ tenantId: 1, label: "bwb-weekly", capUsd: 30 },
      { getSpendToday: async () => 30, log: () => {} })).ok, false);
  });
});
test("nested asynchronous work retains its workflow without leaking into concurrent ordinary work", async () => {
  await owner(() => Promise.all([
    withProtectedWorkflowQuota("bwb-weekly", async () => {
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(protectedWorkflowFor(1), "bwb-weekly");
      assert.equal(quotaLedgerOperation(1, "chat"), "protected-quota/bwb-weekly|chat");
      await withTenantContext({ tenantId: 2, source: "explicit" }, async () => {
        assert.equal(protectedWorkflowFor(1), undefined);
        assert.equal(protectedWorkflowFor(2), undefined);
        assert.equal(quotaLedgerOperation(2, "chat"), "chat");
      });
    }),
    withProtectedWorkflowQuota("daily-ai-insights", async () => {
      await Promise.resolve();
      assert.equal(protectedWorkflowFor(1), "daily-ai-insights");
    }),
    (async () => { await Promise.resolve(); assert.equal(protectedWorkflowFor(1), undefined); })(),
  ]));
  assert.equal(protectedWorkflowFor(1), undefined);
});
test("the old shared governor neither blocks protected workflows nor reserves ordinary allowance", async () => {
  for (const workflow of ["bwb-weekly", "daily-ai-insights", "storefront-build-insights"] as const) {
    await owner(() => withProtectedWorkflowQuota(workflow, async () => {
      let claims = 0;
      const result = await claimAutonomousBudget({ tenantId: 1, estimatedUsd: 5, capUsd: 30 }, {
        getSpendToday: async () => 99,
        paidPaused: async () => false,
        claim: async () => { claims++; return { ok: false, spentUsd: 99, claimedUsd: 0 }; },
      });
      assert.equal(result.ok, true);
      assert.equal(result.reason, "protected-workflow-outside-shared-quota");
      assert.equal(result.claimedUsd, 0);
      assert.equal(claims, 0);
    }));
  }
});
test("protected legacy admission cannot override an explicit pause or an unreadable pause", async () => {
  for (const paidPaused of [async () => true, async () => { throw new Error("unavailable"); }]) {
    await owner(() => withProtectedWorkflowQuota("bwb-weekly", async () => {
      const result = await checkAutonomousBudget({ tenantId: 1, capUsd: 30 },
        { getSpendToday: async () => 99, paidPaused, log: () => {} });
      assert.equal(result.ok, false);
      assert.match(result.reason!, /pause/);
    }));
  }
});
