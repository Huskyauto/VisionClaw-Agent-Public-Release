import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { withTenantContext } from "../../server/lib/tenant-context";
import { withProtectedWorkflowQuota } from "../../server/lib/protected-workflow-quota";
import * as bwbCancel from "../../server/lib/bwb-cancel";

const builder = fs.readFileSync("scripts/build-bwb-weekly.ts", "utf8");
const mainStart = builder.indexOf("async function main()");
const mainEnd = builder.indexOf("\n}", mainStart);
const mainBody = builder.slice(mainStart, mainEnd);

test("weekly builder verifies worker runtime before normal readiness and live work", () => {
  const runtimeFlag = mainBody.indexOf('process.argv.includes("--verify-runtime")');
  const runtimeSmoke = mainBody.indexOf('import("./lib/bwb-runtime-smoke")');
  const heartbeat = mainBody.indexOf("setInterval(");
  assert.ok(runtimeFlag >= 0 && runtimeSmoke > runtimeFlag, "runtime probe flag must call the fixed smoke module");
  assert.ok(heartbeat > runtimeSmoke, "runtime probe must branch before heartbeat/live builder work");
  assert.match(mainBody.slice(runtimeFlag, heartbeat), /verifyBwbWorkerRuntime\(\);[\s\S]*return;/);
});

test("weekly readiness preflight uses effective inputs and precedes any paid transcript or planning stage", () => {
  const readiness = mainBody.indexOf("runWeeklyReadiness(cfg)");
  const config = mainBody.indexOf("const cfg = await loadConfig()");
  const checkpointOpen = mainBody.indexOf("await openCheckpoints(");
  const transcription = mainBody.indexOf('stage: "transcription"');
  const planning = mainBody.indexOf('stage: "planning"');
  assert.ok(readiness > config, "readiness must reflect the resolved weekly config");
  assert.ok(readiness < checkpointOpen, "a blocked run must not open or mutate its checkpoint");
  assert.ok(readiness < transcription, "readiness must precede paid transcription");
  assert.ok(readiness < planning, "readiness must precede paid planning");
  assert.match(builder, /currentWeight:\s*cfg\.currentWeight/);
  assert.match(builder, /source:\s*cfg\.source/);
  assert.match(builder, /haveUrls:\s*cfg\.urls\.length\s*>\s*0/);
  assert.match(builder, /function effectiveGithubToken\(\)[\s\S]*GITHUB_PERSONAL_ACCESS_TOKEN_2[\s\S]*GITHUB_TOKEN/);
  assert.match(builder, /haveGithubPat:\s*!!githubToken/);
});

const FIXTURE_TRANSCRIPT = {
  url: "https://youtube.com/shorts/fixture",
  videoId: "fixture",
  title: "fixture clip",
  durationSeconds: 15,
  transcript: "Synthetic transcript only.",
};
const FIXTURE_SCRIPT = {
  videoId: "weekly-fixture",
  playlist: "The Build",
  title: "Synthetic recap",
  youtubeDescription: "Synthetic fixture",
  youtubeTags: ["fixture"],
  scenes: [{ narration: "A synthetic scene for offline readiness testing." }],
};

async function runBuilderFixture(options: {
  preflightOk: boolean;
  env?: Record<string, string>;
  checkpointMode?: "stop-after-open" | "empty" | "cached-transcription";
}) {
  const events: string[] = [];
  const logs: string[] = [];
  let readinessInput: any;
  let farmRequest: { token: string; repo: string } | undefined;
  let done: Promise<void> = Promise.resolve();
  const nodeRequire = createRequire(import.meta.url);
  const module = { exports: {} as Record<string, any> };
  // Keep the production entry intact except for making its two readiness-only
  // dynamic imports synchronous at the VM boundary so require mocks can isolate
  // the real gate logic without VM module loading or network access.
  const fixtureSource = builder
    .replace('await import("./lib/bwb-recap-preflight")', 'await Promise.resolve(require("./lib/bwb-recap-preflight"))')
    .replace('await import("./lib/bwb-farm-readiness")', 'await Promise.resolve(require("./lib/bwb-farm-readiness"))');
  const { code } = transformSync(fixtureSource, { loader: "ts", format: "cjs", logLevel: "silent" });
  const report = options.preflightOk
    ? { ok: true, checks: [], blocking: [], warnings: [], summary: "fixture ready" }
    : {
        ok: false, checks: [], warnings: [],
        blocking: [{ label: "ffprobe", fix: "Install ffprobe in this environment." }],
        summary: "PREFLIGHT BLOCKED — ffprobe",
      };

  const checkpoints = {
    reused(stage: string) {
      return options.checkpointMode === "cached-transcription" && stage === "transcription";
    },
    artifact(stage: string) {
      if (options.checkpointMode === "cached-transcription" && stage === "transcription") {
        return { transcripts: [FIXTURE_TRANSCRIPT] };
      }
      return undefined;
    },
    async stage(params: { stage: string }, _work: () => Promise<any>) {
      events.push(`stage:${params.stage}`);
      if (options.checkpointMode === "stop-after-open") throw new Error("offline fixture stopped after checkpoint open");
      if (params.stage === "transcription") return { result: { transcripts: [FIXTURE_TRANSCRIPT] }, reused: options.checkpointMode === "cached-transcription" };
      if (params.stage === "planning") return { result: FIXTURE_SCRIPT, reused: options.checkpointMode === "cached-transcription" };
      throw new Error(`Unexpected fixture checkpoint stage: ${params.stage}`);
    },
  };

  const context: any = {
    module,
    exports: module.exports,
    process: {
      env: {
        BWB_RUN_AS_MAIN: "1",
        BWB_WEEK_START: "2026-11-22",
        BWB_WEEK_END: "2026-11-28",
        BWB_CURRENT_WEIGHT: "265",
        BWB_TOTAL_LOST: "239",
        BWB_START_WEIGHT: "504",
        BWB_RENDER_BACKEND: "local",
        BWB_SKIP_FS_CANARY: "1",
        BWB_JOB_KEY: "bwb-weekly-synthetic-fixture",
        URLS: FIXTURE_TRANSCRIPT.url,
        WEEK_LABEL: "Synthetic fixture week",
        HERO_IMAGE: "/fixture/hero.png",
        ...(options.env || {}),
      },
      argv: ["node", "/fixture/build-bwb-weekly.cjs"],
      cwd: () => "/synthetic-workspace",
      on() {}, off() {}, removeListener() {},
      exit(code: number) {
        events.push(`exit:${code}`);
        throw new Error(`synthetic process exit ${code}`);
      },
    },
    setInterval: () => ({ unref() {} }),
    clearInterval() {},
    console: {
      log(...args: unknown[]) { logs.push(args.join(" ")); },
      warn(...args: unknown[]) { logs.push(args.join(" ")); },
      error(...args: unknown[]) { logs.push(args.join(" ")); },
    },
    require(id: string) {
      if (id === "node:child_process") {
        return { spawnSync() { events.push("spawn"); return { status: 0, stdout: "", stderr: "" }; } };
      }
      if (id === "node:fs" || id === "node:path" || id === "node:crypto" || id === "node:url") return nodeRequire(id);
      if (id.endsWith("/tenant-context")) {
        return {
          withTenantContext(scope: { tenantId: number; source: "background-job" }, run: () => Promise<void>) {
            const promise = withTenantContext(scope, () => Promise.resolve().then(run));
            return {
              catch(handler: (error: unknown) => unknown) {
                const handled = promise.catch(handler);
                done = handled.then(() => undefined, () => undefined);
                return handled;
              },
            };
          },
        };
      }
      if (id.endsWith("/protected-workflow-quota")) return { withProtectedWorkflowQuota };
      if (id.endsWith("/tenant-constants")) return { ADMIN_TENANT_ID: 1 };
      if (id.endsWith("/fish-voice-ids")) return { FISH_VOICE_BOB_DIRECT: "675fecd0a2d34f1d9c8e7b6a5f4e3d2c" };
      if (id.endsWith("/runtime-env")) return { isProductionRuntime: () => false };
      if (id.endsWith("/bwb-recap-preflight")) {
        return {
          preflightWeeklyRecap(input: unknown) {
            events.push("preflight");
            readinessInput = input;
            return report;
          },
        };
      }
      if (id.endsWith("/spawn-env-guard")) return { sanitizeSpawnEnv: (env: unknown) => env };
      if (id.endsWith("/bwb-farm-readiness")) {
        return {
          async checkBwbFarmReadiness(token: string, repo: string) {
            events.push("farm-readiness");
            farmRequest = { token, repo };
          },
        };
      }
      if (id.endsWith("/pipeline-checkpoint")) {
        return {
          async openCheckpoints() {
            events.push("checkpoint-open");
            if (options.checkpointMode === "stop-after-open") throw new Error("offline fixture stopped after checkpoint open");
            return checkpoints;
          },
          async purgeCheckpoints() { events.push("checkpoint-purge"); throw new Error("unexpected purge in fixture"); },
        };
      }
      if (id.endsWith("/eio-read")) {
        return {
          existsSyncEIO: () => true,
          readFileSyncEIO: () => "",
          writeFileSyncEIO() {},
          probeFsHealth: () => ({ ok: true, detail: "synthetic" }),
        };
      }
      if (id.endsWith("/bwb-job-progress")) {
        return { async setBwbPhase() {}, async updateBwbChapters() {}, async bumpBwbHeartbeat() {}, async readBwbCancelState() { return "active"; } };
      }
      if (id.endsWith("/bwb-cancel")) return bwbCancel;
      if (id.endsWith("/drive-discover")) {
        return {
          autoPinWindowYmd: () => ({ start: "2026-11-22", end: "2026-11-28", windowDesc: "synthetic" }),
          async discoverWeeklyDriveClips() { events.push("discover"); return []; },
        };
      }
      if (id.endsWith("/bwb-weekly-coverage")) {
        return {
          assertCompleteDriveTranscripts() {},
          weeklySourceKey: () => "fixture-source",
          weeklyVideoId: (id: string) => id,
        };
      }
      if (id.endsWith("/bwb-drive-recovery")) {
        return { createBwbRecovery: () => ({ async json() { return { folderId: "fixture" }; }, async file() {} }) };
      }
      if (id.endsWith("/bwb-photo-fetch")) return { parseExtraPhotosEnv: () => [], async fetchBwbPhotos() { return []; } };
      if (id.endsWith("/bwb-narration-timing")) {
        return { summarizeScenesTiming: () => ({ totalWords: 8, totalEstSec: 3, wps: 2.5, perScene: [] }) };
      }
      if (id.endsWith("/bwb-script-runner")) return { bwbScriptCommand: () => ({ cmd: "node", args: [] }) };
      if (id.endsWith("/llm-task")) {
        return { async runLlmTask() { events.push("paid-planning"); throw new Error("unexpected uncached planning"); } };
      }
      if (id.endsWith("/youtube-transcript")) {
        return { async extractWeeklyTranscripts() { events.push("paid-transcription"); throw new Error("unexpected uncached transcription"); } };
      }
      if (id.endsWith("/drive-discover")) {
        return { async extractWeeklyDriveTranscripts() { events.push("paid-transcription"); throw new Error("unexpected transcription"); } };
      }
      if (id.endsWith("/bwb-audio-fingerprint")) return { audioMatchesInputs: () => false };
      return {};
    },
  };

  runInNewContext(code, context);
  await done;
  return { events, logs, readinessInput, farmRequest };
}

test("a blocked standalone preflight stops the real builder before checkpoint, transcription, or planning", async () => {
  const result = await runBuilderFixture({ preflightOk: false });
  assert.ok(result.events.includes("preflight"), result.logs.join("\n"));
  assert.ok(!result.events.includes("checkpoint-open"), result.events.join(","));
  assert.ok(!result.events.includes("paid-transcription"), result.events.join(","));
  assert.ok(!result.events.includes("paid-planning"), result.events.join(","));
  assert.ok(result.logs.some((line) => line.includes("ffprobe")));
  assert.equal(result.readinessInput.currentWeight, 265, "readiness receives synthetic effective weekly facts");
});

test("GitHub readiness success is mocked and receives the selected synthetic token and repository", async () => {
  const result = await runBuilderFixture({
    preflightOk: true,
    env: {
      BWB_RENDER_BACKEND: "github",
      GITHUB_PERSONAL_ACCESS_TOKEN_2: "synthetic-github-token",
      GH_RENDER_REPO: "fixture-owner/fixture-repo",
      FISH_AUDIO_API_KEY: "synthetic-fish-key",
    },
    checkpointMode: "stop-after-open",
  });
  assert.deepEqual(result.events.slice(0, 3), ["preflight", "farm-readiness", "checkpoint-open"]);
  assert.deepEqual(result.farmRequest, {
    token: "synthetic-github-token",
    repo: "fixture-owner/fixture-repo",
  });
  assert.ok(!result.events.includes("spawn"), "readiness mock must not perform live dispatch");
});

test("missing ElevenLabs key blocks uncached transcription but reusable transcription stages remain resumable", async () => {
  const blocked = await runBuilderFixture({
    preflightOk: true,
    env: { FISH_AUDIO_API_KEY: "synthetic-fish-key" },
    checkpointMode: "empty",
  });
  assert.ok(blocked.logs.some((line) => line.includes("ELEVENLABS_API_KEY") && line.includes("secrets")));
  assert.ok(!blocked.events.includes("stage:transcription"));
  assert.ok(!blocked.events.includes("paid-transcription"));

  const resumed = await runBuilderFixture({
    preflightOk: true,
    env: { DRY_RUN: "1" },
    checkpointMode: "cached-transcription",
  });
  assert.ok(resumed.events.includes("stage:transcription"));
  assert.ok(!resumed.logs.some((line) => line.includes("ELEVENLABS_API_KEY")));
  assert.ok(!resumed.events.includes("paid-transcription"));
});

test("missing Fish key blocks before paid stages and before BWB_PURGE can remove checkpoints", async () => {
  const result = await runBuilderFixture({
    preflightOk: true,
    env: {
      BWB_PURGE: "1",
      ELEVENLABS_API_KEY: "synthetic-elevenlabs-key",
    },
    checkpointMode: "empty",
  });
  assert.ok(!result.events.includes("checkpoint-open"));
  assert.ok(!result.events.includes("checkpoint-purge"));
  assert.ok(!result.events.includes("stage:transcription"));
  assert.ok(!result.events.includes("stage:planning"));
  assert.ok(!result.events.includes("paid-transcription"));
  assert.ok(!result.events.includes("paid-planning"));
  assert.ok(result.logs.some((line) => line.includes("FISH_AUDIO_API_KEY") && line.includes("secrets")));
});
