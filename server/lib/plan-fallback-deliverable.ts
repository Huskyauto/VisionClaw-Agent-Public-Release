/**
 * Deterministic final-step fallback for CEO plans. When the final synthesis step
 * does not finish, the orchestrator files the gathered step outputs itself: no model
 * calls, no tool re-runs, no email.
 */
import type { OrchestrationPlan } from "../ceo-orchestrator";
import { ADMIN_TENANT_ID } from "../tenant-constants";
import { getFinalSynthesisStepIds } from "./orchestration-degradation";

export interface FiledFallback { link: string; fileName: string }
export type FallbackFiler = (input: { tenantId: number; planId: string; fileName: string; content: string }) => Promise<string>;

export function buildFallbackDeliverable(plan: OrchestrationPlan): { stepId: number; content: string } | null {
  const finals = getFinalSynthesisStepIds(plan.steps);
  const finalSteps = plan.steps.filter((s) => finals.has(s.taskId));
  if (finalSteps.some((s) => s.status === "complete")) return null;
  // An approval wait is a pause, not the end of the run.
  if (plan.steps.some((s) => s.status === "awaiting_approval")) return null;
  // Timeout, exhausted budget or any other end without a final result.
  const unfinished = finalSteps.find((s) => s.status === "failed") ?? finalSteps[0];
  if (!unfinished) return null;
  const gathered = plan.steps.filter((s) => s.status === "complete" && s.result?.trim());
  const content = [
    "# Partial deliverable (fallback-assembled)",
    "",
    "The final step did not finish. The orchestrator assembled this from the completed step outputs without further model work. It has not been synthesized or verified.",
    "",
    `Plan: ${plan.id}`,
    `Objective: ${plan.objective}`,
    "",
    "## Failed steps",
    ...plan.steps.filter((s) => s.status === "failed").map((s) => `- Step ${s.taskId} (${s.assignedPersona}): ${(s.error || "failed").slice(0, 300)}`),
    ...(gathered.length ? [] : ["", "No step produced any output."]),
    ...gathered.flatMap((s) => ["", `## Step ${s.taskId} (${s.assignedPersona}): ${s.description.slice(0, 160)}`, "", s.result!]),
    "",
  ].join("\n");
  return { stepId: unfinished.taskId, content };
}

/** Drive accepts only `artifact:` or `delivery:` recovery keys. */
export const fallbackArtifactKey = (tenantId: number, planId: string) =>
  `artifact:ceo-fallback:${tenantId}:${planId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 120)}`;

const fileToDrive: FallbackFiler = async ({ tenantId, planId, fileName, content }) => {
  const identity = fallbackArtifactKey(tenantId, planId);
  if (tenantId === ADMIN_TENANT_ID) {
    // Owner work stays private: nothing here was reviewed for link sharing.
    const { uploadToDrive } = await import("../google-drive");
    const uploaded = await uploadToDrive({
      fileData: Buffer.from(content, "utf8"), fileName, mimeType: "text/markdown",
      share: false, customerDelivery: true, folderLabel: "Fallback deliverables", durableArtifactKey: identity,
    });
    if (!uploaded.success || !uploaded.webViewLink) throw new Error(uploaded.error || "Drive upload returned no link");
    return uploaded.webViewLink;
  }
  const { deliverDigitalProduct } = await import("../delivery-pipeline");
  const delivered = await deliverDigitalProduct({
    tenantId, customerName: "Plan owner", productName: "Partial plan deliverable", sendEmail: false,
    fileData: Buffer.from(content, "utf8"), fileName, mimeType: "text/markdown", idempotencyKey: identity,
  });
  if (!delivered.success || !delivered.shareableLink) throw new Error(delivered.error || "Delivery returned no link");
  return delivered.shareableLink;
};

/** Never throws: a filing failure leaves the plan failed, with the reason on the final step. */
export async function fileFallbackDeliverable(plan: OrchestrationPlan, file: FallbackFiler = fileToDrive): Promise<FiledFallback | null> {
  const assembled = buildFallbackDeliverable(plan);
  if (!assembled) return null;
  const step = plan.steps.find((s) => s.taskId === assembled.stepId)!;
  const fileName = `${plan.id.replace(/[^a-zA-Z0-9_-]/g, "_")}-partial-deliverable.md`;
  try {
    const link = await file({ tenantId: plan.tenantId, planId: plan.id, fileName, content: assembled.content });
    step.deliverableLinks = [link];
    return { link, fileName };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[ceo] fallback deliverable filing failed for ${plan.id}: ${message}`);
    step.error = `${step.error}; fallback filing also failed: ${message.slice(0, 200)}`;
    return null;
  }
}
