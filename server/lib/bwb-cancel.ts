/**
 * Built With Bob — authenticated, job-bound cooperative cancellation.
 *
 * Bridges the DB `video_jobs.cancel_requested` flag, an atomic job-scoped
 * control file, and identity-verified single-PID SIGTERM delivery across the
 * weekly recap process chain:
 *   server (bwb_weekly_build / cancel route)
 *     -> scripts/bwb-weekly-orchestrator.ts
 *       -> scripts/build-bwb-weekly.ts
 *         -> scripts/bwb-weekly-render-github.ts | scripts/bwb-weekly-render-local.ts
 *
 * Safety invariants:
 *   - Never kills process groups, broad PID sets, or unverified PIDs.
 *   - Before sending SIGTERM to any PID, verifies `/proc/<pid>/stat` starttime
 *     AND `/proc/<pid>/environ` (`BWB_JOB_ID` + `BWB_CANCEL_TOKEN`) to defeat
 *     PID reuse and prevent signalling unrelated processes.
 *   - Preserves immutable completed checkpoints and truthful terminal/uncertain
 *     outcomes; never deletes checkpoints or masks live work.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { readBwbCancelState, type BwbCancelDbState } from "./bwb-job-progress";

export const JOB_ID_RE = /^vj_[a-z0-9_]{8,80}$/;
export const BWB_CANCEL_EXIT_CODE = 75;
export const BWB_CANCEL_UNCERTAIN_EXIT_CODE = 76;

export class BwbCancelError extends Error {
  readonly code = "BWB_CANCELLED" as const;
  readonly stage: string;
  readonly uncertainInFlight: boolean;

  constructor(stage: string, reason = "Cancelled by user", uncertainInFlight = false) {
    super(reason);
    this.name = "BwbCancelError";
    this.stage = stage;
    this.uncertainInFlight = uncertainInFlight;
  }
}

export class BwbCancelStateUnreadableError extends Error {
  readonly code = "BWB_CANCEL_STATE_UNREADABLE" as const;
  readonly stage: string;

  constructor(stage: string, detail = "Cancel state is unreadable; pausing before dispatching paid work") {
    super(detail);
    this.name = "BwbCancelStateUnreadableError";
    this.stage = stage;
  }
}

export function isBwbCancelError(err: unknown): err is BwbCancelError {
  return err instanceof BwbCancelError || (typeof err === "object" && err !== null && (err as any).code === "BWB_CANCELLED");
}

export function isBwbCancelStateUnreadableError(err: unknown): err is BwbCancelStateUnreadableError {
  return (
    err instanceof BwbCancelStateUnreadableError ||
    (typeof err === "object" && err !== null && (err as any).code === "BWB_CANCEL_STATE_UNREADABLE")
  );
}

export function isBwbCancelExitCode(code: number | null | undefined): boolean {
  return code === BWB_CANCEL_EXIT_CODE || code === BWB_CANCEL_UNCERTAIN_EXIT_CODE;
}

export function newBwbCancelToken(): string {
  return crypto.randomBytes(24).toString("hex");
}

export function resolveBwbCancelDir(explicitDir?: string): string {
  const dir = explicitDir || process.env.BWB_CANCEL_DIR || path.join(os.tmpdir(), "bwb-cancel-control");
  return path.resolve(dir);
}

export function bwbCancelFilePath(jobId: string, explicitDir?: string): string | null {
  if (!JOB_ID_RE.test(jobId)) return null;
  const dir = resolveBwbCancelDir(explicitDir);
  const target = path.resolve(dir, `${jobId}.cancel.json`);
  if (!target.startsWith(dir + path.sep)) return null;
  return target;
}

export function writeBwbCancelFile(args: {
  jobId: string;
  tenantId: number;
  cancelToken?: string;
  reason?: string;
  dir?: string;
}): boolean {
  if (!JOB_ID_RE.test(args.jobId) || !Number.isFinite(args.tenantId) || args.tenantId <= 0) return false;
  const target = bwbCancelFilePath(args.jobId, args.dir);
  if (!target) return false;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    const payload = {
      jobId: args.jobId,
      tenantId: args.tenantId,
      cancelToken: args.cancelToken || undefined,
      reason: (args.reason || "Cancelled by user").slice(0, 500),
      requestedAt: new Date().toISOString(),
    };
    fs.writeFileSync(tmp, JSON.stringify(payload), { mode: 0o600 });
    fs.renameSync(tmp, target);
    return true;
  } catch {
    return false;
  }
}

function timingSafeTextEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function readBwbCancelFile(args: {
  jobId: string;
  tenantId: number;
  cancelToken?: string;
  dir?: string;
}): { cancelled: true; reason: string } | null {
  if (!JOB_ID_RE.test(args.jobId) || !Number.isFinite(args.tenantId) || args.tenantId <= 0) return null;
  const target = bwbCancelFilePath(args.jobId, args.dir);
  if (!target) return null;
  try {
    if (!fs.existsSync(target)) return null;
    const parsed = JSON.parse(fs.readFileSync(target, "utf8")) as {
      jobId?: unknown;
      tenantId?: unknown;
      cancelToken?: unknown;
      reason?: unknown;
    };
    if (parsed.jobId !== args.jobId || parsed.tenantId !== args.tenantId) return null;
    if (typeof parsed.cancelToken === "string" && parsed.cancelToken.length > 0 && args.cancelToken) {
      if (!timingSafeTextEqual(parsed.cancelToken, args.cancelToken)) return null;
    }
    return {
      cancelled: true,
      reason: typeof parsed.reason === "string" && parsed.reason.trim() ? parsed.reason.trim() : "Cancelled by user",
    };
  } catch {
    return null;
  }
}

export function clearBwbCancelFile(jobId: string, dir?: string): void {
  const target = bwbCancelFilePath(jobId, dir);
  if (!target) return;
  try {
    fs.rmSync(target, { force: true });
  } catch (err) {
    console.warn("[bwb-cancel] best-effort cancel-file cleanup failed:", (err as Error)?.message ?? err);
  }
}

export interface ProcIdentityDeps {
  procRoot?: string;
  readFileSync?: (filePath: string, encoding: "utf8") => string;
  kill?: (pid: number, signal: NodeJS.Signals | number) => void;
  selfPid?: number;
}

/**
 * Parse field 22 (`starttime`, clock ticks since boot) from Linux `/proc/<pid>/stat`.
 * Finds the LAST `)` because the process `comm` field can contain spaces or parens.
 */
export function readLinuxProcStartTicks(pid: number, deps?: Pick<ProcIdentityDeps, "procRoot" | "readFileSync">): string | null {
  if (!Number.isInteger(pid) || pid <= 1) return null;
  const procRoot = deps?.procRoot ?? "/proc";
  const readFn = deps?.readFileSync ?? ((p: string, enc: "utf8") => fs.readFileSync(p, enc));
  try {
    const stat = readFn(path.join(procRoot, String(pid), "stat"), "utf8");
    const closeParen = stat.lastIndexOf(")");
    if (closeParen < 0) return null;
    const fields = stat.slice(closeParen + 1).trim().split(/\s+/);
    // After `(comm)`, index 0 is field 3 (state), so field 22 (starttime) is index 19.
    const startTicks = fields[19];
    return startTicks && /^\d+$/.test(startTicks) ? startTicks : null;
  } catch {
    return null;
  }
}

export function readLinuxProcEnviron(pid: number, deps?: Pick<ProcIdentityDeps, "procRoot" | "readFileSync">): Record<string, string> | null {
  if (!Number.isInteger(pid) || pid <= 1) return null;
  const procRoot = deps?.procRoot ?? "/proc";
  const readFn = deps?.readFileSync ?? ((p: string, enc: "utf8") => fs.readFileSync(p, enc));
  try {
    const raw = readFn(path.join(procRoot, String(pid), "environ"), "utf8");
    const out: Record<string, string> = {};
    for (const entry of raw.split("\0")) {
      if (!entry) continue;
      const eq = entry.indexOf("=");
      if (eq <= 0) continue;
      out[entry.slice(0, eq)] = entry.slice(eq + 1);
    }
    return out;
  } catch {
    return null;
  }
}

export interface BoundProcessTarget {
  pid: number;
  startTimeTicks: string | null;
  jobId: string;
  cancelToken: string;
}

/**
 * Fail-closed identity verification before any single-PID signal:
 *   1. pid > 1 and pid !== selfPid (never negative / process group / init / self)
 *   2. `/proc/<pid>/stat` starttime matches the recorded launch startTimeTicks (blocks PID reuse)
 *   3. `/proc/<pid>/environ` matches exact BWB_JOB_ID and BWB_CANCEL_TOKEN (blocks unrelated processes)
 */
export function verifyBoundProcessIdentity(
  target: BoundProcessTarget,
  deps?: ProcIdentityDeps,
): { ok: boolean; reason: string } {
  const selfPid = deps?.selfPid ?? process.pid;
  if (!Number.isInteger(target.pid) || target.pid <= 1 || target.pid === selfPid) {
    return { ok: false, reason: "invalid_pid" };
  }
  if (!JOB_ID_RE.test(target.jobId) || !target.cancelToken) {
    return { ok: false, reason: "invalid_job_binding" };
  }
  if (!target.startTimeTicks || !/^\d+$/.test(target.startTimeTicks)) {
    return { ok: false, reason: "missing_start_time" };
  }
  const liveStart = readLinuxProcStartTicks(target.pid, deps);
  if (!liveStart) {
    return { ok: false, reason: "process_not_found" };
  }
  if (liveStart !== target.startTimeTicks) {
    return { ok: false, reason: "pid_reused" };
  }
  const env = readLinuxProcEnviron(target.pid, deps);
  if (!env) {
    return { ok: false, reason: "environ_unreadable" };
  }
  if (env.BWB_JOB_ID !== target.jobId) {
    return { ok: false, reason: "job_id_mismatch" };
  }
  if (!env.BWB_CANCEL_TOKEN || !timingSafeTextEqual(env.BWB_CANCEL_TOKEN, target.cancelToken)) {
    return { ok: false, reason: "cancel_token_mismatch" };
  }
  return { ok: true, reason: "verified" };
}

export function signalVerifiedPid(
  target: BoundProcessTarget,
  signal: NodeJS.Signals = "SIGTERM",
  deps?: ProcIdentityDeps,
): { signalled: boolean; reason: string } {
  const check = verifyBoundProcessIdentity(target, deps);
  if (!check.ok) {
    return { signalled: false, reason: check.reason };
  }
  const killFn = deps?.kill ?? ((pid: number, sig: NodeJS.Signals | number) => process.kill(pid, sig));
  try {
    // Strictly positive single PID — NEVER negative / process-group kill.
    killFn(target.pid, signal);
    return { signalled: true, reason: "signalled" };
  } catch (err: any) {
    if (err?.code === "ESRCH") return { signalled: false, reason: "already_exited" };
    return { signalled: false, reason: `kill_error:${err?.code || err?.message || "unknown"}` };
  }
}

interface RegisteredLiveBwbJob {
  jobId: string;
  tenantId: number;
  pid: number;
  startTimeTicks: string | null;
  cancelToken: string;
  cancelDir?: string;
}

const liveBwbJobs = new Map<string, RegisteredLiveBwbJob>();

export function registerLiveBwbJob(
  args: {
    jobId: string;
    tenantId: number;
    pid: number;
    cancelToken: string;
    cancelDir?: string;
    startTimeTicks?: string | null;
  },
  deps?: ProcIdentityDeps,
): void {
  if (!JOB_ID_RE.test(args.jobId) || !Number.isFinite(args.tenantId) || args.tenantId <= 0) return;
  if (!Number.isInteger(args.pid) || args.pid <= 1) return;
  const startTimeTicks = args.startTimeTicks !== undefined ? args.startTimeTicks : readLinuxProcStartTicks(args.pid, deps);
  liveBwbJobs.set(args.jobId, {
    jobId: args.jobId,
    tenantId: args.tenantId,
    pid: args.pid,
    startTimeTicks,
    cancelToken: args.cancelToken,
    cancelDir: args.cancelDir,
  });
}

export function unregisterLiveBwbJob(jobId: string, pid?: number): void {
  const existing = liveBwbJobs.get(jobId);
  if (!existing) return;
  if (pid !== undefined && existing.pid !== pid) return;
  liveBwbJobs.delete(jobId);
}

export function hasLiveBwbJob(jobId: string, tenantId: number, deps?: ProcIdentityDeps): boolean {
  const existing = liveBwbJobs.get(jobId);
  if (!existing || existing.tenantId !== tenantId) return false;
  const verified = verifyBoundProcessIdentity(existing, deps);
  if (!verified.ok) {
    liveBwbJobs.delete(jobId);
    return false;
  }
  return true;
}

export function signalLiveBwbJobCancel(
  jobId: string,
  tenantId: number,
  reason = "Cancelled by user",
  deps?: ProcIdentityDeps & { cancelDir?: string },
): { signalled: boolean; fileWritten: boolean; hadLiveChild: boolean; reason: string } {
  if (!JOB_ID_RE.test(jobId) || !Number.isFinite(tenantId) || tenantId <= 0) {
    return { signalled: false, fileWritten: false, hadLiveChild: false, reason: "invalid_scope" };
  }
  const existing = liveBwbJobs.get(jobId);
  const ownedEntry = existing && existing.tenantId === tenantId ? existing : null;
  const cancelDir = ownedEntry?.cancelDir ?? deps?.cancelDir;
  const fileWritten = writeBwbCancelFile({
    jobId,
    tenantId,
    cancelToken: ownedEntry?.cancelToken,
    reason,
    dir: cancelDir,
  });
  if (!ownedEntry) {
    return { signalled: false, fileWritten, hadLiveChild: false, reason: "no_local_child" };
  }
  const res = signalVerifiedPid(ownedEntry, "SIGTERM", deps);
  if (!res.signalled && (res.reason === "process_not_found" || res.reason === "pid_reused" || res.reason === "already_exited")) {
    liveBwbJobs.delete(jobId);
  }
  return {
    signalled: res.signalled,
    fileWritten,
    hadLiveChild: res.signalled || res.reason === "verified",
    reason: res.reason,
  };
}

export interface BwbCancellationController {
  readonly signal: AbortSignal;
  readonly jobId: string | null;
  readonly tenantId: number | null;
  readonly cancelToken: string | null;
  readonly cancelDir: string;
  isCancelled(): boolean;
  isUncertain(): boolean;
  getReason(): string | null;
  markUncertain(detail: string): void;
  check(stage: string, opts?: { forceDb?: boolean; failClosedOnUnreadable?: boolean }): Promise<void>;
  abortableSleep(ms: number, stage: string): Promise<void>;
  dispose(): void;
}

export function createBwbCancellationController(opts?: {
  jobId?: string | null;
  tenantId?: number | null;
  cancelToken?: string | null;
  cancelDir?: string;
  pollThrottleMs?: number;
  /** Optional background poll interval (ms) while awaiting long HTTP calls. Default 1500ms when jobId+tenantId are set; pass 0 to disable. */
  pollIntervalMs?: number;
  listenSignals?: boolean;
  readCancelState?: (jobId?: string, tenantId?: number) => Promise<BwbCancelDbState>;
}): BwbCancellationController {
  const rawJobId = opts?.jobId !== undefined ? opts.jobId : process.env.BWB_JOB_ID;
  const jobId = rawJobId && JOB_ID_RE.test(rawJobId) ? rawJobId : null;
  const rawTenant = opts?.tenantId !== undefined ? opts.tenantId : Number(process.env.BWB_TENANT_ID);
  const tenantId = typeof rawTenant === "number" && Number.isFinite(rawTenant) && rawTenant > 0 ? rawTenant : null;
  const cancelToken = (opts?.cancelToken !== undefined ? opts.cancelToken : process.env.BWB_CANCEL_TOKEN) || null;
  const cancelDir = resolveBwbCancelDir(opts?.cancelDir);
  const pollThrottleMs = Math.max(50, opts?.pollThrottleMs ?? 1500);
  const bgPollMs = opts?.pollIntervalMs === 0 ? 0 : Math.max(25, opts?.pollIntervalMs ?? 1500);
  const readCancelState = opts?.readCancelState ?? readBwbCancelState;

  const ac = new AbortController();
  let cancelled = false;
  let uncertain = false;
  let cancelReason: string | null = null;
  let uncertainDetail: string | null = null;
  let lastDbCheckAt = 0;

  const triggerCancel = (reason: string) => {
    if (!cancelled) {
      cancelled = true;
      cancelReason = reason;
    }
    if (!ac.signal.aborted) {
      ac.abort(new BwbCancelError("signal", cancelReason || reason, uncertain));
    }
  };

  const onSigTerm = () => triggerCancel("Cancelled by user (SIGTERM)");
  const onSigInt = () => triggerCancel("Cancelled by user (SIGINT)");
  const listenSignals = opts?.listenSignals !== false;
  if (listenSignals) {
    process.on("SIGTERM", onSigTerm);
    process.on("SIGINT", onSigInt);
  }

  const checkCancelFile = (): boolean => {
    if (!jobId || !tenantId) return false;
    const file = readBwbCancelFile({ jobId, tenantId, cancelToken: cancelToken || undefined, dir: cancelDir });
    if (file?.cancelled) {
      triggerCancel(file.reason);
      return true;
    }
    return false;
  };

  const check = async (stage: string, checkOpts?: { forceDb?: boolean; failClosedOnUnreadable?: boolean }): Promise<void> => {
    if (cancelled) {
      throw new BwbCancelError(stage, cancelReason || "Cancelled by user", uncertain);
    }
    if (checkCancelFile()) {
      throw new BwbCancelError(stage, cancelReason || "Cancelled by user", uncertain);
    }
    if (!jobId) return;
    if (!tenantId) {
      if (checkOpts?.failClosedOnUnreadable !== false) {
        throw new BwbCancelStateUnreadableError(stage, `BWB_JOB_ID=${jobId} has no valid BWB_TENANT_ID; refusing paid dispatch`);
      }
      return;
    }
    const now = Date.now();
    if (!checkOpts?.forceDb && now - lastDbCheckAt < pollThrottleMs) {
      return;
    }
    lastDbCheckAt = now;
    const state = await readCancelState(jobId, tenantId);
    if (state === "cancelled" || state === "terminal") {
      triggerCancel(state === "cancelled" ? "Cancelled by user" : "Job already reached terminal status");
      throw new BwbCancelError(stage, cancelReason || "Cancelled by user", uncertain);
    }
    if (state === "unknown" && checkOpts?.failClosedOnUnreadable !== false) {
      throw new BwbCancelStateUnreadableError(stage, `Cancel state unreadable for ${jobId} during ${stage}; pausing before dispatching paid work`);
    }
  };

  const abortableSleep = async (ms: number, stage: string): Promise<void> => {
    const deadline = Date.now() + Math.max(0, ms);
    while (true) {
      await check(stage);
      const remaining = deadline - Date.now();
      if (remaining <= 0) return;
      const chunk = Math.min(remaining, pollThrottleMs);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          ac.signal.removeEventListener("abort", onAbort);
          resolve();
        }, chunk);
        const onAbort = () => {
          clearTimeout(timer);
          resolve();
        };
        if (ac.signal.aborted) {
          clearTimeout(timer);
          resolve();
          return;
        }
        ac.signal.addEventListener("abort", onAbort, { once: true });
      });
    }
  };

  const markUncertain = (detail: string) => {
    uncertain = true;
    uncertainDetail = uncertainDetail ? `${uncertainDetail}; ${detail}` : detail;
  };

  let bgTimer: NodeJS.Timeout | null = null;
  let bgInFlight = false;
  if (bgPollMs > 0 && jobId && tenantId) {
    bgTimer = setInterval(() => {
      if (cancelled || ac.signal.aborted || bgInFlight) return;
      if (checkCancelFile()) return;
      bgInFlight = true;
      void readCancelState(jobId, tenantId)
        .then((state) => {
          if (state === "cancelled" || state === "terminal") {
            triggerCancel(state === "cancelled" ? "Cancelled by user" : "Job already reached terminal status");
          }
        })
        .catch(() => {
          /* explicit check() enforces fail-closed unreadable handling */
        })
        .finally(() => {
          bgInFlight = false;
        });
    }, bgPollMs);
    bgTimer.unref?.();
  }

  const dispose = () => {
    if (bgTimer) {
      clearInterval(bgTimer);
      bgTimer = null;
    }
    if (listenSignals) {
      process.off("SIGTERM", onSigTerm);
      process.off("SIGINT", onSigInt);
    }
  };

  return {
    get signal() {
      return ac.signal;
    },
    jobId,
    tenantId,
    cancelToken,
    cancelDir,
    isCancelled: () => cancelled || ac.signal.aborted,
    isUncertain: () => uncertain,
    getReason: () => {
      if (!cancelReason && !uncertainDetail) return null;
      if (uncertain && uncertainDetail) {
        return `${cancelReason || "Cancelled by user"} (${uncertainDetail})`;
      }
      return cancelReason;
    },
    markUncertain,
    check,
    abortableSleep,
    dispose,
  };
}

export interface SpawnBwbChildResult {
  status: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  error?: Error;
  cancelled: boolean;
  uncertain: boolean;
}

/**
 * Async child spawner replacing `spawnSync` across the BWB weekly process chain.
 * Streams output to parent stdout/stderr, buffers up to `maxBuffer`, and
 * cooperatively propagates cancellation via job-bound cancel file + verified
 * single-PID SIGTERM (never process-group kill).
 */
export async function spawnBwbChildWithCancel(args: {
  cmd: string;
  cmdArgs: string[];
  env: NodeJS.ProcessEnv;
  cwd?: string;
  maxBuffer?: number;
  controller: BwbCancellationController;
  stage: string;
  pollIntervalMs?: number;
  deps?: ProcIdentityDeps;
}): Promise<SpawnBwbChildResult> {
  await args.controller.check(args.stage, { forceDb: true });

  const maxBuffer = args.maxBuffer ?? 64 * 1024 * 1024;
  const pollIntervalMs = Math.max(100, args.pollIntervalMs ?? 1000);
  const childEnv: NodeJS.ProcessEnv = { ...args.env };
  const cancelToken = childEnv.BWB_CANCEL_TOKEN || args.controller.cancelToken || newBwbCancelToken();
  childEnv.BWB_CANCEL_TOKEN = cancelToken;
  if (!childEnv.BWB_CANCEL_DIR && args.controller.cancelDir) {
    childEnv.BWB_CANCEL_DIR = args.controller.cancelDir;
  }

  return new Promise<SpawnBwbChildResult>((resolve) => {
    let stdout = "";
    let stderr = "";
    let stdoutTruncated = false;
    let stderrTruncated = false;
    let settled = false;
    let cancelSignalled = false;
    let childTarget: BoundProcessTarget | null = null;

    let child: ChildProcess;
    try {
      child = spawn(args.cmd, args.cmdArgs, {
        cwd: args.cwd,
        env: childEnv,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err: any) {
      resolve({
        status: 1,
        signal: null,
        stdout: "",
        stderr: "",
        error: err instanceof Error ? err : new Error(String(err)),
        cancelled: args.controller.isCancelled(),
        uncertain: args.controller.isUncertain(),
      });
      return;
    }

    const captureTarget = () => {
      if (childTarget || !child.pid || !args.controller.jobId) return;
      childTarget = {
        pid: child.pid,
        startTimeTicks: readLinuxProcStartTicks(child.pid, args.deps),
        jobId: args.controller.jobId,
        cancelToken,
      };
    };

    const propagateCancel = () => {
      if (cancelSignalled || settled) return;
      cancelSignalled = true;
      if (args.controller.jobId && args.controller.tenantId) {
        writeBwbCancelFile({
          jobId: args.controller.jobId,
          tenantId: args.controller.tenantId,
          cancelToken,
          reason: args.controller.getReason() || "Cancelled by user",
          dir: args.controller.cancelDir,
        });
      }
      captureTarget();
      if (childTarget) {
        signalVerifiedPid(childTarget, "SIGTERM", args.deps);
      }
    };

    child.once("spawn", () => {
      captureTarget();
      if (args.controller.isCancelled()) propagateCancel();
    });

    child.stdout?.on("data", (chunk: Buffer) => {
      process.stdout.write(chunk);
      if (!stdoutTruncated) {
        const text = chunk.toString("utf8");
        if (stdout.length + text.length <= maxBuffer) stdout += text;
        else {
          stdout += text.slice(0, Math.max(0, maxBuffer - stdout.length));
          stdoutTruncated = true;
        }
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      process.stderr.write(chunk);
      if (!stderrTruncated) {
        const text = chunk.toString("utf8");
        if (stderr.length + text.length <= maxBuffer) stderr += text;
        else {
          stderr += text.slice(0, Math.max(0, maxBuffer - stderr.length));
          stderrTruncated = true;
        }
      }
    });

    const onAbort = () => propagateCancel();
    args.controller.signal.addEventListener("abort", onAbort, { once: true });

    const pollTimer = setInterval(() => {
      if (settled || cancelSignalled) return;
      void args.controller
        .check(args.stage, { failClosedOnUnreadable: false })
        .catch((err) => {
          if (isBwbCancelError(err)) propagateCancel();
        });
    }, pollIntervalMs);
    pollTimer.unref?.();

    const finish = (status: number | null, signal: NodeJS.Signals | null, error?: Error) => {
      if (settled) return;
      settled = true;
      clearInterval(pollTimer);
      args.controller.signal.removeEventListener("abort", onAbort);
      const cancelled =
        status === BWB_CANCEL_EXIT_CODE ||
        status === BWB_CANCEL_UNCERTAIN_EXIT_CODE ||
        (cancelSignalled && (signal === "SIGTERM" || status !== 0)) ||
        args.controller.isCancelled();
      const uncertain = status === BWB_CANCEL_UNCERTAIN_EXIT_CODE || args.controller.isUncertain();
      resolve({ status, signal, stdout, stderr, error, cancelled, uncertain });
    };

    child.once("error", (err) => finish(1, null, err));
    child.once("close", (code, signal) => finish(code, signal));
  });
}
