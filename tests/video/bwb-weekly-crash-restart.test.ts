import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { build } from "esbuild";

test("a filesystem replacement resumes the real weekly orchestration without repurchasing any completed asset", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bwb-crash-restart-"));
  const remote = path.join(dir, "remote");
  const before = path.join(dir, "before");
  const after = path.join(dir, "after");
  for (const p of [remote, before, after]) fs.mkdirSync(p);
  const child = path.join(dir, "fixture.cjs");
  const source = process.cwd();
  try {
    await build({ entryPoints: ["tests/helpers/bwb-restart-child.ts"], outfile: child, bundle: true,
      platform: "node", format: "cjs", packages: "external", logLevel: "silent" });
    const env = {
      PATH: process.env.PATH, HOME: dir, NODE_PATH: path.join(source, "node_modules"),
      NODE_OPTIONS: `--require=${path.join(source, "scripts/lib/bwb-offline-network-guard.cjs")}`,
      FIXTURE_SOURCE: source, FIXTURE_REMOTE: remote, FIXTURE_CHILD: child,
      BWB_WEEKLY_FORCE: "1", BWB_WEEK_START: "2026-11-22", BWB_WEEK_END: "2026-11-28",
      BWB_CURRENT_WEIGHT: "279", BWB_TOTAL_LOST: "225", BWB_START_WEIGHT: "504",
      BWB_BUILD_MAX_ATTEMPTS: "1", BWB_RENDER_BACKEND: "github", BWB_NO_LOCAL_FALLBACK: "1",
      BWB_OWNER_EMAIL: "owner@example.invalid", OWNER_EMAIL: "owner@example.invalid",
      BWB_RUN_AS_MAIN: "1", GH_RENDER_REPO: "fixture/private", HERO_IMAGE: "attached_assets/hero.png",
      FISH_AUDIO_API_KEY: "synthetic", ELEVENLABS_API_KEY: "synthetic", GITHUB_TOKEN: "synthetic",
      REPLIT_DEPLOYMENT: "1",
    };
    function run(cwd: string, role: string, mode = "resume") {
      return spawnSync(process.execPath, [child, role], { cwd, env: { ...env, FIXTURE_MODE: mode },
        timeout: 45_000, maxBuffer: 2 * 1024 * 1024, encoding: "utf8" });
    }
    const read = (file: string) => JSON.parse(fs.readFileSync(path.join(remote, file), "utf8"));
    fs.mkdirSync(path.join(before, "attached_assets"));
    fs.writeFileSync(path.join(before, env.HERO_IMAGE), "synthetic hero");
    fs.mkdirSync(path.join(before, "scripts"));
    fs.copyFileSync("scripts/render-chapter-ffmpeg.mjs", path.join(before, "scripts/render-chapter-ffmpeg.mjs"));
    const crashed = run(before, "scripts/bwb-weekly-orchestrator.ts", "crash");
    assert.equal(crashed.status, 3, crashed.stdout + crashed.stderr);
    const spent = read("counts.json");
    assert.deepEqual({ transcription: spent.transcription, planning: spent.planning, images: spent.images,
      audio: spent.audio, farm: spent.farm, crash: spent.crash },
    { transcription: 4, planning: 1, images: 4, audio: 5, farm: 1, crash: 1 }, crashed.stdout + crashed.stderr);
    assert.equal(spent.delivery, undefined);
    const retained = Object.values(read("drive.json")) as any[];
    assert.ok(retained.some(r => r.name.endsWith("-chapter-1.zip")), "completed chapters must be backed up before the crash");
    assert.ok(retained.some(r => r.name.endsWith("-chapter-2.zip")));
    const paidKinds = ["transcription", "planning", "images", "audio", "farm"];
    // Each failure starts with a fresh, complete restore. Never repair these
    // cases by erasing checkpoint evidence or authorizing a second dispatch.
    for (const mode of ["missing-receipt", "ambiguous-receipt", "wrong-run", "image-fingerprint", "voice-fingerprint"]) {
      const pausedRoot = path.join(dir, mode);
      fs.mkdirSync(pausedRoot);
      const restore = run(pausedRoot, "restore");
      assert.equal(restore.status, 0, restore.stdout + restore.stderr);
      const restoredBase = path.join(pausedRoot, "generated-artifacts/bwb-restored");
      const videoId = fs.readdirSync(restoredBase).find(name => name.startsWith("weekly-"))!;
      assert.ok(videoId);
      const runReceipt = path.join(restoredBase, videoId, "github-run.json");
      const receipt = JSON.parse(fs.readFileSync(runReceipt, "utf8"));
      if (mode === "missing-receipt") fs.unlinkSync(runReceipt);
      if (mode === "ambiguous-receipt") fs.writeFileSync(runReceipt, JSON.stringify([receipt, { ...receipt, runId: 901 }]));
      if (mode === "wrong-run") fs.writeFileSync(runReceipt, JSON.stringify({ ...receipt, jobId: "another-job" }));
      if (mode === "image-fingerprint") fs.writeFileSync(path.join(pausedRoot, `data/youtube/scenes/${videoId}/scene-2.png.prompt`), "stale-prompt");
      if (mode === "voice-fingerprint") fs.writeFileSync(path.join(pausedRoot, `project-assets/${videoId}_scene_2.mp3.voice`), "wrong-voice");
      const paused = run(pausedRoot, "scripts/bwb-weekly-orchestrator.ts");
      assert.equal(paused.status, 3, paused.stdout + paused.stderr);
      assert.match(paused.stdout + paused.stderr, /BWB recovery paused:/);
      const counts = read("counts.json");
      for (const name of paidKinds) assert.equal(counts[name], spent[name], `${mode} repurchased ${name}`);
      assert.equal(counts.delivery, undefined);
      assert.equal(counts.approval, undefined);
      assert.equal(counts.publication, undefined);
    }
    // Entirely new application root: keep the old root untouched as evidence.
    assert.deepEqual(fs.readdirSync(after), []);
    const restored = run(after, "restore");
    assert.equal(restored.status, 0, restored.stdout + restored.stderr);
    const restoredBase = path.join(after, "generated-artifacts/bwb-restored");
    const videoId = fs.readdirSync(restoredBase).find(name => name.startsWith("weekly-"))!;
    const original = JSON.parse(fs.readFileSync(path.join(after, `data/youtube/scripts/${videoId}.json`), "utf8"));
    const allTranscripts = JSON.parse(fs.readFileSync(path.join(restoredBase, videoId, "all-transcripts.json"), "utf8"));
    assert.equal(allTranscripts.transcripts.length, 4, "merge must retain transcripts absent from the latest farm-process inventory");
    assert.equal(original.scenes.length, 5);
    assert.equal(fs.existsSync(path.join(after, `project-assets/${videoId}_scene_5.mp3.voice`)), true);
    assert.equal(fs.existsSync(path.join(after, `data/youtube/scenes/${videoId}/scene-5.png.prompt`)), true);
    fs.mkdirSync(path.join(after, "scripts"));
    fs.copyFileSync("scripts/render-chapter-ffmpeg.mjs", path.join(after, "scripts/render-chapter-ffmpeg.mjs"));
    const resumed = run(after, "scripts/bwb-weekly-orchestrator.ts");
    assert.equal(resumed.status, 0, resumed.stdout + resumed.stderr);
    const counts = read("counts.json");
    assert.match(resumed.stdout, /REUSE transcription/);
    assert.match(resumed.stdout, /REUSE planning/);
    assert.match(resumed.stdout, /fingerprint match, no TTS spend/);
    for (const name of paidKinds) {
      assert.equal(counts[name], spent[name], `Completed ${name} must never be repurchased`);
    }
    assert.equal(counts.delivery, 1);
    assert.equal(counts.deliveryVerification, 1);
    assert.equal(counts.approval, 1);
    assert.equal(counts.approvalEmail, 1);
    assert.equal(counts.publication, undefined);
    assert.equal(read("delivery.json").sendEmail, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
