/**
 * Bounded per-round timeout for processMessage's LLM completion call.
 *
 * Without an explicit per-round deadline, OpenAI-compatible SDK calls default
 * to 10 minutes (plus retries), causing delegated conversations (e.g. Felix
 * via Profundo) to hang indefinitely when an upstream socket stalls.
 */

const DEFAULT_ROUND_TIMEOUT_MS = 120_000;
const MIN_ROUND_TIMEOUT_MS = 15_000;
const MAX_ROUND_TIMEOUT_MS = 300_000;

export function resolveCompletionRoundTimeoutMs(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = Number(env.PROCESS_MESSAGE_ROUND_TIMEOUT_MS);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_ROUND_TIMEOUT_MS;
  return Math.max(MIN_ROUND_TIMEOUT_MS, Math.min(MAX_ROUND_TIMEOUT_MS, Math.round(raw)));
}

export async function withCompletionRoundTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  options: { timeoutMs?: number; modelId?: string } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? resolveCompletionRoundTimeoutMs();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const task = Promise.resolve().then(() => run(controller.signal));
  // Swallow late rejections if the timeout wins the race first so Node never
  // raises an unhandledRejection after failover has already moved on.
  task.catch(() => {});

  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const label = options.modelId ? ` (model=${options.modelId})` : "";
      const err: any = new Error(`LLM completion timed out after ${Math.round(timeoutMs / 1000)}s${label}`);
      err.code = "ETIMEDOUT";
      err.isTimeout = true;
      try { controller.abort(err); } catch {}
      reject(err);
    }, timeoutMs);
    (timer as any)?.unref?.();
  });

  try {
    return await Promise.race([task, deadline]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
