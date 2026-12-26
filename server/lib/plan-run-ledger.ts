/** Ledger entries and the final artifact check for owner orchestration runs. */
import type { OrchestrationPlan } from "../ceo-orchestrator";
import { dbLedgerStore, driveFileIdFromLink, fileOnce, ledgerEnabled, publishMirror, quietly, verifyArtifact, type LedgerStore, type Verifier } from "./task-ledger";

export interface PlanLedgerDeps { store?: LedgerStore; verify?: Verifier; file?: typeof fileOnce; mirror?: () => Promise<void> }

const planKey = (plan: OrchestrationPlan) => `plan:${plan.id}`;
const stepKey = (plan: OrchestrationPlan, id: number) => `plan:${plan.id}:step:${id}`;
const PLAN_DUE_MS = 60 * 60_000;

export async function assignPlan(plan: OrchestrationPlan, deps: PlanLedgerDeps = {}) {
  if (!ledgerEnabled(plan.tenantId)) return;
  const store = deps.store ?? dbLedgerStore;
  const dueAt = new Date(Date.now() + PLAN_DUE_MS);
  await quietly(async () => {
    await store.assign({ tenantId: plan.tenantId, taskKey: planKey(plan), kind: "orchestration_plan", ownerAgent: "orchestrator", status: "running", dueAt });
    for (const step of plan.steps) {
      await store.assign({ tenantId: plan.tenantId, taskKey: stepKey(plan, step.taskId), kind: "orchestration_step",
        ownerAgent: String(step.assignedPersona).slice(0, 60), status: "assigned", dueAt });
    }
  });
}

export async function markStepRunning(plan: OrchestrationPlan, stepId: number, deps: PlanLedgerDeps = {}) {
  if (!ledgerEnabled(plan.tenantId)) return;
  await quietly(() => (deps.store ?? dbLedgerStore).update(plan.tenantId, stepKey(plan, stepId), { status: "running" }));
}

const runRecord = (plan: OrchestrationPlan) => [
  "# Run record", "", `Plan: ${plan.id}`, `Objective: ${plan.objective}`,
  ...plan.steps.flatMap((s) => ["", `## Step ${s.taskId} (${s.assignedPersona}): ${s.status}`, "", s.result || s.error || "(no output)"]), "",
].join("\n");

/**
 * No verified artifact, no "complete". A run that claimed no file gets its own
 * step outputs filed as the record; a claimed file that cannot be opened fails
 * the run. Mutates plan.status and records every step.
 */
export async function concludePlan(plan: OrchestrationPlan, deps: PlanLedgerDeps = {}) {
  if (!ledgerEnabled(plan.tenantId) || plan.status === "paused" || plan.status === "executing") return;
  const store = deps.store ?? dbLedgerStore;
  const verify = deps.verify ?? verifyArtifact;
  // Folder and non-Drive links are not claimed files.
  const claimed = [...new Set(plan.steps.flatMap((s) => s.deliverableLinks ?? []))].filter((l) => driveFileIdFromLink(l));
  let link: string | null = null;
  let fileId: string | null = null;
  let issue = "";
  for (const candidate of claimed) {
    const checked = await verify(candidate);
    if (checked.ok) { link = candidate; fileId = checked.fileId; break; }
    issue = checked.reason;
  }
  if (!link && !claimed.length && plan.status !== "failed") {
    try {
      const receipt = await (deps.file ?? fileOnce)({ tenantId: plan.tenantId, fileName: `${plan.id.replace(/[^A-Za-z0-9_-]/g, "_")}-run-record.md`, content: runRecord(plan) });
      link = receipt.url;
      fileId = receipt.fileId;
      plan.runRecord = receipt.url;
    } catch (error) {
      issue = error instanceof Error ? error.message : String(error);
    }
  }
  if (!link && plan.status !== "failed") {
    plan.status = "failed";
    plan.verificationIssue = `No verified output file: ${issue || "nothing was filed"}. The work is retained; do not rerun it to replace the file.`;
  }
  const filed = link !== null && plan.status !== "failed";
  await quietly(async () => {
    await store.update(plan.tenantId, planKey(plan), {
      status: filed ? "filed" : "failed", outputLink: link, outputFileId: fileId, verified: link !== null,
      fallbackAssembled: !!plan.fallbackDeliverable,
      missReason: filed ? null : (plan.verificationIssue ? "no verified output file" : "run failed"),
    });
    for (const step of plan.steps) {
      const done = step.status === "complete" && filed;
      await store.update(plan.tenantId, stepKey(plan, step.taskId), {
        status: done ? "filed" : "failed", outputLink: done ? link : null, outputFileId: done ? fileId : null,
        verified: done, missReason: done ? null : `step ${step.status}`,
      });
    }
  });
  void (deps.mirror ?? publishMirror)();
}
