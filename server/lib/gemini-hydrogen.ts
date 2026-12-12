/**
 * Google Gemini 4 Hydrogen — Free Developer Tier adapter.
 *
 * Uses ONLY the dedicated GEMINI_HYDROGEN_API_KEY secret (never paid GOOGLE_API_KEY,
 * GEMINI_HIGH_END_API_KEY, or GEMINI_REPORT_API_KEY) against Google's OpenAI-compatible
 * Gemini API endpoint.
 *
 * Verified live 2026-12-12:
 *   - Model ID: gemini-4-hydrogen (1,048,576 input / 65,536 output tokens)
 *   - Pricing: $0 in / $0 out on the Google AI Studio free tier (rate-limited)
 *   - Thinking shares max_tokens: lifting small max_tokens (< 512) to 512 and
 *     defaulting reasoning_effort to "low" prevents empty content responses.
 *   - Privacy note: Google may use free-tier prompts to improve products;
 *     auto-routing is restricted to owner/admin tenant only, and
 *     GEMINI_HYDROGEN_DISABLED=1 pauses this lane immediately.
 */

export const HYDROGEN_MODEL = "gemini-4-hydrogen";
export const HYDROGEN_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/";
export const HYDROGEN_TIMEOUT_MS = 90_000;
export const HYDROGEN_MIN_MAX_TOKENS = 512;

const RATE_LIMIT_COOLDOWN_MS = 2 * 60 * 1000;
const SHUTDOWN_COOLDOWN_MS = 10 * 60 * 1000;
let hydrogenCooldownUntil = 0;

export function markHydrogenUnavailable(err: any, now = Date.now()): void {
  const status = err?.status ?? err?.response?.status;
  const msg = String(err?.message || err?.error?.message || "").toLowerCase();
  const isShutdown =
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 404 ||
    status === 410 ||
    msg.includes("api_key_invalid") ||
    msg.includes("api key not valid") ||
    msg.includes("billing");
  const ttl = isShutdown ? SHUTDOWN_COOLDOWN_MS : RATE_LIMIT_COOLDOWN_MS;
  hydrogenCooldownUntil = Math.max(hydrogenCooldownUntil, now + ttl);
}

export function isHydrogenAvailableSync(now = Date.now()): boolean {
  if (!hasGeminiHydrogenKey()) return false;
  return now >= hydrogenCooldownUntil;
}

export function resetHydrogenCooldownForTest(): void {
  hydrogenCooldownUntil = 0;
}

export function getGeminiHydrogenKey(): string | null {
  if (process.env.GEMINI_HYDROGEN_DISABLED === "1") return null;
  const raw = (process.env.GEMINI_HYDROGEN_API_KEY || "").trim();
  return raw.length > 0 ? raw : null;
}

export function hasGeminiHydrogenKey(): boolean {
  return getGeminiHydrogenKey() !== null;
}

/**
 * Gemini 4 Hydrogen is a thinking model whose reasoning shares max_tokens.
 * Calls with tiny max_tokens (e.g. 64 or 128) can spend the whole budget on
 * internal thinking and return empty content. Lift small caps to >= 512 and
 * default reasoning_effort to "low" unless the caller already specified one.
 */
export function adaptHydrogenParams<T extends Record<string, any>>(params: T): T {
  const next: Record<string, any> = { ...params, model: HYDROGEN_MODEL };
  if (typeof next.max_tokens === "number" && next.max_tokens < HYDROGEN_MIN_MAX_TOKENS) {
    next.max_tokens = HYDROGEN_MIN_MAX_TOKENS;
  }
  if (typeof next.max_completion_tokens === "number" && next.max_completion_tokens < HYDROGEN_MIN_MAX_TOKENS) {
    next.max_completion_tokens = HYDROGEN_MIN_MAX_TOKENS;
  }
  if (next.reasoning_effort === undefined) {
    next.reasoning_effort = "low";
  }
  return next as T;
}

export function isHydrogenRateLimitOrTransient(err: any): boolean {
  const status = err?.status ?? err?.response?.status;
  if (
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 404 ||
    status === 410 ||
    status === 429 ||
    (typeof status === "number" && status >= 500 && status <= 599)
  ) {
    return true;
  }
  const msg = String(err?.message || err?.error?.message || "").toLowerCase();
  if (
    msg.includes("rate limit") ||
    msg.includes("quota") ||
    msg.includes("resource_exhausted") ||
    msg.includes("too many requests") ||
    msg.includes("billing") ||
    msg.includes("not found") ||
    msg.includes("retired") ||
    msg.includes("deprecated") ||
    msg.includes("api_key_invalid") ||
    msg.includes("api key not valid")
  ) {
    return true;
  }
  const code = String(err?.code || "");
  if (["ECONNABORTED", "ECONNREFUSED", "ECONNRESET", "ENETUNREACH", "ETIMEDOUT"].includes(code)) {
    return true;
  }
  return false;
}
