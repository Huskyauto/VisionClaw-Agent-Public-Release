/**
 * Graceful degradation helpers for CEO multi-step orchestration plans.
 *
 * When an upstream step times out or hits a blocked tool call (such as a Drive
 * scope-block), independent steps continue, blocked intermediate steps are
 * marked failed with their upstream reason, and the final synthesis/terminal
 * step ALWAYS runs in partial-deliverable mode so the plan ends
 * "complete_with_failures" with a filed partial deliverable naming failed steps
 * and reasons instead of dying mid-chain with no output.
 */

import type { OrchestrationPlan, OrchestrationStep } from "../ceo-orchestrator";

export interface DegradedSchedulingResult {
  runnableSteps: OrchestrationStep[];
  skippedSteps: OrchestrationStep[];
  degradedSynthesisStepIds: number[];
}

/**
 * Identify terminal/sink steps in the plan DAG (steps that no other step
 * depends on). If a plan has a cycle or unusual graph with no pure sink, falls
 * back to the last step in plan.steps.
 */
export function getFinalSynthesisStepIds(steps: readonly OrchestrationStep[]): Set<number> {
  const dependedOn = new Set<number>();
  for (const s of steps) {
    for (const dep of s.dependsOn || []) dependedOn.add(dep);
  }
  const sinks = steps.filter((s) => !dependedOn.has(s.taskId)).map((s) => s.taskId);
  if (sinks.length > 0) return new Set(sinks);
  const last = steps[steps.length - 1];
  return last ? new Set([last.taskId]) : new Set();
}

/**
 * Select the next runnable steps for a plan round.
 *
 * 1. First, prefer strictly runnable steps whose dependencies are ALL complete.
 * 2. When no strictly runnable steps exist, no steps are running, and the plan
 *    is NOT a strict packet-review plan:
 *    - Any pending non-terminal step whose dependencies are all settled
 *      (complete or failed) with at least one failure is marked failed
 *      ("Skipped: upstream dependency step(s) failed: ...") so downstream
 *      terminal synthesis steps can settle.
 *    - Any pending terminal/final synthesis step whose dependencies are all
 *      settled (complete or failed) with at least one failure is returned as
 *      runnable in degraded partial-deliverable mode so final synthesis ALWAYS
 *      runs with whatever partial results exist.
 */
export function selectNextOrchestrationSteps(
  plan: OrchestrationPlan,
  options: { packetReview?: boolean } = {},
): DegradedSchedulingResult {
  const strictRunnable = plan.steps.filter(
    (s) =>
      s.status === "pending" &&
      s.dependsOn.every((dep) => {
        const depStep = plan.steps.find((ds) => ds.taskId === dep);
        return depStep?.status === "complete";
      }),
  );

  if (strictRunnable.length > 0 || options.packetReview) {
    return { runnableSteps: strictRunnable, skippedSteps: [], degradedSynthesisStepIds: [] };
  }

  const hasRunning = plan.steps.some((s) => s.status === "running");
  if (hasRunning) {
    return { runnableSteps: [], skippedSteps: [], degradedSynthesisStepIds: [] };
  }

  const sinkIds = getFinalSynthesisStepIds(plan.steps);
  const skippedSteps: OrchestrationStep[] = [];
  const degradedRunnable: OrchestrationStep[] = [];
  const degradedSynthesisStepIds: number[] = [];

  // Settle any intermediate (non-sink) pending steps blocked by failed dependencies
  // so terminal synthesis steps that depend on them can become runnable.
  let progress = true;
  while (progress) {
    progress = false;
    for (const s of plan.steps) {
      if (s.status !== "pending" || sinkIds.has(s.taskId)) continue;
      const deps = s.dependsOn.map((id) => plan.steps.find((ds) => ds.taskId === id));
      const allSettled = deps.every((d) => d && (d.status === "complete" || d.status === "failed"));
      const failedDeps = deps.filter((d): d is OrchestrationStep => Boolean(d && d.status === "failed"));
      if (allSettled && failedDeps.length > 0) {
        const depSummary = failedDeps
          .map((d) => `Step ${d.taskId} (${d.assignedPersona}): ${(d.error || "failed").slice(0, 120)}`)
          .join("; ");
        s.status = "failed";
        s.error = `Skipped because upstream dependency failed — ${depSummary}`;
        s.completedAt = Date.now();
        skippedSteps.push(s);
        progress = true;
      }
    }
  }

  // Now release terminal/final synthesis steps whose dependencies are all settled.
  for (const s of plan.steps) {
    if (s.status !== "pending" || !sinkIds.has(s.taskId)) continue;
    const deps = s.dependsOn.map((id) => plan.steps.find((ds) => ds.taskId === id));
    const allSettled = deps.every((d) => d && (d.status === "complete" || d.status === "failed"));
    if (allSettled) {
      (s as any)._degradedSynthesis = true;
      degradedRunnable.push(s);
      degradedSynthesisStepIds.push(s.taskId);
    }
  }

  return { runnableSteps: degradedRunnable, skippedSteps, degradedSynthesisStepIds };
}

/**
 * Detect when every tool call a step attempted failed/was blocked (e.g., Drive
 * scope-block or tool error) so the step is marked failed with its concrete
 * reason instead of silently succeeding.
 */
export function detectBlockedToolStepFailure(toolsUsed: unknown): string | null {
  if (!Array.isArray(toolsUsed) || toolsUsed.length === 0) return null;
  let succeeded = 0;
  const errors: string[] = [];
  for (const entry of toolsUsed) {
    const out = (entry as any)?.output;
    const name = typeof entry === "string" ? entry : String((entry as any)?.name || "tool");
    const errText =
      typeof out?.error === "string" && out.error.trim()
        ? out.error.trim()
        : out?.success === false
          ? String(out?.scopeDetail || out?.message || "tool returned success=false")
          : null;
    if (errText) {
      errors.push(`${name}: ${errText.slice(0, 220)}`);
    } else if (out !== undefined) {
      succeeded++;
    }
  }
  if (errors.length === 0 || succeeded > 0) return null;
  const hardBlock = errors.some((e) =>
    /Drive scoping blocked|Source discovery is incomplete|missingScope|scope-blocked|blocked|timed?\s*out|unauthorized|forbidden/i.test(e),
  );
  if (!hardBlock) return null;
  return `Tool call blocked/failed (${errors.length}/${toolsUsed.length} failed): ${errors.slice(0, 3).join("; ")}`;
}

/**
 * Prompt addendum injected into the final synthesis step when running in
 * degraded partial-deliverable mode after one or more upstream steps failed.
 */
export function buildDegradedSynthesisPromptBlock(plan: OrchestrationPlan): string {
  const failedSteps = plan.steps.filter((s) => s.status === "failed");
  const completedSteps = plan.steps.filter((s) => s.status === "complete");
  if (failedSteps.length === 0) return "";

  const lines = [
    "",
    "PARTIAL DELIVERABLE MODE — UPSTREAM STEP FAILURES (MANDATORY):",
    `One or more upstream steps failed (${failedSteps.length} failed, ${completedSteps.length} completed). You MUST still complete this final synthesis step and produce/file a partial deliverable using all available completed results.`,
    "",
    "Completed upstream steps available:",
    ...(completedSteps.length > 0
      ? completedSteps.map((s) => `- Step ${s.taskId} (${s.assignedPersona}): ${s.description.slice(0, 120)}`)
      : ["- None (document the failed steps and diagnostic reasons clearly)"]),
    "",
    "Failed upstream steps (MUST be explicitly named with reasons in the partial deliverable):",
    ...failedSteps.map(
      (s) => `- Step ${s.taskId} (${s.assignedPersona}): ${s.description.slice(0, 120)} — FAILED: ${(s.error || "Unknown error").slice(0, 240)}`,
    ),
    "",
    "Requirements for your partial deliverable:",
    "1. Synthesize all completed step results into a usable partial deliverable and file it as requested if filing is part of this step.",
    "2. Include an explicit 'Failed Steps & Reasons' section naming each failed step above and why it failed.",
    "3. Mark the status clearly as 'Complete with failures noted (Partial Deliverable)'. Do NOT claim failed steps succeeded and do NOT abort without producing output.",
    "",
  ];
  return lines.join("\n");
}

/**
 * Compute terminal plan status after all runnable/degraded steps settle.
 */
export function computeFinalPlanStatus(
  plan: OrchestrationPlan,
  options: { packetReview?: boolean } = {},
): "complete" | "complete_with_failures" | "failed" {
  const allComplete = plan.steps.every((s) => s.status === "complete");
  if (allComplete) return "complete";
  if (options.packetReview) return "failed";

  const sinkIds = getFinalSynthesisStepIds(plan.steps);
  const anyFinalCompleted = plan.steps.some((s) => sinkIds.has(s.taskId) && s.status === "complete");
  const anyFailed = plan.steps.some((s) => s.status === "failed");
  if (anyFinalCompleted && anyFailed) return "complete_with_failures";
  return "failed";
}
