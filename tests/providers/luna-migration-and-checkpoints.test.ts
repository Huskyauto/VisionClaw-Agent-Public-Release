import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_CHAT_MODEL_ID,
  DEFAULT_CHAT_MODEL_LABEL,
  LEGACY_CHAT_MODEL_ID,
  LEGACY_CHAT_MODEL_LABEL,
  LEGACY_EXTRACTOR_MODEL_ID,
  LEGACY_LLM_TASK_MODEL_ID,
  LEGACY_SUBAGENT_FALLBACK_MODEL_ID,
  LEGACY_WORKING_JOB_MODEL_ID,
  getDefaultChatModelId,
  getDefaultChatModelLabel,
  getSubagentDefaultModelId,
  getWorkingJobModelId,
  isChatLunaDefaultEnabled,
  isSubagentLunaDefaultEnabled,
  isWorkingJobsLunaDefaultEnabled,
} from "../../server/chat-model-default";
import { GPT_6_LUNA_MODEL_ID } from "../../server/lib/gpt-6-luna";
import { selectOwnerWorkModel } from "../../server/felix-model-policy";
import {
  COMPLETION_EVALUATOR_MODEL,
  LEGACY_COMPLETION_EVALUATOR_MODEL,
  isEvaluatorLunaDefaultEnabled,
  pickDistinctJudgeModel,
  resolveCompletionEvaluatorModel,
  type GoalContract,
} from "../../server/agentic/goal-contract";
import {
  evaluateCompletion,
  hasWorkProductEvidence,
  type CompletionJudge,
} from "../../server/agentic/completion-evaluator";
import {
  DEFAULT_SCHEDULED_LUNA_DAILY_CAP_USD,
  isScheduledLunaFallbackDisabled,
  runCappedScheduledLunaFallback,
  type ScheduledLunaFallbackJobState,
  type ScheduledLunaFallbackRecord,
} from "../../server/lib/scheduled-luna-fallback";
import { recoverBackgroundCompletionWithLunaFallback } from "../../server/lib/project-model-recovery";
import { auditRoutes, runAuditFallbackWithLuna } from "../../scripts/lib/tenant-audit-fallback";
import {
  DEFAULT_DECISION_CHECKPOINT_MODEL_ID,
  classifyConsequentialAction,
  evaluateConsequentialActionCheckpoint,
  type ConsequentialActionClass,
} from "../../server/lib/felix-gpt-6-3-checkpoint";
import type { FelixGpt63AuditEntry } from "../../server/lib/felix-gpt-6-3-grant";

// ─────────────────────────────────────────────────────────────────────────────
// 1. Working-lane defaults & owner-controlled one-switch rollbacks
// ─────────────────────────────────────────────────────────────────────────────

test("working-lane defaults route to gpt-6-luna and each group has a one-switch rollback", () => {
  assert.equal(DEFAULT_CHAT_MODEL_ID, GPT_6_LUNA_MODEL_ID);
  assert.equal(DEFAULT_CHAT_MODEL_LABEL, "GPT-6 Luna");

  assert.equal(isChatLunaDefaultEnabled({}), true);
  assert.equal(isChatLunaDefaultEnabled({ CHAT_LUNA_DEFAULT_DISABLED: "1" }), false);
  assert.equal(getDefaultChatModelId({}), GPT_6_LUNA_MODEL_ID);
  assert.equal(getDefaultChatModelId({ CHAT_LUNA_DEFAULT_DISABLED: "1" }), LEGACY_CHAT_MODEL_ID);
  assert.equal(getDefaultChatModelLabel({ CHAT_LUNA_DEFAULT_DISABLED: "1" }), LEGACY_CHAT_MODEL_LABEL);

  assert.equal(isSubagentLunaDefaultEnabled({}), true);
  assert.equal(isSubagentLunaDefaultEnabled({ SUBAGENT_LUNA_DEFAULT_DISABLED: "1" }), false);
  assert.equal(getSubagentDefaultModelId({}), GPT_6_LUNA_MODEL_ID);
  assert.equal(
    getSubagentDefaultModelId({ SUBAGENT_LUNA_DEFAULT_DISABLED: "1" }),
    LEGACY_SUBAGENT_FALLBACK_MODEL_ID,
  );

  assert.equal(isWorkingJobsLunaDefaultEnabled({}), true);
  assert.equal(isWorkingJobsLunaDefaultEnabled({ WORKING_JOBS_LUNA_DEFAULT_DISABLED: "1" }), false);
  assert.equal(getWorkingJobModelId(LEGACY_LLM_TASK_MODEL_ID, {}), GPT_6_LUNA_MODEL_ID);
  assert.equal(
    getWorkingJobModelId(LEGACY_LLM_TASK_MODEL_ID, { WORKING_JOBS_LUNA_DEFAULT_DISABLED: "1" }),
    LEGACY_LLM_TASK_MODEL_ID,
  );
  assert.equal(
    getWorkingJobModelId(LEGACY_EXTRACTOR_MODEL_ID, { WORKING_JOBS_LUNA_DEFAULT_DISABLED: "1" }),
    LEGACY_EXTRACTOR_MODEL_ID,
  );
  assert.equal(
    getWorkingJobModelId(LEGACY_WORKING_JOB_MODEL_ID, { WORKING_JOBS_LUNA_DEFAULT_DISABLED: "1" }),
    LEGACY_WORKING_JOB_MODEL_ID,
  );

  // Global kill switch OPENAI_GPT_6_LUNA_DISABLED=1 also falls back all default helpers cleanly.
  const globalKill = { OPENAI_GPT_6_LUNA_DISABLED: "1" };
  assert.equal(getDefaultChatModelId(globalKill), LEGACY_CHAT_MODEL_ID);
  assert.equal(getSubagentDefaultModelId(globalKill), LEGACY_SUBAGENT_FALLBACK_MODEL_ID);
  assert.equal(getWorkingJobModelId(LEGACY_WORKING_JOB_MODEL_ID, globalKill), LEGACY_WORKING_JOB_MODEL_ID);
  assert.equal(resolveCompletionEvaluatorModel(globalKill), LEGACY_COMPLETION_EVALUATOR_MODEL);

  // Explicit stronger selections (Astra / Claude) are never downgraded or overridden.
  const ownerCtx = { tenantId: 1, ownerTenantId: 1, personaId: 3, enabled: true };
  assert.equal(selectOwnerWorkModel("gpt-6.3-astra", ownerCtx, {}), "gpt-6.3-astra");
  assert.equal(selectOwnerWorkModel("gpt-6.2-astra", ownerCtx, {}), "gpt-6.2-astra");
  assert.equal(selectOwnerWorkModel("claude-sonnet-5", ownerCtx, {}), "claude-sonnet-5");
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. Multi-lane scheduled-job capped Luna fallback (Review pattern)
// ─────────────────────────────────────────────────────────────────────────────

test("scheduled-job Luna fallback enforces $0.25/day cap, single daily attempt, rollback switches, and state recording", async () => {
  assert.equal(DEFAULT_SCHEDULED_LUNA_DAILY_CAP_USD, 0.25);
  assert.equal(isScheduledLunaFallbackDisabled({}), false);
  assert.equal(isScheduledLunaFallbackDisabled({ SCHEDULED_LUNA_FALLBACK_DISABLED: "1" }), true);
  assert.equal(isScheduledLunaFallbackDisabled({ OPENAI_GPT_6_LUNA_DISABLED: "1" }), true);

  // Disabled switch skips without calling Luna.
  {
    const state: ScheduledLunaFallbackJobState = {};
    let invoked = 0;
    const res = await runCappedScheduledLunaFallback({
      jobId: "test-job",
      day: "2026-12-16",
      estimatedCostUsd: 0.05,
      state,
      env: { SCHEDULED_LUNA_FALLBACK_DISABLED: "1" },
      invokeLuna: async () => {
        invoked++;
        return { value: "ok", costUsd: 0.03 };
      },
    });
    assert.equal(res.ok, false);
    assert.equal(invoked, 0);
    assert.equal(state.lunaFallback?.outcome, "skipped_disabled");
  }

  // Over-cap estimate skips without calling Luna.
  {
    const state: ScheduledLunaFallbackJobState = {};
    let invoked = 0;
    const res = await runCappedScheduledLunaFallback({
      jobId: "test-job",
      day: "2026-12-16",
      estimatedCostUsd: 0.30,
      state,
      env: {},
      invokeLuna: async () => {
        invoked++;
        return { value: "ok", costUsd: 0.30 };
      },
    });
    assert.equal(res.ok, false);
    assert.equal(invoked, 0);
    assert.equal(state.lunaFallback?.outcome, "skipped_daily_cap");
  }

  // First attempt succeeds and records cost; second attempt on same UTC day is blocked.
  {
    const state: ScheduledLunaFallbackJobState = {};
    const recorded: ScheduledLunaFallbackRecord[] = [];
    let invoked = 0;
    const first = await runCappedScheduledLunaFallback({
      jobId: "test-job",
      day: "2026-12-16",
      estimatedCostUsd: 0.05,
      state,
      env: {},
      recordState: r => {
        recorded.push(r);
      },
      invokeLuna: async () => {
        invoked++;
        return { value: "synthesized", costUsd: 0.04 };
      },
    });
    assert.equal(first.ok, true);
    assert.equal(first.value, "synthesized");
    assert.equal(invoked, 1);
    assert.equal(state.lunaFallback?.outcome, "completed");
    assert.equal(state.lunaFallback?.spentTodayUsd, 0.04);
    assert.equal(recorded[0].outcome, "in_flight");
    assert.equal(recorded[1].outcome, "completed");

    const second = await runCappedScheduledLunaFallback({
      jobId: "test-job",
      day: "2026-12-16",
      estimatedCostUsd: 0.05,
      state,
      env: {},
      invokeLuna: async () => {
        invoked++;
        return { value: "should-not-run", costUsd: 0.04 };
      },
    });
    assert.equal(second.ok, false);
    assert.equal(invoked, 1);
    assert.equal(state.lunaFallback?.outcome, "skipped_daily_cap");
  }
});

test("multi-lane background recovery and tenant audit try free/flat lanes first, then at most one capped Luna attempt", async () => {
  // Project model recovery: free lanes fail with 429 → single Luna fallback succeeds and records outcome.
  {
    const jobState: ScheduledLunaFallbackJobState = {};
    const seen: string[] = [];
    const result = await recoverBackgroundCompletionWithLunaFallback(
      { model: "gpt-5.4", messages: [{ role: "user", content: "hi" }] },
      1,
      async model => {
        seen.push(model);
        return {
          actualModelId: model,
          client: {
            chat: {
              completions: {
                create: async () => {
                  throw Object.assign(new Error("rate limited"), { status: 429 });
                },
              },
            },
          },
        };
      },
      false,
      {
        jobId: "project-recovery-test",
        day: "2026-12-16",
        jobState,
        estimatedCostUsd: 0.05,
        env: {},
        invokeLuna: async () => ({
          value: { model: GPT_6_LUNA_MODEL_ID, choices: [{ message: { content: "ok" } }] },
          costUsd: 0.03,
        }),
      },
    );
    assert.equal(result.model, GPT_6_LUNA_MODEL_ID);
    assert.ok(seen.includes("gpt-5.4") && seen.includes("claude-sonnet-5"));
    assert.equal(jobState.lunaFallback?.outcome, "completed");
    assert.equal(jobState.lunaFallback?.fallback, GPT_6_LUNA_MODEL_ID);
  }

  // Tenant audit fallback: all 5 routes exhaust → single capped Luna attempt runs and records state.
  {
    const jobState: ScheduledLunaFallbackJobState = {};
    const triedLanes: string[] = [];
    const out = await runAuditFallbackWithLuna(
      {
        routes: auditRoutes("profundo", "claude-sonnet-5"),
        cursor: 0,
        beforeAttempt: async () => {},
        invoke: async route => {
          triedLanes.push(route.providerLane);
          throw new Error("provider down");
        },
      },
      {
        day: "2026-12-16",
        estimatedCostUsd: 0.05,
        jobState,
        env: {},
        invokeLuna: async () => ({ value: "luna-audit-ok", costUsd: 0.04 }),
      },
    );
    assert.equal(out, "luna-audit-ok");
    assert.ok(triedLanes.length >= 1);
    assert.equal(jobState.lunaFallback?.outcome, "completed");
    assert.equal(jobState.lunaFallback?.dailyCapUsd, 0.25);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. Completion / evaluator grading on Luna + artifact-backed evidence gate
// ─────────────────────────────────────────────────────────────────────────────

function sampleContract(): GoalContract {
  return {
    objective: "Deliver Q3 operations report",
    endState: "Q3 operations report artifact exists with verified analysis",
    verificationMethod: "Inspect the produced Q3 report artifact",
    invariants: ["Do not accept metadata-only completion claims without the produced artifact"],
    errorBudget: { maxFailedSteps: 1, regressionsCountDouble: true },
    resourceBudget: { maxSteps: 5, maxWallClockMs: 600_000 },
    escalationPath: "Escalate to owner",
    derivedBy: "default",
  };
}

const gullibleJudge: CompletionJudge = async () => ({
  stopConditionMet: true,
  invariantsIntact: true,
  unmetCriteria: [],
  reason: "Worker says done",
  judgeModel: GPT_6_LUNA_MODEL_ID,
});

test("completion evaluator defaults to gpt-6-luna with one-switch rollback and distinct-judge fallback", () => {
  assert.equal(COMPLETION_EVALUATOR_MODEL, GPT_6_LUNA_MODEL_ID);
  assert.equal(isEvaluatorLunaDefaultEnabled({}), true);
  assert.equal(isEvaluatorLunaDefaultEnabled({ EVALUATOR_LUNA_DEFAULT_DISABLED: "1" }), false);
  assert.equal(resolveCompletionEvaluatorModel({}), GPT_6_LUNA_MODEL_ID);
  assert.equal(
    resolveCompletionEvaluatorModel({ EVALUATOR_LUNA_DEFAULT_DISABLED: "1" }),
    LEGACY_COMPLETION_EVALUATOR_MODEL,
  );
  const distinct = pickDistinctJudgeModel([GPT_6_LUNA_MODEL_ID], {});
  assert.equal(distinct.collided, false);
  assert.notEqual(distinct.model, GPT_6_LUNA_MODEL_ID);
});

test("completion evaluator rejects metadata-only completion claims and passes when work-product artifact is in evidence", async () => {
  const metadataOnlyEvidence = {
    steps: [{ taskId: 1, description: "Write Q3 report", persona: "felix", status: "complete", resultSnippet: "Done!" }],
    summarySnippet: "All done! Report is finished.",
    deliverableLinks: [],
    elapsedMs: 1200,
  };
  assert.equal(hasWorkProductEvidence(metadataOnlyEvidence), false);

  const rejected = await evaluateCompletion(sampleContract(), metadataOnlyEvidence, {
    tenantId: 1,
    judge: gullibleJudge,
  });
  assert.equal(rejected.verdict, "incomplete");
  assert.equal(rejected.stopConditionMet, false);
  assert.equal(rejected.invariantsIntact, false);
  assert.match(rejected.reason, /metadata-only/i);

  const withWorkProduct = {
    ...metadataOnlyEvidence,
    workProducts: [
      {
        name: "q3-operations-report.md",
        path: "reports/q3-operations-report.md",
        content: "# Q3 Operations Report\nRevenue rose 14% YoY...",
      },
    ],
  };
  assert.equal(hasWorkProductEvidence(withWorkProduct), true);

  const passedWithArtifact = await evaluateCompletion(sampleContract(), withWorkProduct, {
    tenantId: 1,
    judge: gullibleJudge,
  });
  assert.equal(passedWithArtifact.verdict, "done");
  assert.equal(passedWithArtifact.stopConditionMet, true);
  assert.equal(passedWithArtifact.evaluatorModel, GPT_6_LUNA_MODEL_ID);

  const passedWithLink = await evaluateCompletion(
    sampleContract(),
    { ...metadataOnlyEvidence, deliverableLinks: ["https://drive.google.com/file/d/report123/view"] },
    { tenantId: 1, judge: gullibleJudge },
  );
  assert.equal(passedWithLink.verdict, "done");
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. Generalized gpt-6.2-astra decision checkpoints across all 4 action classes
// ─────────────────────────────────────────────────────────────────────────────

const FOUR_CLASS_FIXTURES: Array<{
  actionClass: ConsequentialActionClass;
  toolName: string;
  args: Record<string, unknown>;
  context?: { tenantId?: number; estimatedSpendUsd?: number; dailyCapUsd?: number; spentTodayUsd?: number };
}> = [
  {
    actionClass: "publish_republish",
    toolName: "publish_social_post",
    args: { platform: "x", text: "Announcing release" },
  },
  {
    actionClass: "over_budget_spend",
    toolName: "stripe_create_payout",
    args: { amount: 750_00, currency: "usd" },
  },
  {
    actionClass: "outbound_send",
    toolName: "send_sms",
    args: { to: "+15550001234", body: "Hello customer" },
  },
  {
    actionClass: "destructive_file_or_db",
    toolName: "exec",
    args: { command: "rm -rf /tmp/staging-data" },
  },
];

test("classifyConsequentialAction covers all 4 classes and leaves Felix send_email approval gate untouched", () => {
  for (const fixture of FOUR_CLASS_FIXTURES) {
    const classified = classifyConsequentialAction(fixture.toolName, fixture.args, fixture.context);
    assert.ok(classified, `expected ${fixture.toolName} to classify`);
    assert.equal(classified.actionClass, fixture.actionClass);
  }
  // Additional coverage: bwb_weekly_build autopublish, over daily budget, gmail.send, DROP TABLE
  assert.equal(
    classifyConsequentialAction("bwb_weekly_build", { autopublish: true })?.actionClass,
    "publish_republish",
  );
  assert.equal(
    classifyConsequentialAction("bwb_weekly_build", { autopublish: false }),
    null,
  );
  assert.equal(
    classifyConsequentialAction("sandbox_run", { estimatedUsd: 40 }, { tenantId: 1, dailyCapUsd: 25 })?.actionClass,
    "over_budget_spend",
  );
  // Cumulative daily spend + requested spend exceeding cap triggers checkpoint even when single call < cap.
  assert.equal(
    classifyConsequentialAction(
      "sandbox_run",
      { estimatedUsd: 10 },
      { tenantId: 1, spentTodayUsd: 20, dailyCapUsd: 25 },
    )?.actionClass,
    "over_budget_spend",
  );
  assert.equal(
    classifyConsequentialAction("google_workspace", { service: "gmail", action: "send" })?.actionClass,
    "outbound_send",
  );
  assert.equal(
    classifyConsequentialAction("exec_sql", { sql: "DROP TABLE customers;" })?.actionClass,
    "destructive_file_or_db",
  );
  // Felix send_email approval gate MUST stay intact and untouched!
  assert.equal(
    classifyConsequentialAction("send_email", { to: "user@example.com", subject: "Hi", body: "Test" }),
    null,
  );
});

test("generalized decision checkpoints halt fail-closed on stop / non-proceed / errors and proceed on proceed for all 4 classes", async () => {
  for (const fixture of FOUR_CLASS_FIXTURES) {
    const classified = classifyConsequentialAction(fixture.toolName, fixture.args, fixture.context)!;

    // (a) STOP verdict → halts fail-closed + records owner-visible audit
    {
      const audits: FelixGpt63AuditEntry[] = [];
      let requestedModel = "";
      const res = await evaluateConsequentialActionCheckpoint(
        {
          actionClass: classified.actionClass,
          action: fixture.toolName,
          evidence: { args: fixture.args },
          proposedBudget: classified.proposedBudget,
        },
        {
          auditSink: e => { audits.push(e); },
          dispatchDecisionModel: async ({ decisionModelId }) => {
            requestedModel = decisionModelId;
            return {
              actualModelId: decisionModelId,
              content: JSON.stringify({
                verdict: "stop",
                reasons: ["Unverified consequential impact"],
                budget: { maxTokens: 0, maxCostUsd: 0 },
              }),
            };
          },
        },
      );
      assert.equal(requestedModel, DEFAULT_DECISION_CHECKPOINT_MODEL_ID);
      assert.equal(res.allowed, false);
      assert.equal(res.verdict?.verdict, "stop");
      assert.equal(res.ownerVisibleAuditRecorded, true);
      assert.equal(audits.length, 1);
      assert.equal(audits[0].event, "checkpoint_halted");
    }

    // (b) PROCEED-WITH-CHANGES verdict (non-proceed) → halts fail-closed + records owner-visible audit
    {
      const audits: FelixGpt63AuditEntry[] = [];
      const res = await evaluateConsequentialActionCheckpoint(
        {
          actionClass: classified.actionClass,
          action: fixture.toolName,
          evidence: { args: fixture.args },
          proposedBudget: classified.proposedBudget,
        },
        {
          auditSink: e => { audits.push(e); },
          dispatchDecisionModel: async ({ decisionModelId }) => ({
            actualModelId: decisionModelId,
            content: JSON.stringify({
              verdict: "proceed-with-changes",
              reasons: ["Scope must be narrowed before execution"],
              amendedPlan: "Dry-run first",
              budget: { maxTokens: 2048, maxCostUsd: 0.1 },
            }),
          }),
        },
      );
      assert.equal(res.allowed, false);
      assert.equal(res.verdict?.verdict, "proceed-with-changes");
      assert.equal(audits[0].event, "checkpoint_halted");
    }

    // (c) Dispatcher error / invalid JSON → halts fail-closed + records owner-visible audit
    {
      const audits: FelixGpt63AuditEntry[] = [];
      const res = await evaluateConsequentialActionCheckpoint(
        {
          actionClass: classified.actionClass,
          action: fixture.toolName,
          evidence: { args: fixture.args },
          proposedBudget: classified.proposedBudget,
        },
        {
          auditSink: e => { audits.push(e); },
          dispatchDecisionModel: async () => {
            throw new Error("checkpoint provider unreachable");
          },
        },
      );
      assert.equal(res.allowed, false);
      assert.equal(audits[0].event, "checkpoint_rejected");
    }

    // (d) PROCEED verdict → allowed + records owner-visible approval audit
    {
      const audits: FelixGpt63AuditEntry[] = [];
      const res = await evaluateConsequentialActionCheckpoint(
        {
          actionClass: classified.actionClass,
          action: fixture.toolName,
          evidence: { args: fixture.args },
          proposedBudget: classified.proposedBudget,
        },
        {
          auditSink: e => { audits.push(e); },
          dispatchDecisionModel: async ({ decisionModelId }) => ({
            actualModelId: decisionModelId,
            content: JSON.stringify({
              verdict: "proceed",
              reasons: ["Evidence verified and budget approved"],
              budget: { maxTokens: 4096, maxCostUsd: 0.25 },
            }),
          }),
        },
      );
      assert.equal(res.allowed, true);
      assert.equal(res.verdict?.verdict, "proceed");
      assert.equal(res.verdict?.decisionModel, DEFAULT_DECISION_CHECKPOINT_MODEL_ID);
      assert.equal(res.ownerVisibleAuditRecorded, true);
      assert.equal(audits.length, 1);
      assert.equal(audits[0].event, "checkpoint_verdict");
    }
  }

  // Self-confirmation via GPT-6.3 Astra is forbidden fail-closed.
  const audits: FelixGpt63AuditEntry[] = [];
  const selfConfirm = await evaluateConsequentialActionCheckpoint(
    {
      actionClass: "publish_republish",
      action: "publish_social_post",
      evidence: "test",
      proposedBudget: { maxTokens: 1000, maxCostUsd: 0.1 },
      decisionModelId: "gpt-6.3-astra",
    },
    { auditSink: e => { audits.push(e); } },
  );
  assert.equal(selfConfirm.allowed, false);
  assert.equal(audits[0].event, "checkpoint_rejected");
});
