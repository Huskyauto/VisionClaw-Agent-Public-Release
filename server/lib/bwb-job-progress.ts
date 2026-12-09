// Built With Bob — weekly-recap live progress writer for the video_jobs table.
//
// The weekly recap (`bwb_weekly_build`) is fire-and-forget AND renders on the
// GitHub Actions farm, so it historically never wrote a `video_jobs` row — which
// meant /api/video-jobs/active returned nothing and the chat heartbeat banner +
// /jobs popup stayed empty for the whole multi-minute build. This module is the
// fix: a tiny DB-only writer the tool (server process) and the build/render
// subprocesses all call to keep ONE row live with a phase line + per-chapter
// glyphs.
//
// HARD RULES baked in here:
//   - Every write is NEVER-THROW (logSilentCatch). Progress reporting must never
//     break the actual video build.
//   - Every write bumps updated_at = a heartbeat against the 20-min stale-job
//     reaper in video-job-runner.ts (recoverStaleVideoJobs). The pre-dispatch
//     image-bake + audio loops can run many minutes with no other DB write, so
//     the farm calls setBwbPhase on each scene to keep the row warm.
//   - Subprocess callers (build-bwb-weekly.ts, bwb-render-github.ts) read the job
//     id from BWB_JOB_ID and the tenant from BWB_TENANT_ID (threaded through the
//     spawn chain). When BWB_JOB_ID is unset every call is a safe no-op, so the
//     scripts can call these unconditionally.
import crypto from "node:crypto";
import { db } from "../db";
import { videoJobs } from "@shared/schema";
import { and, eq, ne, sql } from "drizzle-orm";
import { logSilentCatch } from "./silent-catch";

const JOB_ID_RE = /^vj_[a-z0-9_]{8,80}$/;

// Hard cap on every DB call below so a slow/hung pool can never stall the actual
// video build (the writes are advisory progress, not the deliverable). The query
// keeps running server-side after the race resolves, so a slightly-slow write
// still usually lands; we just stop AWAITING it past the cap.
const DB_TIMEOUT_MS = 6000;

export interface BwbChapterRow {
  idx: number; // 0-based
  title: string;
  scene_count: number;
  status: "queued" | "rendering" | "done" | "failed";
}

/** Mint a job id in the exact format the video-job-runner uses (vj_<base36>_<hex>). */
export function newBwbJobId(): string {
  return `vj_${Date.now().toString(36)}_${crypto.randomBytes(6).toString("hex")}`;
}

function envJobId(explicit?: string): string | null {
  const id = explicit || process.env.BWB_JOB_ID;
  return id && JOB_ID_RE.test(id) ? id : null;
}

/** Tenant from BWB_TENANT_ID (threaded through the spawn chain). null = unknown. */
function envTenantId(explicit?: number): number | null {
  const raw = typeof explicit === "number" ? explicit : Number(process.env.BWB_TENANT_ID);
  return Number.isFinite(raw) && raw > 0 ? raw : null;
}

/** Race any DB promise against DB_TIMEOUT_MS so a hung pool can't block the build. */
function raceDb<T>(p: Promise<T>): Promise<T | undefined> {
  return Promise.race([
    p,
    new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), DB_TIMEOUT_MS).unref?.()),
  ]);
}

async function safeShadowRecord(args: {
  tenantId: number;
  jobId: string;
  event: "run_started" | "phase_changed" | "build_completed" | "build_failed";
  phase?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    const { recordBwbOversightShadow } = await import("./bwb-oversight-shadow");
    await recordBwbOversightShadow(args);
  } catch (error) {
    logSilentCatch("server/lib/bwb-job-progress.ts:safeShadowRecord", error);
  }
}

/**
 * Build the live-row WHERE. Both job and tenant are mandatory: callers without a
 * valid tenant fail closed before constructing a DB query. `notDone`/`notFailed`
 * keep late writes from resurrecting a finished row.
 */
function scope(jobId: string, tenantId: number, opts?: { notDone?: boolean; notFailed?: boolean; notCancelled?: boolean }) {
  const clauses = [
    eq(videoJobs.jobId, jobId),
    eq(videoJobs.tenantId, tenantId),
  ];
  if (opts?.notDone) clauses.push(ne(videoJobs.status, "done"));
  if (opts?.notFailed) clauses.push(ne(videoJobs.status, "failed"));
  if (opts?.notCancelled) clauses.push(eq(videoJobs.cancelRequested, false));
  return and(...clauses);
}

export type BwbCancelDbState = "active" | "cancelled" | "terminal" | "unknown";

/**
 * Authoritative, tenant-scoped cancel-state read for BWB weekly subprocesses.
 * - Unset BWB_JOB_ID (manual CLI): returns "active" without touching DB.
 * - Valid BWB_JOB_ID with missing/invalid tenant: fails closed ("unknown").
 * - DB timeout/error or missing row: fails closed ("unknown") so callers pause
 *   instead of dispatching paid work blindly.
 */
export async function readBwbCancelState(jobIdArg?: string, tenantIdArg?: number): Promise<BwbCancelDbState> {
  const rawJobId = jobIdArg ?? process.env.BWB_JOB_ID;
  if (!rawJobId) return "active";
  const jobId = envJobId(rawJobId);
  const tenantId = envTenantId(tenantIdArg);
  if (!jobId || !tenantId) return "unknown";
  try {
    const rows = await raceDb(
      db
        .select({ status: videoJobs.status, cancelRequested: videoJobs.cancelRequested })
        .from(videoJobs)
        .where(scope(jobId, tenantId))
        .limit(1),
    );
    if (!rows || rows.length === 0) return "unknown";
    const row = rows[0];
    if (row.cancelRequested === true) return "cancelled";
    if (row.status === "done" || row.status === "failed") return "terminal";
    return "active";
  } catch (e) {
    logSilentCatch("server/lib/bwb-job-progress.ts:readBwbCancelState", e);
    return "unknown";
  }
}

/**
 * Create the live row BEFORE the build is spawned. Idempotent (onConflictDoNothing)
 * so a retry can't duplicate. tenantId is required (no default per the hard rule).
 */
export async function createBwbJob(args: {
  jobId: string;
  tenantId: number;
  title?: string;
  phase?: string;
}): Promise<boolean> {
  try {
    if (!envJobId(args.jobId)) return false;
    if (!Number.isFinite(args.tenantId) || args.tenantId <= 0) return false;
    const now = new Date();
    // Launch creation is a control-plane prerequisite, unlike the advisory
    // progress writes below. Use PostgreSQL's statement timeout so a timeout
    // cancels and rolls back the INSERT instead of leaving a ghost active row
    // after the caller has already returned started:false.
    const inserted = await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '6000ms'`);
      return tx
        .insert(videoJobs)
        .values({
          jobId: args.jobId,
          tenantId: args.tenantId,
          title: args.title || "Built With Bob — Weekly Recap",
          status: "rendering",
          phase: args.phase || "Starting weekly recap build…",
          totalChapters: 0,
          chapters: [],
          spec: { kind: "bwb_weekly_recap" },
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .returning({ jobId: videoJobs.jobId });
    });
    if (inserted?.length) {
      await safeShadowRecord({
        tenantId: args.tenantId,
        jobId: args.jobId,
        event: "run_started",
      });
      return true;
    }
    return false;
  } catch (e) {
    logSilentCatch("server/lib/bwb-job-progress.ts:createBwbJob", e);
    return false;
  }
}

export async function getBwbJob(jobId: string, tenantId: number): Promise<{ jobId: string; status: string } | null> {
  try {
    if (!envJobId(jobId) || !Number.isFinite(tenantId) || tenantId <= 0) return null;
    const rows = await raceDb(db
      .select({ jobId: videoJobs.jobId, status: videoJobs.status })
      .from(videoJobs)
      .where(scope(jobId, tenantId))
      .limit(1));
    return rows?.[0] || null;
  } catch (e) {
    logSilentCatch("server/lib/bwb-job-progress.ts:getBwbJob", e);
    return null;
  }
}

type BwbLaunchClaimDeps = {
  create: typeof createBwbJob;
  get: typeof getBwbJob;
};

export async function claimBwbLaunchJob(
  args: { launchKey: string; tenantId: number; title?: string },
  deps: BwbLaunchClaimDeps = { create: createBwbJob, get: getBwbJob },
): Promise<{ jobId: string; created: boolean } | null> {
  let jobId = `vj_chat_${crypto.createHash("sha256").update(args.launchKey).digest("hex").slice(0, 24)}`;
  for (let generation = 0; generation < 64; generation += 1) {
    if (await deps.create({ jobId, tenantId: args.tenantId, title: args.title })) {
      return { jobId, created: true };
    }
    const existing = await deps.get(jobId, args.tenantId);
    if (!existing) return null;
    if (existing.status !== "done" && existing.status !== "failed") {
      return { jobId, created: false };
    }
    jobId = `vj_retry_${crypto.createHash("sha256").update(`${args.launchKey}:${jobId}`).digest("hex").slice(0, 24)}`;
  }
  return null;
}

export async function findActiveBwbLaunchJob(
  launchKey: string,
  tenantId: number,
  deps: Pick<BwbLaunchClaimDeps, "get"> = { get: getBwbJob },
): Promise<{ jobId: string; status: string } | null> {
  let jobId = `vj_chat_${crypto.createHash("sha256").update(launchKey).digest("hex").slice(0, 24)}`;
  for (let generation = 0; generation < 64; generation += 1) {
    const existing = await deps.get(jobId, tenantId);
    if (!existing) return null;
    if (existing.status !== "done" && existing.status !== "failed") return existing;
    jobId = `vj_retry_${crypto.createHash("sha256").update(`${launchKey}:${jobId}`).digest("hex").slice(0, 24)}`;
  }
  return null;
}

/**
 * Update the phase line (and optionally title / status / total-chapter count).
 * Always bumps updated_at = heartbeat. No-op if the job is already finished, so a
 * late progress write can't resurrect a done/failed row.
 */
export async function setBwbPhase(
  phase: string,
  extra?: { jobId?: string; tenantId?: number; title?: string; status?: string; totalChapters?: number; attempt?: number },
): Promise<void> {
  try {
    const jobId = envJobId(extra?.jobId);
    const tenantId = envTenantId(extra?.tenantId);
    if (!jobId || !tenantId) return;
    const set: Record<string, unknown> = { phase, updatedAt: new Date() };
    if (extra?.title) set.title = extra.title;
    if (extra?.status) set.status = extra.status;
    if (typeof extra?.totalChapters === "number") set.totalChapters = extra.totalChapters;
    const updated = await raceDb(db
      .update(videoJobs)
      .set(set)
      .where(scope(jobId, tenantId, { notDone: true, notFailed: true, notCancelled: true }))
      .returning({ jobId: videoJobs.jobId }));
    if (updated?.length) {
      await safeShadowRecord({
        tenantId,
        jobId,
        event: "phase_changed",
        phase,
        metadata: { totalChapters: extra?.totalChapters, attempt: extra?.attempt },
      });
    }
  } catch (e) {
    logSilentCatch("server/lib/bwb-job-progress.ts:setBwbPhase", e);
  }
}

/**
 * Replace the per-chapter glyph array (optionally also phase + total). Bumps
 * updated_at. No-op once the job is finished.
 */
export async function updateBwbChapters(
  chapters: BwbChapterRow[],
  extra?: { jobId?: string; tenantId?: number; phase?: string; totalChapters?: number },
): Promise<void> {
  try {
    const jobId = envJobId(extra?.jobId);
    const tenantId = envTenantId(extra?.tenantId);
    if (!jobId || !tenantId) return;
    if (!Array.isArray(chapters)) return;
    const set: Record<string, unknown> = { chapters, updatedAt: new Date() };
    if (extra?.phase) set.phase = extra.phase;
    if (typeof extra?.totalChapters === "number") set.totalChapters = extra.totalChapters;
    else set.totalChapters = chapters.length;
    await raceDb(db
      .update(videoJobs)
      .set(set)
      .where(scope(jobId, tenantId, { notDone: true, notFailed: true, notCancelled: true })));
  } catch (e) {
    logSilentCatch("server/lib/bwb-job-progress.ts:updateBwbChapters", e);
  }
}

/**
 * Mark the job done. Sets final file/Drive links so the banner's "ready to watch"
 * tile can sign a self-hosted Watch/Download URL from finalFilePath and surface
 * the Drive link. Marks every chapter done for a clean glyph row.
 */
export async function completeBwbJob(args: {
  jobId?: string;
  tenantId?: number;
  filePath?: string | null;
  finalDriveUrl?: string | null;
  title?: string;
}): Promise<void> {
  try {
    const jobId = envJobId(args.jobId);
    const tenantId = envTenantId(args.tenantId);
    if (!jobId || !tenantId) return;
    const now = new Date();
    const set: Record<string, unknown> = {
      status: "done",
      phase: "Done — ready to watch",
      updatedAt: now,
      completedAt: now,
    };
    if (args.filePath) set.finalFilePath = args.filePath;
    if (args.finalDriveUrl) set.finalDriveUrl = args.finalDriveUrl;
    if (args.title) set.title = args.title;
    // Flip all chapter glyphs to done for a clean finished row.
    const rows = (await raceDb(db
      .select({ chapters: videoJobs.chapters })
      .from(videoJobs)
      .where(scope(jobId, tenantId))
      .limit(1))) || [];
    const cur = (rows[0]?.chapters as BwbChapterRow[] | undefined) || [];
    if (Array.isArray(cur) && cur.length) {
      set.chapters = cur.map((c) => ({ ...c, status: "done" as const }));
    }
    // No notDone/notFailed guard here: a genuine successful build must be able to
    // flip a row the 20-min reaper prematurely marked "failed" back to done.
    // Still guard notCancelled: a cancelled job must never be overwritten as done.
    const updated = await raceDb(db
      .update(videoJobs)
      .set(set)
      .where(scope(jobId, tenantId, { notCancelled: true }))
      .returning({ jobId: videoJobs.jobId }));
    if (updated?.length) {
      await safeShadowRecord({
        tenantId,
        jobId,
        event: "build_completed",
        metadata: { totalChapters: cur.length },
      });
    }
  } catch (e) {
    logSilentCatch("server/lib/bwb-job-progress.ts:completeBwbJob", e);
  }
}

/**
 * Bump updated_at only (no phase/chapter change) so a long phase that has no other
 * DB write — e.g. multi-clip transcription or LLM script-writing — keeps the row
 * warm against the 20-min stale-job reaper. No-op once the job is finished.
 * Intended to be driven on a timer by the build subprocess; see build-bwb-weekly.
 */
export async function bumpBwbHeartbeat(jobIdArg?: string, tenantIdArg?: number): Promise<void> {
  try {
    const jobId = envJobId(jobIdArg);
    const tenantId = envTenantId(tenantIdArg);
    if (!jobId || !tenantId) return;
    await raceDb(db
      .update(videoJobs)
      .set({ updatedAt: new Date() })
      .where(scope(jobId, tenantId, { notDone: true, notFailed: true, notCancelled: true })));
  } catch (e) {
    logSilentCatch("server/lib/bwb-job-progress.ts:bumpBwbHeartbeat", e);
  }
}

/**
 * Mark a BWB job truthfully terminated by cooperative cancellation.
 * Preserves completed (`done`) rows and any recorded final links. When
 * `uncertain` is true (an in-flight paid or remote operation may still have
 * landed), records that explicitly so operators reconcile before any retry.
 */
export async function cancelBwbJob(args: {
  jobId?: string;
  tenantId?: number;
  phase?: string;
  reason?: string;
  uncertain?: boolean;
}): Promise<void> {
  try {
    const jobId = envJobId(args.jobId);
    const tenantId = envTenantId(args.tenantId);
    if (!jobId || !tenantId) return;
    const now = new Date();
    const defaultPhase = args.uncertain ? "Cancelled — in-flight work uncertain" : "Cancelled";
    const defaultReason = args.uncertain
      ? "Cancelled by user; an in-flight paid or remote operation had uncertain outcome. Reconcile checkpoints before any retry."
      : "Cancelled by user";
    const updated = await raceDb(
      db
        .update(videoJobs)
        .set({
          status: "failed",
          cancelRequested: true,
          phase: (args.phase || defaultPhase).slice(0, 200),
          errorMessage: (args.reason || defaultReason).slice(0, 2000),
          updatedAt: now,
          completedAt: now,
        })
        .where(scope(jobId, tenantId, { notDone: true }))
        .returning({ jobId: videoJobs.jobId }),
    );
    if (updated?.length) {
      await safeShadowRecord({
        tenantId,
        jobId,
        event: "build_failed",
        metadata: { failureCategory: args.uncertain ? "cancelled_uncertain" : "cancelled" },
      });
    }
  } catch (e) {
    logSilentCatch("server/lib/bwb-job-progress.ts:cancelBwbJob", e);
  }
}

/**
 * Mark the job failed. Never clobbers a row that already reached done — a build
 * that delivered then hit a non-fatal post-step shouldn't show as failed.
 */
export async function failBwbJob(errorMessage: string, jobIdArg?: string, tenantIdArg?: number): Promise<void> {
  try {
    const jobId = envJobId(jobIdArg);
    const tenantId = envTenantId(tenantIdArg);
    if (!jobId || !tenantId) return;
    const now = new Date();
    const updated = await raceDb(db
      .update(videoJobs)
      .set({
        status: "failed",
        phase: "Failed",
        errorMessage: (errorMessage || "weekly recap build failed").slice(0, 2000),
        updatedAt: now,
        completedAt: now,
      })
      .where(scope(jobId, tenantId, { notDone: true }))
      .returning({ jobId: videoJobs.jobId }));
    if (updated?.length) {
      await safeShadowRecord({
        tenantId,
        jobId,
        event: "build_failed",
        metadata: { failureCategory: "other" },
      });
    }
  } catch (e) {
    logSilentCatch("server/lib/bwb-job-progress.ts:failBwbJob", e);
  }
}
