// ─────────────────────────────────────────────────────────────────────────────
// R94 SECURITY — AsyncLocalStorage tenant context
// ─────────────────────────────────────────────────────────────────────────────
// Propagates the authenticated tenantId through every async hop downstream
// of an Express request (or a background job), so that singleton clients
// (replitOpenai, createMeteredOpenAIClient cached instances) can attribute
// cost to the correct tenant WITHOUT every callsite having to thread
// `tenantId` as a parameter.
//
// Set at:
//   - server/auth.ts authMiddleware — wraps next() once per request
//   - server/job-worker.ts (background) — wraps each job handler
//   - explicit `withTenantContext(id, fn)` for cron / scheduled tasks
//
// Read at:
//   - server/providers.ts replitOpenai cost resolver
//   - server/providers.ts createMeteredOpenAIClient cost resolver
//
// Contract:
//   - currentTenantId() returns null if no context is active. Callers MUST
//     handle null deliberately (warn + fall back to ADMIN, or hard-fail).
//   - Never silently default to a numeric tenant — that's the bug we are
//     fixing across the codebase (Round 94 architect finding R1-#1).
// ─────────────────────────────────────────────────────────────────────────────

import { AsyncLocalStorage } from "async_hooks";
import { ADMIN_TENANT_ID } from "../tenant-constants";
import { signOwnerBudgetReceipt, verifyOwnerBudgetReceipt } from "./owner-budget-receipt";

export interface TenantContext {
  tenantId: number;
  source: "api-key" | "session" | "replit-oidc" | "agentid-oidc" | "background-job" | "cron" | "explicit";
}

const tenantStorage = new AsyncLocalStorage<TenantContext>();
// Authenticated-entry receipt, never a property accepted from tool/job payloads.
const ownerRequestStorage = new AsyncLocalStorage<{ tenantId: number; authenticated: boolean } | undefined>();
const authenticatedSources = new Set<TenantContext["source"]>([
  "api-key", "session", "replit-oidc", "agentid-oidc",
]);

export function ownerDirectedRequestTenantId(): number | undefined {
  const owner = ownerRequestStorage.getStore();
  return owner?.tenantId === ADMIN_TENANT_ID && currentTenantId() === owner.tenantId ? owner.tenantId : undefined;
}

/** Only a fresh authenticated owner action may authorize a queued operation.
 * A restored worker receipt cannot authorize another operation. */
export function captureOwnerBudgetReceipt(subject: string): string | undefined {
  if (ownerDirectedRequestTenantId() !== ADMIN_TENANT_ID || !ownerRequestStorage.getStore()?.authenticated ||
      (process.env.OWNER_DIRECTED_BUDGET_MODE ?? "separate") !== "separate") return undefined;
  return signOwnerBudgetReceipt(subject);
}
/** The worker supplies the digest of its actual immutable execution subject,
 * not a digest/opt-in received from a tool or caller. Invalid/expired receipts
 * grant no exception; ordinary admission and all other controls still apply. */
export function withOwnerBudgetReceipt<T>(receipt: unknown, subject: string, work: () => T): T {
  if (currentTenantId() !== ADMIN_TENANT_ID ||
      (process.env.OWNER_DIRECTED_BUDGET_MODE ?? "separate") !== "separate" ||
      !verifyOwnerBudgetReceipt(receipt, subject)) return work();
  return ownerRequestStorage.run({ tenantId: ADMIN_TENANT_ID, authenticated: false }, work);
}

export function currentTenantId(): number | null {
  return tenantStorage.getStore()?.tenantId ?? null;
}

export function currentTenantContext(): TenantContext | null {
  return tenantStorage.getStore() ?? null;
}

export function withTenantContext<T>(
  ctx: TenantContext,
  fn: () => T,
): T {
  const origin = ownerRequestStorage.getStore();
  // Inline same-tenant tool calls retain authorization; a new worker/cron or
  // tenant switch cannot inherit it, including switching away and back again.
  const retainOrigin = ownerDirectedRequestTenantId() === ctx.tenantId && ctx.source !== "cron" && ctx.source !== "background-job";
  return tenantStorage.run(ctx, () => ownerRequestStorage.run(retainOrigin ? origin : undefined, fn));
}

// Convenience wrapper for Express middleware: call `runWithTenant(id, src, next)`
// to set the context for the rest of the request chain. next() is invoked
// inside the AsyncLocalStorage scope so all downstream awaits inherit it.
export function runWithTenant(
  tenantId: number,
  source: TenantContext["source"],
  fn: () => void,
): void {
  tenantStorage.run({ tenantId, source }, () =>
    ownerRequestStorage.run(
      tenantId === ADMIN_TENANT_ID && authenticatedSources.has(source) ? { tenantId, authenticated: true } : undefined,
      fn,
    ));
}
