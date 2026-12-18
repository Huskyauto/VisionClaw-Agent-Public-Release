import { SharedBudgetUnavailable } from "./shared-completion-budget";
import { currentTenantId } from "./tenant-context";
import {
  DEFAULT_SCHEDULED_LUNA_DAILY_CAP_USD,
  runCappedScheduledLunaFallback,
  SCHEDULED_LUNA_FALLBACK_MODEL,
  type ScheduledLunaFallbackJobState,
  type ScheduledLunaFallbackRecord,
} from "./scheduled-luna-fallback";

/** Pure server policy shared by fallback consumers. It never treats an exception
 * message, a model's proposed plan or a missing receipt as proof of no work.
 */
export function isSafeModelRejection(error: any, allowParameterRejection = false): boolean {
  if (!error || error.name === "AbortError" || error.code === "ABORT_ERR") return false;
  if ([error, error.response?.data, error.error].some(value =>
    value && (value.usage || value.choices || value.output || value.partial || value.response?.usage))) return false;
  if (error instanceof SharedBudgetUnavailable) return true;
  const status = error.status ?? error.response?.status;
  return [401, 402, 403, 404, 429, ...(allowParameterRejection ? [400, 422] : [])].includes(status);
}

export function retryAfterMs(error: any, now = Date.now()): number {
  const headers = error?.headers ?? error?.response?.headers;
  const raw = typeof headers?.get === "function" ? headers.get("retry-after") : headers?.["retry-after"];
  if (raw == null) return 0;
  const seconds = Number(raw);
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(String(raw)) - now;
  return Number.isFinite(delay) ? Math.max(0, Math.min(delay, 7 * 24 * 60 * 60_000)) : 0;
}

export const PROJECT_RECOVERY_RECEIPT = Symbol.for("visionclaw.project-model-recovery");

interface Lane {
  model: string;
  lane: string;
  options: Record<string, unknown>;
}
export interface RecoveryResolver {
  (model: string, tenantId?: number, options?: any): Promise<{
    client: any; actualModelId: string; route?: string;
  }>;
}

/** Background text/tool completions only. No provider-side purchase or new grant.
 * Free pins are explicit; the last candidate still has to pass the existing
 * owner automatic-discount grant, live catalog and aggregate reservation.
 * An ambiguous error stops the chain, including on a fallback attempt.
 */
export async function recoverBackgroundCompletion(
  params: any, tenantId: number | undefined, resolve: RecoveryResolver, allowCheap: boolean,
): Promise<any> {
  if (!["gpt-5.4", "claude-sonnet-5"].includes(params.model) || params.stream) {
    throw new Error("Automatic background recovery is limited to standard non-streaming models");
  }
  if (tenantId != null && currentTenantId() != null && currentTenantId() !== tenantId) {
    throw new Error("Background recovery tenant context mismatch");
  }
  tenantId ??= currentTenantId() ?? undefined;
  const lanes: Lane[] = [
    { model: "gpt-5.4", lane: "replit", options: { providerLane: "replit", forbidMeteredFallback: true } },
    { model: "claude-sonnet-5", lane: "profundo", options: { providerLane: "profundo", forbidMeteredFallback: true } },
  ];
  if (params.model === "claude-sonnet-5") lanes.reverse();
  if (allowCheap && tenantId === 1 && currentTenantId() === 1) lanes.push({
    model: "cheaperinference/gpt-5.6-luna", lane: "cheaperinference", options: {},
  });
  // Preserve the original authorized resolver as a last resort, not a paid
  // first attempt when the global metered setting happens to be on.
  lanes.push({ model: params.model, lane: "requested", options: {} });
  const tried = new Set<string>();
  const receipts: { requestedLane: string; requestedModel: string; outcome: string; observedModel?: string }[] = [];
  let lastError: unknown;
  let largestDelay = 0;
  for (const lane of lanes) {
    let resolved: Awaited<ReturnType<RecoveryResolver>>;
    try { resolved = await resolve(lane.model, tenantId, lane.options); }
    catch (error) {
      // Resolution has not dispatched this completion. Do not bypass an explicit
      // tenant/selection refusal by converting it into different paid authority.
      if (lane.lane === "requested" && !["gpt-5.4", "claude-sonnet-5"].includes(params.model)) throw error;
      lastError = error;
      receipts.push({ requestedLane: lane.lane, requestedModel: lane.model, outcome: "unavailable_before_dispatch" });
      continue;
    }
    if (resolved.route) {
      const identity = `${resolved.route}:${resolved.actualModelId}`;
      if (tried.has(identity)) continue;
      tried.add(identity);
    }
    try {
      const result = await resolved.client.chat.completions.create(
        { ...params, model: resolved.actualModelId }, { maxRetries: 0, timeout: 120_000 },
      );
      receipts.push({
        requestedLane: lane.lane, requestedModel: lane.model, outcome: "completed",
        ...(typeof result?.model === "string" ? { observedModel: result.model.slice(0, 150) } : {}),
      });
      if (result && typeof result === "object") Object.defineProperty(result, PROJECT_RECOVERY_RECEIPT, { value: receipts });
      return result;
    } catch (error) {
      if (!isSafeModelRejection(error)) throw error;
      lastError = error;
      largestDelay = Math.max(largestDelay, retryAfterMs(error));
      receipts.push({ requestedLane: lane.lane, requestedModel: lane.model, outcome: "rejected" });
    }
  }
  // Keep the actual error, not a synthetic "success"; callers may persist it
  // under their existing checkpoint/approval contract.
  if (lastError && typeof lastError === "object") {
    Object.defineProperty(lastError, PROJECT_RECOVERY_RECEIPT, { value: receipts, configurable: true });
    Object.defineProperty(lastError, "projectRetryAfterMs", { value: largestDelay, configurable: true });
  }
  throw lastError ?? new Error("No eligible model recovery route");
}

/**
 * Multi-lane background completion recovery with the Daily AI Insights Review
 * post-exhaustion capped GPT-6 Luna fallback pattern:
 * tries all free/flat lanes first, then performs at most one capped `gpt-6-luna`
 * attempt ($0.25/day default cap) and records the outcome in `jobState`.
 */
export async function recoverBackgroundCompletionWithLunaFallback(
  params: any,
  tenantId: number | undefined,
  resolve: RecoveryResolver,
  allowCheap: boolean,
  opts: {
    jobId: string;
    day: string;
    jobState: ScheduledLunaFallbackJobState;
    dailyCapUsd?: number;
    estimatedCostUsd: number;
    recordState?: (record: ScheduledLunaFallbackRecord) => void | Promise<void>;
    invokeLuna?: () => Promise<{ value: any; costUsd: number }>;
    env?: Record<string, string | undefined>;
    now?: () => Date;
  },
): Promise<any> {
  try {
    return await recoverBackgroundCompletion(params, tenantId, resolve, allowCheap);
  } catch (freeErr) {
    if (!isSafeModelRejection(freeErr)) throw freeErr;
    const fallback = await runCappedScheduledLunaFallback({
      jobId: opts.jobId,
      day: opts.day,
      dailyCapUsd: opts.dailyCapUsd ?? DEFAULT_SCHEDULED_LUNA_DAILY_CAP_USD,
      estimatedCostUsd: opts.estimatedCostUsd,
      state: opts.jobState,
      recordState: opts.recordState,
      env: opts.env,
      now: opts.now,
      invokeLuna: opts.invokeLuna ?? (async () => {
        const resolved = await resolve(SCHEDULED_LUNA_FALLBACK_MODEL, tenantId, { meteredOverride: true });
        const result = await resolved.client.chat.completions.create(
          { ...params, model: resolved.actualModelId },
          { maxRetries: 0, timeout: 120_000 },
        );
        return { value: result, costUsd: opts.estimatedCostUsd };
      }),
    });
    if (fallback.ok) return fallback.value;
    throw fallback.error ?? freeErr;
  }
}
