import assert from "node:assert/strict";
import test from "node:test";
import { isOwnerOnlyFinalDecisionModel } from "../../server/model-registry";
import { estimateCostUsd } from "../../server/agentic/cost-ledger";
import { getClientForModel } from "../../server/providers";
import { createGpt63Completion } from "../../server/lib/gpt-6-3";
import { withTenantContext } from "../../server/lib/tenant-context";
import {
  FELIX_GPT_63_DESIGNATED_PURPOSES,
  FELIX_GPT_63_MODEL_ID,
  FELIX_ORCHESTRATOR_IDENTITY,
  FELIX_ORCHESTRATOR_PERSONA_ID,
  FelixGpt63GrantError,
  getActiveFelixGpt63Grant,
  isDesignatedFelixGpt63Purpose,
  recordFelixGpt63Audit,
  withFelixGpt63Grant,
  type FelixGpt63AuditEntry,
} from "../../server/lib/felix-gpt-6-3-grant";
import {
  DEFAULT_DECISION_CHECKPOINT_MODEL_ID,
  DecisionCheckpointError,
  executePostDiagnosticPlan,
  resolveDecisionCheckpointClient,
  runDecisionCheckpoint,
  type PostDiagnosticStep,
} from "../../server/lib/felix-gpt-6-3-checkpoint";

function withGpt63Env<T>(
  overrides: { key?: string | null; disabled?: string | null },
  fn: () => Promise<T>,
): Promise<T> {
  const prevKey = process.env.OPENAI_API_KEY;
  const prevDisabled = process.env.OPENAI_GPT_63_DISABLED;
  if (overrides.key === null) delete process.env.OPENAI_API_KEY;
  else if (overrides.key !== undefined) process.env.OPENAI_API_KEY = overrides.key;
  if (overrides.disabled === null) delete process.env.OPENAI_GPT_63_DISABLED;
  else if (overrides.disabled !== undefined) process.env.OPENAI_GPT_63_DISABLED = overrides.disabled;
  return fn().finally(() => {
    if (prevKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevKey;
    if (prevDisabled === undefined) delete process.env.OPENAI_GPT_63_DISABLED;
    else process.env.OPENAI_GPT_63_DISABLED = prevDisabled;
  });
}

test("Scenario 1: approved Felix orchestrator root-cause-diagnosis dispatch records ledger and owner-visible audit log", async () => {
  assert.deepEqual([...FELIX_GPT_63_DESIGNATED_PURPOSES], ["root-cause-diagnosis"]);
  assert.equal(Object.isFrozen(FELIX_GPT_63_DESIGNATED_PURPOSES), true);
  assert.equal(isDesignatedFelixGpt63Purpose("root-cause-diagnosis"), true);
  assert.equal(isOwnerOnlyFinalDecisionModel(FELIX_GPT_63_MODEL_ID), true);

  const audits: FelixGpt63AuditEntry[] = [];
  const ledgerRows: any[] = [];
  let settledActualCents: number | null = null;
  let reservedMaxCents: number | null = null;

  await withGpt63Env({ key: "sk-fake-offline-test", disabled: null }, async () => {
    await withTenantContext({ tenantId: 1, source: "explicit" }, async () => {
      let capturedClient: any = null;
      await withFelixGpt63Grant(
        {
          tenantId: 1,
          personaId: FELIX_ORCHESTRATOR_PERSONA_ID,
          callerIdentity: FELIX_ORCHESTRATOR_IDENTITY,
          purpose: "root-cause-diagnosis",
          workRef: "incident-2026-12-16-auth-loop",
        },
        async (grant) => {
          assert.equal(getActiveFelixGpt63Grant(1)?.grantId, grant.grantId);
          // Provider branch admits active verified Felix grant without caller flags.
          const resolved = await getClientForModel(FELIX_GPT_63_MODEL_ID, 1, {});
          assert.equal(resolved.actualModelId, FELIX_GPT_63_MODEL_ID);
          capturedClient = resolved.client;

          // Offline GPT-6.3 completion dispatch exercises reserve -> dispatch -> ledger -> settle -> audit.
          const completion = createGpt63Completion(FELIX_GPT_63_MODEL_ID, 1, {
            checkAccess: () => {
              const active = getActiveFelixGpt63Grant(1);
              assert.ok(active && active.grantId === grant.grantId);
            },
            reserve: async ({ maximumCostCents }) => {
              reservedMaxCents = maximumCostCents;
              return { id: 42, attemptKey: "gpt63:felix-test-1" };
            },
            create: async (payload, options) => {
              assert.equal(payload.model, FELIX_GPT_63_MODEL_ID);
              assert.equal(options.maxRetries, 0);
              return {
                model: FELIX_GPT_63_MODEL_ID,
                choices: [{ message: { content: "Root cause: token refresh race." }, finish_reason: "stop" }],
                usage: {
                  prompt_tokens: 1200,
                  completion_tokens: 350,
                  prompt_tokens_details: { cached_tokens: 100, cache_write_tokens: 0 },
                },
              };
            },
            estimate: estimateCostUsd,
            record: async (entry) => {
              ledgerRows.push({ ...entry, personaId: grant.personaId });
              return true;
            },
            settle: async ({ actualCostCents }) => {
              settledActualCents = actualCostCents;
            },
            observeOverrun: async () => {},
            onDispatched: (info) =>
              recordFelixGpt63Audit({
                event: "grant_dispatched",
                timestamp: new Date().toISOString(),
                tenantId: grant.tenantId,
                personaId: grant.personaId,
                callerIdentity: grant.callerIdentity,
                purpose: grant.purpose,
                workRef: grant.workRef,
                grantId: grant.grantId,
                model: info.model,
                tokensIn: info.tokensIn,
                tokensOut: info.tokensOut,
                cachedTokensIn: info.cachedTokensIn,
                cacheWriteTokens: info.cacheWriteTokens,
                reservedCostCents: info.reservedCostCents,
                reservedCostUsd: Number((info.reservedCostCents / 100).toFixed(4)),
                actualCostCents: info.actualCostCents,
                actualCostUsd: Number(info.actualCostUsd.toFixed(6)),
              }, grant.auditSink),
          });

          const response = await completion({
            model: FELIX_GPT_63_MODEL_ID,
            messages: [{ role: "user", content: "Diagnose the auth refresh failure." }],
            max_completion_tokens: 2048,
          });
          assert.equal(response.model, FELIX_GPT_63_MODEL_ID);
        },
        { auditSink: (entry) => { audits.push(entry); } },
      );

      // Captured client cannot be reused outside the AsyncLocalStorage grant scope.
      assert.equal(getActiveFelixGpt63Grant(1), null);
      await assert.rejects(
        () => capturedClient.chat.completions.create({
          model: FELIX_GPT_63_MODEL_ID,
          messages: [{ role: "user", content: "Attempt reuse after scope exit" }],
          max_completion_tokens: 128,
        }),
        /Felix grant scope is no longer active/,
      );
    });
  });

  assert.equal(ledgerRows.length, 1);
  assert.equal(ledgerRows[0].model, FELIX_GPT_63_MODEL_ID);
  assert.equal(ledgerRows[0].personaId, FELIX_ORCHESTRATOR_PERSONA_ID);
  assert.equal(ledgerRows[0].tokensIn, 1200);
  assert.equal(ledgerRows[0].tokensOut, 350);

  const dispatchedAudit = audits.find((a) => a.event === "grant_dispatched");
  assert.ok(dispatchedAudit, "expected grant_dispatched audit entry");
  assert.ok(Number.isFinite(Date.parse(dispatchedAudit.timestamp)));
  assert.equal(dispatchedAudit.callerIdentity, FELIX_ORCHESTRATOR_IDENTITY);
  assert.equal(dispatchedAudit.personaId, FELIX_ORCHESTRATOR_PERSONA_ID);
  assert.equal(dispatchedAudit.purpose, "root-cause-diagnosis");
  assert.equal(dispatchedAudit.workRef, "incident-2026-12-16-auth-loop");
  assert.equal(dispatchedAudit.model, FELIX_GPT_63_MODEL_ID);
  assert.equal(dispatchedAudit.tokensIn, 1200);
  assert.equal(dispatchedAudit.tokensOut, 350);
  assert.equal(dispatchedAudit.reservedCostCents, reservedMaxCents);
  assert.equal(dispatchedAudit.actualCostCents, settledActualCents);
  assert.ok((dispatchedAudit.reservedCostCents ?? 0) > 0);
  assert.ok((dispatchedAudit.actualCostUsd ?? 0) > 0);
});

test("Scenario 2: wrong purpose and missing purpose are rejected fail-closed and logged to owner audit", async () => {
  const audits: FelixGpt63AuditEntry[] = [];
  await withGpt63Env({ key: "sk-fake-offline-test", disabled: null }, async () => {
    for (const [purpose, expectedReason] of [
      ["", "missing_purpose"],
      [null, "missing_purpose"],
      [undefined, "missing_purpose"],
      ["general-coding", "wrong_purpose"],
      ["final-review", "wrong_purpose"],
    ] as const) {
      let ran = false;
      await assert.rejects(
        () =>
          withFelixGpt63Grant(
            {
              tenantId: 1,
              personaId: FELIX_ORCHESTRATOR_PERSONA_ID,
              callerIdentity: FELIX_ORCHESTRATOR_IDENTITY,
              purpose,
              workRef: "work-purpose-check",
            },
            async () => {
              ran = true;
            },
            { auditSink: (entry) => { audits.push(entry); } },
          ),
        (err: unknown) => err instanceof FelixGpt63GrantError && err.reason === expectedReason,
      );
      assert.equal(ran, false);
    }
  });

  assert.equal(audits.length, 5);
  assert.equal(audits.every((a) => a.event === "grant_rejected"), true);
  assert.deepEqual(
    audits.map((a) => a.reason),
    ["missing_purpose", "missing_purpose", "missing_purpose", "wrong_purpose", "wrong_purpose"],
  );
});

test("Scenario 3: non-Felix caller identities, other personas, and non-owner tenants are rejected fail-closed and logged", async () => {
  const audits: FelixGpt63AuditEntry[] = [];
  await withGpt63Env({ key: "sk-fake-offline-test", disabled: null }, async () => {
    const cases: Array<{
      tenantId: number;
      personaId: number | null;
      callerIdentity: string;
      expectedReason: string;
    }> = [
      { tenantId: 1, personaId: 3, callerIdentity: FELIX_ORCHESTRATOR_IDENTITY, expectedReason: "non_felix_identity" },
      { tenantId: 1, personaId: 2, callerIdentity: "spark-worker", expectedReason: "non_felix_identity" },
      { tenantId: 1, personaId: null, callerIdentity: "autonomous-cron", expectedReason: "non_felix_identity" },
      { tenantId: 2, personaId: 2, callerIdentity: FELIX_ORCHESTRATOR_IDENTITY, expectedReason: "non_owner_tenant" },
    ];

    for (const c of cases) {
      let ran = false;
      await assert.rejects(
        () =>
          withFelixGpt63Grant(
            {
              tenantId: c.tenantId,
              personaId: c.personaId,
              callerIdentity: c.callerIdentity,
              purpose: "root-cause-diagnosis",
              workRef: "work-identity-check",
            },
            async () => {
              ran = true;
            },
            { auditSink: (entry) => { audits.push(entry); } },
          ),
        (err: unknown) => err instanceof FelixGpt63GrantError && err.reason === c.expectedReason,
      );
      assert.equal(ran, false);
    }

    // Without withFelixGpt63Grant, caller flags alone cannot bypass owner-only check in getClientForModel.
    // (Unlimited mode deliberately opens it to the owner, so it is off for this check.)
    const unlimited = process.env.OWNER_UNLIMITED_MODE;
    delete process.env.OWNER_UNLIMITED_MODE;
    try {
      await assert.rejects(
        () => getClientForModel(FELIX_GPT_63_MODEL_ID, 1, { meteredOverride: true }),
        /explicit owner selection/,
      );
    } finally {
      if (unlimited !== undefined) process.env.OWNER_UNLIMITED_MODE = unlimited;
    }
  });

  assert.equal(audits.length, 4);
  assert.equal(audits.every((a) => a.event === "grant_rejected"), true);
});

test("Scenario 4: kill switch (OPENAI_GPT_63_DISABLED=1) blocks grant and dispatch fail-closed and logs rejection", async () => {
  const audits: FelixGpt63AuditEntry[] = [];
  await withGpt63Env({ key: "sk-fake-offline-test", disabled: "1" }, async () => {
    let ran = false;
    await assert.rejects(
      () =>
        withFelixGpt63Grant(
          {
            tenantId: 1,
            personaId: FELIX_ORCHESTRATOR_PERSONA_ID,
            callerIdentity: FELIX_ORCHESTRATOR_IDENTITY,
            purpose: "root-cause-diagnosis",
            workRef: "work-kill-switch-1",
          },
          async () => {
            ran = true;
          },
          { auditSink: (entry) => { audits.push(entry); } },
        ),
      (err: unknown) => err instanceof FelixGpt63GrantError && err.reason === "kill_switch_disabled",
    );
    assert.equal(ran, false);
  });

  // Also test toggling kill switch AFTER grant acquisition but BEFORE dispatch.
  await withGpt63Env({ key: "sk-fake-offline-test", disabled: null }, async () => {
    await withTenantContext({ tenantId: 1, source: "explicit" }, async () => {
      await withFelixGpt63Grant(
        {
          tenantId: 1,
          personaId: FELIX_ORCHESTRATOR_PERSONA_ID,
          callerIdentity: FELIX_ORCHESTRATOR_IDENTITY,
          purpose: "root-cause-diagnosis",
          workRef: "work-kill-switch-2",
        },
        async () => {
          const resolved = await getClientForModel(FELIX_GPT_63_MODEL_ID, 1, {});
          process.env.OPENAI_GPT_63_DISABLED = "1";
          await assert.rejects(
            () =>
              resolved.client.chat.completions.create({
                model: FELIX_GPT_63_MODEL_ID,
                messages: [{ role: "user", content: "Should fail because kill switch toggled" }],
                max_completion_tokens: 128,
              } as any),
            /enabled direct OpenAI/,
          );
        },
        { auditSink: (entry) => { audits.push(entry); } },
      );
    });
  });

  assert.equal(audits.length, 2);
  assert.deepEqual(audits.map((a) => [a.event, a.reason]), [
    ["grant_rejected", "kill_switch_disabled"],
    ["grant_rejected", "kill_switch_disabled"],
  ]);
});

test("Scenario 5: shared $30/day cap exhaustion rejects dispatch fail-closed before OpenAI call and logs audit", async () => {
  const audits: FelixGpt63AuditEntry[] = [];
  let providerCalled = false;

  await withGpt63Env({ key: "sk-fake-offline-test", disabled: null }, async () => {
    await withTenantContext({ tenantId: 1, source: "explicit" }, async () => {
      await withFelixGpt63Grant(
        {
          tenantId: 1,
          personaId: FELIX_ORCHESTRATOR_PERSONA_ID,
          callerIdentity: FELIX_ORCHESTRATOR_IDENTITY,
          purpose: "root-cause-diagnosis",
          workRef: "work-cap-exhausted",
        },
        async (grant) => {
          const completion = createGpt63Completion(FELIX_GPT_63_MODEL_ID, 1, {
            checkAccess: () => {},
            reserve: async () => {
              throw new Error("Shared AI spend budget unavailable (daily_cap): $30/day cap exhausted");
            },
            create: async () => {
              providerCalled = true;
              throw new Error("must not call OpenAI when cap exhausted");
            },
            estimate: estimateCostUsd,
            record: async () => true,
            settle: async () => {},
            observeOverrun: async () => {},
            onRejected: (info) =>
              recordFelixGpt63Audit({
                event: "grant_rejected",
                timestamp: new Date().toISOString(),
                tenantId: grant.tenantId,
                personaId: grant.personaId,
                callerIdentity: grant.callerIdentity,
                purpose: grant.purpose,
                workRef: grant.workRef,
                grantId: grant.grantId,
                model: FELIX_GPT_63_MODEL_ID,
                reason: info.stage === "reserve" && /daily_cap|cap|exhaust/i.test(info.reason)
                  ? "cap_exhausted"
                  : `${info.stage}_rejected`,
                detail: info.reason,
                reservedCostCents: info.reservedCostCents,
              }, grant.auditSink),
          });

          await assert.rejects(
            () =>
              completion({
                model: FELIX_GPT_63_MODEL_ID,
                messages: [{ role: "user", content: "Diagnose while daily cap is full" }],
                max_completion_tokens: 512,
              }),
            /daily_cap/,
          );
        },
        { auditSink: (entry) => { audits.push(entry); } },
      );
    });
  });

  assert.equal(providerCalled, false);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].event, "grant_rejected");
  assert.equal(audits[0].reason, "cap_exhausted");
  assert.equal(audits[0].workRef, "work-cap-exhausted");
  assert.ok((audits[0].reservedCostCents ?? 0) > 0);
});

test("Scenario 6: missing verdict, forged approval, malformed verdict, or gpt-6.3-astra self-confirmation blocks post-diagnostic work", async () => {
  const audits: FelixGpt63AuditEntry[] = [];
  let stepRan = false;
  const steps: PostDiagnosticStep[] = [
    {
      id: "patch-auth",
      description: "Apply auth refresh fix",
      estimatedTokens: 1000,
      estimatedCostUsd: 0.05,
      run: async () => {
        stepRan = true;
        return { tokensUsed: 1000, costUsd: 0.05 };
      },
    },
  ];

  // 6a. Missing verdict (null) blocks post-diagnostic work.
  await assert.rejects(
    () =>
      executePostDiagnosticPlan({
        workRef: "work-missing-verdict",
        purpose: "root-cause-diagnosis",
        diagnosis: "Auth token race",
        proposedPlan: "Add lock around token refresh",
        approval: null,
        steps,
        auditSink: (e) => { audits.push(e); },
      }),
    (err: unknown) => err instanceof DecisionCheckpointError && err.reason === "missing_verdict",
  );
  assert.equal(stepRan, false);

  // 6b. Hand-forged plain object pretending to be an approval is rejected.
  const forged = {
    verdict: {
      verdict: "proceed",
      reasons: ["forged"],
      budget: { maxTokens: 99999, maxCostUsd: 10 },
      decisionModel: "gpt-5.6-sol",
      evaluatedAt: new Date().toISOString(),
      workRef: "work-missing-verdict",
      checkpointRound: 1,
    },
  } as any;
  await assert.rejects(
    () =>
      executePostDiagnosticPlan({
        workRef: "work-missing-verdict",
        purpose: "root-cause-diagnosis",
        diagnosis: "Auth token race",
        proposedPlan: "Add lock around token refresh",
        approval: forged,
        steps,
        auditSink: (e) => { audits.push(e); },
      }),
    (err: unknown) => err instanceof DecisionCheckpointError && err.reason === "missing_verdict",
  );
  assert.equal(stepRan, false);

  // 6c. Decision model returning malformed/missing verdict fails closed.
  await assert.rejects(
    () =>
      runDecisionCheckpoint(
        {
          workRef: "work-missing-verdict",
          purpose: "root-cause-diagnosis",
          diagnosis: "Auth token race",
          proposedPlan: "Add lock around token refresh",
          decisionModelId: "gpt-5.6-sol",
        },
        {
          dispatchDecisionModel: async () => ({
            actualModelId: "gpt-5.6-sol",
            content: JSON.stringify({ reasons: ["forgot verdict field"] }),
          }),
          auditSink: (e) => { audits.push(e); },
        },
      ),
    (err: unknown) => err instanceof DecisionCheckpointError && err.reason === "missing_verdict",
  );

  // 6d. Self-confirmation with gpt-6.3-astra is strictly forbidden.
  await assert.rejects(
    () =>
      runDecisionCheckpoint(
        {
          workRef: "work-self-confirm",
          purpose: "root-cause-diagnosis",
          diagnosis: "Auth token race",
          proposedPlan: "Add lock around token refresh",
          decisionModelId: FELIX_GPT_63_MODEL_ID,
        },
        {
          dispatchDecisionModel: async () => {
            throw new Error("should never dispatch gpt-6.3-astra as decision model");
          },
          auditSink: (e) => { audits.push(e); },
        },
      ),
    (err: unknown) => err instanceof DecisionCheckpointError && err.reason === "self_confirmation_forbidden",
  );

  assert.equal(stepRan, false);
  assert.equal(audits.length, 4);
  assert.equal(audits.every((a) => a.event === "checkpoint_rejected"), true);
});

test("Scenario 7: decision-model 'stop' verdict halts post-diagnostic work and surfaces to owner log", async () => {
  const audits: FelixGpt63AuditEntry[] = [];
  let stepRan = false;

  // Verify the default decision checkpoint model is gpt-6.2-astra and resolves
  // cleanly through the gated getClientForModel path (offline, no network).
  assert.equal(DEFAULT_DECISION_CHECKPOINT_MODEL_ID, "gpt-6.2-astra");
  const prevGpt62Disabled = process.env.OPENAI_GPT_62_DISABLED;
  try {
    await withGpt63Env({ key: "sk-fake-offline-test", disabled: null }, async () => {
      delete process.env.OPENAI_GPT_62_DISABLED;
      const resolved = await resolveDecisionCheckpointClient(DEFAULT_DECISION_CHECKPOINT_MODEL_ID);
      assert.equal(resolved.actualModelId, "gpt-6.2-astra");
      assert.deepEqual(Object.keys(resolved.client), ["chat"]);
      process.env.OPENAI_GPT_62_DISABLED = "1";
      await assert.rejects(
        () => resolveDecisionCheckpointClient(DEFAULT_DECISION_CHECKPOINT_MODEL_ID),
        /disabled/,
      );
    });
  } finally {
    if (prevGpt62Disabled === undefined) delete process.env.OPENAI_GPT_62_DISABLED;
    else process.env.OPENAI_GPT_62_DISABLED = prevGpt62Disabled;
  }

  const approval = await runDecisionCheckpoint(
    {
      workRef: "work-stop-verdict",
      purpose: "root-cause-diagnosis",
      diagnosis: "Suspected database pool saturation, but production metrics are incomplete.",
      proposedPlan: "Restart primary connection pool and alter pool limits.",
    },
    {
      dispatchDecisionModel: async ({ decisionModelId }) => {
        assert.equal(decisionModelId, "gpt-6.2-astra");
        return {
          actualModelId: "gpt-6.2-astra",
          content: JSON.stringify({
            verdict: "stop",
            reasons: ["Insufficient production evidence", "Restarting pool risks customer outage"],
            budget: { maxTokens: 0, maxCostUsd: 0 },
          }),
          tokensIn: 900,
          tokensOut: 180,
        };
      },
      auditSink: (e) => { audits.push(e); },
    },
  );

  const result = await executePostDiagnosticPlan({
    workRef: "work-stop-verdict",
    purpose: "root-cause-diagnosis",
    diagnosis: "Suspected database pool saturation.",
    proposedPlan: "Restart primary connection pool.",
    approval,
    steps: [
      {
        id: "restart-pool",
        description: "Restart pool",
        estimatedTokens: 500,
        estimatedCostUsd: 0.02,
        run: async () => {
          stepRan = true;
          return { tokensUsed: 500, costUsd: 0.02 };
        },
      },
    ],
    auditSink: (e) => { audits.push(e); },
  });

  assert.equal(stepRan, false);
  assert.equal(result.status, "stopped");
  assert.deepEqual(result.completedStepIds, []);
  assert.equal(result.haltedAtStepId, "restart-pool");
  assert.equal(audits.length, 1);
  assert.equal(audits[0].event, "checkpoint_halted");
  assert.equal(audits[0].verdict, "stop");
  assert.equal(audits[0].decisionModel, "gpt-6.2-astra");
  assert.equal(audits[0].tokensIn, 900);
  assert.equal(audits[0].tokensOut, 180);
  assert.equal(audits[0].actualCostUsd, Number(estimateCostUsd("gpt-6.2-astra", 900, 180, 0, 0).toFixed(6)));
  assert.equal(audits[0].actualCostCents, Math.ceil((audits[0].actualCostUsd ?? 0) * 100));
  assert.deepEqual(audits[0].reasons, ["Insufficient production evidence", "Restarting pool risks customer outage"]);
});

test("Scenario 8: exceeding phase budget re-triggers the distinct decision checkpoint before more work runs", async () => {
  const audits: FelixGpt63AuditEntry[] = [];
  const executedSteps: Array<{ id: string; plan: string }> = [];
  let checkpointCalls = 0;

  const dispatchDecisionModel = async ({ decisionModelId }: { decisionModelId: string }) => {
    checkpointCalls += 1;
    assert.equal(decisionModelId, "gpt-5.6-sol");
    if (checkpointCalls === 1) {
      return {
        actualModelId: "gpt-5.6-sol",
        content: JSON.stringify({
          verdict: "proceed-with-changes",
          reasons: ["Scope fix to regression test + narrow guard only"],
          budget: { maxTokens: 3000, maxCostUsd: 0.25 },
          amendedPlan: "Amended Plan v1: add narrow guard and unit test.",
        }),
        tokensIn: 600,
        tokensOut: 140,
      };
    }
    return {
      actualModelId: "gpt-5.6-sol",
      content: JSON.stringify({
        verdict: "proceed-with-changes",
        reasons: ["Expand budget once to finish verification step"],
        budget: { maxTokens: 7000, maxCostUsd: 0.75 },
        amendedPlan: "Amended Plan v2: complete verification under expanded budget.",
      }),
      tokensIn: 750,
      tokensOut: 160,
    };
  };

  const initialApproval = await runDecisionCheckpoint(
    {
      workRef: "work-budget-retrigger",
      purpose: "root-cause-diagnosis",
      diagnosis: "Cache invalidation skipped on tenant switch.",
      proposedPlan: "Rewrite entire cache layer.",
      decisionModelId: "gpt-5.6-sol",
    },
    { dispatchDecisionModel, auditSink: (e) => { audits.push(e); } },
  );

  const steps: PostDiagnosticStep[] = [
    {
      id: "step-1-guard",
      description: "Add narrow tenant guard",
      estimatedTokens: 2000,
      estimatedCostUsd: 0.15,
      run: async ({ plan }) => {
        executedSteps.push({ id: "step-1-guard", plan });
        // Actual usage consumes 2600 tokens / $0.20 (within 3000 / $0.25).
        return { tokensUsed: 2600, costUsd: 0.2, output: "guard-added" };
      },
    },
    {
      id: "step-2-verify",
      description: "Run expanded verification suite",
      estimatedTokens: 2500, // 2600 + 2500 = 5100 > 3000 => MUST re-trigger checkpoint BEFORE running!
      estimatedCostUsd: 0.2, // 0.20 + 0.20 = 0.40 > 0.25
      run: async ({ plan }) => {
        executedSteps.push({ id: "step-2-verify", plan });
        return { tokensUsed: 2400, costUsd: 0.18, output: "verified" };
      },
    },
  ];

  const result = await executePostDiagnosticPlan({
    workRef: "work-budget-retrigger",
    purpose: "root-cause-diagnosis",
    diagnosis: "Cache invalidation skipped on tenant switch.",
    proposedPlan: "Rewrite entire cache layer.",
    approval: initialApproval,
    steps,
    retriggerCheckpoint: (params) =>
      runDecisionCheckpoint(
        {
          workRef: params.workRef,
          purpose: params.purpose,
          diagnosis: params.diagnosis,
          proposedPlan: params.currentPlan,
          decisionModelId: "gpt-5.6-sol",
          checkpointRound: params.checkpointRound,
          consumedTokens: params.consumedTokens,
          consumedCostUsd: params.consumedCostUsd,
          previousBudget: params.previousBudget,
          nextStepSummary: `${params.nextStep.id}: ${params.nextStep.description}`,
        },
        { dispatchDecisionModel, auditSink: (e) => { audits.push(e); } },
      ),
    auditSink: (e) => { audits.push(e); },
  });

  assert.equal(result.status, "completed");
  assert.equal(checkpointCalls, 2);
  assert.equal(result.checkpointsRun, 2);
  assert.deepEqual(result.completedStepIds, ["step-1-guard", "step-2-verify"]);
  assert.deepEqual(executedSteps, [
    { id: "step-1-guard", plan: "Amended Plan v1: add narrow guard and unit test." },
    { id: "step-2-verify", plan: "Amended Plan v2: complete verification under expanded budget." },
  ]);
  assert.equal(result.totalTokensUsed, 5000);
  assert.equal(Number(result.totalCostUsd.toFixed(2)), 0.38);

  assert.deepEqual(
    audits.map((a) => a.event),
    ["checkpoint_verdict", "checkpoint_retriggered", "checkpoint_verdict"],
  );
  assert.equal(audits[0].tokensIn, 600);
  assert.equal(audits[0].tokensOut, 140);
  assert.ok((audits[0].actualCostUsd ?? 0) >= 0);
  assert.equal(audits[1].reason, "phase_budget_exceeded");
  assert.equal(audits[1].checkpointRound, 2);
  assert.equal(audits[2].checkpointRound, 2);
  assert.equal(audits[2].tokensIn, 750);
  assert.equal(audits[2].tokensOut, 160);
  assert.ok((audits[2].actualCostUsd ?? 0) >= 0);
});
