import { AsyncLocalStorage } from "node:async_hooks";
import { fetchWithTimeout, type FetchWithTimeoutOptions } from "./fetch-with-timeout";
import { getCurrentToolAbortSignal } from "./tool-abort-context";

export interface DriveOperationOptions {
  /** One wall-clock budget, including authentication and response bodies. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

class DriveOperation {
  readonly controller = new AbortController();
  readonly signal = this.controller.signal;
  readonly expiresAt: number;
  private readonly timer: ReturnType<typeof setTimeout>;
  private readonly parents: AbortSignal[];
  private readonly onParentAbort = () => {
    this.controller.abort(this.parents.find(p => p.aborted)?.reason);
  };

  constructor(label: string, options: DriveOperationOptions, defaultMs: number) {
    const ms = options.timeoutMs ?? defaultMs;
    if (!Number.isFinite(ms) || ms <= 0 || ms > 2_147_483_647) {
      throw new Error("Drive timeoutMs must be a positive finite timer duration");
    }
    this.expiresAt = Math.min(Date.now() + ms, context.getStore()?.expiresAt ?? Infinity);
    this.parents = [...new Set([
      options.signal, context.getStore()?.signal, getCurrentToolAbortSignal(),
    ].filter((s): s is AbortSignal => !!s))];
    this.timer = setTimeout(() => this.controller.abort(
      new DOMException(`${label} exceeded its ${ms}ms operation deadline`, "TimeoutError"),
    ), Math.max(0, this.expiresAt - Date.now()));
    for (const parent of this.parents) parent.addEventListener("abort", this.onParentAbort, { once: true });
    if (this.parents.some(p => p.aborted)) this.onParentAbort();
  }

  check() {
    if (!this.signal.aborted && Date.now() >= this.expiresAt) {
      this.controller.abort(new DOMException("Drive operation deadline exceeded", "TimeoutError"));
    }
    this.signal.throwIfAborted();
  }

  async wait<T>(work: PromiseLike<T>): Promise<T> {
    // Observe the loser even if it ignores cancellation or rejects late.
    const observed = Promise.resolve(work);
    observed.catch(() => undefined);
    this.check();
    let abort: (() => void) | undefined;
    const cancelled = new Promise<never>((_, reject) => {
      abort = () => reject(this.signal.reason);
      this.signal.addEventListener("abort", abort, { once: true });
    });
    try {
      const result = await Promise.race([observed, cancelled]);
      this.check();
      return result;
    } finally {
      if (abort) this.signal.removeEventListener("abort", abort);
    }
  }

  close() {
    clearTimeout(this.timer);
    for (const parent of this.parents) parent.removeEventListener("abort", this.onParentAbort);
  }
}

const context = new AsyncLocalStorage<DriveOperation>();

export function driveCheckpoint(): void { context.getStore()?.check(); }
export function driveOperationSignal(): AbortSignal | undefined { return context.getStore()?.signal; }
export function driveAwait<T>(work: PromiseLike<T>): Promise<T> {
  return context.getStore()?.wait(work) ?? Promise.resolve(work);
}

export async function runDriveOperation<T>(
  label: string, options: DriveOperationOptions, defaultMs: number, work: () => Promise<T>,
): Promise<T> {
  const operation = new DriveOperation(label, options, defaultMs);
  try {
    return await context.run(operation, () => {
      operation.check();
      return operation.wait(work());
    });
  } finally { operation.close(); }
}

/**
 * Return headers promptly without buffering large videos. The same operation
 * stays alive until EOF/cancel/error, so json/text/arrayBuffer AND streaming
 * callers all get a bounded body. Aborting actively cancels the source reader;
 * a non-cooperative reader still cannot resume a later caller phase.
 */
export async function requestDriveResponse(
  options: DriveOperationOptions, work: () => Promise<Response>,
): Promise<Response> {
  const operation = new DriveOperation("Drive request", options, 60_000);
  try {
    const response = await context.run(operation, () => {
      operation.check();
      const pending = work();
      // A non-cooperative fetch may deliver headers after our race has
      // rejected. Do not leak that late response's socket/body.
      void pending.then(response => {
        if (operation.signal.aborted) void response.body?.cancel().catch(() => undefined);
      }, () => undefined);
      return operation.wait(pending);
    });
    operation.check();
    if (!response.body) {
      operation.close();
      return response;
    }
    const reader = response.body.getReader();
    let finished = false;
    let onAbort: () => void;
    const cleanup = () => {
      finished = true;
      operation.signal.removeEventListener("abort", onAbort);
      operation.close();
    };
    const cancelReader = (reason: unknown) => {
      // Never await a provider's potentially stalled cancellation.
      void reader.cancel(reason).catch(() => undefined);
    };
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        onAbort = () => {
          if (finished) return;
          controller.error(operation.signal.reason);
          cancelReader(operation.signal.reason);
          cleanup();
        };
        operation.signal.addEventListener("abort", onAbort, { once: true });
        if (operation.signal.aborted) onAbort();
      },
      async pull(controller) {
        try {
          const result = await operation.wait(reader.read());
          if (finished) return;
          if (result.done) { controller.close(); cleanup(); }
          else controller.enqueue(result.value);
        } catch (error) {
          if (!finished) {
            controller.error(error);
            cancelReader(error);
            cleanup();
          }
        }
      },
      cancel(reason) { if (!finished) { cancelReader(reason); cleanup(); } },
    });
    return new Response(body, {
      status: response.status, statusText: response.statusText, headers: response.headers,
    });
  } catch (error) {
    operation.close();
    throw error;
  }
}

/** Drive-scoped fetch, including connector/OAuth response consumption. */
export function driveFetch(url: string, options: FetchWithTimeoutOptions = {}): Promise<Response> {
  return requestDriveResponse({ timeoutMs: options.timeoutMs, signal: options.signal ?? undefined }, async () => {
    driveCheckpoint();
    const signal = driveOperationSignal();
    const response = await fetchWithTimeout(url, { ...options, signal });
    if (signal?.aborted) {
      void response.body?.cancel().catch(() => undefined);
      signal.throwIfAborted();
    }
    return response;
  });
}
