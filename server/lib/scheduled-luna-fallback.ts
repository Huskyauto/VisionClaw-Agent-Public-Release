import { GPT_6_LUNA_MODEL_ID, isGpt6LunaDisabled } from "./gpt-6-luna";

export const SCHEDULED_LUNA_FALLBACK_MODEL = GPT_6_LUNA_MODEL_ID;
export const DEFAULT_SCHEDULED_LUNA_DAILY_CAP_USD = 0.25;

export type ScheduledLunaFallbackOutcome =
  | "in_flight"
  | "completed"
  | "failed"
  | "skipped_disabled"
  | "skipped_daily_cap"
  | "skipped_shared_cap"
  | "unavailable_before_dispatch";

export interface ScheduledLunaFallbackRecord {
  jobId: string;
  day: string;
  fallback: typeof SCHEDULED_LUNA_FALLBACK_MODEL;
  attempted: boolean;
  succeeded: boolean;
  costUsd: number;
  spentTodayUsd: number;
  dailyCapUsd: number;
  outcome: ScheduledLunaFallbackOutcome;
  at: string;
}

export interface ScheduledLunaFallbackJobState {
  lunaFallback?: ScheduledLunaFallbackRecord;
}

/**
 * Owner-controlled one-switch rollback for scheduled-job post-exhaustion
 * GPT-6 Luna fallback slots (mirroring FELIX_LUNA_DEFAULT_DISABLED=1).
 * Exact `SCHEDULED_LUNA_FALLBACK_DISABLED=1` or global `OPENAI_GPT_6_LUNA_DISABLED=1`
 * disables the paid fallback immediately without code changes.
 */
export function isScheduledLunaFallbackDisabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.SCHEDULED_LUNA_FALLBACK_DISABLED === "1" || isGpt6LunaDisabled(env);
}

export function canAttemptScheduledLunaFallback(
  state: ScheduledLunaFallbackJobState | undefined,
  day: string,
  estimatedCostUsd: number,
  dailyCapUsd: number = DEFAULT_SCHEDULED_LUNA_DAILY_CAP_USD,
): { allowed: boolean; spentTodayUsd: number; reason?: string } {
  const rec = state?.lunaFallback;
  const spentTodayUsd = rec?.day === day && Number.isFinite(rec.spentTodayUsd) ? rec.spentTodayUsd : 0;
  if (rec?.day === day && rec.attempted) {
    return { allowed: false, spentTodayUsd, reason: "daily_attempt_already_used" };
  }
  const safeEst = Number.isFinite(estimatedCostUsd) && estimatedCostUsd >= 0 ? estimatedCostUsd : dailyCapUsd + 1;
  if (spentTodayUsd + safeEst > dailyCapUsd) {
    return { allowed: false, spentTodayUsd, reason: "daily_cap_exceeded" };
  }
  return { allowed: true, spentTodayUsd };
}

export interface RunCappedScheduledLunaFallbackArgs<T> {
  jobId: string;
  day: string;
  dailyCapUsd?: number;
  estimatedCostUsd: number;
  state: ScheduledLunaFallbackJobState;
  recordState?: (record: ScheduledLunaFallbackRecord) => void | Promise<void>;
  invokeLuna: () => Promise<{ value: T; costUsd: number }>;
  env?: Record<string, string | undefined>;
  now?: () => Date;
}

export interface ScheduledLunaFallbackResult<T> {
  ok: boolean;
  value?: T;
  record: ScheduledLunaFallbackRecord;
  error?: unknown;
}

/**
 * Daily AI Insights Review fallback pattern generalized for multi-lane
 * scheduled jobs: only invoked AFTER all free/flat lanes are exhausted.
 * Performs at most one capped `gpt-6-luna` attempt per UTC day and persists
 * the exact outcome in job state.
 */
export async function runCappedScheduledLunaFallback<T>(
  args: RunCappedScheduledLunaFallbackArgs<T>,
): Promise<ScheduledLunaFallbackResult<T>> {
  const dailyCapUsd =
    typeof args.dailyCapUsd === "number" && Number.isFinite(args.dailyCapUsd) && args.dailyCapUsd > 0
      ? args.dailyCapUsd
      : DEFAULT_SCHEDULED_LUNA_DAILY_CAP_USD;
  const env = args.env ?? process.env;
  const at = (args.now?.() ?? new Date()).toISOString();
  const cap = canAttemptScheduledLunaFallback(args.state, args.day, args.estimatedCostUsd, dailyCapUsd);

  const persist = async (record: ScheduledLunaFallbackRecord) => {
    args.state.lunaFallback = record;
    await args.recordState?.(record);
    return record;
  };

  if (isScheduledLunaFallbackDisabled(env)) {
    const record = await persist({
      jobId: args.jobId,
      day: args.day,
      fallback: SCHEDULED_LUNA_FALLBACK_MODEL,
      attempted: false,
      succeeded: false,
      costUsd: 0,
      spentTodayUsd: cap.spentTodayUsd,
      dailyCapUsd,
      outcome: "skipped_disabled",
      at,
    });
    return { ok: false, record };
  }

  if (!cap.allowed) {
    const record = await persist({
      jobId: args.jobId,
      day: args.day,
      fallback: SCHEDULED_LUNA_FALLBACK_MODEL,
      attempted: args.state.lunaFallback?.day === args.day ? args.state.lunaFallback.attempted : false,
      succeeded: false,
      costUsd: 0,
      spentTodayUsd: cap.spentTodayUsd,
      dailyCapUsd,
      outcome: "skipped_daily_cap",
      at,
    });
    return { ok: false, record };
  }

  // Mark attempt in-flight BEFORE dispatch so a crash cannot replay the paid attempt.
  await persist({
    jobId: args.jobId,
    day: args.day,
    fallback: SCHEDULED_LUNA_FALLBACK_MODEL,
    attempted: true,
    succeeded: false,
    costUsd: 0,
    spentTodayUsd: cap.spentTodayUsd,
    dailyCapUsd,
    outcome: "in_flight",
    at,
  });

  try {
    const res = await args.invokeLuna();
    const costUsd = Number.isFinite(res.costUsd) && res.costUsd >= 0 ? Number(res.costUsd.toFixed(6)) : 0;
    const spentTodayUsd = Number((cap.spentTodayUsd + costUsd).toFixed(6));
    const record = await persist({
      jobId: args.jobId,
      day: args.day,
      fallback: SCHEDULED_LUNA_FALLBACK_MODEL,
      attempted: true,
      succeeded: true,
      costUsd,
      spentTodayUsd,
      dailyCapUsd,
      outcome: "completed",
      at,
    });
    return { ok: true, value: res.value, record };
  } catch (err: any) {
    const outcome: ScheduledLunaFallbackOutcome =
      err?.code === "SHARED_AI_BUDGET_UNAVAILABLE" && err?.reason === "daily_cap"
        ? "skipped_shared_cap"
        : err?.code === "LUNA_DISABLED"
          ? "skipped_disabled"
          : "failed";
    const record = await persist({
      jobId: args.jobId,
      day: args.day,
      fallback: SCHEDULED_LUNA_FALLBACK_MODEL,
      attempted: true,
      succeeded: false,
      costUsd: 0,
      spentTodayUsd: cap.spentTodayUsd,
      dailyCapUsd,
      outcome,
      at,
    });
    return { ok: false, record, error: err };
  }
}
