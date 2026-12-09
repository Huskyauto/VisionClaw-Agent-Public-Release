import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { currentTenantId, ownerDirectedRequestTenantId } from "./tenant-context";
import { ADMIN_TENANT_ID } from "../tenant-constants";

export const PROTECTED_WORKFLOWS = ["bwb-weekly", "daily-ai-insights", "storefront-build-insights", "owner-directed"] as const;
export type ProtectedWorkflow = typeof PROTECTED_WORKFLOWS[number];
const workflows: readonly string[] = PROTECTED_WORKFLOWS;
const scope = new AsyncLocalStorage<ProtectedWorkflow>();
function ownerRequestOutsideSharedQuota(): boolean {
  return ownerDirectedRequestTenantId() === ADMIN_TENANT_ID &&
    (process.env.OWNER_DIRECTED_BUDGET_MODE ?? "separate") === "separate";
}
const ATTEMPT_PREFIX = "protected-quota:";
export const PROTECTED_ATTEMPT_PATTERN = `^protected-quota:(${workflows.join("|")}):[a-f0-9]{64}$`;
export const PROTECTED_LEDGER_PATTERN = `^protected-quota/(${workflows.join("|")})\\|`;

/** Host execution scope only. Never accept a caller-supplied exemption flag.
 * Recurring hosts must verify source-pinned owner/record/content bindings first.
 * Does not grant owner identity, model access, money, retries or stop overrides. */
export function withProtectedWorkflowQuota<T>(workflow: ProtectedWorkflow, work: () => T): T {
  if (currentTenantId() !== ADMIN_TENANT_ID || !workflows.includes(workflow) ||
      (workflow === "owner-directed" && !ownerRequestOutsideSharedQuota())) {
    throw new Error("Protected workflow quota requires an existing trusted owner execution");
  }
  return scope.run(workflow, work);
}
export function protectedWorkflowFor(tenantId: number): ProtectedWorkflow | undefined {
  if (tenantId !== ADMIN_TENANT_ID || currentTenantId() !== tenantId) return undefined;
  const workflow = scope.getStore();
  if (workflow && workflow !== "owner-directed") return workflow;
  return ownerRequestOutsideSharedQuota() ? "owner-directed" : undefined;
}
export function protectedAttemptKey(workflow: ProtectedWorkflow, key: string): string {
  return `${ATTEMPT_PREFIX}${workflow}:${createHash("sha256").update(key).digest("hex")}`;
}
/** Both raw keys and returned receipts settle after ALS scope exit, without
 * granting exemption to a NEW reservation or allowing a duplicate key elsewhere. */
export function protectedAttemptCandidates(tenantId: number, key: string): string[] {
  if (tenantId !== ADMIN_TENANT_ID || key.startsWith(ATTEMPT_PREFIX)) return [key];
  return [key, ...workflows.map(w => protectedAttemptKey(w as ProtectedWorkflow, key))];
}
export function assertUnreservedAttemptKey(key: string): void {
  if (key.startsWith(ATTEMPT_PREFIX)) throw new Error("Reserved protected quota namespace cannot be supplied for admission");
}
export function quotaLedgerOperation(tenantId: number, operation?: string | null): string | null {
  const safe = operation?.startsWith("protected-quota/") ? "reserved-quota-label-refused" : operation ?? null;
  const workflow = protectedWorkflowFor(tenantId);
  return workflow ? `protected-quota/${workflow}|${safe ?? ""}` : safe;
}
