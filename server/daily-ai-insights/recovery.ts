import { assertOwner } from "./store";

export type SynthesisLane = "replit" | "profundo";
export interface SynthesisAttempt {
  lane: SynthesisLane;
  outcome: "unavailable_before_dispatch" | "rejected_429" | "completed";
  model?: string;
  origin?: "local_replit_admission" | "unattributed_429";
}
export class SynthesisRejected extends Error {
  constructor(readonly attempts: SynthesisAttempt[], readonly retryAfterMs = 0) {
    super("All authorized synthesis routes unavailable or explicitly rejected");
    this.name = "SynthesisRejected";
  }
}
export type ResolveSynthesis<T> = (lane: SynthesisLane) => Promise<{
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
        if (error?.status !== 429 || error?.usage || error?.choices ||
            error?.output || error?.partial || error?.response?.usage ||
            error?.response?.choices) throw error;
        const raw = error?.headers?.get?.("retry-after") ?? error?.headers?.["retry-after"];
        if (raw !== undefined && raw !== null) {
          const seconds = Number(raw);
          const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(String(raw)) - Date.now();
          if (Number.isFinite(delay) && delay > 0) retryAfterMs = Math.max(retryAfterMs, delay);
        }
        const code = error?.code ?? error?.error?.code;
        return { rejected: true as const, origin: code === "REPLIT_ADMISSION_BUSY"
          ? "local_replit_admission" as const : "unattributed_429" as const };
      }
    });
    if (outcome.rejected) {
      attempts.push({ lane, outcome: "rejected_429", model: route.actualModelId, origin: outcome.origin });
      continue;
    }
    attempts.push({ lane, outcome: "completed", model: route.actualModelId });
    return { value: outcome.value, attempts };
  }
  throw new SynthesisRejected(attempts, retryAfterMs);
}
