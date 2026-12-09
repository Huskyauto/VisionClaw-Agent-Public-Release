/**
 * Built With Bob — reusable end-to-end video builder.
 *
 * Usage:
 *   SCRIPT=data/youtube/scripts/video-NN.json npx tsx scripts/build-bwb-video.ts
 *
 * Pipeline:
 *   1. Validate script JSON against brand rules (no spoken URLs, valid playlist, etc.)
 *   2. Pre-bake scene images via internal generate_image (gpt-image-2 routing)
 *   3. Render MP4 via produceVideoParallel (1080p/30fps/Bob's Fish voice, faststart, hard cuts)
 *   4. Generate thumbnail (if thumbnailPrompt provided)
 *   5. Register final MP4 + thumbnail in project_files (project 16)
 *   6. Deliver via deliverDigitalProduct (signed self-hosted link + Drive backup)
 *   7. Print everything Felix needs to upload to YouTube
 *
 * This script honors every HARD RULE in replit.md and the
 * built-with-bob-video-production skill. Do NOT roll your own pipeline.
 */
import fs from "node:fs";
import { isBwbScriptEntrypoint } from "./lib/bwb-script-runner";
import { readFileSyncEIO, copyFileSyncEIO, statSyncEIO, existsSyncEIO, writeFileSyncEIO } from "./lib/eio-read";
import path from "node:path";
import { generateImage } from "../server/replit_integrations/image/client";
import { produceVideoParallel, type ChapterSpec } from "../server/mpeg-engine";
import { deliverDigitalProduct } from "../server/delivery-pipeline";
import { pool } from "../server/db";
import { validateBwbScript, assertRenderableFormat, assertBobVoice, resolveBwbVoice } from "./lib/bwb-validate";
import { reviewBwbPackaging } from "./lib/bwb-packaging";
import { openCheckpoints } from "../server/agentic/pipeline-checkpoint";
import { createBwbRecovery } from "./lib/bwb-drive-recovery";
import { imageMatchesPrompt, writeScenePromptSidecar, pruneStaleSceneImages } from "./lib/bwb-scene-fingerprint";
import {
  BWB_CANCEL_EXIT_CODE,
  BWB_CANCEL_UNCERTAIN_EXIT_CODE,
  BwbCancelError,
  createBwbCancellationController,
  isBwbCancelError,
  isBwbCancelStateUnreadableError,
} from "../server/lib/bwb-cancel";

// generateImage always returns "data:<mime>;base64,<b64>" — never a file path.
// Decode and write to disk so we can pass imagePath into produceVideoParallel.
function writeDataUriToFile(dataUri: string, dest: string): void {
  const m = dataUri.match(/^data:([^;]+);base64,(.+)$/);
  if (!m) throw new Error(`generateImage returned non-data-URI string (first 80 chars): ${dataUri.slice(0, 80)}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  writeFileSyncEIO(dest, Buffer.from(m[2], "base64"));
}

const PROJECT_ID = 16;
// Every BWB render is narrated in Bob's own Fish Audio voice clone. BWB_VOICE
// defaults to (and is asserted against) Bob's id via the shared validator, so an
// ad-hoc render can never silently fall back to the generic "onyx" narrator.
// resolveFishReferenceId passes the 32-hex id straight through to Fish Audio.
const VOICE = resolveBwbVoice(process.env.BWB_VOICE);

interface SceneSpec {
  narration: string;
  imagePrompt?: string;
  imagePath?: string;
}
interface VideoScript {
  videoId: string;
  playlist: string;
  title: string;
  youtubeDescription: string;
  youtubeTags: string[];
  thumbnailPrompt?: string;
  packagingReview?: unknown;
  scenes: SceneSpec[];
}

function fail(msg: string): never {
  console.error(`\n[build-bwb-video] FAIL: ${msg}\n`);
  process.exit(1);
}

async function bakeImage(prompt: string, dest: string, signal?: AbortSignal): Promise<void> {
  const result = await generateImage(prompt, {
    purpose: "customer_video_scene",
    isCustomerFacing: true,
    callerLabel: "build-bwb-video",
    signal,
  });
  // generateImage returns a base64 data URI from every provider in the cascade
  // (gpt-image-2, Gemini, DALL-E 3) — decode to PNG on disk.
  writeDataUriToFile(result, dest);
}

async function main() {
  const cancel = createBwbCancellationController();
  try {
  await cancel.check("local_startup", { forceDb: true });
  const scriptPath = process.env.SCRIPT;
  if (!scriptPath) fail("SCRIPT env var required (path to script JSON)");
  if (!existsSyncEIO(scriptPath!)) fail(`script not found: ${scriptPath}`);

  const script: VideoScript = JSON.parse(readFileSyncEIO(scriptPath!, "utf8"));
  console.log(`[build-bwb-video] Loaded ${scriptPath} — ${script.videoId} / ${script.playlist}`);
  validateBwbScript(script, fail);
  const packaging = reviewBwbPackaging(script);
  console.log(`[build-bwb-video] ${packaging.summary}`);
  assertRenderableFormat(script, fail);
  assertBobVoice(VOICE, fail);
  const recovery = createBwbRecovery(script.videoId);
  await recovery.json("original-script.json", script);
  console.log(`[build-bwb-video] Validation OK — ${script.scenes.length} scenes, voice=${VOICE}`);
  const sceneDir = `data/youtube/scenes/${script.videoId}`;
  fs.mkdirSync(sceneDir, { recursive: true });

  // Resume & reconstitution (Task #53): open the checkpoint manifest for this
  // render job. Every scene image is a repairable UNIT, render + deliver are
  // stages — so a job that died after baking 15 of 18 scenes resumes by reusing
  // those 15 and re-baking ONLY the 3 that never landed, then renders + delivers
  // ONCE (no duplicate email). Shares the weekly orchestrator's BWB_JOB_KEY when
  // spawned from it, so the whole pipeline is one resumable manifest end to end.
  const TENANT_ID = Number(process.env.ADMIN_TENANT_ID) || 1;
  const jobKey = process.env.BWB_JOB_KEY || `bwb-${script.videoId}`;
  const ck = await openCheckpoints({
    tenantId: TENANT_ID,
    jobKey,
    log: (m) => console.log(`[build-bwb-video] checkpoint ${m}`),
  });

  // 1. Pre-bake scene images — one durable, verified, per-scene checkpoint.
  console.log(`[build-bwb-video] Pre-baking ${script.scenes.length} scene images via gpt-image-2 cascade...`);
  // Same-day re-runs share this (date-only) sceneDir; sweep stale/orphan
  // positional scene-N.png up front (hygiene only — reuse stays fingerprint-gated).
  pruneStaleSceneImages(sceneDir, script.scenes);
  for (let i = 0; i < script.scenes.length; i++) {
    await cancel.check(`local_image_scene_${i + 1}`);
    const s = script.scenes[i];
    if (s.imagePath) {
      // Pre-supplied (scene 1 hero photo, or a real photo Bob dropped in Drive).
      // It must use THAT file — if it isn't on disk, FAIL LOUD rather than fall
      // through and silently bake a generic image in its place (2026-06-14).
      if (!existsSyncEIO(s.imagePath)) {
        fail(`scene ${i + 1}: imagePath "${s.imagePath}" is declared but missing on disk — fetch/place the file before rendering (e.g. PHOTO_NAME=<name> npx tsx scripts/fetch-bwb-photo.ts). Refusing to silently substitute a generated image.`);
      }
      console.log(`  scene ${i + 1}: using existing imagePath ${s.imagePath}`);
      await recovery.file(s.imagePath);
      continue;
    }
    const dest = `${sceneDir}/scene-${i + 1}.png`;
    // Content-aware bust: the videoId is often date-only (weekly = `weekly-DATE`),
    // so a same-day re-run shares this sceneDir. Best-effort delete a stale image
    // up front (keeps disk clean), but correctness does NOT depend on it — the
    // checkpoint verify below independently re-bakes any image whose fingerprint
    // doesn't match THIS scene's prompt, so an unlink failure can't leak a prior
    // run's image into the render. A genuine resume keeps the same prompts, so its
    // images match and are reused with no extra image-gen spend.
    // best-effort stale-image delete — a transient EIO making existsSync read
    // false just skips the unlink; the checkpoint verify below independently
    // re-bakes any mismatched image. eio-safe: best-effort delete (verify re-bakes).
    if (s.imagePrompt && fs.existsSync(dest) && !imageMatchesPrompt(dest, s.imagePrompt)) {
      try { fs.unlinkSync(dest); } catch { /* verify still re-bakes below */ }
    }
    const { result, reused } = await ck.stage<{ imagePath: string }>(
      {
        stage: "image_bake",
        unitKey: `scene-${i + 1}`,
        artifactPathOf: (r) => r.imagePath,
        // Ghost-safe + content-safe: reuse a baked scene only if its PNG is still
        // on disk AND its prompt fingerprint matches (or the scene has no prompt,
        // e.g. a pre-supplied image). Mismatch => re-run the bake closure.
        verify: (_r, p) => !!p && existsSyncEIO(p) && (!s.imagePrompt || imageMatchesPrompt(p, s.imagePrompt)),
      },
      async () => {
        await cancel.check(`local_image_scene_${i + 1}`);
        process.stdout.write(`  scene ${i + 1}: baking... `);
        await bakeImage(s.imagePrompt!, dest, cancel.signal);
        if (cancel.isCancelled()) {
          cancel.markUncertain(`local image bake interrupted on scene ${i + 1}`);
          throw new BwbCancelError(`local_image_scene_${i + 1}`, cancel.getReason() || "Cancelled during image bake", true);
        }
        writeScenePromptSidecar(dest, s.imagePrompt!);
        // Diagnostic-only size log — a rare overlayFS statSync EIO must NOT crash
        // a bake that already succeeded and wrote its sidecar.
        let kb = "?";
        try { kb = (fs.statSync(dest).size / 1024).toFixed(0); } catch { /* eio-safe: cosmetic size log */ }
        console.log(`OK (${kb} KB)`);
        return { imagePath: dest };
      },
    );
    s.imagePath = result.imagePath;
    await recovery.file(result.imagePath);
    if (s.imagePrompt) await recovery.file(`${result.imagePath}.prompt`);
    if (reused) console.log(`  scene ${i + 1}: reused ${result.imagePath} (checkpoint)`);
  }
  // Stage-level marker so firstIncompleteStage()/run reporting sees image_bake
  // as complete once every unit landed (idempotent; reused on the next pass).
  await ck.stage<{ scenes: number }>({ stage: "image_bake" }, async () => ({ scenes: script.scenes.length }));

  // 2. Optional thumbnail — a checkpointed, verified unit.
  let thumbnailPath: string | null = null;
  if (script.thumbnailPrompt) {
    await cancel.check("local_thumbnail", { forceDb: true });
    thumbnailPath = `data/youtube/${script.videoId}-thumbnail.png`;
    const tp = thumbnailPath;
    await ck.stage<{ thumbnailPath: string }>(
      {
        stage: "thumbnail",
        artifactPathOf: (r) => r.thumbnailPath,
        verify: (_r, p) => !!p && existsSyncEIO(p),
      },
      async () => {
        console.log(`[build-bwb-video] Baking thumbnail via gpt-image-2 cascade...`);
        await bakeImage(script.thumbnailPrompt!, tp, cancel.signal);
        return { thumbnailPath: tp };
      },
    );
  }

  if (thumbnailPath) await recovery.file(thumbnailPath);
  await cancel.check("local_render", { forceDb: true });
  // 3. Render via produceVideoParallel — split scenes into chapters of 3 each,
  // rendered in parallel then stream-copy concatenated at the end.
  // Concurrency is sized ADAPTIVELY by the engine to available RAM (os.freemem):
  // 6 simultaneous 1080p ffmpeg encodes OOM-recycle the whole VM, so the engine
  // runs as many parallel chapters as free memory safely allows and no more —
  // auto-scaling up when more RAM is free / on a bigger box, never OOMing.
  // Set VIDEO_MAX_PARALLEL_CHAPTERS to pin an explicit value (overrides auto).
  // 3. RENDER STAGE — checkpointed: a finished MP4 (still on disk) is reused, so
  // a retry that already rendered skips the whole produceVideoParallel + project
  // _files registration (no duplicate row). Artifact carries everything the
  // deliver stage + result sidecar need.
  const { result: renderInfo, reused: renderReused } = await ck.stage<{
    finalMp4: string;
    sizeMB: string;
    durationSeconds: number;
    projectFileId: number;
  }>(
    {
      stage: "render",
      artifactPathOf: (r) => r.finalMp4,
      verify: (_r, p) => !!p && existsSyncEIO(p),
    },
    async () => {
      console.log(`[build-bwb-video] Rendering ${script.scenes.length} scenes via produceVideoParallel...`);
      const chapterSize = 3;
      const chapters: ChapterSpec[] = [];
      for (let i = 0; i < script.scenes.length; i += chapterSize) {
        const slice = script.scenes.slice(i, i + chapterSize);
        chapters.push({
          chapterTitle: `chapter${chapters.length + 1}`,
          scenes: slice.map((s) => ({ narration: s.narration, imagePath: s.imagePath! })),
        });
      }
      const t0 = Date.now();
      const result = await produceVideoParallel({
        title: script.videoId,
        chapters,
        voice: VOICE,
        voiceProvider: "fish",
        strictVoice: true, // brand-voice lock: fail the render rather than silently substitute a non-Bob voice on Fish failure
        onRecoveryArtifact: async file => { await recovery.file(file); },
        resolution: "1080p", // mpeg-engine "1080p" === 1920x1080 16:9 (locked format)
        fps: 30,
        crossfadeMs: 0,
        kenBurns: false,
        tenantId: TENANT_ID,
        // Omit to let the engine size concurrency to free RAM; env pins an explicit value.
        maxParallelChapters: process.env.VIDEO_MAX_PARALLEL_CHAPTERS
          ? Math.max(1, parseInt(process.env.VIDEO_MAX_PARALLEL_CHAPTERS, 10) || 1)
          : undefined,
      });
      console.log(`[build-bwb-video] Render ${result.success ? "OK" : "FAILED"} in ${((Date.now() - t0) / 1000).toFixed(1)}s — ${result.scenesProcessed} scenes`);
      if (!result.success || !result.filePath) throw new Error(`render failed: ${result.error}`);

      // Move/rename to canonical path
      const finalMp4 = `data/youtube/${script.videoId}-${script.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}.mp4`;
      if (path.resolve(result.filePath!) !== path.resolve(finalMp4)) {
        copyFileSyncEIO(result.filePath!, finalMp4);
      }
      // Diagnostic-only size log — a rare overlayFS statSync EIO here must NOT
      // crash a render that already succeeded and was copied to its final path.
      let sizeMB = "?";
      try { sizeMB = (fs.statSync(finalMp4).size / 1024 / 1024).toFixed(2); } catch { /* eio-safe: cosmetic size log */ }
      console.log(`[build-bwb-video] Final MP4: ${finalMp4} (${sizeMB} MB)`);

      // Register in project_files
      const reg = await pool.query(
        `INSERT INTO project_files (project_id, file_name, file_path, file_type, file_size, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [PROJECT_ID, path.basename(finalMp4), finalMp4, "video/mp4", statSyncEIO(finalMp4).size, "build-bwb-video"]
      );
      console.log(`[build-bwb-video] Registered as project_files row ${reg.rows[0].id}`);
      return { finalMp4, sizeMB, durationSeconds: result.durationSeconds || 0, projectFileId: reg.rows[0].id };
    },
  );
  const finalMp4 = renderInfo.finalMp4;
  await recovery.file(finalMp4);
  const sizeMB = renderInfo.sizeMB;
  if (renderReused) console.log(`[build-bwb-video] Reusing rendered MP4: ${finalMp4} (${sizeMB} MB) — skipping re-render`);

  // 4. DELIVER STAGE — checkpointed so a resume does NOT re-upload or re-email.
  // The artifact carries the deliverable URLs the sidecar + final log print.
  const { result: delivery, reused: deliveryReused } = await ck.stage<{
    deliveryId: any;
    success: boolean;
    publicPlayLink: string | null;
    shareableLink: string | null;
    folderLink: string | null;
    driveFileId: string | null;
    emailSent: boolean;
  }>(
    { stage: "deliver" },
    async () => {
      console.log(`[build-bwb-video] Delivering...`);
      const d = await deliverDigitalProduct({
        customerName: "Bob Washburn",
        customerEmail: "huskyauto@gmail.com",
        tenantId: TENANT_ID,
        productName: `Built With Bob — ${script.title}`,
        filePath: finalMp4,
        fileName: path.basename(finalMp4),
        mimeType: "video/mp4",
        // Weekly orchestration sends the approval email only after validating
        // this durable Drive receipt. Standalone BWB builds retain their normal
        // delivery email.
        sendEmail: !process.env.BWB_ORCHESTRATOR_RUN_ID,
        idempotencyKey: `bwb-weekly:${process.env.BWB_JOB_KEY || script.videoId}:delivery`,
        emailSubject: `${script.videoId} ready — ${script.title}`,
        metadata: { packagingReview: packaging },
        emailBody: `Video ready for review and YouTube upload.\n\n${packaging.summary}\n\nPlaylist: ${script.playlist}\nLength: ~${renderInfo.durationSeconds.toFixed(0)} seconds\nFile: ${path.basename(finalMp4)}\n\nUse Play to stream on phone, Download to save the MP4 for upload.\n\nYouTube package below — copy/paste into YouTube Studio (or auto-upload via the youtube_upload tool).\n\n— TITLE —\n${script.title}\n\n— DESCRIPTION —\n${script.youtubeDescription}\n\n— TAGS —\n${script.youtubeTags.join(", ")}\n\n— THUMBNAIL —\n${thumbnailPath ? thumbnailPath : "(none — generate manually or rerun with thumbnailPrompt set)"}\n`,
      });
      return {
        deliveryId: d.deliveryId,
        success: d.success,
        publicPlayLink: d.publicPlayLink || null,
        shareableLink: d.shareableLink || null,
        folderLink: d.folderLink || null,
        driveFileId: (d as any).driveFileId || null,
        emailSent: !!d.emailSent,
      };
    },
  );
  if (deliveryReused) console.log(`[build-bwb-video] Delivery already done (checkpoint) — NOT re-emailing. Delivery ID ${delivery.deliveryId}`);

  // Emit a machine-readable result sidecar so the weekly orchestrator (or any
  // automation) can pick up the deliverable URLs without scraping stdout.
  try {
    const resultPath = path.join("data/youtube/scripts", `${script.videoId}.result.json`);
    writeFileSyncEIO(
      resultPath,
      JSON.stringify(
        {
          videoId: script.videoId,
          title: script.title,
          packagingReview: packaging,
          playlist: script.playlist,
          description: script.youtubeDescription,
          tags: script.youtubeTags,
          filePath: finalMp4,
          projectFileId: renderInfo.projectFileId,
          thumbnailPath: thumbnailPath || null,
          deliveryId: delivery.deliveryId,
          publicPlayLink: delivery.publicPlayLink || null,
          driveViewUrl: delivery.shareableLink || null,
          driveFolderLink: delivery.folderLink || null,
          driveFileId: delivery.driveFileId || null,
          durationSeconds: renderInfo.durationSeconds || 0,
          success: delivery.success,
          orchestratorRunId: process.env.BWB_ORCHESTRATOR_RUN_ID || null,
          builtAt: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
    console.log(`[build-bwb-video] Wrote result sidecar: ${resultPath}`);
  } catch (e: any) {
    console.warn(`[build-bwb-video] Failed to write result sidecar: ${e?.message || e}`);
  }

  console.log(`\n========== BUILD COMPLETE ==========`);
  console.log(`Video ID:        ${script.videoId}`);
  console.log(`Playlist:        ${script.playlist}`);
  console.log(`Title:           ${script.title}`);
  await recovery.file(path.join("data/youtube/scripts", `${script.videoId}.result.json`));
  console.log(`MP4 path:        ${finalMp4}`);
  console.log(`Size:            ${sizeMB} MB`);
  console.log(`Duration (est):  ${(renderInfo.durationSeconds || 0).toFixed(1)}s`);
  console.log(`Thumbnail:       ${thumbnailPath || "(none)"}`);
  console.log(`Delivery ID:     ${delivery.deliveryId}`);
  console.log(`\n--- LINKS ---`);
  console.log(`Play (mobile):   ${delivery.publicPlayLink || "(check email)"}`);
  console.log(`Drive view:      ${delivery.shareableLink}`);
  console.log(`Drive folder:    ${delivery.folderLink}`);
  console.log(`Email sent:      ${delivery.emailSent}`);
  console.log(`====================================\n`);

  if (!process.env.YOUTUBE_REFRESH_TOKEN) {
    console.log(`[build-bwb-video] NOTE: YOUTUBE_REFRESH_TOKEN not set. Run scripts/youtube-oauth-bootstrap.mjs to enable programmatic YouTube upload. For now, upload from the Drive link or the Play link above.`);
  } else {
    console.log(`[build-bwb-video] YOUTUBE_REFRESH_TOKEN present — call the youtube_upload tool with the package above to publish.`);
  }

  return delivery.success ? 0 : 1;
  } finally {
    cancel.dispose();
  }
}

export function runBwbVideoCli() {
  return main()
  .then(async (code) => {
    try { await pool.end(); } catch { /* already closed */ }
    process.exit(code);
  })
  .catch(async (e) => {
    if (isBwbCancelError(e)) {
      console.error(`[build-bwb-video] CANCELLED${e.uncertainInFlight ? " (uncertain in-flight outcome)" : ""}: ${e.message}`);
      try { await pool.end(); } catch { /* already closed */ }
      process.exit(e.uncertainInFlight ? BWB_CANCEL_UNCERTAIN_EXIT_CODE : BWB_CANCEL_EXIT_CODE);
    }
    if (isBwbCancelStateUnreadableError(e)) {
      console.error(`[build-bwb-video] BWB recovery paused: ${e.message}`);
      try { await pool.end(); } catch { /* already closed */ }
      process.exit(1);
    }
    console.error("[build-bwb-video] UNCAUGHT:", e);
    try { await pool.end(); } catch { /* already closed */ }
    process.exit(2);
  });
}
if (isBwbScriptEntrypoint("build-bwb-video")) void runBwbVideoCli();
