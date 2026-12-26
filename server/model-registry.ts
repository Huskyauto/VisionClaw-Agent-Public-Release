import { upgradeGlmModel } from "../shared/glm-model-upgrade";
/**
 * model-registry.ts — extracted from providers.ts (Task 104 girth split,
 * 2026-07-31; mechanical move, zero behavior change). The static model
 * catalog: ModelInfo + MODEL_REGISTRY (curated models with pricing/tier
 * metadata), multimodal/exploration helpers, per-model max-output caps, and
 * tier cost estimates. Pure data + pure helpers — MUST NOT import providers.ts
 * (providers.ts imports this module and re-exports the public names so
 * existing importers are unchanged).
 */

import * as fs from "fs";
import * as path from "path";
import { MAMMOUTH_MODELS } from "./lib/mammouth-catalog";
import { META_MODELS, META_MAX_OUTPUT, metaModel } from "./lib/meta";
import { isGpt62Model } from "./lib/gpt-6-2";
import { isGpt63Model } from "./lib/gpt-6-3";
import { modelRetirement } from "../shared/model-retirement-policy";

export interface ModelInfo {
  id: string;
  label: string;
  provider: string;
  tier: "fast" | "balanced" | "powerful" | "reasoning";
  description: string;
  capabilities?: ("vision" | "audio" | "image_gen" | "video" | "code" | "tools")[];
  costClass?: "free" | "cheap" | "paid";
  // Validated OpenRouter token rates travel atomically with catalog adoption.
  catalogPricing?: { inputUsdPerToken: number; outputUsdPerToken: number };
  // R77.5 (KisMATH arxiv 2507.11408v2): training regime drives the answer-distribution shape.
  // KisMATH fig. 7-9 shows RLVR-trained models collapse to "exponential" overconfident distributions
  // with narrow exploration (good for deterministic exploitation, bad for ensembling/exploration).
  // Distilled / SFT / base models keep "bell-shape" distributions with broader exploration —
  // ideal as ensemble proposers and as the "second look" judge.
  //   "rlvr"      = trained with RL on verifiable rewards (DeepSeek-R1, OpenAI o-series, Claude RLAIF)
  //   "distilled" = distilled from a frontier model (DeepSeek-V series MTP, Gemma, Kimi, Nemotron, GLM)
  //   "sft"       = standard supervised fine-tune only (no RLVR collapse)
  //   "base"      = base / minimally post-trained
  //   "unknown"   = no public docs on training regime
  trainingRegime?: "base" | "sft" | "rlvr" | "distilled" | "unknown";
}

export const REFLECTION_BEAM_PATTERN = /^reflection(?:ai|-ai)?\/beam(?:[-.:][a-z0-9][a-z0-9_.:-]*)?$/i;

export function getCatalogModelPricing(entry: ModelInfo | undefined): ModelInfo["catalogPricing"] {
  if (entry?.provider === "meta-direct") {
    const model = metaModel(entry.id);
    return model ? { inputUsdPerToken: model.input / 1e6, outputUsdPerToken: model.output / 1e6 } : undefined;
  }
  if (entry?.provider === "mammouth") {
    const model = MAMMOUTH_MODELS.find(model => model.id === entry.id);
    return model ? { inputUsdPerToken: model.inputPerMillion / 1e6,
      outputUsdPerToken: model.outputPerMillion / 1e6 } : undefined;
  }
  if (!entry || !REFLECTION_BEAM_PATTERN.test(entry.id) || entry.provider !== "openrouter") return undefined;
  const pricing = entry.catalogPricing;
  if (!pricing || ![pricing.inputUsdPerToken, pricing.outputUsdPerToken].every(
    rate => typeof rate === "number" && Number.isFinite(rate) && rate >= 0 && rate <= 1,
  )) return undefined;
  return pricing;
}

export const RETIRED_MODEL_IDS = new Set([
  "gemini-3.5-flash",
  "gpt-5-mini",
  "o4-mini",
  "o4-mini-openai",
]);

export const MODEL_REGISTRY: ModelInfo[] = [
  { id: "cheaperinference/gpt-5.6-luna", label: "CheaperInference Luna (paid)", provider: "cheaperinference", tier: "reasoning", description: "Owner-only paid wallet fallback after free/subscription lanes. Requests reserve bounded spend; ordinary shared daily admission retains owner/protected-workflow exceptions, not an independent $20 daily cap. Standard Chat Completions, not Pro; automatic selection requires the owner's exact opt-in policy.", capabilities: ["code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  { id: "auto", label: "Auto Select", provider: "replit", tier: "balanced", description: "Intelligently routes to the best model for each task", costClass: "free", trainingRegime: "unknown" },
  // Openference Auto Agent lane — catalog verified live 2026-08-22. Local ids
  // remain normalized; providers.ts maps them to the exact upstream spelling.
  { id: "openference/deepseek-v4-pro", label: "DeepSeek V4 Pro (Openference)", provider: "openference", tier: "powerful", description: "DeepSeek high-end reasoning and coding via the flat-rate Openference Auto Agent lane", capabilities: ["code", "tools"], costClass: "free", trainingRegime: "distilled" },
  { id: "openference/deepseek-v4-pro-0813", label: "DeepSeek V4 Pro 0813 (Openference)", provider: "openference", tier: "powerful", description: "DeepSeek V4 Pro snapshot via the flat-rate Openference Auto Agent lane", capabilities: ["code", "tools"], costClass: "free", trainingRegime: "distilled" },
  { id: "openference/deepseek-v4-flash-vision-exp", label: "DeepSeek V4 Flash Vision (Openference)", provider: "openference", tier: "powerful", description: "Long-context DeepSeek vision model via the flat-rate Openference Auto Agent lane", capabilities: ["vision", "code", "tools"], costClass: "free", trainingRegime: "distilled" },
  { id: "openference/kimi-k3", label: "Kimi K3 (Openference)", provider: "openference", tier: "powerful", description: "Kimi high-end reasoning model via the flat-rate Openference Auto Agent lane", capabilities: ["code", "tools"], costClass: "free", trainingRegime: "distilled" },
  { id: "openference/minimax-m3", label: "MiniMax M3 (Openference)", provider: "openference", tier: "powerful", description: "MiniMax high-end reasoning model via the flat-rate Openference Auto Agent lane", capabilities: ["code", "tools"], costClass: "free", trainingRegime: "distilled" },
  { id: "openference/qwen3.8-27b", label: "Qwen 3.8 27B (Openference)", provider: "openference", tier: "powerful", description: "Qwen reasoning model via the flat-rate Openference Auto Agent lane", capabilities: ["code", "tools"], costClass: "free", trainingRegime: "distilled" },
  { id: "openference/glm-5.4", label: "GLM 5.4 (Openference)", provider: "openference", tier: "reasoning", description: "GLM full-model upgrade via the existing flat-rate Openference lane; exact GLM-5.4 catalog identity verified December 3. Existing provider stop applies.", capabilities: ["code", "tools"], costClass: "free", trainingRegime: "unknown" },
  { id: "openference/glm-5.2", label: "GLM 5.2 (Openference)", provider: "openference", tier: "powerful", description: "GLM reasoning model via the flat-rate Openference Auto Agent lane", capabilities: ["code", "tools"], costClass: "free", trainingRegime: "distilled" },
  { id: "openference/ox-alpha", label: "Ox Alpha (Openference)", provider: "openference", tier: "powerful", description: "Long-context reasoning model via the flat-rate Openference Auto Agent lane", capabilities: ["code", "tools"], costClass: "free", trainingRegime: "unknown" },
  // ── OpenCode Go flat-rate subscription lane (active Go subscription, $0 marginal) ──
  { id: "opencode-go/glm-5.4", label: "GLM 5.4 (OpenCode Go)", provider: "opencode-go", tier: "powerful", description: "GLM 5.4 via OpenCode Go flat-rate subscription ($0 marginal, 0-day data retention); subject to rolling 5h/weekly/monthly Go quota windows", capabilities: ["code", "tools"], costClass: "free", trainingRegime: "unknown" },
  { id: "opencode-go/kimi-k3.1-pro", label: "Kimi K3.1 Pro (OpenCode Go)", provider: "opencode-go", tier: "powerful", description: "Kimi K3.1 Pro via OpenCode Go flat-rate subscription ($0 marginal, 0-day data retention); subject to Go quota windows", capabilities: ["vision", "code", "tools"], costClass: "free", trainingRegime: "rlvr" },
  { id: "opencode-go/kimi-k3", label: "Kimi K3 (OpenCode Go)", provider: "opencode-go", tier: "powerful", description: "Kimi K3 via OpenCode Go flat-rate subscription ($0 marginal, 0-day data retention); subject to Go quota windows", capabilities: ["vision", "code", "tools"], costClass: "free", trainingRegime: "rlvr" },
  { id: "opencode-go/glm-5.3-flash", label: "GLM 5.3 Flash (OpenCode Go)", provider: "opencode-go", tier: "fast", description: "GLM 5.3 Flash via OpenCode Go flat-rate subscription ($0 marginal, 0-day data retention); fast agent/tool workhorse", capabilities: ["vision", "code", "tools"], costClass: "free", trainingRegime: "distilled" },
  { id: "opencode-go/mimo-v2.6-pro", label: "MiMo V2.6 Pro (OpenCode Go)", provider: "opencode-go", tier: "reasoning", description: "MiMo V2.6 Pro via OpenCode Go flat-rate subscription ($0 marginal, 0-day data retention); subject to Go quota windows", capabilities: ["code", "tools"], costClass: "free", trainingRegime: "unknown" },
  { id: "opencode-go/muse-ember-1.1-free", label: "Muse Ember 1.1 Free (OpenCode Go)", provider: "opencode-go", tier: "fast", description: "Meta Muse Ember 1.1 promotional free execution model via OpenCode Go ($0 marginal, 1M ctx, minimal reasoning adapted); 30-day retention, avoid sensitive tenant data", capabilities: ["vision", "audio", "video", "code", "tools"], costClass: "free", trainingRegime: "unknown" },
  { id: "gpt-5.6-sol", label: "GPT-5.6 Sol", provider: "replit", tier: "powerful", description: "Latest OpenAI flagship (strongest 5.6 variant) — Profundo flat-rate route preferred; alternate metered routes require existing cost-policy authorization", capabilities: ["vision", "audio", "code", "tools"], costClass: "free", trainingRegime: "rlvr" },
  { id: "gpt-5.5", label: "GPT-5.5", provider: "replit", tier: "powerful", description: "Previous OpenAI flagship — retired from the flat-rate catalog; use only through a confirmed alternate provider", capabilities: ["vision", "audio", "code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  // ── Profundo flat-lane high-end expansion (verified live /v1/models 2026-08-14) ──
  { id: "gpt-5.6-luna", label: "GPT-5.6 Luna", provider: "replit", tier: "powerful", description: "OpenAI 5.6 variant (Luna) — served via Profundo flat $20/mo lane at $0 marginal", capabilities: ["vision", "code", "tools"], costClass: "free", trainingRegime: "rlvr" },
  { id: "gpt-5.6-terra", label: "GPT-5.6 Terra", provider: "replit", tier: "powerful", description: "OpenAI 5.6 variant (Terra) — retired from the flat-rate catalog; alternate-provider compatibility only", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  { id: "gpt-5.3-codex-spark", label: "GPT-5.3 Codex Spark", provider: "replit", tier: "powerful", description: "OpenAI coding specialist — retired from the flat-rate catalog; alternate-provider compatibility only", capabilities: ["code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  { id: "claude-sonnet-5", label: "Claude Sonnet 5", provider: "anthropic", tier: "powerful", description: "Anthropic newest mid-flagship — owner-only direct API jury lane with explicit opt-in and daily spend ceiling", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", provider: "anthropic", tier: "powerful", description: "Income-jury ordinary-request default via owner-funded direct Anthropic API; $2/M input, $10/M output. Scoped opt-in and ceiling required; no paid retry.", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5 (direct API)", provider: "anthropic", tier: "powerful", description: "Income-jury hard-request escalation selected before inference; owner-funded direct API, $4/M input, $20/M output. Not a subscription or global default.", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", provider: "anthropic", tier: "reasoning", description: "Anthropic Claude Sonnet 5.6 (released 2026-12-21) — primary reasoning model via Direct Anthropic API (1M context, 128K output, $2/M input, $10/M output, $0.10/M cache read).", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  { id: "claude-opus-5-6", label: "Claude Opus 5.6 (direct API)", provider: "anthropic", tier: "powerful", description: "Anthropic Claude Opus 5.6 (released 2026-12-21) — standing frontier jury seat via Direct Anthropic API (1M context, 128K output, $4/M input, $20/M output, $0.20/M cache read).", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", provider: "anthropic", tier: "fast", description: "Low-cost primary option for routine LLM work: summaries, extraction, classification, tool use and vision. 1M context; $0.10/M input, $0.50/M output up to 100K prompt tokens; $0.50/$2.50 above 100K. Existing subscription and paid-spend controls apply.", capabilities: ["vision", "code", "tools"], costClass: "cheap", trainingRegime: "unknown" },
  { id: "claude-haiku-4-5", label: "Claude Haiku 4.5", provider: "anthropic", tier: "fast", description: "Previous Haiku generation — prefer Haiku 5.5 for new routine LLM work; retained for compatibility", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "distilled" },
  { id: "minimax/minimax-m3.1-flash:free", label: "MiniMax M3.1 Flash (Promotional Free)", provider: "openrouter", tier: "powerful", description: "Released October 19, 2026; 1M context, vision, coding and tools. OpenRouter promotional free endpoint; rate limits and availability apply. MiniMax direct list prices: $0.15/M input, $0.60/M output, $0.015/M cached input. Selectable, not a default or jury promotion; quality not independently benchmarked.", capabilities: ["vision", "code", "tools"], costClass: "free", trainingRegime: "unknown" },
  { id: "minimax/minimax-m3", label: "MiniMax M3", provider: "openrouter", tier: "powerful", description: "MiniMax M3 OpenRouter compatibility option, distinct from the included Openference M3 route. Owner-selected M4 is available separately; no automatic paid promotion without a quality/cost comparison.", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  { id: "minimax/minimax-m4", label: "MiniMax M4 (Owner selected)", provider: "openrouter", tier: "powerful", description: "December 3 flagship; verified OpenRouter catalog December 4. Explicit owner-selected paid text/function-tools adapter, 1M context, platform output cap 32,768. $0.80/M input, $3.10/M output, $0.05/M cached input. Mandatory reasoning, no automatic promotion or uncertain replay. Included M3 and separate Flash routes unchanged. Catalog availability is not a successful inference or quality comparison.", capabilities: ["code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  { id: "xiaomi/mimo-v2.5-pro", label: "MiMo V2.5 Pro", provider: "openrouter", tier: "reasoning", description: "Xiaomi long-horizon reasoning and coding flagship — retired from the flat-rate catalog; alternate-provider compatibility only", capabilities: ["code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  { id: "qwen/qwen3.6-plus", label: "Qwen 3.6 Plus", provider: "openrouter", tier: "powerful", description: "Alibaba Qwen high-end — retired from the flat-rate catalog; alternate-provider compatibility only", capabilities: ["code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  { id: "qwen/qwen4-max", label: "Qwen4 Max", provider: "openrouter", tier: "powerful", description: "Alibaba flagship — verified OpenRouter option, 1M context, text/image/video input, reasoning, tools and structured outputs; $1.50/M input, $4.50/M output. Explicit paid selection, not an automatic default or standing-jury promotion. Operational output capped at 32K pending evaluation.", capabilities: ["vision", "video", "code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  { id: "mistralai/mistral-large", label: "Mistral Large", provider: "openrouter", tier: "powerful", description: "Mistral flagship — retired from the flat-rate catalog; alternate-provider compatibility only", capabilities: ["code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  { id: "moonshotai/kimi-k2.7-code", label: "Kimi K2.7 Code", provider: "openrouter", tier: "balanced", description: "Moonshot coding specialist — retired from the flat-rate catalog; alternate-provider compatibility only", capabilities: ["code", "tools"], costClass: "paid", trainingRegime: "distilled" },
  { id: "gpt-5.4", label: "GPT-5.4", provider: "replit", tier: "powerful", description: "Previous OpenAI flagship", capabilities: ["vision", "audio", "code", "tools"], costClass: "free", trainingRegime: "rlvr" },

  { id: "gpt-5", label: "GPT-5", provider: "replit", tier: "powerful", description: "Coding & instruction following (upgraded from GPT-4.1, Task 72)", capabilities: ["vision", "code", "tools"], costClass: "free", trainingRegime: "rlvr" },
  { id: "gpt-4.1-mini", label: "GPT-4.1 Mini", provider: "openai", tier: "balanced", description: "Balanced speed and intelligence", capabilities: ["vision", "code", "tools"], costClass: "free", trainingRegime: "rlvr" },
  { id: "gpt-6-luna", label: "GPT-6 Luna", provider: "openai", tier: "balanced", description: "OpenAI GPT-6 Luna — general metered workhorse (not owner-only). Direct OpenAI Standard: $0.10/M input, $0.01/M cached input, $0.125/M cache write, $0.50/M output; 2x input / 1.5x output above 272K input; shared $30/day paid-AI cap applies.", capabilities: ["vision", "code", "tools"], costClass: "cheap", trainingRegime: "unknown" },
  { id: "gpt-6-sol", label: "GPT-6 Sol", provider: "openai", tier: "powerful", description: "OpenAI GPT-6 premium reasoning model — deliberate high-risk or failed-verification escalation only; never the routine automatic workhorse", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  { id: "gpt-6-astra", label: "GPT-6 Astra", provider: "openai", tier: "powerful", description: "OpenAI GPT-6 Astra — best-reasoning owner-only finishing lane; Flex by default at official Batch rates, never automatic customer routing", capabilities: ["code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", provider: "openai", tier: "powerful", description: "Explicit owner selection for coding and professional work. Direct OpenAI Standard: $2/M input, $10/M output; long-context rates and shared paid-AI cap apply.", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  { id: "gpt-6.2-astra", label: "GPT-6.2 Astra", provider: "openai", tier: "powerful", description: "Explicit owner selection for difficult reasoning and final review. Direct OpenAI Standard: $8/M input, $40/M output; long-context rates and shared paid-AI cap apply.", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  { id: "gpt-6.3-astra", label: "GPT-6.3 Astra", provider: "openai", tier: "powerful", description: "Explicit owner selection for difficult reasoning and final review. Direct OpenAI Standard: $8/M input, $40/M output (assumed GPT-6.2 Astra rates); long-context rates and shared paid-AI cap apply.", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "unknown" },

  { id: "claude-opus-4-5", label: "Claude Opus 4 (Latest)", provider: "anthropic", tier: "powerful", description: "Latest Opus - most capable reasoning and coding", capabilities: ["vision", "code", "tools"], costClass: "free", trainingRegime: "rlvr" },
  { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", provider: "anthropic", tier: "powerful", description: "Extended thinking, hybrid reasoning", capabilities: ["vision", "code", "tools"], costClass: "free", trainingRegime: "rlvr" },
  { id: "claude-opus-4-6", label: "Claude Opus 4.6", provider: "anthropic", tier: "powerful", description: "Deep complex reasoning and coding", capabilities: ["vision", "code", "tools"], costClass: "free", trainingRegime: "rlvr" },
  { id: "claude-opus-4-7", label: "Claude Opus 4.7", provider: "anthropic", tier: "powerful", description: "1M context, 128K output, hi-res vision, xhigh effort, adaptive thinking; +13% over 4.6 on coding bench (superseded as flagship by 4.8)", capabilities: ["vision", "code", "tools"], costClass: "free", trainingRegime: "rlvr" },
  { id: "claude-opus-4-8", label: "Claude Opus 4.8", provider: "anthropic", tier: "powerful", description: "1M context, 128K output, hi-res vision, xhigh effort, adaptive thinking; supersedes Opus 4.7 (superseded as flagship by Opus 5, Bob 2026-07-24)", capabilities: ["vision", "code", "tools"], costClass: "free", trainingRegime: "rlvr" },
  { id: "claude-opus-5", label: "Claude Opus 5", provider: "anthropic", tier: "powerful", description: "DEFAULT Anthropic flagship (Bob 2026-07-24) — verified live on api.anthropic.com /models 2026-07-24; 1M context, 128K output; $5/$25 per M (live OpenRouter rate, same as Opus 4.8); supersedes Opus 4.8; covered by the Claude Runner flat-rate lane", capabilities: ["vision", "code", "tools"], costClass: "free", trainingRegime: "rlvr" },
  { id: "claude-fable-5", label: "Claude Fable 5", provider: "anthropic", tier: "powerful", description: "LAST-RESORT super-expert escalation ONLY — Profundo flat-rate route is available, but this model remains excluded from automatic proposer, aggregator, and frontier defaults.", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  { id: "claude-fable-5-1", label: "Claude Fable 5.1", provider: "anthropic", tier: "powerful", description: "Previous Fable generation — owner-only explicit final-decision option; 1M context, 128K output, direct API billing at $10/M input and $50/M output with $0.25/M cache reads; never automatic customer routing", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2 (owner escalation)", provider: "anthropic", tier: "powerful", description: "Owner-only explicit complex-reasoning escalation, not an automatic default. 1M context, 128K output, $8/M input and $40/M output; 30-day provider retention, not zero retention. Shared paid-AI budget applies.", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "unknown" },

  // Grok 4.7 uses xAI direct; older Grok variants below retain their OpenRouter routes.

  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen (Free Developer Tier)", provider: "google", tier: "powerful", description: "Google Gemini 4 Hydrogen on the free developer tier ($0 in/out via dedicated GEMINI_HYDROGEN_API_KEY; 1M context, 65K output, thinking-budget adapted). Free tier is rate-limited and Google may use free-tier prompts to improve products — avoid sensitive tenant data. GEMINI_HYDROGEN_DISABLED=1 pauses this lane.", capabilities: ["vision", "code", "tools"], costClass: "free", trainingRegime: "unknown" },
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon (high-end direct API)", provider: "google", tier: "powerful", description: "Explicit owner-only high-end reasoning via a dedicated Google API key; not an automatic default. 1M context, account-verified 32K output. $2/$10 per million input/output through November 2026, then $4/$20. Shared paid-AI cap; no automatic paid retry.", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  { id: "gemini-3.5-flash", label: "Gemini 3.5 Flash", provider: "google", tier: "powerful", description: "FLAGSHIP Google model (Google I/O 2026-05-19) — frontier intelligence + action, excels at long-horizon agentic tasks and coding; promoted to high-end tier in R125+3.7 pending Gemini 3.5 Pro release. METERED — NOT on the free Replit modelfarm lane; bills the Google API key (~$0.12/call). Reserve for complex work / the jury; cheap autonomous work uses gemini-2.5-flash.", capabilities: ["vision", "audio", "video", "code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  { id: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro", provider: "google", tier: "powerful", description: "Agentic multimodal reasoning model — retired from the flat-rate catalog; direct Google route is metered", capabilities: ["vision", "audio", "video", "code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  { id: "gemini-3-pro-preview", label: "Gemini 3 Pro", provider: "google", tier: "powerful", description: "Powerful agentic model and vibe-coding", capabilities: ["vision", "audio", "video", "code", "tools"], costClass: "free", trainingRegime: "rlvr" },
  { id: "gemini-3-flash-preview", label: "Gemini 3 Flash", provider: "google", tier: "balanced", description: "Hybrid reasoning, good for daily use and high-volume", capabilities: ["vision", "audio", "video", "code", "tools"], costClass: "free", trainingRegime: "rlvr" },
  { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", provider: "google", tier: "balanced", description: "Fast and capable, great cost-to-quality ratio", capabilities: ["vision", "audio", "code", "tools"], costClass: "free", trainingRegime: "rlvr" },

  { id: "google/gemini-3.7-flash", label: "Gemini 3.7 Flash", provider: "openrouter", tier: "powerful", description: "High-quality Gemini evaluator and final-rework model. Metered through OpenRouter at $0.75/M input and $3.75/M output; use this rather than Gemini 2.5 or 3.5 in evaluator roles.", capabilities: ["vision", "audio", "video", "code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  // Official publisher docs + live OpenRouter catalog verified 2026-10-04.
  // Optional metered selections only; not mapped onto the flat subscription.
  { id: "anthropic/claude-opus-5.5", label: "Claude Opus 5.5", provider: "openrouter", tier: "powerful", description: "Optional metered Claude Opus 5.5 via OpenRouter; 1M context, 128K output, always-on adaptive thinking. $4/M input and $20/M output. Forced tool choice is unsupported; use automatic tool selection. Existing cost authorization still applies; not an automatic default.", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  { id: "google/gemini-3.8-flash", label: "Gemini 3.8 Flash", provider: "openrouter", tier: "powerful", description: "Optional metered Gemini 3.8 Flash via OpenRouter; 1,048,576-token context and 65,536-token output. $0.75/M input and $3.75/M output. Existing cost authorization still applies; not an automatic default.", capabilities: ["vision", "audio", "video", "code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  { id: "google/gemini-4-neon", label: "Gemini 4 Neon", provider: "openrouter", tier: "powerful", description: "Google Gemini 4 Neon via OpenRouter; 1,048,576-token context and 65,536-token output ($3/M input, $15/M output including thinking). Standing frontier jury Seat 3.", capabilities: ["vision", "audio", "video", "code", "tools"], costClass: "paid", trainingRegime: "rlvr" },

  { id: "sonar-pro", label: "Sonar Pro", provider: "perplexity", tier: "powerful", description: "Deep web research with citations", costClass: "paid", trainingRegime: "sft" },
  { id: "sonar", label: "Sonar", provider: "perplexity", tier: "balanced", description: "Fast web search with citations", costClass: "paid", trainingRegime: "sft" },
  { id: "sonar-reasoning-pro", label: "Sonar Reasoning Pro", provider: "perplexity", tier: "reasoning", description: "Multi-step research with reasoning", costClass: "paid", trainingRegime: "rlvr" },
  { id: "sonar-deep-research", label: "Sonar Deep Research", provider: "perplexity", tier: "powerful", description: "Exhaustive multi-source research", costClass: "paid", trainingRegime: "sft" },

  { id: "xiaomi/mimo-v2-flash", label: "MiMo V2 Flash", provider: "openrouter", tier: "balanced", description: "#1 open-source SWE-bench, 309B MoE (15B active), 256K ctx, hybrid thinking — $0.09/M in", capabilities: ["code", "tools"], costClass: "cheap", trainingRegime: "distilled" },
  { id: "xiaomi/mimo-v2-omni", label: "MiMo V2 Omni", provider: "openrouter", tier: "powerful", description: "Frontier omni-modal — image/video/audio input, visual grounding, agentic tool use — $0.40/M in", capabilities: ["vision", "audio", "video", "code", "tools"], costClass: "cheap", trainingRegime: "distilled" },

  { id: "x-ai/grok-4.20-multi-agent", label: "Grok 4.20 Multi-Agent", provider: "openrouter", tier: "powerful", description: "xAI flagship multi-agent orchestration — 2M ctx, purpose-built for parallel sub-agent coordination, $1.25/M in $2.50/M out — VisionClaw top-end workhorse for parallel project execution", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  { id: "grok-4.7", label: "Grok 4.7", provider: "xai", tier: "powerful", description: "xAI direct frontier model for coding and agentic work — 500K context, tools and reasoning; metered $2/M input and $6/M output below 200K prompt tokens (2× above)", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  // Verified live 2026-07-11: 200 chat completion on api.x.ai direct (emits reasoning_tokens) AND listed on OpenRouter (500K ctx, $2/$6). Routed via OpenRouter per R81 Grok consolidation.
  { id: "x-ai/grok-4.6", label: "Grok 4.6", provider: "openrouter", tier: "powerful", description: "xAI newest flagship reasoning model (verified live 2026-08-12) — 500K ctx, $2/M in $6/M out, significant benchmark jump over 4.5 at the same price. For parallel multi-agent orchestration or >500K context keep using grok-4.20-multi-agent (2M ctx, cheaper at $1.25/$2.50 per M)", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  { id: "x-ai/grok-4.5", label: "Grok 4.5", provider: "openrouter", tier: "powerful", description: "xAI previous flagship reasoning model (superseded by grok-4.6 at the same price 2026-08-12; alternate-provider fallback only) — 500K ctx, $2/M in $6/M out", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  // xAI direct Grok build model — verified live on api.x.ai 2026-06-05 (in /v1/models list, 200 chat completion, emits reasoning_content). Routes via XAI_API_KEY direct path in getClientForModel.
  { id: "grok-build-0.1", label: "Grok Build 0.1", provider: "xai", tier: "reasoning", description: "xAI Grok build model — reasoning + agentic coding, emits reasoning_content; direct xAI API (XAI_API_KEY). Verified live 2026-06-05", capabilities: ["code", "tools"], costClass: "paid", trainingRegime: "rlvr" },

  // Verified in OpenRouter's live catalog 2026-09-12. Replaces the retired V4 Pro 0813,
  // V4 Flash, and V4 Flash Vision routes with native multimodal V4.1.
  { id: "deepseek/deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", provider: "openrouter", tier: "powerful", description: "DeepSeek's new multimodal agentic flagship — 1,048,576-token context, strong coding/terminal/long-horizon benchmarks, $0.15/M input and $0.60/M output", capabilities: ["vision", "code", "tools"], costClass: "cheap", trainingRegime: "distilled" },
  { id: "deepseek/deepseek-v3.2", label: "DeepSeek V3.2", provider: "openrouter", tier: "powerful", description: "GPT-5 class reasoning, sparse attention, 164K ctx — $0.269/M in", capabilities: ["code", "tools"], costClass: "cheap", trainingRegime: "distilled" },
  { id: "deepseek/deepseek-r1", label: "DeepSeek R1", provider: "openrouter", tier: "reasoning", description: "Deep reasoning model — top math/code benchmarks", capabilities: ["code"], costClass: "cheap", trainingRegime: "rlvr" },

  // Full GLM-5.3 work upgrades to GLM-5.4 within its existing provider.
  // The direct Z.AI jury pin remains owner-funded and permission/budget gated.
  // Generic selection retains the OpenRouter/free-substitution policy.
  // A pinned Z.AI jury request never silently becomes a different provider.
  { id: "z-ai/glm-5.4", label: "GLM 5.4", provider: "openrouter", tier: "powerful", description: "Full GLM-5.3 replacement. Existing owner-funded direct Z.AI jury pin; $1.40/M input, $4.40/M output, shared paid budget. Generic routing retains its previous policy.", capabilities: ["code", "tools"], costClass: "cheap", trainingRegime: "unknown" },
  // Evaluation-only: live OpenRouter catalog verified 2026-08-28. Keep out of
  // defaults/tiers until Hermes tool-use and multimodal evaluations pass.
  { id: "z-ai/glm-5.3-flash", label: "GLM 5.3 Flash (Evaluation)", provider: "openrouter", tier: "fast", description: "Z.ai fast agent model — 1.31M context, text/image/video input, $0.075/M input and $0.25/M output on OpenRouter; explicit evaluation selection only, not a default route", capabilities: ["vision", "video", "code", "tools"], costClass: "cheap", trainingRegime: "distilled" },
  { id: "tencent/hy4-preview", label: "Hy4 Preview (Evaluation)", provider: "openrouter", tier: "powerful", description: "Tencent 770B MoE (49B active) coding and agent model — 1M context, $0.834/M input and $2.501/M output on OpenRouter; explicit owner evaluation only, not a default route", capabilities: ["code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  { id: "stealth/union-alpha", label: "Union Alpha (Synthetic Evaluation)", provider: "openrouter", tier: "powerful", description: "Anonymous OpenRouter preview model for bounded synthetic coding and tool-use evaluation only; prompts may be retained by the provider", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  { id: "z-ai/glm-5.2", label: "GLM 5.2", provider: "openrouter", tier: "powerful", description: "Z.ai flagship (OpenRouter default GLM as of 2026-06-23) — top-tier reasoning + agentic coding, 1M context — $0.966/M in / $3.036/M out", capabilities: ["vision", "code", "tools"], costClass: "cheap", trainingRegime: "distilled" },
  { id: "z-ai/glm-5.1", label: "GLM 5.1", provider: "openrouter", tier: "powerful", description: "Zhipu (previous flagship) — strong reasoning, low hallucination, 202K ctx — $0.95/M in", capabilities: ["vision", "code", "tools"], costClass: "cheap", trainingRegime: "distilled" },
  { id: "z-ai/glm-4.5-air:free", label: "GLM 4.5 Air (Free)", provider: "openrouter", tier: "balanced", description: "Free Zhipu model — solid quality for zero cost, 131K ctx", capabilities: ["code", "tools"], costClass: "free", trainingRegime: "distilled" },

  { id: "google/gemma-4-31b-it", label: "Gemma 4 31B", provider: "openrouter", tier: "balanced", description: "Google 31B dense, Apache 2.0, 256K ctx, multimodal, reasoning mode — $0.14/M in", capabilities: ["vision", "code", "tools"], costClass: "cheap", trainingRegime: "distilled" },

  { id: "z-ai/glm-5", label: "GLM-5", provider: "openrouter", tier: "powerful", description: "Z.ai (previous flagship) — #1 Chatbot Arena, agentic planning, 80K ctx — $0.72/M in", capabilities: ["vision", "code", "tools"], costClass: "cheap", trainingRegime: "distilled" },
  { id: "z-ai/glm-4.7-flash", label: "GLM-4.7 Flash", provider: "openrouter", tier: "fast", description: "30B agentic coder — retired from the flat-rate catalog; low-cost alternate-provider route only", capabilities: ["code", "tools"], costClass: "cheap", trainingRegime: "distilled" },

  { id: "nvidia/nemotron-3-super-120b-a12b", label: "Nemotron 3 Super", provider: "openrouter", tier: "powerful", description: "120B MoE (12B active), 1M ctx, Mamba-Transformer hybrid — $0.085/M in / $0.40/M out; preferred cheap-capable OpenRouter fallback", capabilities: ["code", "tools"], costClass: "cheap", trainingRegime: "distilled" },
  // Verified live on OpenRouter 2026-07-17: 1M ctx, $0/$0 free tier, text-only, 65K max completion.
  { id: "nvidia/nemotron-3-ultra-550b-a55b:free", label: "Nemotron 3 Ultra (Free)", provider: "openrouter", tier: "powerful", description: "NVIDIA flagship 550B MoE (55B active) — 1M ctx, Mamba-Transformer hybrid, frontier-class reasoning — FREE tier (paid variant is $0.60/M in $3.60/M out). Standing registry option, NOT in the standing jury or $0 tier routing", capabilities: ["code", "tools"], costClass: "free", trainingRegime: "distilled" },

  { id: "moonshotai/kimi-k2.6", label: "Kimi K2.6", provider: "openrouter", tier: "powerful", description: "1T MoE, 262K ctx, 1500 parallel tools, vision + agent swarm — $0.60/M in", capabilities: ["vision", "tools"], costClass: "cheap", trainingRegime: "distilled" },
  // Kimi-K3 — verified live on OpenRouter 2026-07-16 (1M ctx, $3/M in $15/M out).
  // FRONTIER RESERVE ONLY (Bob 2026-07-16): NOT in the standing jury/tier routing —
  // fires solely as backfill when a main-round frontier proposer fails (see
  // FRONTIER_RESERVE in server/moa.ts). Priced like a flagship; keep out of
  // high-volume lanes.
  { id: "moonshotai/kimi-k3", label: "Kimi K3", provider: "openrouter", tier: "powerful", description: "Moonshot flagship (Jul 2026) — 1M ctx, frontier-class reasoning — $3/M in $15/M out. RESERVE proposer only, not standing-jury", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  // Owner-requested high-end options; exact OpenRouter IDs verified 2026-10-24.
  // Keep subscription aliases, standing jury and automatic defaults unchanged.
  { id: "moonshotai/kimi-k3.1-pro", label: "Kimi K3.1 Pro", provider: "openrouter", tier: "powerful", description: "Moonshot agentic reasoning and coding flagship — 1M context, vision, tools and structured outputs. Conservative platform tariff remains $2/M input, $10/M output, $0.20/M cached input, not the lower December 4 catalog quote. Selectable high-end option, not an automatic default or standing-jury promotion; independent quality comparison and endpoint-wide tariff refresh pending.", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "rlvr" },
  { id: "mistralai/mistral-large-4-0", label: "Mistral Large 4", provider: "openrouter", tier: "powerful", description: "Mistral Large 4 public preview — 1M context, multimodal reasoning, coding, tools and structured outputs; $1.36/M input, $4.18/M output, $0.14/M cached input. Selectable high-end option, not an automatic default or standing-jury promotion; independent quality comparison pending.", capabilities: ["vision", "code", "tools"], costClass: "paid", trainingRegime: "unknown" },

  { id: "inclusionai/ling-2.6-1t:free", label: "Ling-2.6-1T (Free)", provider: "openrouter", tier: "powerful", description: "Ant Group/InclusionAI 1T MoE — non-reasoning execution-first design, 262K ctx, optimized for useful-intelligence-per-token (skips chain-of-thought narration), strong agent/tool-call workloads — FREE", capabilities: ["code", "tools"], costClass: "free", trainingRegime: "distilled" },
  { id: "inclusionai/ling-2.6-flash", label: "Ling-2.6 Flash", provider: "openrouter", tier: "fast", description: "InclusionAI flash variant — 262K ctx, ultra-cheap ($0.08/M in, $0.24/M out), execution-first non-reasoning, ideal for high-volume agent loops", capabilities: ["code", "tools"], costClass: "cheap", trainingRegime: "distilled" },
  { id: "meta-llama/llama-4-maverick", label: "Llama 4 Maverick", provider: "openrouter", tier: "powerful", description: "Meta open-source flagship — vision + tools, Apache 2.0", capabilities: ["vision", "code", "tools"], costClass: "cheap", trainingRegime: "base" },
  ...MAMMOUTH_MODELS.map(model => ({
    id: model.id, label: model.label, provider: "mammouth", tier: model.tier,
    description: `Owner-selected Mammouth API credits, not unlimited subscription usage. Upper-bound rates: $${model.inputPerMillion}/M input, $${model.outputPerMillion}/M output. No automatic routing or jury replacement.`,
    capabilities: ["code", "tools"] as ("code" | "tools")[], costClass: "paid" as const,
  })),
  ...META_MODELS.map(model => ({
    id: model.id, label: model.label, provider: "meta-direct", tier: model.tier,
    description: `Owner-funded direct Meta API. $${model.input}/M input, $${model.output}/M output. Existing shared $20 daily paid-AI ceiling. ${model.upstream.endsWith("-contributor") ? "Owner approved Meta training use for simple tasks." : "Standard private mode."}`,
    capabilities: ["vision", "code", "tools"] as ("vision" | "code" | "tools")[], costClass: "paid" as const,
  })),
  // Standard (non-contributor) 1.3 verified in OpenRouter's catalog 2026-10-07.
  { id: "meta/muse-ember-1.1:free", label: "Muse Ember 1.1 (Promotional Free)", provider: "openrouter", tier: "fast", description: "Meta Muse Ember 1.1 promotional free execution model via OpenRouter ($0/$0, 1M ctx, tools + structured outputs + multimodal, minimal reasoning adapted). Auto-rotates out when promo expires; 30-day retention — non-sensitive workloads only.", capabilities: ["vision", "audio", "video", "code", "tools"], costClass: "free", trainingRegime: "unknown" },
  { id: "meta/muse-spark-1.3", label: "Muse Spark 1.3", provider: "openrouter", tier: "powerful", description: "Meta Muse Spark 1.3 — 1M ctx, $1.25/M in $4.25/M out. Metered model option; NOT in the standing jury or $0 tier routing", capabilities: ["code", "tools"], costClass: "paid", trainingRegime: "unknown" },
  // Retain 1.1 for saved conversations; new selections can use 1.3 above.
  { id: "meta/muse-spark-1.1", label: "Muse Spark 1.1", provider: "openrouter", tier: "powerful", description: "Meta Muse Spark 1.1 (Jul 2026) — 1M ctx, $1.25/M in $4.25/M out. Mid-priced metered flagship-class model; standing registry option, NOT in the standing jury or $0 tier routing", capabilities: ["code", "tools"], costClass: "paid", trainingRegime: "rlvr" },

  // R125+52.40 (Bob 2026-06-16) — OpenRouter Fusion: managed multi-model
  // deliberation (panel answers in parallel → judge compares → final model
  // synthesizes), OpenRouter's hosted equivalent of our native ensemble_query/
  // jury. Registered as an OPTIONAL backend reference for deep-research /
  // expert-critique prompts ONLY (the "cost of being wrong > a few extra
  // completions" case) — NOT a default proposer/aggregator. METERED: bills the
  // OPENROUTER_API_KEY at the SUM of every panel member + judge + final
  // completion (no free lane), so the $0-policy guard in getClientForModel
  // substitutes it away by default; a caller must pass { costExemptLane: true }
  // (or run with ALLOW_METERED_LLM=true) to actually invoke it, and MUST read
  // the real cost from the response's usage.cost (the token-based estimate is
  // meaningless for a meta-model). Evaluate via scripts/fusion-vs-moa-ab.ts.
  { id: "openrouter/fusion", label: "OpenRouter Fusion (panel+judge)", provider: "openrouter", tier: "powerful", description: "Managed multi-model deliberation — a panel answers in parallel, a judge compares them, a final model synthesizes. Optional deep-research backend reference; metered (sum of all underlying completions), not a default proposer.", capabilities: ["code", "tools"], costClass: "paid", trainingRegime: "unknown" },
];

// The static declarations retain catalog provenance, not dispatch permission.
// Apply this before every consumer and again before accepting runtime additions.
for (let index = MODEL_REGISTRY.length - 1; index >= 0; index--) {
  const id = MODEL_REGISTRY[index].id;
  if (RETIRED_MODEL_IDS.has(id) || modelRetirement(id)) {
    RETIRED_MODEL_IDS.add(id);
    MODEL_REGISTRY.splice(index, 1);
  }
}

// R110.11.2 — Auto-add overlay. The catalog watcher in server/model-catalog.ts
// writes new entries (matching MODEL_AUTOADD_WATCHLIST patterns) to
// data/model-registry-overlay.json so models like ERNIE 5.1 get into the
// registry the moment they appear on OpenRouter, without a code edit. Loaded
// once at module init; appended via push() (binding stays const, contents
// grow). Failures are loud-warned, not swallowed — a corrupt overlay file
// MUST surface so we know auto-add is silently broken.
try {
  const overlayPath = path.join(process.cwd(), "data", "model-registry-overlay.json");
  if (fs.existsSync(overlayPath)) {
    const raw = fs.readFileSync(overlayPath, "utf8").trim();
    if (raw.length > 0) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        let added = 0;
        for (const entry of parsed) {
          if (!entry || typeof entry !== "object") continue;
          if (typeof entry.id !== "string" || typeof entry.label !== "string" || typeof entry.provider !== "string" || typeof entry.tier !== "string") continue;
          if (RETIRED_MODEL_IDS.has(entry.id) || modelRetirement(entry.id)) {
            console.warn("[providers] Runtime catalog entry excluded by retirement policy");
            continue;
          }
          if (REFLECTION_BEAM_PATTERN.test(entry.id) && !getCatalogModelPricing(entry)) {
            console.warn("[providers] Beam overlay entry skipped: validated catalog pricing is required");
            continue;
          }
          if (MODEL_REGISTRY.some(m => m.id === entry.id)) continue;
          MODEL_REGISTRY.push(entry as ModelInfo);
          added++;
        }
        if (added > 0) {
          console.log(`[providers] R110.11.2 overlay: appended ${added} auto-added model(s) to MODEL_REGISTRY`);
        }
      } else {
        console.warn(`[providers] overlay file ${overlayPath} is not a JSON array — ignored`);
      }
    }
  }
} catch (err: any) {
  console.warn(`[providers] R110.11.2 overlay load failed (auto-added models NOT loaded): ${err?.message || err}`);
}

// R77.5 — KisMATH-derived helper. Returns true if the model is "exploratory" (not RLVR-collapsed) —
// useful when the router needs to pick a proposer for ensembling, debate, or open-ended reasoning.
export function isExplorationFriendly(modelId: string): boolean {
  const m = MODEL_REGISTRY.find(x => x.id === modelId);
  if (!m) return false;
  // RLVR collapses the answer distribution (KisMATH fig. 7-9), making it a poor exploration source.
  return m.trainingRegime !== "rlvr";
}

export function isModelMultimodal(modelId: string): boolean {
  const model = MODEL_REGISTRY.find(m => m.id === modelId);
  return !!(model?.capabilities?.includes("vision"));
}

export function getMultimodalModelsForTier(tier: "fast" | "balanced" | "powerful" | "reasoning"): ModelInfo[] {
  return MODEL_REGISTRY.filter(
    m =>
      m.tier === tier &&
      m.capabilities?.includes("vision") &&
      !RETIRED_MODEL_IDS.has(m.id) &&
      !isSyntheticEvaluationModel(m.id),
  );
}

export const MODEL_MAX_OUTPUT: Record<string, number> = {
  "gemini-4-hydrogen": 65536,
  "gemini-4-carbon": 32768,
  "mammouth/glm-5.3-flash": 8192,
  "mammouth/mistral-large-4": 8192,
  "claude-opus-4-5": 16384,
  "claude-sonnet-4-6": 65536,
  "claude-opus-4-6": 65536,
  "claude-opus-4-7": 131072,
  "claude-opus-4-8": 131072,
  "claude-opus-5": 131072,
  "anthropic/claude-opus-5.5": 128000,
  "google/gemini-3.8-flash": 65536,
  "google/gemini-4-neon": 65536,
  "claude-fable-5": 131072,
  "claude-fable-5-1": 131072,
  "claude-fable-5-2": 128000,
  "gpt-5.6-sol": 65536,
  "gpt-5.6-luna": 65536,
  "gpt-5.6-terra": 65536,
  "gpt-5.3-codex-spark": 65536,
  "claude-sonnet-5": 65536,
  "claude-sonnet-5-5": 128000,
  "claude-opus-5-5": 128000,
  "claude-sonnet-5-6": 128000,
  "claude-opus-5-6": 128000,
  "claude-haiku-4-5": 32768,
  "claude-haiku-5-5": 128000,
  "cheaperinference/gpt-5.6-luna": 8192,
  "openference/deepseek-v4-pro": 384000,
  "openference/deepseek-v4-pro-0813": 384000,
  "openference/deepseek-v4-flash-vision-exp": 384000,
  "openference/kimi-k3": 131072,
  "openference/minimax-m3": 131072,
  "openference/qwen3.8-27b": 65536,
  "openference/glm-5.4": 128000,
  "openference/glm-5.2": 128000,
  "openference/ox-alpha": 131072,
  "minimax/minimax-m3": 32768,
  "minimax/minimax-m4": 32768,
  "minimax/minimax-m3.1-flash:free": 32768,
  "qwen/qwen3.6-plus": 32768,
  "qwen/qwen4-max": 32768,
  "mistralai/mistral-large": 32768,
  "moonshotai/kimi-k2.7-code": 32768,
  "gpt-5.5": 65536,
  "gpt-5.4": 32768,
  "gpt-5": 65536,
  "gpt-4.1": 32768,
  "gpt-4.1-mini": 32768,
  "o4-mini": 65536,
  "o4-mini-openai": 65536,
  "gemini-3.5-flash": 65536,
  "gemini-3-flash-preview": 65536,
  "gemini-3-pro-preview": 65536,
  "gemini-3.1-pro-preview": 65536,
  "gemini-2.5-flash": 65536,
  "xiaomi/mimo-v2-flash": 65536,
  "xiaomi/mimo-v2-omni": 65536,
  "xiaomi/mimo-v2.5-pro": 131072,
  "x-ai/grok-4.20-multi-agent": 131072,
  "grok-4.7": 65536,
  "x-ai/grok-4.6": 65536,
  "x-ai/grok-4.5": 65536,
  "grok-build-0.1": 65536,
  "deepseek/deepseek-v4.1-flash": 384000,
  "deepseek/deepseek-v3.2": 32768,
  "deepseek/deepseek-r1": 32768,
  "z-ai/glm-5.4": 128000,
  "z-ai/glm-5.3-flash": 131072,
  "tencent/hy4-preview": 64000,
  "stealth/union-alpha": 32768,
  "z-ai/glm-5.2": 32768,
  "z-ai/glm-5.1": 32768,
  "z-ai/glm-4.5-air:free": 16384,
  "google/gemma-4-31b-it": 32768,
  "z-ai/glm-5": 32768,
  "z-ai/glm-4.7-flash": 16384,
  "nvidia/nemotron-3-super-120b-a12b": 32768,
  "nvidia/nemotron-3-ultra-550b-a55b:free": 32768,
  "moonshotai/kimi-k2.6": 32768,
  "moonshotai/kimi-k3": 32768,
  "moonshotai/kimi-k3.1-pro": 32768,
  "mistralai/mistral-large-4-0": 32768,
  "meta-llama/llama-4-maverick": 16384,
  "meta/muse-ember-1.1:free": 32768,
  "meta/muse-spark-1.1": 32768,
  "meta/muse-spark-1.3": 32768,
  "opencode-go/glm-5.4": 32768,
  "opencode-go/kimi-k3.1-pro": 32768,
  "opencode-go/kimi-k3": 32768,
  "opencode-go/glm-5.3-flash": 32768,
  "opencode-go/mimo-v2.6-pro": 32768,
  "opencode-go/muse-ember-1.1-free": 32768,
  "gpt-6-luna": 128000,
  "gpt-6-sol": 128000,
  "gpt-6-astra": 128000,
  "gpt-6.2-sol": 128000,
  "gpt-6.2-astra": 128000,
  "gpt-6.3-astra": 128000,
  "sonar": 16384,
  "sonar-pro": 16384,
  "sonar-reasoning-pro": 16384,
  "sonar-deep-research": 16384,
};

export function isOwnerOnlyFinalDecisionModel(modelId: string): boolean {
  return (
    modelId.startsWith("meta-direct/") ||
    modelId.startsWith("mammouth/") ||
    modelId.startsWith("cheaperinference/") ||
    modelId === "gpt-6-astra" ||
    isGpt62Model(modelId) ||
    isGpt63Model(modelId) ||
    modelId === "claude-fable-5-1" ||
    modelId === "claude-fable-5-2" ||
    modelId === "gemini-4-carbon" ||
    modelId === "minimax/minimax-m4" ||
    modelId === "tencent/hy4-preview"
  );
}

const SYNTHETIC_EVALUATION_MODEL_IDS = new Set([
  "stealth/union-alpha",
]);

export function isSyntheticEvaluationModel(modelId: string): boolean {
  return SYNTHETIC_EVALUATION_MODEL_IDS.has(modelId);
}

export function getMaxOutputTokens(modelId: string): number {
  modelId = upgradeGlmModel(modelId);
  if (metaModel(modelId)) return META_MAX_OUTPUT;
  if (modelId.startsWith("cheaperinference/")) return 8192;
  return MODEL_MAX_OUTPUT[modelId] || 16384;
}

// The selected registry entry can be remapped to a different provider/model by
// the metered-cost policy. Never send the selected model's output ceiling to
// the actual model (e.g. DeepSeek 384k -> GPT 32k).
export function getRoutedMaxOutputTokens(requestedModelId: string, actualModelId: string): number {
  if (metaModel(actualModelId)) return META_MAX_OUTPUT;
  if (requestedModelId.startsWith("cheaperinference/")) return 8192;
  if (!actualModelId || actualModelId === requestedModelId) return getMaxOutputTokens(requestedModelId);
  if (MODEL_MAX_OUTPUT[actualModelId]) return MODEL_MAX_OUTPUT[actualModelId];
  // Some providers report the same model under an unprefixed display name.
  // Reuse its registry ceiling only when the model name actually matches.
  const leaf = requestedModelId.split("/").at(-1)?.toLowerCase().replace(/[^a-z0-9]/g, "");
  const reported = actualModelId.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (leaf && leaf === reported) return getMaxOutputTokens(requestedModelId);
  return 16384; // Unknown remap: don't forward a larger unrelated model limit.
}

export const TIER_COST_ESTIMATES: Record<string, { inputPer1M: number; outputPer1M: number }> = {
  fast: { inputPer1M: 0.10, outputPer1M: 0.40 },
  balanced: { inputPer1M: 0.40, outputPer1M: 1.60 },
  powerful: { inputPer1M: 3.00, outputPer1M: 12.00 },
  reasoning: { inputPer1M: 1.10, outputPer1M: 4.40 },
};
