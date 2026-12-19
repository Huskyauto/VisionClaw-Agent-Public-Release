import test from "node:test";
import assert from "node:assert/strict";
import {
  STOREFRONT_BUILD_INSIGHTS_ROOT_ID,
  resolveStorefrontDayFolder,
  buildScopedStorefrontPromptContext,
  extractExplicitDriveFolderIds,
  buildOrchestratorScopedDriveGuidance,
} from "../../server/lib/storefront-drive-scope";
import {
  resetStorefrontWatchdogStateForTest,
  runStorefrontSlotWatchdog,
} from "../../server/lib/storefront-slot-watchdog";
import {
  selectNextOrchestrationSteps,
  detectBlockedToolStepFailure,
  buildDegradedSynthesisPromptBlock,
  computeFinalPlanStatus,
} from "../../server/lib/orchestration-degradation";
import { synthesizeResults } from "../../server/ceo-plan-synthesis";
import type { OrchestrationPlan } from "../../server/ceo-orchestrator";

test("Item 1: resolveStorefrontDayFolder uses strictly scoped folderId on every list call (zero unscoped searches)", async () => {
  const listCalls: Array<{ folderId: string; query?: string }> = [];
  const res = await resolveStorefrontDayFolder({
    chicagoDate: "2026-12-18",
    rootFolderId: STOREFRONT_BUILD_INSIGHTS_ROOT_ID,
    tenantId: 1,
    createIfMissing: false,
    deps: {
      listFiles: async ({ folderId, query }) => {
        assert.ok(folderId && folderId.length >= 15, "every listFiles call must pass an explicit folderId");
        listCalls.push({ folderId, query });
        if (folderId === STOREFRONT_BUILD_INSIGHTS_ROOT_ID) {
          return {
            success: true,
            complete: true,
            files: [{ id: "month-folder-2026-12", name: "2026-12", mimeType: "application/vnd.google-apps.folder" }],
          };
        }
        if (folderId === "month-folder-2026-12") {
          return {
            success: true,
            complete: true,
            files: [{ id: "1Qo7L9jFJaDOLuMWJGwzHPz8UFwLmMSXg", name: "2026-12-18", mimeType: "application/vnd.google-apps.folder" }],
          };
        }
        throw new Error(`Unexpected folderId: ${folderId}`);
      },
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.monthFolderId, "month-folder-2026-12");
  assert.equal(res.dayFolderId, "1Qo7L9jFJaDOLuMWJGwzHPz8UFwLmMSXg");
  assert.equal(listCalls.length, 2);
  assert.equal(listCalls[0].folderId, STOREFRONT_BUILD_INSIGHTS_ROOT_ID);
  assert.equal(listCalls[1].folderId, "month-folder-2026-12");

  const ctx = buildScopedStorefrontPromptContext(res);
  assert.match(ctx, /1Qo7L9jFJaDOLuMWJGwzHPz8UFwLmMSXg/);
  assert.match(ctx, /NEVER call google_drive list or search without an explicit folderId/i);
});

test("Item 1: resolveStorefrontDayFolder creates missing YYYY-MM-DD folder under explicit month parent", async () => {
  const created: Array<{ name: string; parentFolderId: string }> = [];
  const res = await resolveStorefrontDayFolder({
    chicagoDate: "2026-12-19",
    rootFolderId: STOREFRONT_BUILD_INSIGHTS_ROOT_ID,
    tenantId: 1,
    createIfMissing: true,
    deps: {
      listFiles: async ({ folderId }) => {
        if (folderId === STOREFRONT_BUILD_INSIGHTS_ROOT_ID) {
          return {
            success: true,
            complete: true,
            files: [{ id: "month-2026-12-id-xyz", name: "2026-12", mimeType: "application/vnd.google-apps.folder" }],
          };
        }
        return { success: true, complete: true, files: [] };
      },
      createFolder: async ({ name, parentFolderId }) => {
        created.push({ name, parentFolderId });
        return { id: "new-day-folder-2026-12-19" };
      },
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.createdMonth, false);
  assert.equal(res.createdDay, true);
  assert.equal(res.dayFolderId, "new-day-folder-2026-12-19");
  assert.deepEqual(created, [{ name: "2026-12-19", parentFolderId: "month-2026-12-id-xyz" }]);
});

test("Item 1: storefront watchdog descends into scoped YYYY-MM/YYYY-MM-DD folder when present", async () => {
  resetStorefrontWatchdogStateForTest();
  const listedFolders: string[] = [];
  const uploaded: Array<{ fileName: string; parentFolderId: string }> = [];
  const res = await runStorefrontSlotWatchdog({
    now: new Date("2026-12-18T14:00:00Z"), // 08:00 America/Chicago
    env: { NODE_ENV: "production" } as NodeJS.ProcessEnv,
    listFiles: async (folderId) => {
      listedFolders.push(folderId);
      if (folderId === STOREFRONT_BUILD_INSIGHTS_ROOT_ID) {
        return {
          success: true,
          complete: true,
          files: [{ id: "month-2026-12-folder", name: "2026-12", mimeType: "application/vnd.google-apps.folder" }],
        };
      }
      if (folderId === "month-2026-12-folder") {
        return {
          success: true,
          complete: true,
          files: [{ id: "day-2026-12-18-folder", name: "2026-12-18", mimeType: "application/vnd.google-apps.folder" }],
        };
      }
      if (folderId === "day-2026-12-18-folder") {
        return {
          success: true,
          complete: true,
          files: [{ id: "f-felix", name: "2026-12-18__felix__ideas__storefront-build__v001.md", size: "4100" }],
        };
      }
      throw new Error(`Unexpected folderId ${folderId}`);
    },
    uploadPlaceholder: async ({ fileName, parentFolderId }) => {
      uploaded.push({ fileName, parentFolderId });
      return { success: true, fileId: "ph-1" };
    },
    notifyOwner: async () => {},
  });

  assert.deepEqual(listedFolders, [
    STOREFRONT_BUILD_INSIGHTS_ROOT_ID,
    "month-2026-12-folder",
    "day-2026-12-18-folder",
  ]);
  assert.equal(res.outcomes.find((o) => o.slotId === "felix")?.status, "present");
  assert.equal(res.outcomes.find((o) => o.slotId === "visionclaw-review")?.status, "placeholder_filed");
  assert.equal(uploaded.length, 1);
  assert.equal(uploaded[0].parentFolderId, "day-2026-12-18-folder");
  resetStorefrontWatchdogStateForTest();
});

test("Item 1: orchestrator scoped Drive guidance extracts explicit folderIds", () => {
  const ids = extractExplicitDriveFolderIds(
    "Review Storefront Build Insights in folderId 1Qo7L9jFJaDOLuMWJGwzHPz8UFwLmMSXg",
  );
  assert.ok(ids.includes("1Qo7L9jFJaDOLuMWJGwzHPz8UFwLmMSXg"));
  assert.ok(ids.includes(STOREFRONT_BUILD_INSIGHTS_ROOT_ID));

  const guidance = buildOrchestratorScopedDriveGuidance({
    objective: "Review Storefront Build Insights in folderId 1Qo7L9jFJaDOLuMWJGwzHPz8UFwLmMSXg",
    stepDescription: "List today's submissions from Drive",
    toolChain: ["google_drive"],
    projectId: null,
  });
  assert.match(guidance, /SCOPED DRIVE ACCESS RULE/);
  assert.match(guidance, /1Qo7L9jFJaDOLuMWJGwzHPz8UFwLmMSXg/);
});

test("Item 2: multi-step plan with Drive scope-block + timeout still runs final synthesis and produces partial deliverable", () => {
  const driveBlockReason = detectBlockedToolStepFailure([
    {
      name: "google_drive",
      output: {
        success: false,
        missingScope: "projectId_or_exact_folderId",
        error:
          "Source discovery is incomplete (projectId_or_exact_folderId: Drive scoping blocked (missing scope: projectId or exact folderId): tenant 1 has >256 registered Drive root folders (query cap 256). Pass an explicit projectId or an authorized folderId.)",
      },
    },
  ]);
  assert.ok(driveBlockReason, "unscoped Drive scope-block must be detected as a step failure");
  assert.match(driveBlockReason!, /Drive scoping blocked/);

  // Repro of plan_1797598789171_25tc: 5 steps; steps 1 & 2 succeed, step 3 times out,
  // step 4 hits Drive scope-block, step 5 (final QA/synthesis) depends on [1, 2, 3, 4].
  const plan: OrchestrationPlan = {
    id: "plan_repro_degrade",
    objective: "Produce daily intelligence brief and file partial report if any leg fails",
    status: "executing",
    createdAt: Date.now() - 10_000,
    conversationId: 1,
    tenantId: 1,
    warRoom: {
      1: "Market research completed with 3 sourced findings.",
      2: "Pricing benchmark completed.",
    },
    callerDepth: 0,
    steps: [
      { taskId: 1, description: "Research market", assignedPersona: "Neptune", dependsOn: [], requiredSkillType: "Research", status: "complete", result: "Market research completed with 3 sourced findings." },
      { taskId: 2, description: "Benchmark pricing", assignedPersona: "Atlas", dependsOn: [], requiredSkillType: "Finance", status: "complete", result: "Pricing benchmark completed." },
      { taskId: 3, description: "Draft outreach copy", assignedPersona: "Teagan", dependsOn: [], requiredSkillType: "Marketing", status: "failed", error: "Step 3 timed out after 180s" },
      { taskId: 4, description: "Scan Drive folder", assignedPersona: "Radar", dependsOn: [], requiredSkillType: "Research", status: "failed", error: driveBlockReason! },
      { taskId: 5, description: "Final QA synthesis and file deliverable", assignedPersona: "Scribe", dependsOn: [1, 2, 3, 4], requiredSkillType: "Writing", status: "pending" },
    ],
  };

  const next = selectNextOrchestrationSteps(plan, { packetReview: false });
  assert.deepEqual(next.runnableSteps.map((s) => s.taskId), [5]);
  assert.deepEqual(next.degradedSynthesisStepIds, [5]);

  const degradedBlock = buildDegradedSynthesisPromptBlock(plan);
  assert.match(degradedBlock, /Step 3 \(Teagan\).*timed out after 180s/);
  assert.match(degradedBlock, /Step 4 \(Radar\).*Drive scoping blocked/);
  assert.match(degradedBlock, /Complete with failures noted \(Partial Deliverable\)/);

  // Final synthesis runs and files partial deliverable naming failed steps
  plan.steps[4].status = "complete";
  plan.steps[4].result =
    "Partial deliverable filed. Completed: Steps 1 & 2. Failed Steps & Reasons: Step 3 (Teagan) timed out; Step 4 (Radar) Drive scoping blocked.";
  plan.status = computeFinalPlanStatus(plan, { packetReview: false });
  plan.completedAt = Date.now();

  assert.equal(plan.status, "complete_with_failures");
  const synthesized = synthesizeResults(plan);
  assert.match(synthesized, /Complete with Failures Noted \(Partial Deliverable\)/);
  assert.match(synthesized, /Step 3.*timed out after 180s/);
  assert.match(synthesized, /Step 4.*Drive scoping blocked/);
});

test("Item 2: strict packet-review plans remain fail-closed (never degraded)", () => {
  const plan: OrchestrationPlan = {
    id: "plan_packet_review",
    objective: "Review packet manifest in strict mode",
    status: "executing",
    createdAt: Date.now() - 5_000,
    conversationId: 1,
    tenantId: 1,
    warRoom: {},
    callerDepth: 0,
    steps: [
      { taskId: 1, description: "Read source", assignedPersona: "Radar", dependsOn: [], requiredSkillType: "Research", status: "failed", error: "Missing source" },
      { taskId: 2, description: "File review", assignedPersona: "Scribe", dependsOn: [1], requiredSkillType: "Writing", status: "pending" },
    ],
  };

  const next = selectNextOrchestrationSteps(plan, { packetReview: true });
  assert.equal(next.runnableSteps.length, 0);
  assert.equal(computeFinalPlanStatus(plan, { packetReview: true }), "failed");
});
