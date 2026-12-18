import { assertOwner } from "./store";

export type FreeSynthesisLane = "replit" | "profundo";
export type SynthesisLane = FreeSynthesisLane | "openai_direct";
export type RejectedSynthesisOutcome = "rejected_429" | "rejected_502" | "rejected_503" | "rejected_504";
export type LunaFallbackOutcome =
  | "completed"
  | "failed"
  | "skipped_daily_cap"
  | "skipped_shared_cap"
  | "skipped_disabled"
  | "unavailable_before_dispatch";
const RETRYABLE_HTTP_STATUSES = new Set<number>([429, 502, 503, 504]);
export interface SynthesisAttempt {
  lane: SynthesisLane;
  outcome: "unavailable_before_dispatch" | RejectedSynthesisOutcome | "completed" | LunaFallbackOutcome;
  model?: string;
  origin?:
    | "local_replit_admission"
    | "unattributed_429"
    | "upstream_http_502"
    | "upstream_http_503"
    | "upstream_http_504"
    | "openai_direct";
}
export class SynthesisRejected extends Error {
  constructor(readonly attempts: SynthesisAttempt[], readonly retryAfterMs = 0) {
    super("All authorized synthesis routes unavailable or explicitly rejected");
    this.name = "SynthesisRejected";
  }
}
export type ResolveSynthesis<T> = (lane: FreeSynthesisLane) => Promise<{
  actualModelId: string; create: () => Promise<T>;
}>;

/** Fixed flat-only routes. Never infer rejection from an error message. */
export async function runSynthesisRecovery<T>(
  tenant: number, signal: AbortSignal,
  dispatch: <V>(work: () => Promise<V>) => Promise<V>, resolve: ResolveSynthesis<T>,
): Promise<{ value: T; attempts: SynthesisAttempt[] }> {
  assertOwner(tenant);
  const attempts: SynthesisAttempt[] = [];
  let retryAfterMs = 0;
  for (const lane of ["replit", "profundo"] as const) {
    signal.throwIfAborted();
    let route: Awaited<ReturnType<ResolveSynthesis<T>>>;
    try { route = await resolve(lane); }
    catch (error) {
      signal.throwIfAborted();
      attempts.push({ lane, outcome: "unavailable_before_dispatch" });
      continue;
    }
    // Catch only the provider call, never dispatch/pause/lease failures.
    const outcome = await dispatch(async () => {
      signal.throwIfAborted();
      try { return { value: await route.create(), rejected: false as const }; }
      catch (error: any) {
        signal.throwIfAborted();
        const status = Number(error?.status);
        if (!RETRYABLE_HTTP_STATUSES.has(status) || error?.usage || error?.choices ||
            error?.output || error?.partial || error?.response?.usage ||
            error?.response?.choices) throw error;
        const raw = error?.headers?.get?.("retry-after") ?? error?.headers?.["retry-after"];
        if (raw !== undefined && raw !== null) {
          const seconds = Number(raw);
          const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(String(raw)) - Date.now();
          if (Number.isFinite(delay) && delay > 0) retryAfterMs = Math.max(retryAfterMs, delay);
        }
        const code = error?.code ?? error?.error?.code;
        if (status === 429) {
          return {
            rejected: true as const,
            outcome: "rejected_429" as const,
            origin: code === "REPLIT_ADMISSION_BUSY"
              ? "local_replit_admission" as const : "unattributed_429" as const,
          };
        }
        return {
          rejected: true as const,
          outcome: `rejected_${status}` as RejectedSynthesisOutcome,
          origin: status === 503 && code === "REPLIT_ADMISSION_UNAVAILABLE"
            ? "local_replit_admission" as const
            : `upstream_http_${status}` as "upstream_http_502" | "upstream_http_503" | "upstream_http_504",
        };
      }
    });
    if (outcome.rejected) {
      attempts.push({ lane, outcome: outcome.outcome, model: route.actualModelId, origin: outcome.origin });
      continue;
    }
    attempts.push({ lane, outcome: "completed", model: route.actualModelId });
    return { value: outcome.value, attempts };
  }
  throw new SynthesisRejected(attempts, retryAfterMs);
}
