/**
 * Legacy Google video-clip adapter. Generation is currently fail-closed.
 *
 * Google has migrated its current video models to the Interactions API.
 * This legacy SDK adapter has no verified compatible request/response contract
 * and therefore refuses all selections rather than sending generateVideos.
 *
 * Gates:
 *   GEMINI_OMNI_FLASH_ENABLED=true                — feature flag (default OFF)
 *   GEMINI_OMNI_FLASH_MODEL=<model id>            — stale/unsupported IDs are refused
 *
 * Auth configuration remains readable for compatibility but is not used while generation is blocked.
 *
 * Failure mode: throws OmniFlashError. Callers MUST catch and fall back to the
 * still-image + Ken Burns path so a model rename or quota error never bricks a
 * render.
 */

import { assertModelNotRetiring } from "../../shared/model-retirement-policy";

export type OmniFlashAspect = "16:9" | "9:16" | "1:1";

export interface OmniFlashOptions {
  prompt: string;
  durationSec?: number;
  aspectRatio?: OmniFlashAspect; // default 16:9
  outDir?: string;
  /** Optional reference image (filesystem path or data URL) for image-to-video */
  referenceImagePath?: string;
  /** Override model id; retired IDs are rejected and other IDs require an Interactions adapter. */
  modelOverride?: string;
  signal?: AbortSignal;
}

export interface OmniFlashResult {
  videoPath: string;
  mimeType: string;
  durationSec: number;
  modelUsed: string;
  latencyMs: number;
  pollAttempts: number;
}

export class OmniFlashError extends Error {
  readonly cause?: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "OmniFlashError";
    this.cause = cause;
  }
}

export function isOmniFlashEnabled(): boolean {
  return (process.env.GEMINI_OMNI_FLASH_ENABLED || "").toLowerCase() === "true";
}

export function getOmniFlashConfig() {
  const model = process.env.GEMINI_OMNI_FLASH_MODEL || "";
  // Prefer a DIRECT Google API key for Veo — the Replit modelfarm proxy at
  // AI_INTEGRATIONS_GEMINI_BASE_URL exposes image/text generation only and
  // returns INVALID_ENDPOINT for `:predictLongRunning`. When GOOGLE_API_KEY is
  // present (a real AIza... key), bypass the proxy.
  const direct = process.env.GOOGLE_API_KEY || "";
  const proxied = process.env.AI_INTEGRATIONS_GEMINI_API_KEY || "";
  const useDirect = !!direct;
  const apiKey = useDirect ? direct : proxied;
  const baseUrl = useDirect ? undefined : process.env.AI_INTEGRATIONS_GEMINI_BASE_URL;
  // R125+13.16+sec2 — clamp env-derived timing so a bad/empty env var can't
  // produce NaN (which would defeat the deadline check and hot-poll the API
  // every 0ms). parseInt("abc") → NaN; Number.isFinite guards both NaN and
  // ±Infinity. Bounds: 1s ≤ poll ≤ 30s, 30s ≤ timeout ≤ 15min.
  const pollIntervalMs = clampMs(process.env.GEMINI_OMNI_FLASH_POLL_INTERVAL_MS, 5000, 1000, 30_000);
  const timeoutMs = clampMs(process.env.GEMINI_OMNI_FLASH_TIMEOUT_MS, 600_000, 30_000, 900_000);
  return { model, apiKey, baseUrl, useDirect, pollIntervalMs, timeoutMs };
}

function clampMs(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = raw === undefined ? NaN : parseInt(raw, 10);
  const v = Number.isFinite(n) ? n : fallback;
  return Math.max(min, Math.min(max, v));
}

export async function generateOmniFlashClip(opts: OmniFlashOptions): Promise<OmniFlashResult> {
  if (!isOmniFlashEnabled()) {
    throw new OmniFlashError("Gemini Omni Flash / Veo adapter is disabled — set GEMINI_OMNI_FLASH_ENABLED=true");
  }
  const cfg = getOmniFlashConfig();
  const model = opts.modelOverride || cfg.model;
  if (!model) {
    throw new OmniFlashError(
      "Google video is unavailable: the current Interactions API contract has not been implemented in this adapter. The still-image video fallback remains available.",
    );
  }
  assertModelNotRetiring(model);
  throw new OmniFlashError(
    "Google video migration required: current Google video models use Interactions, not this adapter's generateVideos endpoint. No compatible request/response adapter is verified; use the still-image video fallback.",
  );
}
