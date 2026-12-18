import { GPT_62_TIMEOUT_MS, isGpt62Model } from "./gpt-6-2";
import { GPT_63_TIMEOUT_MS, isGpt63Model } from "./gpt-6-3";

/**
 * Bounded stream-creation guard.
 *
 * The SSE chat round arms a first-CHUNK timeout that fires only AFTER the
 * provider returns the async-iterable stream object. But the upstream
 * `client.chat.completions.create()` call itself can hang for minutes before
 * it ever returns that object (observed in prod: gemini-3.5-flash took ~4 min
 * to establish the stream, then emitted 1 char — a 353s dead turn). Nothing
 * aborted it because the first-chunk timer wasn't armed yet.
 *
 * `createCompletionWithTimeout` wraps the create() call so a hung creation
 * aborts after `timeoutMs` and surfaces a distinguishable
 * `StreamCreateTimeoutError` the caller routes into its normal failover path.
 *
 * It uses a LOCAL AbortController linked to the caller's shared signal so it
 * never aborts (poisons) the shared controller that the failover/RLM recovery
 * path reuses. A genuine client-disconnect on the shared signal still cancels
 * the create() (via the link) but is reported as the original error, NOT as a
 * creation timeout.
 */

export class StreamCreateTimeoutError extends Error {
  readonly timeoutMs: number;
  readonly modelId?: string;
  constructor(timeoutMs: number, modelId?: string) {
    super(
      `stream creation timed out after ${timeoutMs}ms${modelId ? ` on ${modelId}` : ""}`,
    );
    this.name = "StreamCreateTimeoutError";
    this.timeoutMs = timeoutMs;
    this.modelId = modelId;
  }
}

/**
 * Paid dispatch can have uncertain completion after any abort. Give its
 * 60-second SDK deadline time to settle, but never retry/route around it.
 * Free transports retain the existing bounded recovery behavior.
 */
export function paidStreamRecoveryPolicy(modelId: string, defaultTimeoutMs: number) {
  if (isGpt62Model(modelId)) return { creationTimeoutMs: GPT_62_TIMEOUT_MS + 5_000, allowRecovery: false };
  if (isGpt63Model(modelId)) return { creationTimeoutMs: GPT_63_TIMEOUT_MS + 5_000, allowRecovery: false };
  if (modelId === "gemini-4-carbon") return { creationTimeoutMs: 185_000, allowRecovery: false };
  const paid = ["minimax/minimax-m4", "glm-5.4", "z-ai/glm-5.4", "glm-5.3", "z-ai/glm-5.3"].includes(modelId) ||
    modelId === "claude-fable-5-2" || modelId.startsWith("cheaperinference/") || modelId.startsWith("mammouth/") ||
    modelId.startsWith("meta-direct/") || /^muse-(spark-1\.3(?:-contributor)?|wonder-1\.0)$/.test(modelId);
  return { creationTimeoutMs: paid ? 65_000 : defaultTimeoutMs, allowRecovery: !paid };
}

export async function createCompletionWithTimeout<T>(
  createFn: (signal: AbortSignal) => Promise<T>,
  sharedSignal: AbortSignal,
  timeoutMs: number,
  modelId?: string,
): Promise<T> {
  const localAc = new AbortController();
  let timedOut = false;

  let rejectCancellation!: (reason: unknown) => void;
  const cancellationP = new Promise<never>((_resolve, reject) => {
    rejectCancellation = reject;
  });
  const onShared = () => {
    localAc.abort();
    // Cooperative clients can preserve their original abort error; uncooperative
    // clients must still release the awaiting chat turn without waiting for timeout.
    queueMicrotask(() => rejectCancellation(new DOMException("Request cancelled", "AbortError")));
  };
  if (sharedSignal.aborted) {
    onShared();
  } else {
    sharedSignal.addEventListener("abort", onShared, { once: true });
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutP = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      localAc.abort();
      reject(new StreamCreateTimeoutError(timeoutMs, modelId));
    }, timeoutMs);
  });

  // HARD bound: race create() against the timeout so a provider that ignores
  // the abort signal still can't hold the turn open past timeoutMs. The losing
  // create() is aborted (best-effort) and its late settle is swallowed so it
  // can never surface as an unhandled rejection.
  try {
    const createP = Promise.resolve().then(() => {
      localAc.signal.throwIfAborted();
      return createFn(localAc.signal);
    });
    createP.catch(() => {});
    return await Promise.race([createP, timeoutP, cancellationP]);
  } catch (err: any) {
    // Only translate to a creation-timeout when WE tripped the timer AND the
    // shared signal is not aborted (i.e. it was not a client disconnect). This
    // keeps disconnects flowing to the caller's break-to-persistence path.
    if (timedOut && !sharedSignal.aborted) {
      throw new StreamCreateTimeoutError(timeoutMs, modelId);
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    sharedSignal.removeEventListener("abort", onShared);
  }
}
