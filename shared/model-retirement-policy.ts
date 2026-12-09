/**
 * Application admission policy, verified against provider notices on 2026-12-01.
 * Scheduled retirements are excluded now, not only after their shutdown date.
 * This is NOT a claim that an independent host has stopped serving maker weights.
 * Historical prices, messages and completed results must retain their original IDs.
 */
export type RetiredCapability = "text" | "image" | "video" | "speech" | "transcription" | "embedding";
export interface ModelRetirement {
  provider: string;
  /** Latest exclusion cutoff for this grouped rule; exact notices are linked. */
  shutdown: string;
  capability: RetiredCapability;
  source: string;
  /** Only established, non-premium text routes; normal access checks still apply. */
  replacement?: string;
}

const sources = {
  openai: "https://platform.openai.com/docs/deprecations",
  anthropic: "https://platform.claude.com/docs/en/about-claude/model-deprecations",
  google: "https://ai.google.dev/gemini-api/docs/deprecations",
  xai: "https://docs.x.ai/developers/release-notes",
  moonshot: "https://platform.kimi.ai/docs/platform-changelog",
  mistral: "https://docs.mistral.ai/models",
  deepseek: "https://api-docs.deepseek.com/news/news260910",
  cohere: "https://docs.cohere.com/changelog/2026-04-04-embed-v2-aya-8b-retirement",
} as const;
type Rule = [RegExp, keyof typeof sources, string, RetiredCapability, string?];

export const MODEL_RETIREMENT_RULES: readonly Rule[] = [
  [/^gpt-5(?:-(?:mini|nano))?$/, "openai", "2026-12-11", "text", "gpt-5.4"],
  [/^(?:gpt-5-pro|o3-pro|o1-pro)$/, "openai", "2026-12-11", "text"],
  [/^o3$/, "openai", "2026-12-11", "text", "gpt-5.4"],
  [/^gpt-(?:4o(?:-mini)?|4\.1(?:-mini)?)$/, "openai", "2027-01-14", "text", "gpt-5.4"],
  [/^(?:gpt-4(?:-turbo(?:-preview)?|\.1-nano)?|gpt-4-(?:0314|0613|0125-preview|1106-preview)|gpt-3\.5-turbo(?:-(?:0125|1106|instruct))?|o1|o3-mini|o4-mini(?:-openai)?)$/, "openai", "2026-10-23", "text", "gpt-5.4"],
  [/^(?:chatgpt-4o-latest|gpt-5(?:\.[123])?-chat-latest|gpt-5(?:\.[12])?-codex(?:-max|-mini)?|codex-mini-latest|gpt-5\.1|gpt-5\.3-codex|gpt-5\.4-nano)$/, "openai", "2027-04-01", "text", "gpt-5.4"],
  [/^(?:computer-use-preview|gpt-4o(?:-mini)?-search-preview|[oO][34]-(?:mini-)?deep-research|gpt-5\.[45]-cyber(?:-preview)?)$/, "openai", "2027-02-01", "text"],
  [/^(?:ft:)?o4-mini(?:[:/-].*)?$/, "openai", "2026-10-23", "text", "gpt-5.4"],
  [/^ft-o4-mini$/, "openai", "2026-10-23", "text"],
  [/^(?:dall-e-[23]|gpt-image-(?:1(?:-mini|\.5)?|2)|chatgpt-image-latest)$/, "openai", "2027-02-10", "image"],
  [/^(?:tts-1(?:-hd)?|gpt-4o-mini-tts)$/, "openai", "2027-01-06", "speech"],
  [/^(?:whisper-1|gpt-4o(?:-mini)?-transcribe(?:-diarize)?)$/, "openai", "2027-02-26", "transcription"],
  [/^(?:gpt-realtime(?:-mini|-1\.5)?|gpt-audio(?:-mini)?|gpt-4o(?:-mini)?-(?:audio|realtime)(?:-preview)?)$/, "openai", "2027-01-20", "speech"],
  [/^sora-2(?:-pro)?$/, "openai", "2026-09-24", "video"],
  [/^(?:babbage-002|davinci-002)$/, "openai", "2026-09-28", "text"],
  [/^(?:claude-(?:1(?:\.\d+)?|2(?:\.[01])?|instant(?:-\d(?:\.\d+)?)?|3(?:-\d+)?-sonnet)|claude-sonnet-4(?:-5)?)$/, "anthropic", "2026-11-30", "text", "claude-sonnet-5"],
  [/^(?:claude-3-opus|claude-opus-4(?:-1|-5)?)$/, "anthropic", "2027-01-22", "text", "claude-opus-4-8"],
  [/^claude-3(?:-5)?-haiku$/, "anthropic", "2026-04-20", "text", "claude-haiku-4-5"],
  [/^claude-mythos-preview$/, "anthropic", "TBA", "text"],
  [/^gemini-3-pro-preview$/, "google", "2026-03-09", "text", "gemini-3.1-pro-preview"],
  [/^gemini-2\.0-flash(?:-lite)?(?:-001)?$/, "google", "2026-06-01", "text", "gemini-3-flash-preview"],
  [/^gemini-3\.1-flash-lite(?:-preview)?$/, "google", "2027-05-07", "text"],
  [/^gemini-2\.5-(?:flash(?:-lite)?-preview(?:-09(?:-2025|-25))?|computer-use-preview(?:-10-2025)?)$/, "google", "2026-07-28", "text"],
  [/^(?:gemini-2\.5-flash-image(?:-preview)?|gemini-3\.1-flash-image-preview|gemini-3-pro-image-preview|imagen-4\.0-(?:ultra-|fast-)?generate(?:-001|-preview-06-06))$/, "google", "2027-03-15", "image"],
  [/^(?:veo-(?:[23]\.0-(?:fast-)?generate(?:-preview|-001)|3\.1-(?:fast-|lite-)?generate-preview)|gemini-omni-flash-preview|gemini-omni-1\.1-flash)$/, "google", "2026-12-03", "video"],
  [/^(?:text-embedding-004|embedding-2-preview|gemini-embedding-001)$/, "google", "2028-05-14", "embedding"],
  [/^(?:gemini-(?:3\.1-flash-tts-preview|2\.5-(?:flash|pro)-preview-tts|3\.1-flash-live-preview|2\.5-flash-native-audio-preview-12-2025))$/, "google", "2026-11-17", "speech"],
  [/^(?:gemini-robotics-er-1\.[56]-preview|antigravity-preview-05-2026|deep-research-pro-preview-12-2025)$/, "google", "2026-10-23", "text"],
  [/^(?:grok-build-0\.1|grok-code-fast-1|grok-3|grok-4-0709|grok-4(?:[-.]1)?-fast(?:-reasoning|-non-reasoning)?)$/, "xai", "2026-11-19", "text"],
  [/^grok-imagine-image-(?:pro|quality)$/, "xai", "2026-11-02", "image"],
  [/^grok-voice-(?:2\.0|transcribe-1\.0)$/, "xai", "2026-10-14", "speech"],
  [/^(?:kimi-latest|kimi-k2(?:\.5|-0905-preview|-0711-preview|-turbo-preview|-thinking(?:-turbo)?)|moonshot-v1.*)$/, "moonshot", "2026-08", "text"],
  [/^mistral-large-(?:2411|2512|3-25-12)$/, "mistral", "2027-04-30", "text"],
  [/^(?:open-mistral-nemo(?:-2407)?|mistral-nemo|mistral-medium-(?:3(?:[-.]1)?|2505|2508)|mistral-ocr-4(?:\.0)?|leanstral-1\.5)$/, "mistral", "2026-09-30", "text"],
  [/^(?:deepseek-chat|deepseek-reasoner|deepseek-v4-flash(?:-vision-exp)?)$/, "deepseek", "2026-09-10", "text"],
  [/^embed-(?:english(?:-light)?|multilingual)-v2\.0$/, "cohere", "2026-04-04", "embedding"],
  [/^c4ai-aya-(?:expanse|vision)-8b$/, "cohere", "2026-04-04", "text"],
  // Maker-specific notices: do not ban independent OpenRouter/Openference GLM,
  // DeepSeek or Cohere weights based solely on another provider's shutdown.
];

/** Resolve provider prefixes, dated snapshots and the legacy Claude dot aliases. */
export function canonicalRetirementModelId(id: string): string {
  let model = id.trim().toLowerCase();
  model = model.replace(/^(?:(?:openrouter|openai|anthropic|google|x-ai|xai|moonshotai|mistralai|deepseek|cohere|profundo|standard-compute|claude-runner|openference)[/:])+/, "");
  if (model.startsWith("ft:")) model = model.slice(3).split(":")[0];
  return model
    .replace(/^claude:(sonnet|opus|haiku)[:.-]/, "claude-$1-")
    .replace(/^(claude-(?:sonnet|opus|haiku))[:.]/, "$1-")
    .replace(/^(claude-(?:sonnet|opus|haiku)-\d)\.(\d)/, "$1-$2")
    .replace(/(?:-\d{4}-\d{2}-\d{2}|[-:]\d{8})$/, "");
}

export function modelRetirement(id: string): ModelRetirement | undefined {
  const canonical = canonicalRetirementModelId(id);
  const rule = MODEL_RETIREMENT_RULES.find(([pattern]) => pattern.test(canonical));
  if (!rule) return;
  const [, provider, shutdown, capability, replacement] = rule;
  // A fine-tuned model cannot retain its identity by silently changing to a base.
  const fineTuned = /(?:^|[/:])ft:/.test(id);
  return { provider, shutdown, capability, source: sources[provider],
    replacement: fineTuned ? undefined : replacement };
}

export class RetiredModelError extends Error {
  readonly code = "MODEL_RETIRED";
  constructor(readonly modelId: string, readonly retirement: ModelRetirement) {
    super(`Model ${modelId} is excluded by the retirement policy (${retirement.shutdown}). ` +
      `Select a supported ${retirement.capability} model in an authorized lane; no premium access or incompatible endpoint is substituted. ${retirement.source}`);
    this.name = "RetiredModelError";
  }
}

export function assertModelNotRetiring(id: string): void {
  const retirement = modelRetirement(id);
  if (retirement) throw new RetiredModelError(id, retirement);
}

export function normalizeRetiredTextModel(id: string): string {
  const retirement = modelRetirement(id);
  if (!retirement) return id;
  if (retirement.capability === "text" && retirement.replacement) return retirement.replacement;
  throw new RetiredModelError(id, retirement);
}
