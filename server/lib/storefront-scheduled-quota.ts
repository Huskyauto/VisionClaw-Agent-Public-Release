import { createHash } from "node:crypto";
import { ADMIN_TENANT_ID } from "../tenant-constants";
import { currentTenantId, withTenantContext } from "./tenant-context";
import { withProtectedWorkflowQuota } from "./protected-workflow-quota";

// Owner-approved existing records, not a user-writable opt-in. Rebinding a
// prompt/cron/persona/target requires reviewed source, not a name or payload flag.
const APPROVED = new Map([
  [11533, { cron: "0 6 * * *", hash: "5352455352dc33ace47d05b20ef53c1bf26f73d1299aa2af45472f85fbfed42a" }],
  [11534, { cron: "0 8 * * *", hash: "ef074c5137acfc4b4e0548d60614e3045792545a18ba3565e8bc17570e9d6205" }],
]);
interface Row { id: number; tenant_id: number }
interface Payload { cron: string; prompt: string; expandViaPersona?: number; target: unknown; status: string }

/** Validate before claiming, so changed instructions neither spend nor consume
 * an occurrence. Ordinary schedules never acquire an exemption. */
export function assertApprovedStorefrontSchedule(row: Row, payload: Payload): boolean {
  const approved = APPROVED.get(row.id);
  if (!approved) return false;
  const target = payload.target as Record<string, unknown> | null;
  if (row.tenant_id !== ADMIN_TENANT_ID || payload.status !== "active"
    || payload.cron !== approved.cron || payload.expandViaPersona !== 2
    || !target || Object.keys(target).length !== 1 || target.channel !== "web"
    || typeof payload.prompt !== "string"
    || createHash("sha256").update(payload.prompt).digest("hex") !== approved.hash) {
    throw new Error("Approved storefront schedule binding changed; reconcile before execution");
  }
  return true;
}

/** Scheduler host only; this is not registered as a tool or request option. */
export function withStorefrontScheduledQuota<T>(row: Row, payload: Payload, work: () => T): T {
  if (!assertApprovedStorefrontSchedule(row, payload)) return work();
  const callerTenant = currentTenantId();
  if (callerTenant !== null && callerTenant !== ADMIN_TENANT_ID) {
    throw new Error("Storefront scheduler cannot replace another tenant context");
  }
  return withTenantContext({ tenantId: ADMIN_TENANT_ID, source: "cron" },
    () => withProtectedWorkflowQuota("storefront-build-insights", work));
}
