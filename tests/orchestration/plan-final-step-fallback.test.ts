import assert from "node:assert/strict";
import test from "node:test";
import { driveArtifactPropertyValue } from "../../server/lib/drive-artifact-property";
import { buildFallbackDeliverable, fallbackArtifactKey, fileFallbackDeliverable } from "../../server/lib/plan-fallback-deliverable";
import { synthesizeResults } from "../../server/ceo-plan-synthesis";
import type { OrchestrationPlan } from "../../server/ceo-orchestrator";

const plan = (finalError = "Step 3 timed out after 180s; auto-retry disabled"): OrchestrationPlan => ({
  id: "plan_test_fallback", objective: "Research and file a brief", status: "failed", createdAt: 1,
  completedAt: 2, conversationId: 0, tenantId: 1, warRoom: {}, callerDepth: 0,
  steps: [
    { taskId: 1, description: "Research", assignedPersona: "Radar", dependsOn: [], requiredSkillType: "research", status: "complete", result: "ALPHA findings" },
    { taskId: 2, description: "Cost", assignedPersona: "Atlas", dependsOn: [], requiredSkillType: "analysis", status: "complete", result: "BRAVO numbers" },
    { taskId: 3, description: "Synthesize and file", assignedPersona: "Scribe", dependsOn: [1, 2], requiredSkillType: "writing", status: "failed", error: finalError },
  ],
});

test("a timed-out final step is filed from the completed step outputs", async () => {
  const p = plan();
  let filedContent = "";
  const filed = await fileFallbackDeliverable(p, async ({ content }) => { filedContent = content; return "https://drive.google.com/file/d/fixture/view"; });
  assert.ok(filed);
  assert.match(filedContent, /fallback-assembled/);
  assert.match(filedContent, /ALPHA findings[\s\S]*BRAVO numbers/);
  assert.match(filedContent, /Step 3 \(Scribe\): Step 3 timed out/);
  assert.deepEqual(p.steps[2].deliverableLinks, [filed!.link]);
  p.fallbackDeliverable = filed!;
  assert.match(synthesizeResults(p), /Fallback-assembled/);
});

test("any unfinished final step files; a completed or approval-paused run does not", () => {
  assert.ok(buildFallbackDeliverable(plan("budget exhausted")));
  const done = plan(); done.steps[2].status = "complete";
  assert.equal(buildFallbackDeliverable(done), null);
  const waiting = plan(); waiting.steps[1].status = "awaiting_approval";
  assert.equal(buildFallbackDeliverable(waiting), null);
  const empty = plan(); empty.steps[0].status = empty.steps[1].status = "failed";
  assert.match(buildFallbackDeliverable(empty)!.content, /No step produced any output/);
});

test("a filing failure never claims a deliverable", async () => {
  const p = plan();
  assert.equal(await fileFallbackDeliverable(p, async () => { throw new Error("drive down"); }), null);
  assert.match(p.steps[2].error!, /fallback filing also failed: drive down/);
  assert.equal(p.steps[2].deliverableLinks, undefined);
});

test("the Drive recovery key is accepted by the real uploader rule", () => {
  for (const id of ["plan_1798227335399_fbk1", "plan." + "x".repeat(300)]) {
    assert.doesNotThrow(() => driveArtifactPropertyValue(fallbackArtifactKey(1, id)));
  }
});
