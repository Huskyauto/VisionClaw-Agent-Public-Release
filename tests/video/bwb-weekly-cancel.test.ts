import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import express from "express";
import ts from "typescript";
import { snapshotToolAuthority } from "../../server/tools/invocation-authority";

import {
  BWB_CANCEL_EXIT_CODE,
  BWB_CANCEL_UNCERTAIN_EXIT_CODE,
  BwbCancelError,
  BwbCancelStateUnreadableError,
  createBwbCancellationController,
  readBwbCancelFile,
  readLinuxProcEnviron,
  readLinuxProcStartTicks,
  signalVerifiedPid,
  spawnBwbChildWithCancel,
  verifyBoundProcessIdentity,
  writeBwbCancelFile,
} from "../../server/lib/bwb-cancel";
import { classifyTransientFailure } from "../../scripts/lib/bwb-transient-classify";
import { renderOnGithubFarm } from "../../scripts/lib/github-render-farm";
import { extractWeeklyDriveTranscripts, type DiscoveredDriveClip } from "../../scripts/lib/drive-discover";
import { openCheckpoints, type CheckpointStore, type StageCheckpoint } from "../../server/agentic/pipeline-checkpoint";
import type { BwbRecovery } from "../../scripts/lib/bwb-drive-recovery";
import { writeScenePromptSidecar } from "../../scripts/lib/bwb-scene-fingerprint";

function createMemoryCheckpointStore(): CheckpointStore {
  const rows = new Map<string, StageCheckpoint>();
  return {
    async load(tenantId, jobKey) {
      return [...rows.values()].filter((r) => r.tenantId === tenantId && r.jobKey === jobKey);
    },
    async upsert(rec) {
      const key = `${rec.tenantId}|${rec.jobKey}|${rec.stage}|${rec.unitKey}`;
      const existing = rows.get(key);
      rows.set(key, {
        tenantId: rec.tenantId,
        jobKey: rec.jobKey,
        stage: rec.stage,
        unitKey: rec.unitKey,
        status: rec.status,
        artifact: rec.artifact ?? {},
        artifactPath: rec.artifactPath ?? null,
        error: rec.error ?? null,
        attempts: (existing?.attempts ?? 0) + 1,
        updatedAt: new Date(),
      });
    },
  };
}

function createOfflineRecovery(): BwbRecovery & { files: string[]; jsons: string[]; jsonData: Record<string, any> } {
  const files: string[] = [];
  const jsons: string[] = [];
  const jsonData: Record<string, any> = {};
  return {
    files,
    jsons,
    jsonData,
    folderUrl: async () => "offline://bwb-recovery",
    file: async (localPath: string) => {
      files.push(localPath);
      return { name: path.basename(localPath), sha256: "offline", bytes: 0, driveFileId: "offline", driveFolderUrl: "offline://bwb-recovery" };
    },
    json: async (name: string, data?: unknown) => {
      jsons.push(name);
      jsonData[name] = data;
      return { name, sha256: "offline", bytes: 0, driveFileId: "offline", driveFolderUrl: "offline://bwb-recovery" };
    },
    save: async (name: string) => {
      files.push(name);
      return { name, sha256: "offline", bytes: 0, driveFileId: "offline", driveFolderUrl: "offline://bwb-recovery" };
    },
  };
}

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8b8AAAAASUVORK5CYII=";
const TINY_PNG_DATA_URI = `data:image/png;base64,${TINY_PNG_BASE64}`;
const TEST_TOOL_AUTHORITY = snapshotToolAuthority({
  tenantId: 1,
  actor: "system",
  invokedVia: "bwb_weekly_cancel_test",
  internalPurpose: "offline-cancel-verification",
});

function mkTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeSilentWavBytes(): Buffer {
  // Valid 44-byte WAV header + 1600 bytes of silence (minimal audio fixture)
  const dataLen = 1600;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataLen, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(16000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataLen, 40);
  return buf;
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForExit(child: ReturnType<typeof spawn>, timeoutMs = 4000): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  return await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`child ${child.pid} did not exit within ${timeoutMs}ms`)), timeoutMs);
    child.once("exit", (code, signal) => {
      clearTimeout(t);
      resolve({ code, signal });
    });
  });
}

test("PID identity binding rejects wrong job, wrong token, PID reuse starttime, and unrelated processes", async () => {
  const jobId = "vj_test_pid_guard_01";
  const token = "tok_exact_match_1234567890";

  // Spawn an unrelated process (no BWB_JOB_ID / BWB_CANCEL_TOKEN)
  const unrelated = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000);"], {
    stdio: "ignore",
    env: { PATH: process.env.PATH || "" },
  });
  // Spawn a real BWB-bound process that traps SIGTERM and exits with 75
  const bound = spawn(
    process.execPath,
    ["-e", "process.on('SIGTERM', () => process.exit(75)); console.log('READY'); setInterval(() => {}, 1000);"],
    {
      stdio: ["ignore", "pipe", "ignore"],
      env: {
        PATH: process.env.PATH || "",
        BWB_JOB_ID: jobId,
        BWB_CANCEL_TOKEN: token,
      },
    },
  );

  try {
    // Wait until bound child has actually registered its SIGTERM trap
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("bound child did not print READY")), 4000);
      let buf = "";
      bound.stdout!.on("data", (chunk) => {
        buf += chunk.toString();
        if (buf.includes("READY")) {
          clearTimeout(t);
          resolve();
        }
      });
    });
    assert.ok(unrelated.pid && bound.pid);

    const boundStartTicks = readLinuxProcStartTicks(bound.pid);
    const boundEnv = readLinuxProcEnviron(bound.pid);
    assert.ok(boundStartTicks, "Linux /proc/<pid>/stat starttime should be readable");
    assert.ok(boundEnv, "Linux /proc/<pid>/environ should be readable");
    assert.equal(boundEnv.BWB_JOB_ID, jobId);
    assert.equal(boundEnv.BWB_CANCEL_TOKEN, token);

    // 1. Exact match succeeds
    assert.equal(
      verifyBoundProcessIdentity({
        pid: bound.pid,
        jobId,
        cancelToken: token,
        startTimeTicks: boundStartTicks,
      }).ok,
      true,
    );

    // 2. Wrong jobId fails
    const wrongJob = verifyBoundProcessIdentity({
      pid: bound.pid,
      jobId: "vj_other_job_99",
      cancelToken: token,
      startTimeTicks: boundStartTicks,
    });
    assert.equal(wrongJob.ok, false);

    // 3. Wrong token fails
    const wrongToken = verifyBoundProcessIdentity({
      pid: bound.pid,
      jobId,
      cancelToken: "tok_forged",
      startTimeTicks: boundStartTicks,
    });
    assert.equal(wrongToken.ok, false);

    // 4. Simulated PID reuse (mismatched starttime) fails
    const reusedPid = verifyBoundProcessIdentity({
      pid: bound.pid,
      jobId,
      cancelToken: token,
      startTimeTicks: `${boundStartTicks}999`,
    });
    assert.equal(reusedPid.ok, false);

    // 5. signalVerifiedPid refuses to signal unrelated process — unrelated stays alive
    const unrelatedSig = signalVerifiedPid({
      pid: unrelated.pid,
      jobId,
      cancelToken: token,
      startTimeTicks: readLinuxProcStartTicks(unrelated.pid),
    });
    assert.equal(unrelatedSig.signalled, false);
    assert.equal(isPidAlive(unrelated.pid), true, "unrelated process must NEVER be killed");

    // 6. signalVerifiedPid refuses to signal bound process when starttime mismatches (PID reuse guard)
    const reuseSig = signalVerifiedPid({
      pid: bound.pid,
      jobId,
      cancelToken: token,
      startTimeTicks: "1",
    });
    assert.equal(reuseSig.signalled, false);
    assert.equal(isPidAlive(bound.pid), true, "PID-reuse mismatch must NOT signal");

    // 7. signalVerifiedPid signals exact matching process and it exits cleanly with 75
    const exitP = waitForExit(bound);
    const exactSig = signalVerifiedPid({
      pid: bound.pid,
      jobId,
      cancelToken: token,
      startTimeTicks: boundStartTicks,
    });
    assert.equal(exactSig.signalled, true);
    const exited = await exitP;
    assert.equal(exited.code, BWB_CANCEL_EXIT_CODE);
    assert.equal(isPidAlive(unrelated.pid), true, "unrelated process still alive after bound child signaled");
  } finally {
    try { unrelated.kill("SIGKILL"); } catch { /* ignore */ }
    try { bound.kill("SIGKILL"); } catch { /* ignore */ }
  }
});

test("job-bound cancel file rejects mismatched job/token and controller fails closed on unreadable DB state", async () => {
  const dir = mkTempDir("bwb-cancel-file-");
  const prevDir = process.env.BWB_CANCEL_DIR;
  process.env.BWB_CANCEL_DIR = dir;
  try {
    const jobId = "vj_cancel_file_test_01";
    const token = "tok_file_987654";
    writeBwbCancelFile({ jobId, tenantId: 1, cancelToken: token, reason: "Operator clicked Cancel" });

    assert.equal(readBwbCancelFile({ jobId, tenantId: 1, cancelToken: "wrong_token" }), null);
    assert.equal(readBwbCancelFile({ jobId: "vj_other", tenantId: 1, cancelToken: token }), null);
    assert.equal(readBwbCancelFile({ jobId, tenantId: 2, cancelToken: token }), null);
    const matched = readBwbCancelFile({ jobId, tenantId: 1, cancelToken: token });
    assert.ok(matched);
    assert.equal(matched.reason, "Operator clicked Cancel");

    // Controller detects unreadable DB state and fails CLOSED (does not continue paid work)
    const unreadableCtrl = createBwbCancellationController({
      jobId: "vj_unreadable_db_test",
      cancelToken: "tok_unreadable",
      pollIntervalMs: 0,
      listenSignals: false,
      readCancelState: async () => "unknown",
    });
    try {
      await assert.rejects(
        () => unreadableCtrl.check("before_paid_call", { forceDb: true }),
        (err: any) => err instanceof BwbCancelStateUnreadableError,
      );
    } finally {
      unreadableCtrl.dispose();
    }
  } finally {
    if (prevDir === undefined) delete process.env.BWB_CANCEL_DIR;
    else process.env.BWB_CANCEL_DIR = prevDir;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("spawnBwbChildWithCancel propagates job-bound cancel to real child and preserves uncertain exit code 76", async () => {
  const dir = mkTempDir("bwb-spawn-cancel-");
  const prevDir = process.env.BWB_CANCEL_DIR;
  process.env.BWB_CANCEL_DIR = dir;
  try {
    for (const exitCode of [BWB_CANCEL_EXIT_CODE, BWB_CANCEL_UNCERTAIN_EXIT_CODE]) {
      const readyFile = path.join(dir, `ready_${exitCode}.flag`);
      const ctrl = createBwbCancellationController({
        jobId: `vj_spawn_${exitCode}`,
        tenantId: 1,
        cancelToken: `tok_spawn_${exitCode}`,
        pollIntervalMs: 30,
        listenSignals: false,
        readCancelState: async () => (fs.existsSync(readyFile) ? "cancelled" : "active"),
      });
      try {
        const res = await spawnBwbChildWithCancel({
          cmd: process.execPath,
          cmdArgs: [
            "-e",
            `const fs = require('node:fs'); process.on('SIGTERM', () => process.exit(${exitCode})); fs.writeFileSync(${JSON.stringify(readyFile)}, 'ready'); setInterval(() => {}, 1000);`,
          ],
          env: {
            PATH: process.env.PATH || "",
            BWB_JOB_ID: `vj_spawn_${exitCode}`,
            BWB_CANCEL_TOKEN: `tok_spawn_${exitCode}`,
            BWB_CANCEL_DIR: dir,
          },
          controller: ctrl,
          stage: "spawn_test",
        });

        assert.equal(res.cancelled, true);
        assert.equal(res.status, exitCode);
        assert.equal(res.uncertain, exitCode === BWB_CANCEL_UNCERTAIN_EXIT_CODE);
      } finally {
        ctrl.dispose();
      }
    }
  } finally {
    if (prevDir === undefined) delete process.env.BWB_CANCEL_DIR;
    else process.env.BWB_CANCEL_DIR = prevDir;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Drive transcription stage stops after cancel without transcribing remaining clips and preserves completed checkpoint", async () => {
  const clips: DiscoveredDriveClip[] = [
    { fileId: "clip_1", name: "2026-12-01.mp4", clipDate: "2026-12-01", slot: "morning", modifiedTime: "2026-12-01T10:00:00Z", sizeBytes: 1000, mimeType: "video/mp4" },
    { fileId: "clip_2", name: "2026-12-02.mp4", clipDate: "2026-12-02", slot: "morning", modifiedTime: "2026-12-02T10:00:00Z", sizeBytes: 1000, mimeType: "video/mp4" },
    { fileId: "clip_3", name: "2026-12-03.mp4", clipDate: "2026-12-03", slot: "morning", modifiedTime: "2026-12-03T10:00:00Z", sizeBytes: 1000, mimeType: "video/mp4" },
  ];
  const cachedByUrl = new Map<string, any>([
    [
      "https://drive.google.com/file/d/clip_1/view",
      {
        videoId: "clip_1",
        url: "https://drive.google.com/file/d/clip_1/view",
        title: "2026-12-01.mp4",
        transcript: "Morning check-in transcript for Dec 1",
        source: "whisper-audio",
        clipDate: "2026-12-01",
        slot: "morning",
      },
    ],
  ]);

  let cancelled = false;
  const saved: string[] = [];
  const checkedStages: string[] = [];

  await assert.rejects(
    () =>
      extractWeeklyDriveTranscripts(
        clips,
        async (t) => {
          saved.push(t.videoId);
          // Cancel immediately after clip 1's checkpoint is saved
          cancelled = true;
        },
        (url) => cachedByUrl.get(url) ?? null,
        {
          checkCancel: async (stage) => {
            checkedStages.push(stage);
            if (cancelled) throw new BwbCancelError(stage, "Cancelled after clip 1");
          },
        },
      ),
    (err: any) => err instanceof BwbCancelError,
  );

  assert.deepEqual(saved, ["clip_1"], "clip 1 checkpoint must be preserved");
  assert.ok(checkedStages.length >= 2, "must check cancel before clip 2");
  assert.ok(!checkedStages.some((s) => s.includes("3")), "must never reach clip 3");
});

test("GitHub render farm: cancel during image bake stops subsequent images/narration/dispatch and preserves exact bytes", async () => {
  const workDir = mkTempDir("bwb-farm-img-cancel-");
  const origCwd = process.cwd();
  process.chdir(workDir);
  try {
    fs.mkdirSync("project-assets", { recursive: true });
    const heroPath = path.join(workDir, "hero.png");
    fs.writeFileSync(heroPath, Buffer.from(TINY_PNG_BASE64, "base64"));

    const videoId = "weekly-2026-12-06-img-cancel";
    const ck = await openCheckpoints({ tenantId: 1, jobKey: `test-${videoId}`, store: createMemoryCheckpointStore() });
    const recovery = createOfflineRecovery();

    let dbCancelled = false;
    const ctrl = createBwbCancellationController({
      jobId: "vj_img_cancel_01",
      tenantId: 1,
      cancelToken: "tok_img_cancel_01",
      pollIntervalMs: 0,
      listenSignals: false,
      readCancelState: async () => (dbCancelled ? "cancelled" : "active"),
    });

    const imageCalls: string[] = [];
    const audioCalls: string[] = [];
    const fetchCalls: string[] = [];

    try {
      await assert.rejects(
        () =>
          renderOnGithubFarm({
            videoId,
            outMp4: path.join(workDir, `${videoId}.mp4`),
            skipDailyCap: true,
            scenes: [
              { narration: "Scene one intro.", imagePath: heroPath },
              { narration: "Scene two body.", imagePrompt: "Prompt for scene 2" },
              { narration: "Scene three body.", imagePrompt: "Prompt for scene 3" },
              { narration: "Scene four outro.", imagePrompt: "Prompt for scene 4" },
            ],
            voice: "bob-voice-id",
            voiceProvider: "fish",
            strictVoice: true,
            toolAuthority: TEST_TOOL_AUTHORITY,
            checkpoints: ck,
            recovery,
            cancel: ctrl,
            fail: (msg) => { throw new Error(msg); },
            testHooks: {
              token: "ghp_offline_test_token",
              generateImage: async (prompt) => {
                imageCalls.push(prompt);
                // Cancel right after scene 2 image completes
                dbCancelled = true;
                return TINY_PNG_DATA_URI;
              },
              executeTool: async (name) => {
                audioCalls.push(name);
                throw new Error("executeTool must NOT be called after image-stage cancel");
              },
              fetch: (async (url: any) => {
                fetchCalls.push(String(url));
                throw new Error("GitHub fetch must NOT be called after image-stage cancel");
              }) as any,
            },
          }),
        (err: any) => err instanceof BwbCancelError && err.uncertainInFlight === false,
      );

      assert.deepEqual(imageCalls, ["Prompt for scene 2"], "must stop before scene 3 & 4 paid image calls");
      assert.equal(audioCalls.length, 0, "must never enter narration stage");
      assert.equal(fetchCalls.length, 0, "must never dispatch GitHub Actions farm");

      // Exact bytes of completed scene 2 PNG + prompt sidecar must be preserved intact
      const scene2Png = path.join(workDir, `data/youtube/scenes/${videoId}/scene-2.png`);
      assert.equal(fs.existsSync(scene2Png), true, "completed scene-2.png must be retained");
      assert.deepEqual(fs.readFileSync(scene2Png), Buffer.from(TINY_PNG_BASE64, "base64"));
      assert.equal(fs.existsSync(`${scene2Png}.prompt`), true, "scene-2.png.prompt sidecar must be retained");
    } finally {
      ctrl.dispose();
    }
  } finally {
    process.chdir(origCwd);
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test("GitHub render farm: cancel mid-flight during image bake aborts AbortSignal and marks uncertainInFlight", async () => {
  const workDir = mkTempDir("bwb-farm-img-abort-");
  const origCwd = process.cwd();
  process.chdir(workDir);
  try {
    fs.mkdirSync("project-assets", { recursive: true });
    const heroPath = path.join(workDir, "hero.png");
    fs.writeFileSync(heroPath, Buffer.from(TINY_PNG_BASE64, "base64"));

    const videoId = "weekly-2026-12-06-img-abort";
    const ck = await openCheckpoints({ tenantId: 1, jobKey: `test-${videoId}`, store: createMemoryCheckpointStore() });
    const recovery = createOfflineRecovery();

    let dbCancelled = false;
    const ctrl = createBwbCancellationController({
      jobId: "vj_img_abort_01",
      tenantId: 1,
      cancelToken: "tok_img_abort_01",
      pollIntervalMs: 15,
      listenSignals: false,
      readCancelState: async () => (dbCancelled ? "cancelled" : "active"),
    });

    let signalAbortedInsideProvider = false;
    const imageCalls: string[] = [];

    try {
      await assert.rejects(
        () =>
          renderOnGithubFarm({
            videoId,
            outMp4: path.join(workDir, `${videoId}.mp4`),
            skipDailyCap: true,
            scenes: [
              { narration: "Scene one.", imagePath: heroPath },
              { narration: "Scene two.", imagePrompt: "Prompt 2" },
              { narration: "Scene three.", imagePrompt: "Prompt 3" },
            ],
            voice: "bob-voice-id",
            voiceProvider: "fish",
            strictVoice: true,
            toolAuthority: TEST_TOOL_AUTHORITY,
            checkpoints: ck,
            recovery,
            cancel: ctrl,
            fail: (msg) => { throw new Error(msg); },
            testHooks: {
              token: "ghp_offline_test_token",
              generateImage: async (prompt, opts) => {
                imageCalls.push(prompt);
                return await new Promise((_resolve, reject) => {
                  const keepAlive = setTimeout(() => reject(new Error("timed out waiting for abort")), 4000);
                  opts?.signal?.addEventListener("abort", () => {
                    clearTimeout(keepAlive);
                    signalAbortedInsideProvider = true;
                    reject(new Error("aborted"));
                  }, { once: true });
                  // Trigger cancel via DB state while provider call is in-flight
                  setTimeout(() => { dbCancelled = true; }, 25);
                });
              },
              executeTool: async () => { throw new Error("must not run narration"); },
              fetch: (async () => { throw new Error("must not call GitHub"); }) as any,
            },
          }),
        (err: any) => err instanceof BwbCancelError && err.uncertainInFlight === true,
      );

      assert.equal(signalAbortedInsideProvider, true, "AbortSignal must fire inside in-flight provider call");
      assert.deepEqual(imageCalls, ["Prompt 2"], "must not start scene 3 after scene 2 abort");
    } finally {
      ctrl.dispose();
    }
  } finally {
    process.chdir(origCwd);
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test("GitHub render farm: cancel during narration stops subsequent TTS and farm dispatch while retaining scene-1 audio bytes", async () => {
  const workDir = mkTempDir("bwb-farm-tts-cancel-");
  const origCwd = process.cwd();
  process.chdir(workDir);
  try {
    fs.mkdirSync("project-assets", { recursive: true });
    const videoId = "weekly-2026-12-06-tts-cancel";
    const sceneDir = path.join(workDir, `data/youtube/scenes/${videoId}`);
    fs.mkdirSync(sceneDir, { recursive: true });
    const heroPath = path.join(workDir, "hero.png");
    fs.writeFileSync(heroPath, Buffer.from(TINY_PNG_BASE64, "base64"));
    const s2Path = path.join(sceneDir, "scene-2.png");
    fs.writeFileSync(s2Path, Buffer.from(TINY_PNG_BASE64, "base64"));
    writeScenePromptSidecar(s2Path, "Prompt 2");

    const ck = await openCheckpoints({ tenantId: 1, jobKey: `test-${videoId}`, store: createMemoryCheckpointStore() });
    const recovery = createOfflineRecovery();

    let dbCancelled = false;
    const ctrl = createBwbCancellationController({
      jobId: "vj_tts_cancel_01",
      tenantId: 1,
      cancelToken: "tok_tts_cancel_01",
      pollIntervalMs: 0,
      listenSignals: false,
      readCancelState: async () => (dbCancelled ? "cancelled" : "active"),
    });

    const wavBytes = makeSilentWavBytes();
    const ttsFilenames: string[] = [];
    const fetchCalls: string[] = [];

    try {
      await assert.rejects(
        () =>
          renderOnGithubFarm({
            videoId,
            outMp4: path.join(workDir, `${videoId}.mp4`),
            skipDailyCap: true,
            scenes: [
              { narration: "Scene one narration.", imagePath: heroPath },
              { narration: "Scene two narration.", imagePath: s2Path },
              { narration: "Scene three narration.", imagePath: s2Path },
            ],
            voice: "bob-voice-id",
            voiceProvider: "fish",
            strictVoice: true,
            toolAuthority: TEST_TOOL_AUTHORITY,
            checkpoints: ck,
            recovery,
            cancel: ctrl,
            fail: (msg) => { throw new Error(msg); },
            testHooks: {
              token: "ghp_offline_test_token",
              ffprobeDuration: () => 2.5,
              validImageDims: () => true,
              generateImage: async () => { throw new Error("images already present; must not call generateImage"); },
              executeTool: async (_name, args: any) => {
                ttsFilenames.push(args.filename);
                const sanitized = String(args.filename).replace(/[^a-zA-Z0-9_-]/g, "_");
                const outWav = path.resolve("project-assets", `${sanitized}.wav`);
                fs.writeFileSync(outWav, wavBytes);
                // Cancel after scene 1 narration lands
                dbCancelled = true;
                return JSON.stringify({ success: true, path: outWav });
              },
              fetch: (async (url: any) => {
                fetchCalls.push(String(url));
                throw new Error("must not call GitHub farm after narration cancel");
              }) as any,
            },
          }),
        (err: any) => err instanceof BwbCancelError && err.uncertainInFlight === false,
      );

      assert.equal(ttsFilenames.length, 1, "must stop before scene 2 & 3 paid TTS calls");
      assert.equal(fetchCalls.length, 0, "must never dispatch GitHub farm");
      const savedAudio = path.resolve("project-assets", `${ttsFilenames[0].replace(/[^a-zA-Z0-9_-]/g, "_")}.wav`);
      assert.equal(fs.existsSync(savedAudio), true, "scene 1 audio file must be preserved");
      assert.deepEqual(fs.readFileSync(savedAudio), wavBytes, "scene 1 audio bytes must be exact");
      assert.equal(fs.existsSync(`${savedAudio}.voice`), true, "scene 1 voice fingerprint sidecar must be preserved");
    } finally {
      ctrl.dispose();
    }
  } finally {
    process.chdir(origCwd);
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test("GitHub render farm: cancel right before dispatch blocks farm POST; cancel after dispatch requests remote cancel, retains receipt, and marks uncertain", async () => {
  const workDir = mkTempDir("bwb-farm-dispatch-cancel-");
  const origCwd = process.cwd();
  process.chdir(workDir);
  try {
    fs.mkdirSync("project-assets", { recursive: true });
    fs.mkdirSync("scripts", { recursive: true });
    fs.writeFileSync("scripts/render-chapter-ffmpeg.mjs", "// offline test stub\n");
    const videoId = "weekly-2026-12-06-dispatch-cancel";
    const heroPath = path.join(workDir, "hero.png");
    fs.writeFileSync(heroPath, Buffer.from(TINY_PNG_BASE64, "base64"));

    const wavBytes = makeSilentWavBytes();

    // Case A: Cancel fires right before farm dispatch (after scene 1 audio completes)
    {
      const ck = await openCheckpoints({ tenantId: 1, jobKey: `test-pre-${videoId}`, store: createMemoryCheckpointStore() });
      const recovery = createOfflineRecovery();
      let dbCancelled = false;
      const ctrl = createBwbCancellationController({
        jobId: "vj_pre_dispatch_01",
        tenantId: 1,
        cancelToken: "tok_pre_dispatch_01",
        pollIntervalMs: 0,
        listenSignals: false,
        readCancelState: async () => (dbCancelled ? "cancelled" : "active"),
      });
      const dispatchUrls: string[] = [];

      try {
        await assert.rejects(
          () =>
            renderOnGithubFarm({
              videoId: `${videoId}-pre`,
              outMp4: path.join(workDir, `${videoId}-pre.mp4`),
              skipDailyCap: true,
              scenes: [{ narration: "Only scene.", imagePath: heroPath }],
              voice: "bob-voice-id",
              voiceProvider: "fish",
              strictVoice: true,
              toolAuthority: TEST_TOOL_AUTHORITY,
              checkpoints: ck,
              recovery,
              cancel: ctrl,
              fail: (msg) => { throw new Error(msg); },
              testHooks: {
                token: "ghp_offline_test_token",
                ffprobeDuration: () => 2.5,
                validImageDims: () => true,
                pollIntervalMs: 10,
                locateIntervalMs: 10,
                executeTool: async (_name, args: any) => {
                  const sanitized = String(args.filename).replace(/[^a-zA-Z0-9_-]/g, "_");
                  const outWav = path.resolve("project-assets", `${sanitized}.wav`);
                  fs.writeFileSync(outWav, wavBytes);
                  dbCancelled = true; // Cancel before bundling/dispatch!
                  return JSON.stringify({ success: true, path: outWav });
                },
                fetch: (async (url: any) => {
                  dispatchUrls.push(String(url));
                  throw new Error("must not call GitHub API when cancelled pre-dispatch");
                }) as any,
              },
            }),
          (err: any) => err instanceof BwbCancelError && err.uncertainInFlight === false,
        );
        assert.equal(dispatchUrls.length, 0, "pre-dispatch cancel must send ZERO GitHub API calls");
      } finally {
        ctrl.dispose();
      }
    }

    // Case B: Cancel fires AFTER farm dispatch while polling run 987654 -> calls remote cancel, retains receipt, marks uncertainInFlight=true
    {
      const vidPost = `${videoId}-post`;
      const ck = await openCheckpoints({ tenantId: 1, jobKey: `test-post-${videoId}`, store: createMemoryCheckpointStore() });
      const recovery = createOfflineRecovery();
      let dbCancelled = false;
      const ctrl = createBwbCancellationController({
        jobId: "vj_post_dispatch_01",
        tenantId: 1,
        cancelToken: "tok_post_dispatch_01",
        pollIntervalMs: 0,
        listenSignals: false,
        readCancelState: async () => (dbCancelled ? "cancelled" : "active"),
      });

      const apiCalls: Array<{ method: string; url: string }> = [];
      let releaseCreated = false;
      let dispatchedRunName = "";
      let runPollCount = 0;

      try {
        await assert.rejects(
          () =>
            renderOnGithubFarm({
              videoId: vidPost,
              outMp4: path.join(workDir, `${vidPost}.mp4`),
              skipDailyCap: true,
              scenes: [{ narration: "Only scene post.", imagePath: heroPath }],
              voice: "bob-voice-id",
              voiceProvider: "fish",
              strictVoice: true,
              toolAuthority: TEST_TOOL_AUTHORITY,
              checkpoints: ck,
              recovery,
              cancel: ctrl,
              fail: (msg) => { throw new Error(msg); },
              testHooks: {
                token: "ghp_offline_test_token",
                ffprobeDuration: () => 2.5,
                validImageDims: () => true,
                pollIntervalMs: 10,
                locateIntervalMs: 10,
                executeTool: async (_name, args: any) => {
                  const sanitized = String(args.filename).replace(/[^a-zA-Z0-9_-]/g, "_");
                  const outWav = path.resolve("project-assets", `${sanitized}.wav`);
                  fs.writeFileSync(outWav, wavBytes);
                  return JSON.stringify({ success: true, path: outWav });
                },
                fetch: (async (urlInput: any, init?: any) => {
                  const url = String(urlInput);
                  const method = String(init?.method || "GET").toUpperCase();
                  apiCalls.push({ method, url });

                  const jsonResp = (status: number, body: any) => ({
                    ok: status >= 200 && status < 300,
                    status,
                    text: async () => JSON.stringify(body),
                    json: async () => body,
                    arrayBuffer: async () => Buffer.from(JSON.stringify(body)),
                  });

                  // GitHub release lookup / creation / upload
                  if (url.includes("/releases/tags/")) {
                    return releaseCreated
                      ? jsonResp(200, { id: 101, upload_url: "https://uploads.github.com/repos/test/repo/releases/101/assets{?name,label}", assets: [] })
                      : jsonResp(404, { message: "Not Found" });
                  }
                  if (method === "POST" && url.endsWith("/releases")) {
                    releaseCreated = true;
                    return jsonResp(201, { id: 101, upload_url: "https://uploads.github.com/repos/test/repo/releases/101/assets{?name,label}", assets: [] });
                  }
                  if (url.startsWith("https://uploads.github.com/")) {
                    return jsonResp(201, { id: 202, browser_download_url: "https://example.invalid/bundle.tar.gz" });
                  }
                  // Workflow dispatch
                  if (method === "POST" && url.includes("/dispatches")) {
                    try {
                      const parsed = JSON.parse(String(init?.body || "{}"));
                      dispatchedRunName = parsed?.inputs?.run_name || `bwb-render-${parsed?.inputs?.job_id || ""}`;
                    } catch { /* ignore */ }
                    return jsonResp(204, {});
                  }
                  // List runs to discover runId
                  if (method === "GET" && url.includes("/actions/workflows/") && url.includes("/runs")) {
                    return jsonResp(200, {
                      workflow_runs: [
                        {
                          id: 987654,
                          name: dispatchedRunName,
                          display_title: dispatchedRunName,
                          created_at: new Date().toISOString(),
                          status: "in_progress",
                          html_url: "https://github.com/test/repo/actions/runs/987654",
                        },
                      ],
                    });
                  }
                  // Remote cancel endpoint
                  if (method === "POST" && url.includes("/actions/runs/987654/cancel")) {
                    return jsonResp(202, {});
                  }
                  if (method === "GET" && url.includes("/jobs")) {
                    return jsonResp(200, { jobs: [] });
                  }
                  if (method === "GET" && url.includes("/artifacts")) {
                    return jsonResp(200, { artifacts: [] });
                  }
                  // Poll run status -> trigger cancel on first poll!
                  if (method === "GET" && url.includes("/actions/runs/987654")) {
                    runPollCount += 1;
                    dbCancelled = true;
                    return jsonResp(200, {
                      id: 987654,
                      status: "in_progress",
                      conclusion: null,
                      html_url: "https://github.com/test/repo/actions/runs/987654",
                    });
                  }
                  return jsonResp(200, {});
                }) as any,
              },
            }),
          (err: any) => err instanceof BwbCancelError && err.uncertainInFlight === true,
        );

        assert.ok(runPollCount >= 1, "should have entered run polling");
        assert.ok(
          apiCalls.some((c) => c.method === "POST" && c.url.includes("/actions/runs/987654/cancel")),
          "must issue best-effort remote GitHub Actions run cancel after post-dispatch cancel",
        );

        // Durable farm receipts must be retained (never deleted on cancel!)
        const dispatchReceipt = recovery.jsonData["farm-dispatch.json"];
        const runReceipt = recovery.jsonData["github-run.json"];
        assert.ok(dispatchReceipt, "farm-dispatch.json receipt must be retained in recovery");
        assert.ok(runReceipt, "github-run.json receipt must be retained in recovery");
        assert.equal(runReceipt.runId, 987654, "retained receipt must preserve exact runId");
        assert.equal(runReceipt.jobId, dispatchReceipt.jobId, "run receipt must bind exact dispatched jobId");
      } finally {
        ctrl.dispose();
      }
    }
  } finally {
    process.chdir(origCwd);
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test("classifyTransientFailure NEVER retries cancellation exit codes or unreadable cancel state", () => {
  assert.equal(classifyTransientFailure({ status: BWB_CANCEL_EXIT_CODE, stderr: "ETIMEDOUT" }), null);
  assert.equal(classifyTransientFailure({ status: BWB_CANCEL_UNCERTAIN_EXIT_CODE, stderr: "EIO" }), null);
  assert.equal(classifyTransientFailure({ status: 1, stderr: "BWB_CANCELLED during EIO" }), null);
  assert.equal(classifyTransientFailure({ status: 1, stderr: "BWB_CANCEL_STATE_UNREADABLE: ECONNRESET" }), null);
});

test("force-cancel returns 202 pendingStop without marking failed when a live worker is running, and marks failed only when no live worker exists", async () => {
  const filePath = path.resolve("server/routes/video-jobs.ts");
  const source = fs.readFileSync(filePath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });

  let liveWorkerRunning = true;
  let signaledJobId: string | null = null;
  let rowStatus = "rendering";
  let rowCancelRequested = false;

  const mockDb = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [{
            id: "vj_live_test_01",
            tenantId: 1,
            status: rowStatus,
            cancelRequested: rowCancelRequested,
            outputUrl: null,
            outputFilename: null,
          }],
        }),
      }),
    }),
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            if (typeof values.status === "string") rowStatus = values.status;
            if (typeof values.cancelRequested === "boolean") rowCancelRequested = values.cancelRequested;
            return [{ id: "vj_live_test_01", status: rowStatus, cancelRequested: rowCancelRequested }];
          },
        }),
      }),
    }),
  };

  const mocks: Record<string, unknown> = {
    "../db": { db: mockDb },
    "@shared/schema": { videoJobs: { id: "id", jobId: "job_id", tenantId: "tenant_id", status: "status", createdAt: "created_at" } },
    "../video-job-runner": {
      requestCancel: async (id: string) => {
        signaledJobId = id;
        rowCancelRequested = true;
        return true;
      },
      getActiveJobCount: () => 0,
      hasLiveManagedVideoJob: () => liveWorkerRunning,
      signalManagedVideoJobCancel: (id: string) => {
        signaledJobId = id;
        return { signalled: true, reason: "test-signaled" };
      },
    },
    "../upload-signing": { createSignedAssetPath: () => "/signed" },
    "../lib/silent-catch": { silentCatch: () => () => undefined },
  };

  const localRequire = createRequire(import.meta.url);
  const mod: { exports: Record<string, any> } = { exports: {} };
  const fn = vm.runInNewContext(
    `(function(exports, require, module, __filename, __dirname) { ${outputText}\n })`,
    { console, process, Buffer, setTimeout, clearTimeout, URL },
  );
  fn(mod.exports, (id: string) => (id in mocks ? mocks[id] : localRequire(id)), mod, filePath, path.dirname(filePath));

  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.tenantId = 1;
    req.session = { userId: 1, tenantId: 1, role: "admin" };
    next();
  });
  mod.exports.registerVideoJobRoutes(app, {
    authMiddleware: (_req: any, _res: any, next: any) => next(),
    getTenantFromRequest: () => 1,
  });

  const server = await new Promise<import("node:http").Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const { port } = server.address() as import("node:net").AddressInfo;

    // 1. Live worker running -> 202 pendingStop:true, status stays "rendering" (NOT masked as "failed"!)
    const resLive = await fetch(`http://127.0.0.1:${port}/api/video-jobs/vj_live_test_01/force-cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    const bodyLive = await resLive.json() as any;
    assert.equal(resLive.status, 202);
    assert.equal(bodyLive.pendingStop, true);
    assert.equal(signaledJobId, "vj_live_test_01");
    assert.equal(rowStatus, "rendering", "force-cancel must NOT mask live work as failed while worker is alive");
    assert.equal(rowCancelRequested, true);

    // 2. No live worker -> 200 ok:true, marks dead/orphaned job failed
    liveWorkerRunning = false;
    const resDead = await fetch(`http://127.0.0.1:${port}/api/video-jobs/vj_live_test_01/force-cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    const bodyDead = await resDead.json() as any;
    assert.equal(resDead.status, 200);
    assert.equal(bodyDead.ok, true);
    assert.equal(rowStatus, "failed");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("bwb-job-progress guards every active progress/completion write against cancel_requested and preserves truthful uncertain status", () => {
  const src = fs.readFileSync(path.resolve("server/lib/bwb-job-progress.ts"), "utf8");
  assert.match(src, /notCancelled\?:\s*boolean/);
  assert.match(src, /eq\(videoJobs\.cancelRequested,\s*false\)/);
  assert.match(src, /export async function cancelBwbJob/);
  assert.match(src, /Cancelled — in-flight work uncertain/);
  assert.match(src, /export async function readBwbCancelState/);
  // Verify fail-closed "unknown" return on DB error
  assert.match(src, /return "unknown"/);
});
