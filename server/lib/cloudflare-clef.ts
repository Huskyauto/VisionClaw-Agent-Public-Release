/**
 * Cloudflare Clef 2 (@cf/cloudflare/clef-2) — Zero-Data-Retention Decision Model.
 *
 * Uses Cloudflare Workers AI REST API with CLOUDFLARE_API_TOKEN and
 * CLOUDFLARE_ACCOUNT_ID (auto-discovering the 32-hex account ID from
 * /client/v4/accounts, cached per token hash, when CLOUDFLARE_ACCOUNT_ID is
 * absent or not a 32-hex ID).
 *
 * Verified live 2026-12-12:
 *   - Model ID: @cf/cloudflare/clef-2 (Zero data retention, 65,536 ctx, up to 32 images)
 *   - Pricing: $0.24 / 1M input tokens, $0 output tokens
 *   - Schema: System One typed decisions (noul, choice, score) matching JevRequest/JevResponse
 *   - Kill switch: CLOUDFLARE_CLEF_DISABLED=1 pauses this adapter immediately.
 *   - Advisory only: returned probabilities never grant execution, spend, or publish authority.
 */

import crypto from "node:crypto";
import type { JevAnswer, JevQuestion, JevRequest, JevResponse } from "../typesafe-jev";
import { askTypeSafeJev, getTypeSafeJevStatus } from "../typesafe-jev";
import { recordCost } from "../agentic/cost-ledger";
import { currentTenantId } from "./tenant-context";
import { db } from "../db";
import { paidRequestsPaused } from "./project-recovery-control";

export const CLOUDFLARE_CLEF_MODEL_ID = "@cf/cloudflare/clef-2";
export const CLOUDFLARE_CLEF_MODEL_NAME = "clef-2";
export const CLOUDFLARE_CLEF_INPUT_COST_PER_MILLION = 0.24;
const CLOUDFLARE_API_BASE = "https://api.cloudflare.com/client/v4";
const ACCOUNT_ID_HEX_RX = /^[0-9a-f]{32}$/i;
const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_QUESTIONS = 16;
const MAX_REQUEST_BYTES = 24_000;
const MAX_RESPONSE_BYTES = 32_000;
const MAX_IMAGES = 32;
const MAX_TOTAL_IMAGE_BYTES = 4 * 1024 * 1024;
const DATA_IMAGE_RX = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/i;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const discoveredAccountByTokenHash = new Map<string, string>();

function tokenFingerprint(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex").slice(0, 16);
}

export function getCloudflareToken(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.CLOUDFLARE_CLEF_DISABLED === "1") return null;
  const tok = (env.CLOUDFLARE_API_TOKEN || "").trim();
  return tok.length >= 16 ? tok : null;
}

export function getConfiguredCloudflareAccountId(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = (env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  return ACCOUNT_ID_HEX_RX.test(raw) ? raw : null;
}

export function getCloudflareClefStatus(env: NodeJS.ProcessEnv = process.env) {
  const disabled = env.CLOUDFLARE_CLEF_DISABLED === "1";
  const token = (env.CLOUDFLARE_API_TOKEN || "").trim();
  const tokenPresent = token.length >= 16;
  const accountIdConfigured = Boolean(
    getConfiguredCloudflareAccountId(env) ||
      (tokenPresent && discoveredAccountByTokenHash.has(tokenFingerprint(token))),
  );
  return {
    provider: "cloudflare-workers-ai" as const,
    model: CLOUDFLARE_CLEF_MODEL_ID,
    zeroDataRetention: true,
    disabled,
    configured: tokenPresent,
    accountIdReady: accountIdConfigured,
    ready: tokenPresent && !disabled,
  };
}

export function estimateClef2CostUsd(inputTokens: number): number {
  if (!Number.isFinite(inputTokens) || inputTokens <= 0) return 0;
  return Number(((inputTokens / 1_000_000) * CLOUDFLARE_CLEF_INPUT_COST_PER_MILLION).toFixed(8));
}

export function resetCloudflareAccountCacheForTest(): void {
  discoveredAccountByTokenHash.clear();
}

async function resolveAccountId(
  token: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const explicit = getConfiguredCloudflareAccountId(env);
  if (explicit) return explicit;
  const fp = tokenFingerprint(token);
  const cached = discoveredAccountByTokenHash.get(fp);
  if (cached) return cached;

  const res = await fetchImpl(`${CLOUDFLARE_API_BASE}/accounts?per_page=5`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
  if (!res.ok) {
    throw new Error(`Cloudflare account discovery failed (HTTP ${res.status})`);
  }
  const body: any = await res.json().catch(() => null);
  if (body?.success !== true) {
    throw new Error("Cloudflare account discovery returned unsuccessful response");
  }
  const firstId = Array.isArray(body?.result) ? String(body.result[0]?.id || "").trim() : "";
  if (!ACCOUNT_ID_HEX_RX.test(firstId)) {
    throw new Error("Cloudflare account discovery returned no valid 32-char account ID");
  }
  discoveredAccountByTokenHash.set(fp, firstId);
  return firstId;
}

function validateImages(images: unknown): string[] | undefined {
  if (images === undefined) return undefined;
  if (!Array.isArray(images)) {
    throw new Error("Clef 2 images must be an array of base64 data URIs");
  }
  if (images.length > MAX_IMAGES) {
    throw new Error(`Clef 2 supports at most ${MAX_IMAGES} images`);
  }
  let totalBytes = 0;
  const clean: string[] = [];
  for (const img of images) {
    if (typeof img !== "string" || !DATA_IMAGE_RX.test(img)) {
      throw new Error("Clef 2 images must be base64 data:image/(png|jpeg|webp) URIs (remote URLs are rejected)");
    }
    totalBytes += Buffer.byteLength(img, "utf8");
    if (totalBytes > MAX_TOTAL_IMAGE_BYTES) {
      throw new Error(`Clef 2 total image payload exceeds ${MAX_TOTAL_IMAGE_BYTES} bytes`);
    }
    clean.push(img);
  }
  return clean;
}

function validateClefRequest(input: JevRequest & { images?: string[] }): { serializedWithoutImagesBytes: number; images?: string[] } {
  if (!input || typeof input !== "object") {
    throw new Error("Clef 2 request must be an object");
  }
  if (input.state === undefined || input.state === null || input.state === "") {
    throw new Error("Clef 2 state must be non-empty");
  }
  const entries = Object.entries(input.questions || {});
  if (entries.length === 0 || entries.length > MAX_QUESTIONS) {
    throw new Error(`Clef 2 requires between 1 and ${MAX_QUESTIONS} questions`);
  }
  for (const [id, q] of entries) {
    if (FORBIDDEN_KEYS.has(id) || !/^[A-Za-z0-9_.-]{1,100}$/.test(id)) {
      throw new Error(`Clef 2 invalid question id: ${id}`);
    }
    if (!q || !["noul", "choice", "score"].includes((q as JevQuestion).type)) {
      throw new Error(`Clef 2 unsupported question type for ${id}`);
    }
  }
  const serializedWithoutImagesBytes = Buffer.byteLength(
    JSON.stringify({ model: CLOUDFLARE_CLEF_MODEL_NAME, state: input.state, questions: input.questions }),
    "utf8",
  );
  if (serializedWithoutImagesBytes > MAX_REQUEST_BYTES) {
    throw new Error(`Clef 2 request exceeds ${MAX_REQUEST_BYTES} bytes`);
  }
  const images = validateImages(input.images);
  return { serializedWithoutImagesBytes, images };
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error(`Cloudflare Clef 2 response exceeds ${maxBytes} bytes`);
    }
    return text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error(`Cloudflare Clef 2 response exceeds ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
}

function assertProbability(val: unknown, label: string): number {
  if (typeof val !== "number" || !Number.isFinite(val) || val < 0 || val > 1) {
    throw new Error(`Cloudflare Clef 2 invalid probability for ${label}`);
  }
  return val;
}

function validateAnswer(question: JevQuestion, raw: any, key: string): JevAnswer {
  if (!raw || typeof raw !== "object") {
    throw new Error(`Cloudflare Clef 2 missing answer for ${key}`);
  }
  if (question.type === "noul") {
    return { type: "noul", noul: assertProbability(raw.noul, `${key}.noul`) };
  }
  if (question.type === "choice") {
    if (typeof raw.choice !== "string" || !Object.prototype.hasOwnProperty.call(question.criteria, raw.choice)) {
      throw new Error(`Cloudflare Clef 2 invalid choice for ${key}`);
    }
    const confidence = raw.confidence === undefined ? undefined : assertProbability(raw.confidence, `${key}.confidence`);
    return {
      type: "choice",
      choice: raw.choice,
      confidence,
      probabilities: typeof raw.probabilities === "object" && raw.probabilities ? raw.probabilities : undefined,
    };
  }
  if (typeof raw.score !== "number" || !Number.isFinite(raw.score) || raw.score < 0 || raw.score > question.criteria.length) {
    throw new Error(`Cloudflare Clef 2 invalid score for ${key}`);
  }
  const confidence = raw.confidence === undefined ? undefined : assertProbability(raw.confidence, `${key}.confidence`);
  return {
    type: "score",
    score: raw.score,
    confidence,
    legend: typeof raw.legend === "object" && raw.legend ? raw.legend : undefined,
    probabilities: typeof raw.probabilities === "object" && raw.probabilities ? raw.probabilities : undefined,
  };
}

export interface ClefDecisionResponse extends JevResponse {
  provider: "cloudflare-clef-2";
  latencyMs: number;
  estimatedCostUsd: number;
}

export async function askCloudflareClef2(
  input: JevRequest & { images?: string[] },
  options?: {
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    timeoutMs?: number;
    env?: NodeJS.ProcessEnv;
    tenantId?: number;
    skipLedger?: boolean;
    skipPauseCheck?: boolean;
  },
): Promise<ClefDecisionResponse> {
  const env = options?.env ?? process.env;
  const token = getCloudflareToken(env);
  if (!token) {
    throw new Error("Cloudflare Clef 2 is not configured or disabled (CLOUDFLARE_CLEF_DISABLED=1)");
  }
  if (!options?.skipPauseCheck && (await paidRequestsPaused(db))) {
    throw new Error("Cloudflare Clef 2 blocked: paid AI requests are currently paused");
  }
  const { images } = validateClefRequest(input);

  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (options?.signal?.aborted) controller.abort();
  else options?.signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const t0 = Date.now();
  try {
    const accountId = await resolveAccountId(token, fetchImpl, controller.signal, env);
    const payload: Record<string, unknown> = {
      model: CLOUDFLARE_CLEF_MODEL_NAME,
      state: input.state,
      questions: input.questions,
    };
    if (images && images.length > 0) {
      payload.images = images;
    }

    const res = await fetchImpl(
      `${CLOUDFLARE_API_BASE}/accounts/${encodeURIComponent(accountId)}/ai/run/${CLOUDFLARE_CLEF_MODEL_ID}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      },
    );
    const latencyMs = Date.now() - t0;
    const rawText = await readBoundedText(res, MAX_RESPONSE_BYTES);
    let raw: any = null;
    try {
      raw = JSON.parse(rawText);
    } catch {
      throw new Error("Cloudflare Clef 2 returned malformed JSON");
    }
    if (!res.ok || raw?.success !== true || !raw?.result?.answers) {
      const errMsg = raw?.errors?.[0]?.message || `HTTP ${res.status}`;
      throw new Error(`Cloudflare Clef 2 error: ${errMsg}`);
    }
    const result = raw.result;
    const inputTokens = Number(result?.usage?.input_tokens || 0);
    const outputTokens = Number(result?.usage?.output_tokens || 0);
    const answers: Record<string, JevAnswer> = Object.create(null);
    for (const [key, q] of Object.entries(input.questions)) {
      answers[key] = validateAnswer(q, result.answers[key], key);
    }
    const estimatedCostUsd = estimateClef2CostUsd(inputTokens);
    const tenantId = options?.tenantId ?? currentTenantId() ?? 1;
    if (!options?.skipLedger && Number.isInteger(tenantId) && tenantId > 0) {
      void recordCost({
        tenantId,
        toolName: "cloudflare-clef-2",
        model: CLOUDFLARE_CLEF_MODEL_ID,
        operation: "decision",
        tokensIn: inputTokens,
        tokensOut: outputTokens,
        costUsd: estimatedCostUsd,
      }).catch(() => undefined);
    }
    return {
      provider: "cloudflare-clef-2",
      model: String(result.model || CLOUDFLARE_CLEF_MODEL_NAME),
      answers,
      usage: { input_tokens: inputTokens, output_tokens: outputTokens },
      latencyMs,
      estimatedCostUsd,
    };
  } catch (err: any) {
    if (err?.name === "AbortError") {
      throw new Error("Cloudflare Clef 2 request timed out or was cancelled");
    }
    throw err;
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener("abort", onAbort);
  }
}

/**
 * Advisory-only fast decision helper: uses Cloudflare Clef 2 (zero data
 * retention, $0.24/M input, $0 output) when ready. Never silently crosses the
 * ZDR boundary to a different vendor unless allowNonZdrFallback is explicitly
 * true, and never falls back on validation or caller-abort errors.
 */
export async function askFastDecision(
  input: JevRequest & { images?: string[] },
  options?: {
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    timeoutMs?: number;
    env?: NodeJS.ProcessEnv;
    tenantId?: number;
    allowNonZdrFallback?: boolean;
  },
): Promise<JevResponse & { provider: "cloudflare-clef-2" | "typesafe-jev"; latencyMs: number; estimatedCostUsd?: number }> {
  if (getCloudflareClefStatus(options?.env).ready) {
    try {
      return await askCloudflareClef2(input, options);
    } catch (err: any) {
      const msg = String(err?.message || "");
      const isNonFallbackError =
        options?.signal?.aborted ||
        msg.includes("cancelled") ||
        msg.includes("invalid") ||
        msg.includes("exceeds") ||
        msg.includes("must be") ||
        msg.includes("paused") ||
        Boolean(input.images?.length);
      if (!options?.allowNonZdrFallback || isNonFallbackError || !getTypeSafeJevStatus().ready) {
        throw err;
      }
    }
  } else if (!options?.allowNonZdrFallback) {
    throw new Error("Cloudflare Clef 2 is unavailable and non-ZDR fallback was not opted in");
  }
  const t0 = Date.now();
  const jev = await askTypeSafeJev(input, options?.fetchImpl, options?.signal);
  return { ...jev, provider: "typesafe-jev", latencyMs: Date.now() - t0 };
}
