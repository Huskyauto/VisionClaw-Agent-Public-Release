/**
 * Built With Bob — GitHub Actions render farm orchestrator (thin wrapper).
 *
 * The render-farm machinery (bake images → gen audio → bundle → dispatch CI →
 * poll → download) lives in scripts/lib/github-render-farm.ts and is shared with
 * the generic/customer path (scripts/render-github-generic.ts). THIS wrapper adds
 * only the Built With Bob brand opinions:
 *   - brand validation (spoken-URL / playlist / forbidden-token / Shorts gate)
 *   - Bob's own Fish Audio voice clone (hard-asserted, fails closed)
 *   - delivery as "Bob Washburn" + the weekly-orchestrator result sidecar
 *
 * Secrets NEVER touch CI — the shared core pre-renders all assets on the app box.
 *
 * Usage:
 *   SCRIPT=data/youtube/scripts/weekly-2026-05-30.json npx tsx scripts/bwb-render-github.ts
 *
 * Env:
 *   SCRIPT                          (required) path to the BWB script JSON
 *   GITHUB_PERSONAL_ACCESS_TOKEN_2  (required) classic PAT, repo scope
 *   BWB_VOICE                       Fish voice id/name (default + enforced: Bob's clone)
 *   GH_RENDER_REPO                  owner/repo override (default: parsed from git remote)
 *   DELIVER=true                    also run deliverDigitalProduct on the result
 */
import fs from "node:fs";
import { isBwbScriptEntrypoint } from "./lib/bwb-script-runner";
import path from "node:path";
import { validateBwbScript, assertRenderableFormat, assertBobVoice, resolveBwbVoice } from "./lib/bwb-validate";
import { reviewBwbPackaging } from "./lib/bwb-packaging";
import { renderOnGithubFarm, type FarmScene } from "./lib/github-render-farm";
import { readFileSyncEIO, existsSyncEIO, writeFileSyncEIO } from "./lib/eio-read";
import { createStableVideoSnapshot, validateRenderedVideo } from "./lib/video-output-validation";
import { setBwbPhase, updateBwbChapters } from "../server/lib/bwb-job-progress";
import { ADMIN_TENANT_ID } from "../server/tenant-constants";
import { createBwbRecovery } from "./lib/bwb-drive-recovery";
import {
  BWB_CANCEL_EXIT_CODE,
  BWB_CANCEL_UNCERTAIN_EXIT_CODE,
  createBwbCancellationController,
  isBwbCancelError,
  isBwbCancelStateUnreadableError,
} from "../server/lib/bwb-cancel";

const VOICE = resolveBwbVoice(process.env.BWB_VOICE);

interface SceneSpec { narration: string; imagePrompt?: string; imagePath?: string; }
interface VideoScript {
  videoId: string;
  playlist: string;
  title: string;
  scenes: SceneSpec[];
  youtubeDescription?: string;
  youtubeTags?: string[];
  thumbnailPrompt?: string;
  packagingReview?: unknown;
}

function die(msg: string): never { console.error(`\n[gh-render] FAIL: ${msg}\n`); process.exit(1); }

async function main(): Promise<number> {
  const cancel = createBwbCancellationController();
  try {
  await cancel.check("render_startup", { forceDb: true });
  const scriptPath = process.env.SCRIPT;
  if (!scriptPath || !existsSyncEIO(scriptPath)) die("SCRIPT env var must point to an existing script JSON");
  const script: VideoScript = JSON.parse(readFileSyncEIO(scriptPath, "utf8"));
  // Same brand rules as the local builder — neither backend renders an unvalidated script.
  validateBwbScript(script, die);
  const packaging = reviewBwbPackaging(script);
  console.log(`[gh-render] ${packaging.summary}`);
  assertRenderableFormat(script, die);
  assertBobVoice(VOICE, die);
  const recovery = createBwbRecovery(script.videoId);
  await recovery.json("original-script.json", script);

  const outMp4 = `data/youtube/${script.videoId}-github-render.mp4`;
  const { chapters } = await renderOnGithubFarm({
    recovery,
    cancel,
    toolAuthority: {
      tenantId: ADMIN_TENANT_ID, actor: "system", invokedVia: "video-render",
      internalPurpose: "Render the requested Built With Bob video",
    },
    videoId: script.videoId,
    scenes: script.scenes as FarmScene[],
    voice: VOICE,
    voiceProvider: "fish",
    strictVoice: true,
    width: 1920,
    height: 1080,
    fps: 30,
    crf: 23,
    outMp4,
    sceneDir: `data/youtube/scenes/${script.videoId}`,
    callerLabel: "bwb-render-github",
    imagePurpose: "customer_video_scene",
    isCustomerFacing: true,
    skipDailyCap: true, // Bob's own channel — content he's deliberately paying for; never cap.
    fail: die,
    // Live progress → video_jobs row (no-op when BWB_JOB_ID is unset, e.g. manual
    // CLI runs). Fire-and-forget: the DB writer never throws (logSilentCatch) and
    // we don't await so a slow write can't stall the render poll loop.
    onProgress: (p) => {
      if (cancel.isCancelled()) return;
      if (p.chapters && p.chapters.length) {
        void updateBwbChapters(p.chapters, { phase: p.phase, totalChapters: p.totalChapters });
      } else if (p.phase) {
        void setBwbPhase(p.phase, { totalChapters: p.totalChapters });
      }
    },
  });

  // Optional delivery (otherwise just leave the MP4 on disk)
  if (process.env.DELIVER === "true") {
    await cancel.check("post_render_thumbnail", { forceDb: true });
    // Bake a thumbnail for parity with the local builder (best-effort — a
    // missing thumbnail must not fail the render or the approval flow).
    let thumbnailPath: string | null = null;
    if (script.thumbnailPrompt) {
      const tp = `data/youtube/${script.videoId}-thumbnail.png`;
      try {
        // best-effort thumbnail inside this try/catch — a transient EIO here is
        // caught below and the render still completes. eio-safe: best-effort thumb.
        if (!fs.existsSync(tp)) {
          console.log(`[gh-render] baking thumbnail...`);
          const { generateImage } = await import("../server/replit_integrations/image/client");
          const result = await generateImage(script.thumbnailPrompt, {
            purpose: "customer_video_scene",
            isCustomerFacing: true,
            callerLabel: "bwb-render-github",
            signal: cancel.signal,
          });
          const m = result.match(/^data:([^;]+);base64,(.+)$/);
          if (!m) throw new Error(`generateImage returned non-data-URI (first 80): ${result.slice(0, 80)}`);
          fs.mkdirSync(path.dirname(tp), { recursive: true });
          writeFileSyncEIO(tp, Buffer.from(m[2], "base64"));
        }
        thumbnailPath = tp;
      } catch (e: any) {
        if (isBwbCancelError(e) || cancel.isCancelled() || e?.name === "AbortError") throw e;
        console.warn(`[gh-render] thumbnail bake failed (${e?.message || e}) — continuing without one`);
      }
      if (thumbnailPath) await recovery.file(thumbnailPath);
    }

    await cancel.check("pre_delivery", { forceDb: true });
    let videoSnapshot: ReturnType<typeof createStableVideoSnapshot>;
    try {
      videoSnapshot = createStableVideoSnapshot(outMp4);
    } catch (e: any) {
      die(`refusing to deliver unsafe GitHub render ${outMp4}: ${e?.message || e}`);
    }
    const videoValidation = await validateRenderedVideo(videoSnapshot.filePath);
    if (!videoValidation.ok) {
      videoSnapshot.cleanup();
      die(`refusing to deliver invalid GitHub render ${outMp4}: ${videoValidation.reason}`);
    }
    console.log(`[gh-render] render output passed pre-delivery validation: ${videoValidation.reason}`);

    const { deliverDigitalProduct } = await import("../server/delivery-pipeline");
    let delivery: Awaited<ReturnType<typeof deliverDigitalProduct>>;
    try {
      delivery = await deliverDigitalProduct({
        customerName: "Bob Washburn", customerEmail: "huskyauto@gmail.com",
        tenantId: ADMIN_TENANT_ID,
        productName: `Built With Bob — ${script.title}`, filePath: videoSnapshot.filePath, fileName: path.basename(outMp4),
        // During a weekly orchestrated run, the orchestrator owns the approval
        // email after it verifies this durable Drive receipt. Standalone renders
        // retain their normal delivery email.
        mimeType: "video/mp4", sendEmail: !process.env.BWB_ORCHESTRATOR_RUN_ID,
        emailSubject: `${script.videoId} ready (GitHub render) — ${script.title}`,
        metadata: { packagingReview: packaging, outputVerification: videoValidation.report },
        emailBody: `Rendered via the GitHub Actions farm (${chapters} parallel containers).\n\n${packaging.summary}\n\nPlay/Download links below.`,
        idempotencyKey: `bwb-weekly:${process.env.BWB_JOB_KEY || script.videoId}:delivery`,
      });
    } finally {
      videoSnapshot.cleanup();
    }
    console.log(`[gh-render] delivered #${delivery.deliveryId} — Play: ${delivery.publicPlayLink} | Drive: ${delivery.shareableLink}`);

    // Emit the SAME machine-readable result sidecar the local builder writes so
    // scripts/bwb-weekly-orchestrator.ts (findNewestResultSince) can pick up the
    // deliverable and fire the approval/publish email regardless of backend.
    try {
      const resultPath = path.join("data/youtube/scripts", `${script.videoId}.result.json`);
      const sidecar = {
        videoId: script.videoId,
        title: script.title,
        packagingReview: packaging,
        outputVerification: videoValidation.report,
        playlist: script.playlist,
        description: script.youtubeDescription || `Built With Bob — ${script.title}.`,
        tags: Array.isArray(script.youtubeTags) ? script.youtubeTags : [],
        filePath: outMp4,
        projectFileId: null,
        thumbnailPath,
        deliveryId: (delivery as any).deliveryId ?? null,
        publicPlayLink: (delivery as any).publicPlayLink ?? null,
        driveViewUrl: (delivery as any).shareableLink ?? null,
        driveFolderLink: (delivery as any).folderLink ?? null,
        driveFileId: (delivery as any).driveFileId ?? null,
        // Mirror the local builder's sidecar: an explicit delivery-success flag
        // so the orchestrator can gate "100% complete" actions (e.g. the
        // post-completion scene-image cleanup) on CONFIRMED delivery, not just
        // "a sidecar exists". A soft delivery failure writes success:false.
        success: (delivery as any).success === true,
        orchestratorRunId: process.env.BWB_ORCHESTRATOR_RUN_ID || null,
        renderedVia: "github-actions",
        builtAt: new Date().toISOString(),
      };
      writeFileSyncEIO(resultPath, JSON.stringify(sidecar, null, 2));
      console.log(`[gh-render] wrote result sidecar: ${resultPath}`);
    } catch (e: any) {
      console.warn(`[gh-render] failed to write result sidecar (approval email may not fire): ${e?.message || e}`);
    }
    if (!delivery.success) {
      console.error(`[gh-render] delivery failed for #${delivery.deliveryId}; refusing to report render success`);
      return 4;
    }
    await recovery.json("delivery-receipt.json", {
      videoId: script.videoId, deliveryId: delivery.deliveryId,
      driveUrl: delivery.shareableLink, driveFileId: (delivery as any).driveFileId ?? null,
      success: delivery.success,
    });
    await recovery.file(path.join("data/youtube/scripts", `${script.videoId}.result.json`));
  } else {
    console.log(`[gh-render] (set DELIVER=true to ship via deliverDigitalProduct)`);
  }
  return 0;
  } catch (err: any) {
    if (isBwbCancelError(err) || cancel.isCancelled() || err?.name === "AbortError") {
      const uncertain = (isBwbCancelError(err) && err.uncertainInFlight) || cancel.isUncertain();
      console.error(`[gh-render] CANCELLED${uncertain ? " (uncertain in-flight outcome)" : ""}: ${err?.message || cancel.getReason() || "Cancelled by user"}`);
      return uncertain ? BWB_CANCEL_UNCERTAIN_EXIT_CODE : BWB_CANCEL_EXIT_CODE;
    }
    if (isBwbCancelStateUnreadableError(err)) {
      console.error(`[gh-render] FAIL: BWB recovery paused: ${err.message}`);
      return 1;
    }
    throw err;
  } finally {
    cancel.dispose();
  }
}

export function runBwbGithubCli() {
  return main().then((code) => process.exit(code)).catch((e) => { console.error("[gh-render] UNCAUGHT:", e); process.exit(2); });
}
if (isBwbScriptEntrypoint("bwb-render-github")) void runBwbGithubCli();
