// R98.14 W1.3+W1.4 — Background per-chapter video jobs with resumable concat.
// The fix for "Felix kicks off a 12-min video, the chat turn ends after 10 min,
// the render dies half-done." Each video is now a long-lived JOB on disk:
// chapters render in the background, state is persisted to disk, and the final
// concat is a separate idempotent step Felix can re-run if it fails.
//
// Lifecycle:
//   start_video_job   → returns {job_id} immediately; renders chapters in BG
//   check_video_job   → poll-able status with per-chapter progress
//   finalize_video    → concat completed chapter files into final MP4 (idempotent;
//                       re-running just re-concats — chapters already on disk)

import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";
import { logSilentCatch } from "./lib/silent-catch";
import { verifyVideoOutput, type VideoVerificationReport } from "./lib/video-output-verification";
import { createStableVideoSnapshot } from "./lib/video-output-snapshot";
import { tryAcquireHeavyWorkLane } from "./lib/heavy-work-lane";
import { produceVideo, concatenateClips, type MpegScene, type ChapterSpec } from "./mpeg-engine";
import { markInternalRenderStaging } from "./lib/internal-render-markers";
import { db } from "./db";
import { videoJobs } from "@shared/schema";
import { eq, and, inArray, lt, or, sql as dsql } from "drizzle-orm";
import {
  normalizeRenderManifest,
  prepareChaptersForRecovery,
  type RenderManifest,
} from "./video-job-recovery";
import { hasLiveBwbJob, signalLiveBwbJobCancel } from "./lib/bwb-cancel";

// R111 architect fix — process-unique instance marker. Generated once at module
// load. Every DB mirror write stamps this; boot recovery + periodic sweeper
// fail any active row carrying a DIFFERENT instance_id, deterministically
// catching restart-orphans regardless of how recently they were updated.
const RUNNER_INSTANCE_ID = `${process.pid}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;

const JOBS_ROOT = path.resolve(process.cwd(), "data", "video-jobs");
// R112.4 — was 5min. Real-world measurement on prod Autoscale: a 5-scene
// chapter with sequential gpt-image-2 bakes (~25s each = 125s) + parallel
// TTS (~30s for 5 voices) + ffmpeg encode (~60s) + crossfade (~30s) lands
// around 4-5min on a good run, but spikes to 6-7min when image-gen rate
// limits hit. 300s budget tripped Bob's R112.3 video on chapter 1. Bumped
// to 8min — comfortably above p95 measured render time, still well below
// the 10min stale-job recovery cutoff in recoverStaleVideoJobs (so a
// genuinely hung chapter still gets killed).
const PER_CHAPTER_TIMEOUT_MS = 15 * 60 * 1000;    // 15 min per chapter (R112.12 — OpenAI TTS is meaningfully slower than Fish; dense narration + image gen + encode needs the headroom)
// R110.22 INCIDENT FIX: dropped 2 → 1 default after prod hung mid-render
// on Bob's first 3-chapter / 12-scene video. Even with R110.21's async
// ffmpeg spawn, 2 in-flight chapters multiplied per-chapter parallelism
// (4-wide TTS + 4-wide image gen + ffmpeg encode) into 8+8+ffmpeg of
// concurrent work, which pegged the Reserved VM until HTTP stopped
// answering. With 1 chapter at a time, the VM still does 4-wide TTS
// inside a chapter (well inside Fish/OpenAI tolerance) and one ffmpeg
// at a time. A 3-chapter video is now ~3× wall-clock vs the old 1.5×,
// but it actually FINISHES instead of hanging the whole app.
// Override via env (VIDEO_MAX_PARALLEL_CHAPTERS=2) if a beefier
// deployment can take it; cap is still 8.
const MAX_PARALLEL_CHAPTERS = Math.max(1, Math.min(8, Number(process.env.VIDEO_MAX_PARALLEL_CHAPTERS) || 1));
// Architect CRITICAL fix: job_id is caller-controlled in check_video_job /
// finalize_video. We MUST validate it against a strict regex before letting it
// touch path.join — otherwise ".." segments escape JOBS_ROOT and the caller
// could read or concat arbitrary files. Format matches what newJobId() emits.
const JOB_ID_RE = /^vj_[a-z0-9_]{8,80}$/;
function isValidJobId(jobId: string): boolean { return typeof jobId === "string" && JOB_ID_RE.test(jobId); }
// Architect CRITICAL fix: jobs (especially failed ones with chapter MP4s on
// disk) accumulate forever without a sweeper. Sweep on every startVideoJob
// call (cheap; runs at most once per job creation) — delete job dirs older
// than this TTL regardless of status. Final delivery copies are recoverable
// caches in the job directory; successful uploads remain durable in Drive.
const JOB_TTL_MS = 7 * 24 * 60 * 60 * 1000;       // 7 days

export type VideoJobStatus = "queued" | "rendering" | "ready_to_concat" | "concating" | "done" | "failed";

export interface VideoJobChapterState {
  idx: number;                    // 0-based
  title: string;
  scene_count: number;
  status: "queued" | "rendering" | "done" | "failed";
  file_path?: string;             // on-disk MP4 once done
  duration_sec?: number;
  error?: string;
  started_at?: number;
  completed_at?: number;
  attempts: number;
}

export interface VideoJobState {
  job_id: string;
  tenant_id: number;
  title: string;
  status: VideoJobStatus;
  total_chapters: number;
  chapters: VideoJobChapterState[];
  spec: {
    voice?: string;
    voiceProvider?: string;
    strictVoice?: boolean;
    resolution?: string;
    fps?: number;
    transition?: string;
    crossfadeMs?: number;
    kenBurns?: boolean;
    kenBurnsIntensity?: number;
    backgroundMusicPath?: string;
    uploadToDrive?: boolean;
    emailTo?: string;
    projectId?: number;
    _projectDriveFolderId?: string;
    // R112 — auto-finalize + auto-deliver hooks. Set by build_video_from_brief
    // and (R112.16) by the start_video_job tool dispatch when persona forwards
    // them. autoDeliveryAttempted is a one-shot guard against double-delivery.
    autoFinalize?: boolean;
    autoDeliver?: boolean;
    customerName?: string;
    customerEmail?: string;
    autoDeliveryAttempted?: boolean;
    autoDeliveryClaimedAt?: string;
    // Private, bounded recovery input. This is intentionally stripped from
    // client job API responses; it can contain narration and source asset paths.
    renderManifest?: RenderManifest;
  };
  created_at: number;
  updated_at: number;
  final_file_path?: string;
  final_drive_url?: string;
  final_size_bytes?: number;
  final_duration_sec?: number;
  verification?: VideoVerificationReport;
  // Recoverable cache only: Drive is still the durable destination.
  pending_verified_output?: { file_path: string; sha256: string; expected_duration_sec?: number };
  concat_attempts: number;
  last_concat_error?: string;
}

function ensureDir(p: string): void { if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true }); }
function jobDir(jobId: string): string { return path.join(JOBS_ROOT, jobId); }
function statePath(jobId: string): string { return path.join(jobDir(jobId), "state.json"); }
function chapterPath(jobId: string, idx: number): string { return path.join(jobDir(jobId), "chapters", `chapter_${String(idx + 1).padStart(3, "0")}.mp4`); }

// Atomic write — write to .tmp then rename, so a crashed write never leaves a
// partial JSON that corrupts the job state.
function writeStateAtomic(state: VideoJobState, options: { mirror?: boolean } = {}): void {
  ensureDir(jobDir(state.job_id));
  const tmp = statePath(state.job_id) + ".tmp";
  state.updated_at = Date.now();
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  // R98.16 #6 — fsync before rename so a crash during a long video render
  // can't leave an empty job-state file (which would orphan the chapter MP4s).
  try {
    const fd = fs.openSync(tmp, "r+");
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  } catch (_silentErr) { logSilentCatch("server/video-job-runner.ts", _silentErr); }
  fs.renameSync(tmp, statePath(state.job_id));
  // R111 — mirror to DB so /jobs dashboard + heartbeat banner can query it
  // without touching disk, AND so a process restart can mark the job failed
  // instead of silently orphaning it. Fire-and-forget; disk remains source
  // of truth for the binaries.
  if (options.mirror !== false) {
    void (_finalizeTestHooks.mirror ?? mirrorStateToDb)(state).catch((_e) => logSilentCatch("video-job-runner:db-mirror", _e));
  }
}

// R111 — DB mirror. Upsert the job-state row keyed on jobId. Spec is sliced
// (drop _projectDriveFolderId — purely internal) and chapters are stored as
// jsonb. Cancel flag is read separately so we DON'T overwrite it from a stale
// in-memory state.
async function mirrorStateToDb(state: VideoJobState): Promise<void> {
  const completedAt = (state.status === "done" || state.status === "failed") ? new Date(state.updated_at) : null;
  const errMsg = state.last_concat_error || state.chapters.find((c) => c.status === "failed")?.error || null;
  const row = {
    jobId: state.job_id,
    tenantId: state.tenant_id,
    title: state.title,
    status: state.status,
    totalChapters: state.total_chapters,
    chapters: state.chapters as any,
    spec: state.spec as any,
    finalFilePath: state.final_file_path || null,
    finalDriveUrl: state.final_drive_url || null,
    finalWatchUrl: null as string | null,
    finalDurationSec: state.final_duration_sec ?? null,
    finalSizeBytes: state.final_size_bytes ?? null,
    errorMessage: errMsg,
    concatAttempts: state.concat_attempts,
    instanceId: RUNNER_INSTANCE_ID,
    createdAt: new Date(state.created_at),
    updatedAt: new Date(state.updated_at),
    completedAt,
  };
  // job_id is the table's global primary key, so changing it to a compound key
  // would be a destructive migration. Keep that conflict identity, but require
  // tenant equality in DO UPDATE: even a caller-controlled/colliding job id can
  // never mutate another tenant's row. The timestamp clause also prevents
  // out-of-order fire-and-forget mirrors from regressing state.
  await db.insert(videoJobs).values(row).onConflictDoUpdate({
    target: videoJobs.jobId,
    set: {
      status: row.status,
      totalChapters: row.totalChapters,
      chapters: row.chapters,
      spec: row.spec,
      finalFilePath: row.finalFilePath,
      finalDriveUrl: row.finalDriveUrl,
      finalDurationSec: row.finalDurationSec,
      finalSizeBytes: row.finalSizeBytes,
      errorMessage: row.errorMessage,
      concatAttempts: row.concatAttempts,
      instanceId: row.instanceId,
      updatedAt: row.updatedAt,
      completedAt: row.completedAt,
    },
    where: mirrorStateConflictWhere(row),
  });
}

function mirrorStateConflictWhere(row: { tenantId: number; instanceId: string; updatedAt: Date }) {
  return and(
    eq(videoJobs.tenantId, row.tenantId),
    eq(videoJobs.instanceId, row.instanceId),
    lt(videoJobs.updatedAt, row.updatedAt),
  );
}

async function updateVideoJobHeartbeat(state: VideoJobState): Promise<void> {
  try {
    if (_videoRenderTestHooks.heartbeat) {
      await _videoRenderTestHooks.heartbeat(state);
      return;
    }
    const updated = await db.update(videoJobs).set({
      updatedAt: new Date(),
    }).where(and(
      eq(videoJobs.jobId, state.job_id),
      eq(videoJobs.tenantId, state.tenant_id),
      eq(videoJobs.instanceId, RUNNER_INSTANCE_ID),
      eq(videoJobs.status, "rendering"),
      eq(videoJobs.cancelRequested, false),
    )).returning({ jobId: videoJobs.jobId });
    if (updated.length === 0) {
      console.error(`[video-job-runner] heartbeat CAS rejected for ${state.job_id}; runner ownership or active status changed`);
    }
  } catch (_e: any) {
    logSilentCatch("video-job-runner:heartbeat", _e);
    console.error(`[video-job-runner] heartbeat failed for ${state.job_id}: ${_e?.message || String(_e)}`);
  }
}

// R111 — Read cancel flag from DB (caller-set via POST /api/video-jobs/:id/cancel).
// Checked at chapter boundaries so an in-flight chapter completes cleanly but
// queued chapters skip and the job lands as 'failed' with errorMessage='cancelled'.
// R125+143 review fix — returns null when the cancel state is UNREADABLE (DB
// outage) instead of a plausible-default `false`. Callers must treat null as
// "do not dispatch new work": otherwise a DB outage looks identical to "the
// customer never cancelled" and we render + deliver a cancelled video.
async function isCancelRequested(jobId: string, tenantId: number): Promise<boolean | null> {
  try {
    const rows = await db.select({ c: videoJobs.cancelRequested }).from(videoJobs).where(and(
      eq(videoJobs.jobId, jobId),
      eq(videoJobs.tenantId, tenantId),
    )).limit(1);
    return !!rows[0]?.c;
  } catch (_e) {
    logSilentCatch("video-job-runner:cancel-read", _e);
    console.error(`[video-job-runner] cancel-state UNREADABLE for ${jobId} — pausing dispatch (fail-safe)`);
    return null;
  }
}

// R112.1 INCIDENT FIX — Strategy: liveness is determined SOLELY by
// updatedAt heartbeat, NOT by instance_id. The previous OR-clause
// `ne(instanceId, RUNNER_INSTANCE_ID)` killed actively-rendering jobs the
// moment Replit Autoscale spun up a second container — container B's sweep
// matched on instance mismatch and marked container A's live job failed
// even though A was bumping updatedAt every few seconds. Bob lost a real
// customer-facing video to this on the post-R112 deploy (job
// vj_mp4ruk23_5398cd17c2fd, killed at 00:52:56 mid-encode of chapter 1).
// Stale cutoff is 10min — deliberately ABOVE PER_CHAPTER_TIMEOUT_MS (5min)
// so a chapter running near its timeout cannot be falsely flagged stale at
// the boundary (architect R112.1 review finding). writeStateAtomic only
// bumps updatedAt at chapter boundaries / state transitions, not mid-encode,
// so the gap during a long ffmpeg+TTS+image-gen chapter can approach the
// chapter timeout itself. finalizeVideoJob is idempotent at L583, so even
// if two containers race the sweep, only one UPDATE wins and the
// consequence is harmless.
type PersistedVideoJob = {
  jobId: string;
  tenantId: number;
  title: string;
  status: string;
  totalChapters: number;
  chapters: unknown;
  spec: unknown;
  cancelRequested: boolean;
  createdAt: Date;
  updatedAt: Date;
};

// Query-free seams for recovery contract tests. Production uses the database
// functions below; tests provide an atomic-claim simulator and never touch PG.
export const _recoveryTestHooks: {
  listStale?: () => Promise<PersistedVideoJob[]>;
  claim?: (candidate: PersistedVideoJob) => Promise<PersistedVideoJob | null>;
  resume?: (candidate: PersistedVideoJob) => Promise<void>;
} = {};

const RECOVERABLE_STATUSES = ["queued", "rendering", "ready_to_concat", "concating"] as const;

async function listStaleVideoJobs(staleCutoff: Date): Promise<PersistedVideoJob[]> {
  if (_recoveryTestHooks.listStale) return _recoveryTestHooks.listStale();
  return db.select().from(videoJobs).where(and(
    or(
      inArray(videoJobs.status, RECOVERABLE_STATUSES),
      and(
        eq(videoJobs.status, "done"),
        dsql`COALESCE(${videoJobs.spec}->>'autoDeliver', 'false') = 'true'`,
        dsql`COALESCE(${videoJobs.spec}->>'autoDeliveryAttempted', 'false') <> 'true'`,
      ),
    ),
    eq(videoJobs.cancelRequested, false),
    lt(videoJobs.updatedAt, staleCutoff),
  )).limit(50) as Promise<PersistedVideoJob[]>;
}

async function claimStaleVideoJob(candidate: PersistedVideoJob, staleCutoff: Date): Promise<PersistedVideoJob | null> {
  if (candidate.cancelRequested) return null;
  if (_recoveryTestHooks.claim) return _recoveryTestHooks.claim(candidate);
  // This is the cross-instance ownership boundary: a winner must match the job,
  // owning tenant, old heartbeat, active state, and not-cancelled flag in ONE
  // UPDATE. A competing runner sees zero returned rows and schedules nothing.
  const claimed = await db.update(videoJobs).set({
    status: "rendering",
    errorMessage: "Automatically resuming after an interrupted render runner.",
    completedAt: null,
    instanceId: RUNNER_INSTANCE_ID,
    updatedAt: new Date(),
  }).where(and(
    eq(videoJobs.jobId, candidate.jobId),
    eq(videoJobs.tenantId, candidate.tenantId),
    or(
      inArray(videoJobs.status, RECOVERABLE_STATUSES),
      and(
        eq(videoJobs.status, "done"),
        dsql`COALESCE(${videoJobs.spec}->>'autoDeliver', 'false') = 'true'`,
        dsql`COALESCE(${videoJobs.spec}->>'autoDeliveryAttempted', 'false') <> 'true'`,
      ),
    ),
    eq(videoJobs.cancelRequested, false),
    lt(videoJobs.updatedAt, staleCutoff),
  )).returning();
  return (claimed[0] as PersistedVideoJob | undefined) || null;
}

async function markRecoveryIrrecoverable(candidate: PersistedVideoJob, reason: string): Promise<void> {
  await db.update(videoJobs).set({
    status: "failed",
    errorMessage: `Automatic recovery stopped: ${reason}`.slice(0, 500),
    completedAt: new Date(),
    updatedAt: new Date(),
  }).where(and(
    eq(videoJobs.jobId, candidate.jobId),
    eq(videoJobs.tenantId, candidate.tenantId),
    eq(videoJobs.instanceId, RUNNER_INSTANCE_ID),
    eq(videoJobs.cancelRequested, false),
  ));
}

async function resumeClaimedVideoJob(candidate: PersistedVideoJob): Promise<boolean> {
  if (_recoveryTestHooks.resume) {
    await _recoveryTestHooks.resume(candidate);
    return true;
  }

  const cancelRequested = await isCancelRequested(candidate.jobId, candidate.tenantId);
  if (cancelRequested !== false) return false; // cancelled or cancel state unreadable

  const rawManifest = (candidate.spec as any)?.renderManifest;
  if (!rawManifest || rawManifest.version !== 1) {
    await markRecoveryIrrecoverable(candidate, "the original render manifest is missing or unsupported");
    return false;
  }

  let manifest: RenderManifest;
  try {
    manifest = normalizeRenderManifest(rawManifest.chapters);
  } catch (error: any) {
    await markRecoveryIrrecoverable(candidate, `the persisted render manifest is invalid (${error?.message || String(error)})`);
    return false;
  }
  if (manifest.chapters.length !== candidate.totalChapters) {
    await markRecoveryIrrecoverable(candidate, "the persisted render manifest does not match the original chapter count");
    return false;
  }

  const prepared = prepareChaptersForRecovery(
    candidate.jobId,
    candidate.chapters as VideoJobChapterState[],
    manifest.chapters.length,
  );
  if (!prepared.ok) {
    await markRecoveryIrrecoverable(candidate, prepared.reason);
    return false;
  }

  const now = Date.now();
  const state: VideoJobState = {
    job_id: candidate.jobId,
    tenant_id: candidate.tenantId,
    title: candidate.title,
    status: "rendering",
    total_chapters: manifest.chapters.length,
    chapters: prepared.chapters,
    spec: { ...((candidate.spec as any) || {}), renderManifest: manifest },
    created_at: candidate.createdAt?.getTime?.() || now,
    updated_at: now,
    concat_attempts: 0,
  };
  writeStateAtomic(state);
  setImmediate(() => {
    runChaptersInBackground(state, manifest.chapters).catch((error) => {
      const fresh = readJobState(state.job_id);
      if (fresh) {
        fresh.status = "failed";
        fresh.last_concat_error = `recovery scheduler: ${(error?.message || String(error)).slice(0, 400)}`;
        writeStateAtomic(fresh);
      }
    });
  });
  return true;
}

export async function recoverStaleVideoJobs(): Promise<{ recovered: number }> {
  try {
    const staleCutoff = new Date(Date.now() - 20 * 60 * 1000); // must stay > PER_CHAPTER_TIMEOUT_MS
    const candidates = await listStaleVideoJobs(staleCutoff);
    let recovered = 0;
    for (const candidate of candidates) {
      const claimed = await claimStaleVideoJob(candidate, staleCutoff);
      if (!claimed) continue;
      if (await resumeClaimedVideoJob(claimed)) recovered += 1;
    }
    if (recovered > 0) console.log(`[video-job-runner] resumed ${recovered} stale job(s) (instance=${RUNNER_INSTANCE_ID.slice(0, 16)}...)`);
    return { recovered };
  } catch (e: any) {
    console.warn(`[video-job-runner] recoverStaleVideoJobs failed: ${e?.message || e}`);
    return { recovered: 0 };
  }
}

// R111 architect fix — periodic sweeper. Called once from server/index.ts
// startup to arm a 60s loop. Catches the case where this process's runner
// silently died mid-job but the HTTP server kept running.
let sweeperArmed = false;
export function armPeriodicRecoverySweeper(): void {
  if (sweeperArmed) return;
  sweeperArmed = true;
  setInterval(() => { void recoverStaleVideoJobs(); }, 60 * 1000).unref();
}

// R111 — Caller (POST /api/video-jobs/:id/cancel) sets the flag; the runner
// observes it at the next chapter boundary, and live BWB weekly children are
// signalled cooperatively via job-bound cancel file + identity-verified SIGTERM.
// Returns true if the flag was set (owned by this tenant AND in an active state).
export async function requestCancel(jobId: string, tenantId: number): Promise<boolean> {
  if (!isValidJobId(jobId)) return false;
  // R111 architect fix — include 'ready_to_concat' so the cancelable status
  // set matches the frontend's ACTIVE_STATUSES (no UI/backend mismatch where
  // the cancel button shows but POST returns 404).
  const result = await db.update(videoJobs).set({ cancelRequested: true, updatedAt: new Date() }).where(and(
    eq(videoJobs.jobId, jobId),
    eq(videoJobs.tenantId, tenantId),
    inArray(videoJobs.status, ["queued", "rendering", "ready_to_concat", "concating"]),
  )).returning({ jobId: videoJobs.jobId });
  if (result.length > 0) {
    signalLiveBwbJobCancel(jobId, tenantId, "Cancelled by user");
    return true;
  }
  return false;
}

export function hasLiveManagedVideoJob(jobId: string, tenantId: number): boolean {
  if (!isValidJobId(jobId)) return false;
  return hasLiveBwbJob(jobId, tenantId);
}

export function signalManagedVideoJobCancel(jobId: string, tenantId: number, reason?: string) {
  if (!isValidJobId(jobId)) return { signalled: false, fileWritten: false, hadLiveChild: false, reason: "invalid_job_id" };
  return signalLiveBwbJobCancel(jobId, tenantId, reason);
}

export function readJobState(jobId: string): VideoJobState | null {
  if (!isValidJobId(jobId)) return null;     // path-traversal jail
  const sp = statePath(jobId);
  if (!fs.existsSync(sp)) return null;       // genuine "not found"
  // R110.11 — distinguish corrupt from not-found. Silent `return null` hid
  // partial-write corruption that orphaned chapter MP4s; agent reported
  // "job not found" while files still on disk.
  try {
    return JSON.parse(fs.readFileSync(sp, "utf8")) as VideoJobState;
  } catch (e: any) {
    console.error(`[video-job-runner] readJobState CORRUPT jobId=${jobId} path=${sp} err=${e?.message || e}`);
    if (_corruptJobIds.size >= 500) _corruptJobIds.clear(); // bounded (LOW hardening)
    _corruptJobIds.add(jobId);
    return null;
  }
}

// 72h-review: distinguish corrupt state from genuinely missing jobs so the
// caller doesn't report "not found" (auth-shaped message) when the real fault
// is a corrupted state file with recoverable chapter MP4s still on disk.
const _corruptJobIds = new Set<string>();
export function isJobStateCorrupt(jobId: string): boolean {
  return _corruptJobIds.has(jobId);
}

// TTL sweeper — wipes job directories older than JOB_TTL_MS. Called on every
// startVideoJob (cheap; bounded by jobs-on-disk count). Survives crashes mid-
// sweep; next call resumes deleting whatever's left.
function sweepOldJobs(): void {
  try {
    if (!fs.existsSync(JOBS_ROOT)) return;
    const cutoff = Date.now() - JOB_TTL_MS;
    for (const entry of fs.readdirSync(JOBS_ROOT)) {
      if (!isValidJobId(entry)) continue;     // skip anything that doesn't match our pattern
      const dir = path.join(JOBS_ROOT, entry);
      try {
        const st = fs.statSync(dir);
        if (!st.isDirectory()) continue;
        if (st.mtimeMs > cutoff) continue;
        fs.rmSync(dir, { recursive: true, force: true });
      } catch (_e) { logSilentCatch("video-job-runner:sweep-entry", _e); }
    }
  } catch (_e) { logSilentCatch("video-job-runner:sweep", _e); }
}

// Owner-tenant scoping: any caller asking for a job they don't own gets a 404.
function ownedBy(state: VideoJobState | null, tenantId: number): VideoJobState | null {
  if (!state) return null;
  if (state.tenant_id !== tenantId) return null;
  return state;
}

function newJobId(): string { return `vj_${Date.now().toString(36)}_${crypto.randomBytes(6).toString("hex")}`; }

type ChapterStartAuthorization = "owned" | "cancelled" | "fenced" | "unknown";
type ChapterRenderOutcome = "finished" | "deferred" | "fenced";
const LANE_ADMISSION_BACKOFF_MS = [100, 250, 500, 1_000];
const LANE_DEFERRED_RETRY_MS = 5_000;
const MAX_LANE_DEFERRED_RETRIES = 6;

async function checkChapterStartAuthorization(state: VideoJobState): Promise<ChapterStartAuthorization> {
  if (_videoRenderTestHooks.checkStartAuthorization) {
    return _videoRenderTestHooks.checkStartAuthorization(state.job_id, state.tenant_id);
  }
  try {
    const rows = await db.select({
      instanceId: videoJobs.instanceId,
      cancelRequested: videoJobs.cancelRequested,
      status: videoJobs.status,
    }).from(videoJobs).where(and(
      eq(videoJobs.jobId, state.job_id),
      eq(videoJobs.tenantId, state.tenant_id),
    )).limit(1);
    const row = rows[0];
    if (!row) return "unknown"; // mirror may still be landing; never start speculatively
    if (row.instanceId !== RUNNER_INSTANCE_ID || !["queued", "rendering"].includes(row.status)) return "fenced";
    if (row.cancelRequested) return "cancelled";
    return "owned";
  } catch (_e) {
    logSilentCatch("video-job-runner:chapter-start-authorization", _e);
    return "unknown";
  }
}

async function waitForLaneRetry(delayMs: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, delayMs));
}

async function renderOneChapter(state: VideoJobState, chapter: ChapterSpec, chapterIdx: number): Promise<ChapterRenderOutcome> {
  const ch = state.chapters[chapterIdx];
  const persistState = () => {
    if (_videoRenderTestHooks.persistState) _videoRenderTestHooks.persistState(state);
    else writeStateAtomic(state);
  };
  const label = `video chapter ${state.job_id}/${chapterIdx + 1}`;
  const acquireLane = _videoRenderTestHooks.acquireLane ?? tryAcquireHeavyWorkLane;
  const admissionBackoff = _videoRenderTestHooks.admissionBackoffMs ?? LANE_ADMISSION_BACKOFF_MS;
  let releaseLane: (() => Promise<void>) | null = null;
  let laneLost = false;
  let cancelledBeforeStart = false;
  let authorizationUnknown = false;

  // Contention is transient, not a chapter failure. Use bounded attempts with
  // backoff, then hand control back to the scheduler for a delayed retry.
  for (let attempt = 0; attempt < admissionBackoff.length; attempt += 1) {
    const authorization = await checkChapterStartAuthorization(state);
    if (authorization === "cancelled") { cancelledBeforeStart = true; break; }
    if (authorization === "fenced") return "fenced";
    if (authorization === "unknown") {
      authorizationUnknown = true;
      await waitForLaneRetry(admissionBackoff[attempt]);
      continue;
    }
    try {
      releaseLane = await acquireLane(label, {
        enabled: true,
        onLost: () => {
          laneLost = true;
          console.error(`[video-job-runner] HEAVY-WORK LANE LOST for ${label}; active render cannot be safely cancelled, blocking subsequent local dispatch`);
        },
      });
    } catch (error: any) {
      console.warn(`[video-job-runner] lane admission unavailable for ${label}: ${error?.message || error}`);
    }
    if (releaseLane) break;
    if (attempt < admissionBackoff.length - 1) {
      await waitForLaneRetry(admissionBackoff[attempt]);
    }
  }

  if (cancelledBeforeStart) {
    ch.status = "failed";
    ch.error = "cancelled by user";
    ch.completed_at = Date.now();
    persistState();
    return "finished";
  }
  if (!releaseLane) return authorizationUnknown ? "fenced" : "deferred";

  // Re-check the cancel flag and DB claim fence after acquiring capacity and
  // immediately before starting the expensive render.
  const authorization = await checkChapterStartAuthorization(state);
  if (authorization !== "owned" || laneLost) {
    try { await releaseLane(); }
    catch (error: any) { console.error(`[video-job-runner] lane release after admission recheck failed for ${label}: ${error?.message || error}`); }
    if (authorization === "cancelled") {
      ch.status = "failed";
      ch.error = "cancelled by user";
      ch.completed_at = Date.now();
      persistState();
      return "finished";
    }
    return authorization === "owned" ? "deferred" : "fenced";
  }

  ch.status = "rendering";
  ch.started_at = Date.now();
  ch.attempts += 1;
  delete ch.error;
  persistState();

  // Keep the DB lease fresh without rewriting the JSON mirror from this
  // in-memory runner state; every heartbeat is ownership-fenced.
  const heartbeat = setInterval(() => { void updateVideoJobHeartbeat(state); }, 60_000);
  heartbeat.unref();

  let result: Awaited<ReturnType<typeof produceVideo>>;
  try {
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    const renderPromise = Promise.resolve((_videoRenderTestHooks.produceVideo ?? produceVideo)(markInternalRenderStaging({
      title: `${state.title}_ch${chapterIdx + 1}`,
      scenes: chapter.scenes,
      voice: state.spec.voice,
      voiceProvider: state.spec.voiceProvider as "fish" | "openai" | "elevenlabs" | "edge" | undefined,
      strictVoice: state.spec.strictVoice === true,
      resolution: state.spec.resolution as "1080p" | "720p" | "4k" | undefined,
      fps: state.spec.fps,
      transition: state.spec.transition,
      crossfadeMs: state.spec.crossfadeMs,
      kenBurns: state.spec.kenBurns,
      kenBurnsIntensity: state.spec.kenBurnsIntensity,
      tenantId: state.tenant_id,
      uploadToDrive: false,
    })));
    try {
      const timeoutPromise = new Promise<"timeout">((resolve) => {
        timeoutHandle = setTimeout(() => resolve("timeout"), _videoRenderTestHooks.timeoutMs ?? PER_CHAPTER_TIMEOUT_MS);
      });
      const outcome = await Promise.race([
        renderPromise.then((value) => ({ kind: "render" as const, value }), (error) => ({ kind: "error" as const, error })),
        timeoutPromise,
      ]);
      if (outcome === "timeout") {
        // There is no safe cancellation API for the provider/ffmpeg tree.
        // Keep both the shared lane and the chapter's rendering state until
        // the real work settles; a deadline alone does not stop heavy work.
        const lateResult = await renderPromise.then((value) => value, () => null);
        if ((lateResult as any)?.filePath) {
          try { fs.unlinkSync((lateResult as any).filePath); } catch (_e) { logSilentCatch("video-job-runner:timeout-unlink", _e); }
        }
        result = {
          success: false,
          error: `Per-chapter timeout after ${Math.round((_videoRenderTestHooks.timeoutMs ?? PER_CHAPTER_TIMEOUT_MS) / 1000)}s; render settled before capacity was released`,
          scenesProcessed: 0,
          steps: [],
        };
      } else if (outcome.kind === "error") {
        if (laneLost) {
          result = { success: false, error: "Heavy-work lane lost while rendering; output discarded because capacity ownership is uncertain", scenesProcessed: 0, steps: [] };
        } else {
          throw outcome.error;
        }
      } else {
        result = outcome.value;
      }
      if (laneLost) {
        if ((result as any)?.filePath) {
          try { fs.unlinkSync((result as any).filePath); } catch (_e) { logSilentCatch("video-job-runner:lane-loss-unlink", _e); }
        }
        result = { success: false, error: "Heavy-work lane lost while rendering; output discarded because capacity ownership is uncertain", scenesProcessed: 0, steps: [] };
      }
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      try { await releaseLane(); }
      catch (error: any) {
        console.error(`[video-job-runner] heavy-work lane release failed for ${label}: ${error?.message || error}`);
        if (!laneLost) throw error;
      }
    }
  } finally {
    clearInterval(heartbeat);
  }

  const completionAuthorization = await checkChapterStartAuthorization(state);
  if (completionAuthorization === "fenced" || completionAuthorization === "unknown") {
    if ((result as any)?.filePath) {
      try { fs.unlinkSync((result as any).filePath); } catch (_e) { logSilentCatch("video-job-runner:fenced-render-unlink", _e); }
    }
    return "fenced";
  }

  if (!result.success || !(result as any).filePath) {
    ch.status = "failed";
    ch.error = String(
      laneLost
        ? "Heavy-work lane lost while rendering; render settled but capacity ownership was uncertain"
        : (result as any).error || "unknown render failure",
    ).slice(0, 500);
    // R110.17 — preserve the rich error envelope from mpeg-engine preflight
    // (error_type=container_environment_corrupted + suggested_action="bounce
    // the deployment"). Without this, check_video_job collapsed it to the
    // short error string and Felix confabulated a generic "needs maintenance"
    // reply instead of telling Bob the actionable next step.
    const env = (result as any).error_envelope;
    if (env && typeof env === "object") (ch as any).error_envelope = env;
    ch.completed_at = Date.now();
    persistState();
    return laneLost ? "fenced" : "finished";
  }

  // Move the rendered file into the job's chapter slot (stable path) so concat
  // can find it even if the temp project-assets file gets cleaned up.
  ensureDir(path.join(jobDir(state.job_id), "chapters"));
  const dest = chapterPath(state.job_id, chapterIdx);
  try {
    fs.copyFileSync((result as any).filePath, dest);
    try { fs.unlinkSync((result as any).filePath); } catch (_e) { logSilentCatch("video-job-runner:unlink-tmp", _e); }
  } catch (e: any) {
    const moveFailureAuthorization = await checkChapterStartAuthorization(state);
    if (moveFailureAuthorization !== "owned" && moveFailureAuthorization !== "cancelled") return "fenced";
    ch.status = "failed";
    ch.error = `chapter-file-move failed: ${e?.message || String(e)}`.slice(0, 500);
    ch.completed_at = Date.now();
    persistState();
    return "finished";
  }

  // The artifact move is synchronous, but recovery may claim the row while the
  // filesystem operation runs. Re-fence the final done write as close as
  // possible to that state transition.
  const finalAuthorization = await checkChapterStartAuthorization(state);
  if (finalAuthorization !== "owned" && finalAuthorization !== "cancelled") return "fenced";
  ch.status = "done";
  ch.file_path = dest;
  ch.duration_sec = (result as any).durationSeconds;
  ch.completed_at = Date.now();
  persistState();
  return "finished";
}

// Query-free seams for the focused render-capacity regression tests.
export const _videoRenderTestHooks: {
  acquireLane?: typeof tryAcquireHeavyWorkLane;
  produceVideo?: typeof produceVideo;
  timeoutMs?: number;
  admissionBackoffMs?: number[];
  persistState?: (state: VideoJobState) => void;
  heartbeat?: (state: VideoJobState) => Promise<void>;
  runHeartbeat?: typeof updateVideoJobHeartbeat;
  mirrorConflictWhere?: typeof mirrorStateConflictWhere;
  checkStartAuthorization?: (jobId: string, tenantId: number) => Promise<ChapterStartAuthorization>;
  renderChapter?: typeof renderOneChapter;
} = {
  renderChapter: renderOneChapter,
  runHeartbeat: updateVideoJobHeartbeat,
  mirrorConflictWhere: mirrorStateConflictWhere,
};

// Background scheduler: runs MAX_PARALLEL_CHAPTERS at a time using a worker
// pool that pulls the next queued chapter when one finishes. Fire-and-forget;
// updates state file as it goes.
async function runChaptersInBackground(state: VideoJobState, chapters: ChapterSpec[]): Promise<void> {
  const queue: number[] = chapters.map((_, i) => i).filter((idx) => state.chapters[idx]?.status === "queued");
  const inFlight: Set<Promise<void>> = new Set();
  let stopForFence = false;
  let deferredDelayMs = 0;
  let leaveQueuedForRecovery = false;
  const deferredRetryCounts = new Map<number, number>();

  const tick = async (): Promise<void> => {
    if (stopForFence) return;
    const startAuthorization = await checkChapterStartAuthorization(state);
    if (startAuthorization === "fenced" || startAuthorization === "unknown") {
      stopForFence = true;
      return;
    }
    // R111 — check cancel flag at chapter boundary. If set, drain queue
    // (mark remaining chapters skipped) and let in-flight finish naturally.
    // null = cancel state unreadable → pause this tick without dispatching;
    // queued chapters stay queued. NOTE: if the outage persists past the
    // heartbeat window, recoverStaleVideoJobs marks the job 'failed' (it does
    // NOT restart the scheduler) — operator retries via the normal retry path.
    // Fail-safe against delivering a cancelled video > availability.
    const cancelAtTick = await isCancelRequested(state.job_id, state.tenant_id);
    if (cancelAtTick === null) return;
    if (cancelAtTick) {
      while (queue.length > 0) {
        const idx = queue.shift()!;
        const ch = state.chapters[idx];
        if (ch.status === "queued") { ch.status = "failed"; ch.error = "cancelled by user"; ch.completed_at = Date.now(); }
      }
      writeStateAtomic(state);
      return;
    }
    while (queue.length > 0 && inFlight.size < MAX_PARALLEL_CHAPTERS) {
      // R111 architect fix — re-check cancel right before dispatching each
      // chapter (not just at tick start), so a cancel arriving mid-loop can't
      // be raced by a chapter that's about to spawn.
      const cancelPreDispatch = await isCancelRequested(state.job_id, state.tenant_id);
      if (cancelPreDispatch === null) break; // unreadable → don't dispatch; leave queue intact
      if (cancelPreDispatch) {
        while (queue.length > 0) {
          const idx = queue.shift()!;
          const ch = state.chapters[idx];
          if (ch.status === "queued") { ch.status = "failed"; ch.error = "cancelled by user"; ch.completed_at = Date.now(); }
        }
        writeStateAtomic(state);
        break;
      }
      const idx = queue.shift()!;
      const p = renderOneChapter(state, chapters[idx], idx).then(async (outcome) => {
        if (outcome === "deferred") {
          const authorization = await checkChapterStartAuthorization(state);
          if (authorization !== "owned") {
            stopForFence = true;
            return;
          }
          const ch = state.chapters[idx];
          ch.status = "queued";
          const retries = (deferredRetryCounts.get(idx) || 0) + 1;
          deferredRetryCounts.set(idx, retries);
          if (retries <= MAX_LANE_DEFERRED_RETRIES) {
            ch.error = "Waiting for shared video render capacity; will retry shortly";
            queue.push(idx);
            deferredDelayMs = Math.max(deferredDelayMs, LANE_DEFERRED_RETRY_MS);
          } else {
            ch.error = "Deferred for shared video render capacity; left queued for stale-job recovery";
            leaveQueuedForRecovery = true;
          }
          writeStateAtomic(state);
        } else if (outcome === "fenced") {
          stopForFence = true;
        }
      }).catch(async (e) => {
        // Defense in depth: produceVideo throws shouldn't kill the whole job.
        const authorization = await checkChapterStartAuthorization(state);
        if (authorization !== "owned" && authorization !== "cancelled") {
          stopForFence = true;
          return;
        }
        const ch = state.chapters[idx];
        ch.status = "failed";
        ch.error = `unhandled: ${(e?.message || String(e)).slice(0, 400)}`;
        ch.completed_at = Date.now();
        writeStateAtomic(state);
      }).finally(() => { inFlight.delete(p); });
      inFlight.add(p);
    }
  };

  await tick();
  while (inFlight.size > 0) {
    await Promise.race(Array.from(inFlight));
    if (deferredDelayMs > 0) {
      const delayMs = deferredDelayMs;
      deferredDelayMs = 0;
      await waitForLaneRetry(delayMs);
    }
    await tick();
  }
  if (stopForFence) return;

  // Done — update final job status.
  const fresh = readJobState(state.job_id) || state;
  const allDone = fresh.chapters.every((c) => c.status === "done" || c.status === "failed");
  const anySuccess = fresh.chapters.some((c) => c.status === "done");
  if (allDone) {
    fresh.status = anySuccess ? "ready_to_concat" : "failed";
    writeStateAtomic(fresh);
  } else if (leaveQueuedForRecovery) {
    // Stop this process after bounded retries. The durable queued state can be
    // claimed by the normal stale-job recovery path rather than pinned here.
    fresh.status = "queued";
    writeStateAtomic(fresh);
  }

  // R112 — auto-finalize + auto-deliver hooks. When build_video_from_brief
  // started this job, it asked the runner to own the entire pipeline so Felix
  // doesn't have to make 3 more tool calls (poll → finalize → deliver). If
  // ready_to_concat AND autoFinalize, call finalizeVideoJob inline; if
  // autoDeliver AND finalize succeeded, fire deliverDigitalProduct so the
  // user gets the streaming URL + email automatically. Errors are persisted
  // to state.last_concat_error so the /jobs page surfaces them.
  if (fresh.status === "ready_to_concat" && (fresh.spec as any)?.autoFinalize) {
    try {
      const finRes = await finalizeVideoJob({ jobId: fresh.job_id, tenantId: fresh.tenant_id });
      // finalization is idempotent, but delivery creates an external Drive +
      // email side effect. Claim it atomically in the tenant-owned DB row so a
      // recovered runner cannot race another instance into a duplicate send.
      if (finRes.success && finRes.file_path && (fresh.spec as any)?.autoDeliver) {
        const claimedDelivery = await claimVideoJobAutoDelivery(fresh.job_id, fresh.tenant_id);
        if (!claimedDelivery) return;
        const after0 = readJobState(fresh.job_id);
        if (after0) {
          (after0.spec as any).autoDeliveryClaimedAt = new Date().toISOString();
          writeStateAtomic(after0);
        }
        try {
          const { deliverDigitalProduct } = await import("./delivery-pipeline");
          const customerName = (fresh.spec as any)?.customerName || "Bob";
          // R112.16 — prefer explicit customerEmail; fall back to legacy emailTo.
          const customerEmail = (fresh.spec as any)?.customerEmail || (fresh.spec as any)?.emailTo;
          const safeFileName = `${fresh.title.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 50)}.mp4`;
          // R125+143 review fix — DeliveryRequest now carries tenantId; pass the
          // job's real tenant so delivery_logs / attribution / completion events
          // land under the owning tenant, not the admin default (1). productType
          // + description ride in metadata so they survive into delivery_logs.
          const delivery = await deliverDigitalProduct({
            tenantId: fresh.tenant_id,
            customerName,
            customerEmail,
            productName: fresh.title,
            filePath: finRes.file_path,
            fileName: safeFileName,
            sendEmail: !!customerEmail,
            metadata: {
              productType: "video",
              tenantId: fresh.tenant_id,
              jobId: fresh.job_id,
              chapters: fresh.total_chapters,
              durationSec: finRes.duration_sec,
              source: "build_video_from_brief",
              description: `Auto-delivered by build_video_from_brief (${fresh.total_chapters} chapters, ${finRes.duration_sec?.toFixed(1)}s)`,
            },
            idempotencyKey: `video-job:${fresh.job_id}`,
          });
          if (!delivery.success) throw new Error(delivery.error || "delivery pipeline returned an unsuccessful result");
          // An extant delivery record may still be finishing on another worker.
          // Leave the lease in place; stale recovery will retry safely through
          // the delivery idempotency key if that worker dies.
          if (delivery.inProgress) return;
          const delivered = readJobState(fresh.job_id);
          if (delivered) {
            (delivered.spec as any).autoDeliveryAttempted = true;
            delete (delivered.spec as any).autoDeliveryClaimedAt;
            writeStateAtomic(delivered);
          }
          console.log(`[video-job-runner] R112 auto-delivered ${fresh.job_id}`);
        } catch (e: any) {
          const after = readJobState(fresh.job_id);
          if (after) {
            delete (after.spec as any).autoDeliveryClaimedAt;
            // Make the failed delivery eligible for the normal stale recovery
            // sweep rather than terminally suppressing future attempts.
            after.status = "ready_to_concat";
            after.last_concat_error = `auto_deliver_failed: ${(e?.message || String(e)).slice(0, 400)}`;
            writeStateAtomic(after);
          }
          logSilentCatch("video-job-runner:auto-deliver", e);
        }
      }
    } catch (e: any) {
      const after = readJobState(fresh.job_id);
      if (after) {
        after.last_concat_error = `auto_finalize_failed: ${(e?.message || String(e)).slice(0, 400)}`;
        writeStateAtomic(after);
      }
      logSilentCatch("video-job-runner:auto-finalize", e);
    }
  }
}

export interface StartVideoJobInput {
  tenantId: number;
  title: string;
  chapters: ChapterSpec[];
  voice?: string;
  voiceProvider?: string;
  strictVoice?: boolean;
  resolution?: string;
  fps?: number;
  transition?: string;
  crossfadeMs?: number;
  kenBurns?: boolean;
  kenBurnsIntensity?: number;
  backgroundMusicPath?: string;
  uploadToDrive?: boolean;
  emailTo?: string;
  projectId?: number;
  _projectDriveFolderId?: string;
  // R112 — auto-finalize + auto-deliver. Set by build_video_from_brief so the
  // background runner owns the entire pipeline (render → concat → upload →
  // deliver) without Felix needing to invoke check_video_job / finalize_video
  // / deliver_product manually. Felix's chat turn closes after one tool call.
  autoFinalize?: boolean;
  autoDeliver?: boolean;
  customerName?: string;
  customerEmail?: string;
}

export async function startVideoJob(input: StartVideoJobInput): Promise<{ job_id: string; status: VideoJobStatus; total_chapters: number; total_scenes: number }> {
  if (typeof input.tenantId !== "number" || input.tenantId <= 0) throw new Error("tenantId required");
  if (!input.title || !input.title.trim()) throw new Error("title required");
  if (!Array.isArray(input.chapters) || input.chapters.length === 0) throw new Error("at least one chapter required");
  const renderManifest = normalizeRenderManifest(input.chapters);

  ensureDir(JOBS_ROOT);
  sweepOldJobs();                              // architect CRITICAL fix: TTL on every new job
  const jobId = newJobId();
  const state: VideoJobState = {
    job_id: jobId,
    tenant_id: input.tenantId,
    title: input.title.slice(0, 200),
    status: "rendering",
    total_chapters: renderManifest.chapters.length,
    chapters: renderManifest.chapters.map((ch, i) => ({
      idx: i,
      title: ch.chapterTitle.slice(0, 200),
      scene_count: ch.scenes.length,
      status: "queued",
      attempts: 0,
    })),
    spec: {
      voice: input.voice,
      voiceProvider: input.voiceProvider,
      strictVoice: input.strictVoice,
      resolution: input.resolution,
      fps: input.fps,
      transition: input.transition,
      crossfadeMs: input.crossfadeMs,
      kenBurns: input.kenBurns,
      kenBurnsIntensity: input.kenBurnsIntensity,
      backgroundMusicPath: input.backgroundMusicPath,
      uploadToDrive: input.uploadToDrive,
      emailTo: input.emailTo,
      projectId: input.projectId,
      _projectDriveFolderId: input._projectDriveFolderId,
      autoFinalize: input.autoFinalize,           // R112
      autoDeliver: input.autoDeliver,             // R112
      customerName: input.customerName,           // R112
      customerEmail: input.customerEmail,         // R112.16
      renderManifest,
    },
    created_at: Date.now(),
    updated_at: Date.now(),
    concat_attempts: 0,
  };
  // The render plan must reach the tenant-scoped DB mirror before a background
  // task starts. Without this await, a restart between setImmediate and the
  // fire-and-forget mirror loses the only durable reconstruction input.
  writeStateAtomic(state, { mirror: false });
  await mirrorStateToDb(state);

  // Fire-and-forget — the chat turn returns immediately with the job_id while
  // chapters render in the background. Errors land in state.json.
  setImmediate(() => {
    runChaptersInBackground(state, renderManifest.chapters).catch((e) => {
      try {
        const fresh = readJobState(jobId);
        if (fresh) { fresh.status = "failed"; fresh.last_concat_error = `bg-scheduler: ${(e?.message || String(e)).slice(0, 400)}`; writeStateAtomic(fresh); }
      } catch (_e) { logSilentCatch("video-job-runner:bg-error-state", _e); }
    });
  });

  const totalScenes = input.chapters.reduce((s, c) => s + c.scenes.length, 0);
  return { job_id: jobId, status: state.status, total_chapters: state.total_chapters, total_scenes: totalScenes };
}

export function getVideoJob(jobId: string, tenantId: number): VideoJobState | null {
  return ownedBy(readJobState(jobId), tenantId);
}

export interface FinalizeVideoInput {
  tenantId: number;
  jobId: string;
}

export interface FinalizeVideoResult {
  success: boolean;
  job_id: string;
  status: VideoJobStatus;
  file_path?: string;
  drive_url?: string;
  duration_sec?: number;
  size_bytes?: number;
  error?: string;
  verification?: VideoVerificationReport;
  message: string;
}

/**
 * R125+139 — final-output quality gate, extracted as a pure(ish) helper so the
 * fail-closed branches are unit-testable without running ffmpeg. Returns a
 * list of verification errors; empty array = file passes.
 */
export function verifyFinalVideo(filePath: string, durationSeconds?: number): string[] {
  const verifyErrs: string[] = [];
  try {
    const st = fs.statSync(filePath);
    if (st.size < 4096) verifyErrs.push(`final file only ${st.size} bytes (< 4096 min for video)`);
    const fd = fs.openSync(filePath, "r");
    try {
      const head = Buffer.alloc(12);
      fs.readSync(fd, head, 0, 12, 0);
      if (head.slice(4, 8).toString("ascii") !== "ftyp") verifyErrs.push("missing MP4 'ftyp' magic bytes — output is not a valid MP4");
    } finally { fs.closeSync(fd); }
    if (!(durationSeconds && durationSeconds > 0)) verifyErrs.push("zero/unknown duration reported by concat");
  } catch (ve: any) {
    verifyErrs.push(`final file unreadable: ${ve?.message || ve}`);
  }
  return verifyErrs;
}

// R125+139 — test seams for finalizeVideoJob's fail-closed branches. Tests may
// substitute the concat implementation and capture incident reports; production
// never sets these (defaults = real concatenateClips + reportQualityIncident).
export const _finalizeTestHooks: {
  concat?: typeof concatenateClips;
  incident?: (input: any) => void;
  upload?: typeof import("./google-drive").uploadAndShare;
  mirror?: (state: VideoJobState) => Promise<void>;
} = {};

// Customer delivery creates external side effects (Drive folders + email), so
// a local state-file boolean is not a concurrency boundary. This database CAS
// is owned by the same tenant/job record that recovery claims.
export const _autoDeliveryTestHooks: {
  claim?: (jobId: string, tenantId: number) => Promise<boolean>;
} = {};

export async function claimVideoJobAutoDelivery(jobId: string, tenantId: number): Promise<boolean> {
  if (!isValidJobId(jobId) || !Number.isInteger(tenantId) || tenantId <= 0) return false;
  if (_autoDeliveryTestHooks.claim) return _autoDeliveryTestHooks.claim(jobId, tenantId);
  const claimed = await db.update(videoJobs).set({
    spec: dsql`COALESCE(${videoJobs.spec}, '{}'::jsonb) || jsonb_build_object('autoDeliveryClaimedAt', ${new Date().toISOString()})`,
    updatedAt: new Date(),
  }).where(and(
    eq(videoJobs.jobId, jobId),
    eq(videoJobs.tenantId, tenantId),
    dsql`COALESCE(${videoJobs.spec}->>'autoDeliveryAttempted', 'false') <> 'true'`,
    dsql`(${videoJobs.spec}->>'autoDeliveryClaimedAt' IS NULL OR (${videoJobs.spec}->>'autoDeliveryClaimedAt')::timestamptz < NOW() - INTERVAL '15 minutes')`,
  )).returning({ jobId: videoJobs.jobId });
  return claimed.length === 1;
}

async function fileVideoIncident(input: {
  tenantId: number; signature: string; title: string; error: string; metadata: Record<string, unknown>;
}): Promise<void> {
  try {
    if (_finalizeTestHooks.incident) { _finalizeTestHooks.incident(input); return; }
    const { reportQualityIncident } = await import("./lib/outbound-quality-gate");
    reportQualityIncident({
      tenantId: input.tenantId,
      signature: input.signature,
      title: input.title,
      error: input.error,
      stage: "video-finalize",
      candidateFiles: ["server/video-job-runner.ts", "server/mpeg-engine.ts"],
      metadata: input.metadata,
    });
  } catch (_e) { logSilentCatch("video-job-runner:incident", _e); }
}

export async function finalizeVideoJob(input: FinalizeVideoInput): Promise<FinalizeVideoResult> {
  // Architect CRITICAL fix: validate job_id format before any path operation.
  if (!isValidJobId(input.jobId)) return { success: false, job_id: String(input.jobId).slice(0, 80), status: "failed", message: "Invalid job_id format. Expected vj_<id>.", error: "invalid_job_id" };
  const state = ownedBy(readJobState(input.jobId), input.tenantId);
  if (!state) {
    if (isJobStateCorrupt(input.jobId)) {
      return { success: false, job_id: input.jobId, status: "failed", message: "Job state file is CORRUPT (not missing). Chapter files may still exist on disk under the job directory — operator recovery possible; do not treat this as an ownership/auth issue.", error: "corrupt_state" };
    }
    return { success: false, job_id: input.jobId, status: "failed", message: "Job not found or not owned by this tenant.", error: "not_found" };
  }

  // If already done, return cached result (idempotent).
  if (state.status === "done" && state.final_file_path && fs.existsSync(state.final_file_path)) {
    return { success: true, job_id: input.jobId, status: "done", file_path: state.final_file_path, drive_url: state.final_drive_url, duration_sec: state.final_duration_sec, size_bytes: state.final_size_bytes, verification: state.verification, message: "Already finalized — returning cached result. (W1.4 idempotent.)" };
  }

  // Wait for chapters to be ready. We do NOT block forever — the caller is
  // expected to poll. If still rendering, return a clear status without erroring.
  if (state.status === "rendering") {
    const done = state.chapters.filter((c) => c.status === "done").length;
    const failed = state.chapters.filter((c) => c.status === "failed").length;
    return { success: false, job_id: input.jobId, status: "rendering", message: `Still rendering: ${done}/${state.total_chapters} done, ${failed} failed. Poll check_video_job and call finalize_video when status='ready_to_concat'.` };
  }

  if (state.status === "concating") {
    return { success: false, job_id: input.jobId, status: "concating", message: "A concat is already in progress — wait then poll check_video_job." };
  }

  // Gather successful chapter files (in order).
  const successChapters = state.chapters.filter((c) => c.status === "done" && c.file_path && fs.existsSync(c.file_path)).sort((a, b) => a.idx - b.idx);
  if (successChapters.length === 0 && !state.pending_verified_output) {
    state.status = "failed";
    state.last_concat_error = "No successful chapters to concat.";
    writeStateAtomic(state);
    return { success: false, job_id: input.jobId, status: "failed", message: "No successful chapters to concat — every chapter failed during render. Inspect chapters[].error.", error: "no_chapters" };
  }

  state.status = "concating";
  if (!state.pending_verified_output) state.concat_attempts += 1;
  writeStateAtomic(state);

  try {
    const safeTitle = state.title.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 50);
    const doConcat = _finalizeTestHooks.concat ?? concatenateClips;
    // Reuse the accepted copy after delivery failure. Never trust a free-form
    // retained path: it must be the private snapshot inside this owned job.
    const pending = state.pending_verified_output;
    if (pending) {
      const parent = path.dirname(pending.file_path);
      if (path.dirname(parent) !== jobDir(input.jobId) || !path.basename(parent).startsWith(".bwb-delivery-")
        || path.basename(pending.file_path) !== "final.mp4" || fs.realpathSync(parent) !== parent)
        throw new Error("retained output escaped its job snapshot directory");
    }
    const concatRes = pending ? {
      success: true, filePath: pending.file_path, durationSeconds: pending.expected_duration_sec,
      sizeBytes: state.verification?.identity?.sizeBytes, error: undefined,
    } : await doConcat(
      successChapters.map((c) => c.file_path!),
      safeTitle,
      state.spec.transition || "fade",
      state.spec.crossfadeMs ?? 400,
    );
    if (!concatRes.success || !concatRes.filePath) {
      state.status = "ready_to_concat";   // back to retry-able state, NOT failed
      state.last_concat_error = String(concatRes.error || "concat returned no filePath").slice(0, 500);
      writeStateAtomic(state);
      // R125+138 app-wide self-healing — a concat that keeps failing (3+
      // attempts) is no longer a silent /jobs-page footnote: report it to the
      // self-repair loop so it classifies/escalates. Fire-and-forget.
      if (state.concat_attempts >= 3) {
        await fileVideoIncident({
          tenantId: input.tenantId,
          signature: "video_concat_failed_repeatedly",
          title: `video job ${input.jobId} concat failed ${state.concat_attempts} times`,
          error: state.last_concat_error || "concat failed",
          metadata: { jobId: input.jobId, concatAttempts: state.concat_attempts },
        });
      }
      return { success: false, job_id: input.jobId, status: "ready_to_concat", message: `Concat failed: ${state.last_concat_error}. Chapter files preserved on disk — call finalize_video again to retry concat only (W1.4 resumable).`, error: state.last_concat_error };
    }

    // R125+138 app-wide self-healing — verify the final file BEFORE marking
    // done / uploading to Drive. A zero-length or non-MP4 output (overlayFS
    // EIO truncation, ffmpeg partial write) must never be delivered as a
    // finished video. Fail-closed: back to retry-able state + repair incident.
    let snapshot: ReturnType<typeof createStableVideoSnapshot> | undefined;
    {
      const verifyErrs = verifyFinalVideo(concatRes.filePath, concatRes.durationSeconds);
      if (verifyErrs.length) state.verification = {
        version: 1, ok: false, checks: verifyErrs.map(detail => ({ name: "basic_file", status: "FAIL", required: true, detail })),
      };
      if (!verifyErrs.length) {
        if (!pending) {
          snapshot = createStableVideoSnapshot(concatRes.filePath, jobDir(input.jobId));
          concatRes.filePath = snapshot.filePath;
        }
        const report = await verifyVideoOutput(concatRes.filePath, {
          requireAudio: true, videoCodec: "h264", audioCodec: "aac",
          expectedDurationSeconds: concatRes.durationSeconds,
          ...(state.spec.resolution === "720p" ? { width: 1280, height: 720 }
            : state.spec.resolution === "1080p" ? { width: 1920, height: 1080 }
            : state.spec.resolution === "4k" ? { width: 3840, height: 2160 } : {}),
          ...(state.spec.fps !== undefined && { fps: state.spec.fps }),
        });
        state.verification = report;
        if (pending && report.identity?.sha256 !== pending.sha256) {
          report.ok = false;
          report.checks.push({ name: "retained_identity", status: "FAIL", required: true, detail: "retained output differs from its accepted bytes" });
        }
        verifyErrs.push(...report.checks.filter(c => c.required && c.status !== "PASS").map(c => `${c.name}: ${c.detail}`));
        if (report.ok) {
          state.pending_verified_output = {
            file_path: concatRes.filePath, sha256: report.identity!.sha256,
            expected_duration_sec: concatRes.durationSeconds,
          };
          concatRes.durationSeconds = report.durationSeconds;
          concatRes.sizeBytes = report.identity!.sizeBytes;
          // Checkpoint BEFORE the external upload; a retry must not reconcat.
          writeStateAtomic(state);
        }
      }
      if (verifyErrs.length > 0) {
        snapshot?.cleanup();
        state.status = "ready_to_concat";
        state.last_concat_error = `quality-gate: ${verifyErrs.join("; ")}`.slice(0, 500);
        writeStateAtomic(state);
        await fileVideoIncident({
          tenantId: input.tenantId,
          signature: "video_final_failed_quality_gate",
          title: `video job ${input.jobId} final file failed verification`,
          error: verifyErrs.join("; "),
          metadata: { jobId: input.jobId, filePath: concatRes.filePath, sizeBytes: concatRes.sizeBytes },
        });
        return { success: false, job_id: input.jobId, status: "ready_to_concat", verification: state.verification, message: `Final video failed the quality gate (${state.last_concat_error}) — it was NOT uploaded or delivered. Source files preserved. The self-repair system has been notified.`, error: state.last_concat_error };
      }
    }

    let driveUrl: string | undefined;
    try {
      const uploadAndShare = _finalizeTestHooks.upload ?? (await import("./google-drive")).uploadAndShare;
      const ur = await uploadAndShare({
        filePath: concatRes.filePath,
        fileName: `${safeTitle}.mp4`,
        mimeType: "video/mp4",
        description: state.title,
        folderLabel: "VisionClaw Media/Videos",
        parentFolderId: state.spec._projectDriveFolderId || undefined,
        tenantId: input.tenantId,
        generatedArtifact: {
          artifactKind: "video", logicalName: `${safeTitle}.mp4`, sourceRunKey: `video-job:${input.jobId}`,
          metadata: { outputVerification: state.verification },
        },
      });
      if (!ur.success) {
        state.status = "ready_to_concat";
        state.last_concat_error = `Drive durability verification failed: ${ur.error || "unknown error"}`.slice(0, 500);
        writeStateAtomic(state);
        return { success: false, job_id: input.jobId, status: "ready_to_concat", message: state.last_concat_error, error: state.last_concat_error };
      }
      driveUrl = ur.viewUrl;
    } catch (error) {
      state.status = "ready_to_concat";
      state.last_concat_error = `Drive durability verification failed: ${error instanceof Error ? error.message : "unknown error"}`.slice(0, 500);
      writeStateAtomic(state);
      return { success: false, job_id: input.jobId, status: "ready_to_concat", message: state.last_concat_error, error: state.last_concat_error };
    }

    state.status = "done";
    state.final_file_path = concatRes.filePath;
    state.final_drive_url = driveUrl;
    state.final_duration_sec = concatRes.durationSeconds;
    state.final_size_bytes = concatRes.sizeBytes;
    state.pending_verified_output = undefined;
    state.last_concat_error = undefined;
    writeStateAtomic(state);

    return {
      success: true,
      job_id: input.jobId,
      status: "done",
      file_path: concatRes.filePath,
      drive_url: driveUrl,
      duration_sec: concatRes.durationSeconds,
      size_bytes: concatRes.sizeBytes,
      verification: state.verification,
      message: `Finalized: ${successChapters.length}/${state.total_chapters} chapters concatenated into ${concatRes.durationSeconds?.toFixed(1)}s video${driveUrl ? ` (Drive: ${driveUrl})` : ""}.`,
    };
  } catch (e: any) {
    state.status = "ready_to_concat";
    state.last_concat_error = (e?.message || String(e)).slice(0, 500);
    writeStateAtomic(state);
    // R125+138 — the thrown-error path must carry the same 3+ attempt
    // incident guarantee as the {success:false} path (architect finding).
    if (state.concat_attempts >= 3) {
      await fileVideoIncident({
        tenantId: input.tenantId,
        signature: "video_concat_failed_repeatedly",
        title: `video job ${input.jobId} concat threw ${state.concat_attempts} times`,
        error: state.last_concat_error || "concat threw",
        metadata: { jobId: input.jobId, concatAttempts: state.concat_attempts, thrown: true },
      });
    }
    return { success: false, job_id: input.jobId, status: "ready_to_concat", message: `Concat threw: ${state.last_concat_error}. Chapter files preserved — retry by calling finalize_video again.`, error: state.last_concat_error };
  }
}
