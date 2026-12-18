import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { ADMIN_TENANT_ID } from "../tenant-constants";
import { ROOT, LIMITS, VERSION, sha } from "./core";
import { emptyCursor, type Cursor } from "./intake";
import type { SynthesisAttempt } from "./recovery";

export const MAX_RECOVERY_ROUNDS = 6;
export const MAX_HISTORY_DAYS = 14;
export const LUNA_FALLBACK_DAILY_CAP_USD = 0.25;
export const LUNA_FALLBACK_MODEL = "gpt-6-luna" as const;
const UPSTREAM_RETRY_SPACING_MS = 15 * 60_000;
const LOCAL_ADMISSION_RETRY_SPACING_MS = 5 * 60_000;

export function assertOwner(tenant: unknown): asserts tenant is number {
  if (tenant !== ADMIN_TENANT_ID) throw new Error("Daily insights requires the platform owner");
}
export interface Receipt {
  digest: string; checksum?: string; reportId: string; revision: number; protocol: string;
  reviewId: number; outputId: string; date: string; agent: string;
}
export interface LunaFallbackRecord {
  day: string;
  fallback: typeof LUNA_FALLBACK_MODEL;
  attempted: boolean;
  succeeded: boolean;
  tokensIn: number;
  tokensOut: number;
  cachedTokensIn?: number;
  cacheWriteTokens?: number;
  costUsd: number;
  spentTodayUsd: number;
  outcome: string;
  at: string;
}
export interface DayHistoryEntry {
  day: string;
  status: string;
  at: string;
  lanes: Array<{ lane: SynthesisAttempt["lane"]; outcome: string; model?: string; origin?: string }>;
  rounds: number;
  detail?: string;
  reviewId?: number;
  outputId?: string;
  fallbackUsed?: boolean;
  fallbackModel?: string;
  fallbackCostUsd?: number;
}
export interface State {
  version: string; root: string; paused: boolean; lastDay?: string;
  cursor: Cursor; inventory: Record<string, Receipt>; errors: string[];
  uncertainInputs?: Array<{ id: string; digest: string }>;
  firstLiveScheduled?: { at: string; reviewId: number; outputId: string };
  recovery?: { day: string; rounds: number; nextAt: number; attempts: SynthesisAttempt[]; failureMarkerOutputId?: string };
  lunaFallback?: LunaFallbackRecord;
  active?: { token: string; until: number; day: string; calls: number; reviewId?: number; inputs?: Array<{ id: string; digest: string }>; rejected?: boolean };
  last?: { status: string; at: string; reviewId?: number; outputId?: string; liveScheduled: boolean; detail?: string };
  history?: DayHistoryEntry[];
}
export const initialState = (): State => ({
  version: VERSION, root: ROOT, paused: false, cursor: emptyCursor(), inventory: {}, errors: [], history: [],
});
export interface SavedReview {
  day: string; markdown: string; digest: string; outputId: string; folderId: string;
  inputs: Array<Omit<Receipt, "reviewId" | "outputId"> & { id: string; name: string }>;
  evidence: unknown[]; candidates: any[]; status: string; missing: string[];
  liveScheduled: boolean; smoke: boolean; handoffs?: Record<string, unknown>;
  deliveryVerified?: boolean;
  synthesisExecution?: SynthesisAttempt[];
  lunaFallback?: {
    fallback: typeof LUNA_FALLBACK_MODEL;
    tokensIn: number;
    tokensOut: number;
    cachedTokensIn?: number;
    cacheWriteTokens?: number;
    costUsd: number;
  };
}
export function assertFence(s: State, token: string, now = Date.now()) {
  if (s.paused || s.active?.token !== token || s.active.until <= now) throw new Error("Daily insights paused or lease lost");
}
export function admit(s: State, day: string, now = Date.now()): string | null {
  if (s.paused || (s.active && s.active.until > now)) return null;
  const retry = s.active?.rejected === true && s.recovery?.day === day &&
    Number.isInteger(s.recovery.rounds) && s.recovery.rounds >= 0 &&
    s.recovery.rounds < MAX_RECOVERY_ROUNDS && Number.isFinite(s.recovery.nextAt) && s.recovery.nextAt <= now;
  if (s.lastDay === day && !s.active?.reviewId && !retry) return null;
  if (s.active?.calls && !s.active.reviewId && !s.active.rejected) {
    s.uncertainInputs = [...(s.uncertainInputs ?? []), ...(s.active.inputs ?? [])]
      .filter((v, i, a) => a.findIndex(p => p.digest === v.digest) === i);
  }
  s.active = { token: randomUUID(), until: now + LIMITS.minutes * 60_000,
    day, calls: s.active?.reviewId ? s.active.calls : 0, reviewId: s.active?.reviewId,
    ...(retry ? { rejected: true } : {}) };
  s.lastDay = day;
  return s.active.token;
}

export function reserveSynthesis(s: State, token: string, inputs: Array<{ id: string; digest: string }>, now = Date.now()) {
  assertFence(s, token, now);
  if (s.active!.calls !== 0) throw new Error("Synthesis admission already consumed");
  // Clear safe rejection authority atomically BEFORE any new provider request.
  s.active!.rejected = false;
  s.active!.calls = 1;
  s.active!.inputs = inputs;
}

const REJECTED_OUTCOMES = new Set([
  "rejected_429",
  "rejected_502",
  "rejected_503",
  "rejected_504",
  "unavailable_before_dispatch",
]);

const LUNA_EXHAUSTION_OUTCOMES = new Set([
  "failed",
  "skipped_daily_cap",
  "skipped_shared_cap",
  "skipped_disabled",
  "unavailable_before_dispatch",
  "rejected_429",
  "rejected_502",
  "rejected_503",
  "rejected_504",
]);

export function formatAttemptOrigin(attempt: SynthesisAttempt): string {
  if (attempt.origin === "openai_direct") return "openai_direct";
  if (attempt.origin === "local_replit_admission") return "local_admission_busy";
  if (attempt.origin?.startsWith("upstream_http_")) return attempt.origin;
  if (attempt.outcome === "unavailable_before_dispatch") return "unavailable_before_dispatch";
  const status = /^rejected_(\d+)$/.exec(attempt.outcome)?.[1];
  if (status) return `upstream_http_${status}`;
  return attempt.outcome;
}

export function formatLaneOrigins(attempts: SynthesisAttempt[]): string {
  return attempts.map(a => `${a.lane}=${formatAttemptOrigin(a)}`).join(", ");
}

export function isLocalAdmissionOnly(attempts: SynthesisAttempt[]): boolean {
  const free = attempts.filter(a => a.lane === "replit" || a.lane === "profundo");
  const hasLocalAdmission = free.some(a => a.origin === "local_replit_admission");
  const hasUpstreamFailure = free.some(
    a => a.origin !== "local_replit_admission" && a.outcome !== "unavailable_before_dispatch",
  );
  return hasLocalAdmission && !hasUpstreamFailure;
}

export function wouldExhaustRecovery(s: State, day: string, attempts: SynthesisAttempt[]): boolean {
  const priorRounds = s.recovery?.day === day ? s.recovery.rounds : 0;
  return !isLocalAdmissionOnly(attempts) && priorRounds + 1 >= MAX_RECOVERY_ROUNDS;
}

export function canAttemptLunaFallback(
  s: State,
  day: string,
  estimatedMaxCostUsd = 0,
): { allowed: boolean; reason?: "already_attempted" | "daily_cap_exceeded"; spentTodayUsd: number } {
  const sameDay = s.lunaFallback?.day === day ? s.lunaFallback : undefined;
  const spentTodayUsd = sameDay && Number.isFinite(sameDay.spentTodayUsd) && sameDay.spentTodayUsd >= 0
    ? sameDay.spentTodayUsd
    : 0;
  if (sameDay?.attempted) {
    return { allowed: false, reason: "already_attempted", spentTodayUsd };
  }
  const est = Number.isFinite(estimatedMaxCostUsd) && estimatedMaxCostUsd > 0 ? estimatedMaxCostUsd : 0;
  if (spentTodayUsd >= LUNA_FALLBACK_DAILY_CAP_USD || spentTodayUsd + est > LUNA_FALLBACK_DAILY_CAP_USD) {
    return { allowed: false, reason: "daily_cap_exceeded", spentTodayUsd };
  }
  return { allowed: true, spentTodayUsd };
}

export function recordDayHistory(s: State, entry: DayHistoryEntry): void {
  const existing = Array.isArray(s.history) ? s.history : [];
  const filtered = existing.filter(e => e.day !== entry.day);
  filtered.push(entry);
  s.history = filtered.length > MAX_HISTORY_DAYS
    ? filtered.slice(filtered.length - MAX_HISTORY_DAYS)
    : filtered;
}

/** Called only after all fixed lanes prove pre-dispatch unavailability or retryable HTTP rejection (429/502/503/504). */
export function deferRejectedSynthesis(s: State, token: string, attempts: SynthesisAttempt[],
  retryAfterMs = 0, now = Date.now()) {
  assertFence(s, token, now);
  const validTwoLane =
    attempts.length === 2 &&
    attempts[0].lane === "replit" &&
    attempts[1].lane === "profundo" &&
    attempts.every(a => REJECTED_OUTCOMES.has(a.outcome));
  const validThreeLane =
    attempts.length === 3 &&
    attempts[0].lane === "replit" &&
    attempts[1].lane === "profundo" &&
    REJECTED_OUTCOMES.has(attempts[0].outcome) &&
    REJECTED_OUTCOMES.has(attempts[1].outcome) &&
    attempts[2].lane === "openai_direct" &&
    attempts[2].origin === "openai_direct" &&
    LUNA_EXHAUSTION_OUTCOMES.has(attempts[2].outcome);
  if (s.active!.calls !== 1 || s.active!.reviewId || (!validTwoLane && !validThreeLane) ||
      !Number.isFinite(retryAfterMs) || retryAfterMs < 0) throw new Error("Invalid synthesis rejection evidence");
  const day = s.active!.day;
  const priorRounds = s.recovery?.day === day ? s.recovery.rounds : 0;
  const localOnly = isLocalAdmissionOnly(attempts);
  const rounds = localOnly ? priorRounds : priorRounds + 1;
  if (!Number.isInteger(rounds) || rounds < 0 || rounds > MAX_RECOVERY_ROUNDS) {
    throw new Error("Synthesis rejection recovery exhausted");
  }
  const spacingMs = localOnly ? LOCAL_ADMISSION_RETRY_SPACING_MS : UPSTREAM_RETRY_SPACING_MS;
  s.recovery = { day, rounds, nextAt: now + Math.max(spacingMs, retryAfterMs), attempts };
  s.active!.rejected = true;
  s.active!.until = 0;
  const laneOrigins = formatLaneOrigins(attempts);
  const upstreamOrigin = attempts.map(formatAttemptOrigin).find(o => o.startsWith("upstream_http_"));
  const exhaustedCategory = upstreamOrigin ?? "providers_exhausted";
  const exhaustedDiag = sha(JSON.stringify(attempts)).slice(0, 12);
  const exhausted = rounds >= MAX_RECOVERY_ROUNDS;
  const at = new Date(now).toISOString();
  s.last = {
    status: exhausted ? "providers_exhausted" : "waiting_provider_retry",
    at, liveScheduled: false,
    detail: exhausted
      ? `synthesis: ${exhaustedCategory}; diagnostic ${exhaustedDiag}; lanes: ${laneOrigins}; all fixed non-metered routes rejected/unavailable (round ${rounds}/${MAX_RECOVERY_ROUNDS}; daily bound reached; owner attention required)`
      : localOnly
        ? `Local admission busy (${laneOrigins}); round ${rounds}/${MAX_RECOVERY_ROUNDS} unchanged; retry not before ${new Date(s.recovery.nextAt).toISOString()}`
        : `All fixed non-metered routes rejected/unavailable (${laneOrigins}); round ${rounds}/${MAX_RECOVERY_ROUNDS}; retry not before ${new Date(s.recovery.nextAt).toISOString()}`,
  };
  if (exhausted) {
    recordDayHistory(s, {
      day,
      status: "providers_exhausted",
      at,
      lanes: attempts.map(a => ({
        lane: a.lane,
        outcome: a.outcome,
        ...(a.model ? { model: a.model } : {}),
        origin: formatAttemptOrigin(a),
      })),
      rounds,
      detail: s.last.detail,
      fallbackUsed: false,
    });
  }
}
export interface ReviewStore {
  read(): Promise<State>;
  claim(day: string): Promise<string | null>;
  save(token: string, patch: Partial<Pick<State, "cursor" | "errors" | "inventory">>): Promise<void>;
  check(token: string): Promise<void>;
  reserveModel(token: string, inputs: Array<{ id: string; digest: string }>): Promise<void>;
  deferRejected(token: string, attempts: SynthesisAttempt[], retryAfterMs: number): Promise<void>;
  recordFailureMarker?(day: string, outputId: string): Promise<void>;
  recordLunaFallback?(record: LunaFallbackRecord): Promise<void>;
  prepare(token: string, review: SavedReview): Promise<number>;
  attachDelivery(token: string, reviewId: number, patch: { folderId?: string; outputId?: string }): Promise<void>;
  effect<T>(token: string | null, work: () => Promise<T>): Promise<T>;
  review(id: number): Promise<SavedReview>;
  complete(token: string, reviewId: number): Promise<void>;
  fail(token: string, detail: string): Promise<void>;
}

/** Completed job kinds are durable records, never dispatched pending jobs. */
export function createStore(tenant: number, smoke = false): ReviewStore & {
  pause(paused: boolean): Promise<void>;
  recordHandoff(id: number, digest: string, result: unknown): Promise<void>;
  reserveHandoff(id: number, identity: string, evidenceHash: string): Promise<{ candidate: any; review: SavedReview; prior?: any }>;
} {
  assertOwner(tenant);
  const kind = smoke ? "daily_ai_insights_smoke_state" : "daily_ai_insights_state";
  const reviewKind = smoke ? "daily_ai_insights_smoke_review" : "daily_ai_insights_review";
  const rows = (r: any): any[] => r.rows ?? r;
  const transaction = async <T>(work: (s: State, execute: (q: any) => Promise<any>) => Promise<T>) => {
    const { db } = await import("../db");
    return db.transaction(async tx => {
      const execute = (q: any) => tx.execute(q);
      await execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`${kind}:${tenant}:${ROOT}`}))`);
      let [record] = rows(await execute(sql`SELECT id,payload FROM agent_jobs
        WHERE tenant_id=${tenant} AND kind=${kind} ORDER BY id LIMIT 1 FOR UPDATE`));
      if (!record) {
        [record] = rows(await execute(sql`INSERT INTO agent_jobs(kind,tenant_id,status,payload,max_attempts,completed_at)
          VALUES(${kind},${tenant},'succeeded',${JSON.stringify(initialState())}::jsonb,1,now()) RETURNING id,payload`));
      }
      const s = record.payload as State;
      if (s.version !== VERSION || s.root !== ROOT) throw new Error("Daily insights state contract mismatch");
      const result = await work(s, execute);
      await execute(sql`UPDATE agent_jobs SET payload=${JSON.stringify(s)}::jsonb
        WHERE id=${Number(record.id)} AND tenant_id=${tenant} AND kind=${kind}`);
      return result;
    });
  };
  const fence = assertFence;
  const ownedReview = async (execute: (q: any) => Promise<any>, id: number) => {
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Invalid review identity");
    const [r] = rows(await execute(sql`SELECT result FROM agent_jobs
      WHERE id=${id} AND tenant_id=${tenant} AND kind=${reviewKind}`));
    if (!r?.result) throw new Error("Review not found");
    return r.result as SavedReview;
  };
  return {
    read: () => transaction(async s => structuredClone(s)),
    claim: day => transaction(async s => admit(s, day)),
    save: (token, patch) => transaction(async s => { fence(s, token); Object.assign(s, patch); }),
    check: token => transaction(async s => { fence(s, token); }),
    reserveModel: (token, inputs) => transaction(async s => {
      reserveSynthesis(s, token, inputs);
    }),
    deferRejected: (token, attempts, retryAfterMs) => transaction(async s => {
      deferRejectedSynthesis(s, token, attempts, retryAfterMs);
    }),
    recordFailureMarker: (day, outputId) => transaction(async s => {
      if (s.recovery?.day === day && !s.recovery.failureMarkerOutputId) {
        s.recovery.failureMarkerOutputId = outputId;
      }
      const entry = s.history?.find(e => e.day === day);
      if (entry && !entry.outputId) entry.outputId = outputId;
    }),
    recordLunaFallback: record => transaction(async s => {
      s.lunaFallback = record;
    }),
    prepare: (token, review) => transaction(async (s, execute) => {
      fence(s, token);
      if (s.active!.reviewId) return s.active!.reviewId!;
      const [r] = rows(await execute(sql`INSERT INTO agent_jobs(kind,tenant_id,status,payload,result,max_attempts,completed_at)
        VALUES(${reviewKind},${tenant},'succeeded','{}'::jsonb,${JSON.stringify(review)}::jsonb,1,now()) RETURNING id`));
      s.active!.reviewId = Number(r.id);
      return Number(r.id);
    }),
    attachDelivery: (token, reviewId, patch) => transaction(async (s, execute) => {
      fence(s, token);
      if (s.active!.reviewId !== reviewId) throw new Error("Delivery identity mismatch");
      const r = await ownedReview(execute, reviewId);
      if ((patch.folderId && r.folderId && r.folderId !== patch.folderId) ||
          (patch.outputId && r.outputId && r.outputId !== patch.outputId)) throw new Error("Delivery identity is immutable");
      Object.assign(r, patch);
      await execute(sql`UPDATE agent_jobs SET result=${JSON.stringify(r)}::jsonb
        WHERE id=${reviewId} AND tenant_id=${tenant} AND kind=${reviewKind}`);
    }),
    // Serialize each bounded external mutation with pause. A pause response
    // acknowledges only AFTER an already-admitted write ends; no later write
    // can pass. This cannot undo bytes a remote service has already accepted.
    effect: (token, work) => transaction(async s => {
      if (token) fence(s, token);
      else if (s.paused) throw new Error("Daily insights is paused");
      return work();
    }),
    review: id => transaction((_s, execute) => ownedReview(execute, id)),
    complete: (token, reviewId) => transaction(async (s, execute) => {
      fence(s, token);
      if (s.active!.reviewId !== reviewId) throw new Error("Review completion identity mismatch");
      const r = await ownedReview(execute, reviewId);
      r.deliveryVerified = true;
      await execute(sql`UPDATE agent_jobs SET result=${JSON.stringify(r)}::jsonb
        WHERE id=${reviewId} AND tenant_id=${tenant} AND kind=${reviewKind}`);
      for (const f of r.inputs) {
        const { id, name: _name, ...receipt } = f;
        s.inventory[id] = { ...receipt, reviewId, outputId: r.outputId };
      }
      const completed = new Set(r.inputs.map(f => f.id));
      s.cursor.pending = s.cursor.pending.filter(f => !completed.has(f.id));
      s.last = { status: r.status, at: new Date().toISOString(), reviewId, outputId: r.outputId, liveScheduled: r.liveScheduled };
      if (r.liveScheduled && !s.firstLiveScheduled) {
        s.firstLiveScheduled = { at: s.last.at, reviewId, outputId: r.outputId };
      }
      if (r.lunaFallback) {
        const prevSpent = s.lunaFallback?.day === r.day ? s.lunaFallback.spentTodayUsd : 0;
        const alreadyRecorded = s.lunaFallback?.day === r.day && s.lunaFallback.succeeded;
        s.lunaFallback = {
          day: r.day,
          fallback: r.lunaFallback.fallback,
          attempted: true,
          succeeded: true,
          tokensIn: r.lunaFallback.tokensIn,
          tokensOut: r.lunaFallback.tokensOut,
          ...(r.lunaFallback.cachedTokensIn !== undefined ? { cachedTokensIn: r.lunaFallback.cachedTokensIn } : {}),
          ...(r.lunaFallback.cacheWriteTokens !== undefined ? { cacheWriteTokens: r.lunaFallback.cacheWriteTokens } : {}),
          costUsd: r.lunaFallback.costUsd,
          spentTodayUsd: alreadyRecorded ? prevSpent : Number((prevSpent + r.lunaFallback.costUsd).toFixed(6)),
          outcome: "completed",
          at: s.last.at,
        };
      }
      recordDayHistory(s, {
        day: r.day,
        status: r.status,
        at: s.last.at,
        lanes: (r.synthesisExecution ?? []).map(a => ({
          lane: a.lane,
          outcome: a.outcome,
          ...(a.model ? { model: a.model } : {}),
          ...(a.origin ? { origin: formatAttemptOrigin(a) } : {}),
        })),
        rounds: s.recovery?.day === r.day ? s.recovery.rounds : 0,
        reviewId,
        outputId: r.outputId,
        ...(r.lunaFallback
          ? { fallbackUsed: true, fallbackModel: r.lunaFallback.fallback, fallbackCostUsd: r.lunaFallback.costUsd }
          : { fallbackUsed: false }),
      });
      s.active = undefined;
    }),
    fail: (token, detail) => transaction(async s => {
      if (s.active?.token !== token) return;
      s.last = { status: "error", at: new Date().toISOString(), liveScheduled: false, detail: detail.slice(0, 300) };
      if (s.active.calls > 0 && !s.active.reviewId) {
        recordDayHistory(s, {
          day: s.active.day,
          status: "error",
          at: s.last.at,
          lanes: [],
          rounds: s.recovery?.day === s.active.day ? s.recovery.rounds : 0,
          detail: s.last.detail,
        });
      }
      // Retain prepared output, but revoke the old worker; unprepared calls stay spent for today.
      s.active.until = 0;
    }),
    pause: paused => transaction(async s => {
      s.paused = paused;
      if (s.active) s.active.until = 0;
    }),
    recordHandoff: (id, digest, result) => transaction(async (s, execute) => {
      if (s.paused) throw new Error("Daily insights is paused");
      const r = await ownedReview(execute, id);
      r.handoffs = { ...r.handoffs, [digest]: result };
      await execute(sql`UPDATE agent_jobs SET result=${JSON.stringify(r)}::jsonb
        WHERE id=${id} AND tenant_id=${tenant} AND kind=${reviewKind}`);
    }),
    reserveHandoff: (id, identity, evidenceHash) => transaction(async (s, execute) => {
      if (s.paused) throw new Error("Daily insights is paused");
      const review = await ownedReview(execute, id);
      if (!review.deliveryVerified || review.smoke) throw new Error("Only a read-back verified research review may be promoted");
      const candidate = review.candidates.find(c => c.identity === identity && c.evidenceHash === evidenceHash);
      if (!candidate) throw new Error("Candidate identity or evidence changed");
      const [prior] = rows(await execute(sql`SELECT result FROM agent_jobs WHERE tenant_id=${tenant}
        AND kind=${reviewKind} AND result->'handoffs' ? ${identity}
        ORDER BY id ASC LIMIT 1`));
      const result = prior?.result?.handoffs?.[identity];
      if (result) return { candidate, review, prior: result };
      // Persist the exact owner-requested intent BEFORE external dispatch.
      review.handoffs = { ...review.handoffs, [identity]: { status: "dispatch_pending", evidenceHash, at: new Date().toISOString() } };
      await execute(sql`UPDATE agent_jobs SET result=${JSON.stringify(review)}::jsonb
        WHERE id=${id} AND tenant_id=${tenant} AND kind=${reviewKind}`);
      return { candidate, review };
    }),
  };
}
