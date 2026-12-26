/**
 * Jury seat transport for Gemini 4 Neon: Google's own API first, OpenRouter as
 * the backup. Both are the same model at the same list price.
 */
export const NEON_GOOGLE_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/";
export const NEON_GOOGLE_MODEL = "gemini-4-neon";
const NEON_ID = "google/gemini-4-neon";

type Create = (params: any, options?: any) => Promise<any>;

/** Google omits thinking from completion_tokens but bills it as output. */
export function withThinkingTokens(usage: any): any {
  const prompt = usage?.prompt_tokens, total = usage?.total_tokens;
  if (!Number.isFinite(prompt) || !Number.isFinite(total)) return usage;
  return { ...usage, completion_tokens: Math.max(usage.completion_tokens ?? 0, total - prompt) };
}

/** Raw Google call, normalised before the cost ledger sees it. */
export function neonGoogleCreate(create: Create): Create {
  return async (params, options) => {
    const response = await create({ ...params, model: NEON_GOOGLE_MODEL }, options);
    return { ...response, model: NEON_ID, usage: withThinkingTokens(response?.usage) };
  };
}

/** Only a definite refusal is retried: a timeout may already have been billed. */
export function neonSafeToRetry(error: any, signal?: AbortSignal): boolean {
  if (signal?.aborted) return false;
  if (typeof error?.status === "number") return true;
  return /ENOTFOUND|ECONNREFUSED|EAI_AGAIN/.test(`${error?.code ?? ""} ${error?.cause?.code ?? ""}`);
}

export function neonCreate(google: Create | null, backup: Create | null): Create {
  return async (params, options) => {
    // Jury calls are not streamed; streams keep the OpenRouter behaviour.
    if (google && !(params?.stream && backup)) {
      try {
        return await google(params, options);
      } catch (error: any) {
        if (!backup || !neonSafeToRetry(error, options?.signal)) throw error;
        console.warn(`[providers] Gemini 4 Neon: Google direct failed (${error?.status ?? error?.code ?? "network"}); using OpenRouter backup`);
      }
    }
    if (!backup) throw new Error("[providers] Gemini 4 Neon has no available transport");
    return backup(params, options);
  };
}
