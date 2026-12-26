import { db } from "../db";
import { agentCostLedger } from "@shared/schema";
import { eq, and, gte, sql } from "drizzle-orm";

import { logSilentCatch } from "../lib/silent-catch";
import { INCOME_CLAUDE_COST_PER_1K } from "../lib/income-claude-route";
import { MODEL_REGISTRY, getCatalogModelPricing } from "../model-registry";
import { carbonUsageCost } from "../lib/gemini-carbon";
import { GPT_62_STANDARD_RATES, isGpt62Model } from "../lib/gpt-6-2";
import { GPT_63_STANDARD_RATES, isGpt63Model } from "../lib/gpt-6-3";
const MODEL_COST_PER_1K: Record<string, { in: number; out: number }> = {
  // Exact OpenRouter catalog 2026-12-04, USD/1K. No volume/promo assumption.
  "minimax/minimax-m4": { in: 0.0008, out: 0.0031 },
  ...GPT_62_STANDARD_RATES,
  ...GPT_63_STANDARD_RATES,
  // Gemini 4 Hydrogen — free developer tier via dedicated GEMINI_HYDROGEN_API_KEY ($0 in/out).
  "gemini-4-hydrogen": { in: 0, out: 0 },
  // OpenRouter live catalog, 2026-10-15. Report reservations use the higher
  // post-intro $4/$20/M ceiling, NOT this $2/$10/M usage estimate.
  "google/gemini-4-argon": { in: 0.002, out: 0.010 },
  "google/gemini-4-neon": { in: 0.003, out: 0.015 },
  "gpt-5.1": { in: 0.00125, out: 0.010 },
  "gpt-5.4": { in: 0.0025, out: 0.015 },
  // Platform default since the Sol migration. Keep this verified OpenRouter rate
  // in lockstep with resource-predictor and insights-engine.
  "gpt-5.6-sol": { in: 0.002, out: 0.010 },
  // GPT-6 Luna/Sol official OpenAI short-context rates, verified 2026-09-22.
  // Cache reads are 10% of standard input. Above 272K input, the full request
  // receives 2x input and 1.5x output multipliers, matching Astra.
  "gpt-6-luna": { in: 0.0001, out: 0.0005 },
  "gpt-6-sol": { in: 0.002, out: 0.010 },
  // GPT-6 Astra official OpenAI rates, verified 2026-09-05. Flex is billed at
  // Batch rates (50% below Standard). Requests above 272K input tokens receive
  // the provider's full-request long-context multipliers in estimateCostUsd.
  "gpt-6-astra": { in: 0.010, out: 0.050 },
  "gpt-6-astra:flex": { in: 0.005, out: 0.025 },
  // R125+136 — explicit entry: without it the unknown-gpt fallback bills gpt-5-mini
  // at $5/$5 per M (20x/2.5x the real $0.25/$2 per M OpenRouter rate).
  "gpt-5-mini": { in: 0.00025, out: 0.002 },
  "gpt-4.1": { in: 0.002, out: 0.008 },
  // Task 72 — gpt-5 upgrade; live OpenAI rate $1.25/$10 per M ($ per 1K here).
  "gpt-5": { in: 0.00125, out: 0.01 },
  "claude-sonnet-4-5": { in: 0.003, out: 0.015 },
  // Sonnet 5 direct Anthropic API lane: $2/$10 per 1M tokens.
  "claude-sonnet-5": { in: 0.002, out: 0.010 },
  // Official Haiku 5.5 short-context rates; full-request 5x tier above 100K below.
  "claude-haiku-5-5": { in: 0.0001, out: 0.0005 },
  // Exact legacy native SDK tariffs ($1/$5 and $0.80/$4 per million).
  // Do not let the permissive unknown-Claude ledger fallback authorize spend.
  "claude-haiku-4-5": { in: 0.001, out: 0.005 },
  "claude-3-5-haiku": { in: 0.0008, out: 0.004 },
  // Direct Anthropic 5.5 rates verified against the official model catalog.
  ...INCOME_CLAUDE_COST_PER_1K,
  // R125+137.56 — explicit entry after the retired-id sweep made claude-opus-4-5 the
  // default Anthropic fallback alias. Live OpenRouter rate $5/$25 per M (verified
  // 2026-07-21; resource-predictor's old $15/$75 was Opus-4.1-era pricing, fixed in lockstep).
  "claude-opus-4-5": { in: 0.005, out: 0.025 },
  "claude-opus-4-6": { in: 0.015, out: 0.075 },
  "claude-opus-4-7": { in: 0.005, out: 0.025 },
  "claude-opus-4-8": { in: 0.005, out: 0.025 },
  // Opus 5 — live OpenRouter rate $5/$25 per M, verified 2026-07-24 (same as 4-8).
  "claude-opus-5": { in: 0.005, out: 0.025 },
  "claude-fable-5": { in: 0.010, out: 0.050 },
  // Fable 5.1 standard rates verified from Anthropic's 2026-09-01 release.
  // Cache reads are $0.25/M, handled by the model-specific 2.5% factor below.
  "claude-fable-5-1": { in: 0.010, out: 0.050 },
  "claude-fable-5-2": { in: 0.008, out: 0.040 },
  // R125+3.7+sec — pricing aligned with server/resource-predictor.ts after architect MEDIUM
  // finding flagged 2x drift (cost-ledger had $2.50/$10 per 1M, predictor had $1.25/$5 per 1M
  // which matches Google's published Gemini Pro / 3.5-Flash rates). Single source of truth
  // for AI-model unit cost across the platform; planner forecasts + ledger now agree.
  "gemini-3.1-pro-preview": { in: 0.002, out: 0.012 },
  "gemini-3.5-flash": { in: 0.0015, out: 0.009 },
  "gemini-3-flash-preview": { in: 0.0005, out: 0.003 },
  // Gemini 3.7 Flash — escalation-only OpenRouter lane, not a default route.
  "google/gemini-3.7-flash": { in: 0.00075, out: 0.00375 },
  "google/gemini-3.8-flash": { in: 0.00075, out: 0.00375 },
  "anthropic/claude-opus-5.5": { in: 0.004, out: 0.020 },
  // DeepSeek V3.2 (used by the ideation engine / venture-discovery loop) — keeps
  // estimateCostUsd non-zero for non-zero token usage so the dynamic reserve
  // floor learns real drift even when the provider omits usage.cost.
  "deepseek/deepseek-v3.2": { in: 0.000269, out: 0.0004 },
  "deepseek/deepseek-v4.1-flash": { in: 0.00015, out: 0.0006 },
  // R125+134 — xAI Grok via OpenRouter (grok-4.5 $2/$6 per M; grok-4.20-multi-agent
  // $1.25/$2.50 per M — live OpenRouter rates, verified 2026-07-11). Without these entries
  // estimateCostUsd's unknown-model fallback returns 0 for non-gpt/claude ids → metered
  // Grok usage logged at ~$0.
  "x-ai/grok-4.6": { in: 0.002, out: 0.006 },
  "grok-4.7": { in: 0.002, out: 0.006 },
  "x-ai/grok-4.5": { in: 0.002, out: 0.006 },
  "x-ai/grok-4.20-multi-agent": { in: 0.00125, out: 0.0025 },
  // Kimi K3 (Moonshot flagship, FRONTIER_RESERVE proposer) — live OpenRouter rate
  // $3/M in $15/M out verified 2026-07-27. Without this entry the unknown-model
  // fallback ledgers metered Kimi K3 usage at $0.
  "moonshotai/kimi-k3": { in: 0.003, out: 0.015 },
  // OpenRouter catalog verified 2026-10-24; USD per 1K tokens.
  "moonshotai/kimi-k3.1-pro": { in: 0.002, out: 0.010 },
  "qwen/qwen4-max": { in: 0.0015, out: 0.0045 },
  "mistralai/mistral-large-4-0": { in: 0.00136, out: 0.00418 },
  "meta/muse-spark-1.3": { in: 0.00125, out: 0.00425 },
  "meta/muse-spark-1.1": { in: 0.00125, out: 0.00425 },
  "moonshotai/kimi-k2.6": { in: 0.00095, out: 0.004 },
  // Nemotron 3 Super — preferred cheap-capable OpenRouter fallback. Live rate
  // verified 2026-09-03: $0.085/M input, $0.40/M output.
  "nvidia/nemotron-3-super-120b-a12b": { in: 0.000085, out: 0.0004 },
  // Historical GLM-5.3 telemetry remains readable. Official GLM-5.4 API tariff
  // verified 2026-12-03: https://docs.z.ai/guides/overview/pricing
  // USD per 1K; conservative admission does not assume caching discounts.
  "glm-5.3": { in: 0.0014, out: 0.0044 },
  "z-ai/glm-5.3": { in: 0.0014, out: 0.0044 },
  "glm-5.4": { in: 0.0014, out: 0.0044 },
  "z-ai/glm-5.4": { in: 0.0014, out: 0.0044 },
  // GLM-5.3-Flash — live OpenRouter rate verified 2026-08-28:
  // $0.075/M input, $0.25/M output. Evaluation-only; never treat as free.
  "z-ai/glm-5.3-flash": { in: 0.000075, out: 0.00025 },
  // Tencent Hy4-preview — live OpenRouter rate verified 2026-09-06:
  // $0.834/M input, $2.501/M output. Owner evaluation only.
  "tencent/hy4-preview": { in: 0.000834, out: 0.002501 },
  "z-ai/glm-5.2": { in: 0.000966, out: 0.003036 },
  // Explicit entry prevents an unknown-model fallback from recording use as free.
  "z-ai/glm-5.1": { in: 0.000966, out: 0.003036 },
  "perplexity-sonar": { in: 0.001, out: 0.001 },
  "perplexity-sonar-pro": { in: 0.003, out: 0.015 },
  "firecrawl-search": { in: 0, out: 0.003 },
  "firecrawl-scrape": { in: 0, out: 0.002 },
  "elevenlabs-tts": { in: 0, out: 0.3 },
  // Round 35 — metered factory for embeddings + audio in providers.ts
  // text-embedding-3-small/large: in = $/1K tokens
  // gpt-4o-mini-tts: chars are billed in the tokensOut column, $0.0006/1K chars
  // whisper-1: duration-based; logged as op marker only ($0)
  "text-embedding-3-small": { in: 0.00002, out: 0 },
  "text-embedding-3-large": { in: 0.00013, out: 0 },
  "gpt-4o-mini-tts": { in: 0, out: 0.0006 },
  "tts-1": { in: 0, out: 0.015 },
  "tts-1-hd": { in: 0, out: 0.030 },
  "whisper-1": { in: 0, out: 0 },
};

// Prompt-cache billing multipliers vs the standard input rate, by provider family.
// readFactor = what a cache-READ token costs (discount); writeFactor = what a
// cache-WRITE/creation token costs (surcharge). cachedTokensIn + cacheWriteTokens
// are SUBSETS of tokensIn (normalized in providers.ts::extractUsageTokens).
//   OpenAI cached input ≈ 25% of input · Anthropic read ≈ 10%, write ≈ 125% ·
//   Gemini cached ≈ 25%. Unknown families fall back to a conservative 50% read.
function cacheFactors(model: string): { read: number; write: number } {
  const m = (model || "").toLowerCase();
  if (m === "minimax/minimax-m4") return { read: 0.05 / 0.80, write: 1 };
  if (m === "glm-5.4" || m === "z-ai/glm-5.4") return { read: 0.26 / 1.4, write: 1 };
  if (m === "qwen/qwen4-max") return { read: 0.075 / 1.5, write: 1.875 / 1.5 };
  if (m === "moonshotai/kimi-k3.1-pro") return { read: 0.20 / 2, write: 1.0 };
  if (m === "mistralai/mistral-large-4-0") return { read: 0.14 / 1.36, write: 1.0 };
  if (m === "grok-4.7") return { read: 0.25, write: 1.0 };
  if (isGpt62Model(m) || isGpt63Model(m)) return { read: 0.05, write: 1.25 };
  if (m === "gpt-6-luna" || m === "gpt-6-sol" || m === "gpt-6-astra" || m === "gpt-6-astra:flex") {
    return { read: 0.1, write: 1.25 };
  }
  if (m === "claude-fable-5-1" || m === "claude-fable-5-2") return { read: 0.025, write: 1.25 };
  if (m.startsWith("claude")) return { read: 0.1, write: 1.25 };
  if (m.startsWith("gpt-") || m.startsWith("o1") || m.startsWith("o3") || m.startsWith("o4")) return { read: 0.25, write: 1.0 };
  if (m.startsWith("gemini")) return { read: 0.25, write: 1.0 };
  return { read: 0.5, write: 1.0 };
}

/** Admission never uses the permissive unknown-model ledger estimate.
 * Cache writes are charged conservatively; report Argon reserves its post-intro
 * rate. This is an upper tariff, not a claim of provider invoice reconciliation.
 */
export function verifiedMaximumCompletionCost(model: string, input: number, output: number): number {
  model = model.replace(/-\d{8}$/, "");
  if (["glm-5.3", "z-ai/glm-5.3"].includes(model)) {
    throw new Error("No authorization-grade tariff: a telemetry estimate cannot authorize paid work");
  }
  if (/sonar|perplexity|firecrawl|whisper|tts|audio|realtime|image|sora|veo/i.test(model)) {
    throw new Error("Non-text or search-inclusive tariffs need a dedicated bounded adapter");
  }
  const known = MODEL_COST_PER_1K[model] || getCatalogModelPricing(MODEL_REGISTRY.find(entry => entry.id === model));
  if (!known) throw new Error("No verified tariff for paid completion model");
  const sonnetLong = model === "claude-sonnet-4-5" && input > 200_000;
  // Official GPT-5.4 model page (2026-11-30): >272K input is
  // 2x input / 1.5x output. 2x the whole quote is a conservative ceiling.
  const gpt54Long = ["gpt-5.4", "openai/gpt-5.4"].includes(model) && input > 272_000;
  // One-hour Anthropic cache writes cost 2x input. The telemetry estimator
  // normally uses the cheaper 5-minute cache factor, which is not a ceiling.
  const cacheCeiling = /^(?:anthropic\/)?claude/.test(model)
    ? 2 / cacheFactors(model).write : 1;
  return estimateCostUsd(model, input, output, 0, input) *
    (model === "google/gemini-4-argon" || sonnetLong || gpt54Long ? 2 : 1) * cacheCeiling;
}

export function estimateCostUsd(
  model: string,
  tokensIn = 0,
  tokensOut = 0,
  cachedTokensIn = 0,
  cacheWriteTokens = 0,
): number {
  if (model === "gemini-4-carbon" && tokensIn === 0 && tokensOut === 0) return 0;
  if (model === "gemini-4-carbon") return carbonUsageCost({
    prompt_tokens: tokensIn, completion_tokens: tokensOut,
    prompt_tokens_details: { cached_tokens: cachedTokensIn },
  });
  const catalogPricing = getCatalogModelPricing(MODEL_REGISTRY.find(entry => entry.id === model));
  if (catalogPricing) {
    // No verified cache rate for this catalog family: conservatively bill all
    // input at the standard rate, rather than inventing a cache discount.
    return tokensIn * catalogPricing.inputUsdPerToken + tokensOut * catalogPricing.outputUsdPerToken;
  }
  const { read, write } = cacheFactors(model);
  // Split tokensIn into full-rate, cache-read (discounted) and cache-write (surcharge).
  const cachedRead = Math.max(0, Math.min(cachedTokensIn, tokensIn));
  const cacheWrite = Math.max(0, Math.min(cacheWriteTokens, tokensIn - cachedRead));
  const fullIn = Math.max(0, tokensIn - cachedRead - cacheWrite);
  const inUnits = fullIn + cachedRead * read + cacheWrite * write;

  const pricing = MODEL_COST_PER_1K[model];
  if (!pricing) {
    if (model.startsWith("gpt-")) return (inUnits * 0.005 + tokensOut * 0.005) / 1000;
    if (model.startsWith("claude")) return (inUnits * 0.005 + tokensOut * 0.005) / 1000;
    return 0;
  }
  const isGpt6 =
    model === "gpt-6-luna" ||
    model === "gpt-6-sol" ||
    model === "gpt-6-astra" ||
    model === "gpt-6-astra:flex" ||
    isGpt62Model(model) ||
    isGpt63Model(model);
  const longContext = (isGpt6 && tokensIn > 272_000) ||
    (model === "grok-4.7" && tokensIn >= 200_000);
  const haikuLongContext = model === "claude-haiku-5-5" && tokensIn > 100_000;
  const inputMultiplier = haikuLongContext ? 5 : longContext ? 2 : 1;
  const outputMultiplier = haikuLongContext ? 5 : longContext ? (model === "grok-4.7" ? 2 : 1.5) : 1;
  return (
    inUnits * pricing.in * inputMultiplier +
    tokensOut * pricing.out * outputMultiplier
  ) / 1000;
}

// ── Metered-Anthropic daily circuit breaker (Bob 2026-06-12) ──────────────
// Opus/Claude is JURY-ONLY now. A runaway loop on 2026-06-12 fired 752 raw
// chat.completions to claude-opus-4-8 in 8 minutes (~$440) by bypassing the
// reservation-based autonomous-budget gate. This is the hard backstop: an
// in-memory running total of TODAY's METERED (cost>0) Claude spend. The
// flat-rate Claude Runner records ~$0 so it never inflates this counter;
// normal jury metered spend is cents/day. Resets on process boot (a runaway
// happens within one process lifetime, which is exactly what this catches).
// Tune via ANTHROPIC_DAILY_CEILING_USD (default $25).
const ANTHROPIC_DAILY_CEILING_USD = Number(process.env.ANTHROPIC_DAILY_CEILING_USD || "25");
let _anthropicSpendDayKey = "";
let _anthropicSpendUsdToday = 0;
function _dayKeyUTC(): string { return new Date().toISOString().slice(0, 10); }
function _rollDay(): void {
  const k = _dayKeyUTC();
  if (k !== _anthropicSpendDayKey) { _anthropicSpendDayKey = k; _anthropicSpendUsdToday = 0; }
}
// Lanes EXEMPT from the metered-Anthropic daily breaker + spend tally. Two
// owner-blessed high-value Opus uses are allowed to bypass the cap so a runaway
// elsewhere can never starve them:
//   • ":jury"     — the MoA multi-model decision vote (never block the vote).
//   • ":flagship" — the once-weekly Built With Bob recap (bounded ≤3 Opus calls
//                   per run; must never be killed mid-render). See providers.ts
//                   getClientForModel provLabel + scripts/build-bwb-weekly.ts.
// Centralized here so the breaker (providers.ts) and the tally below stay in sync.
export function isCostExemptLane(label?: string): boolean {
  if (!label) return false;
  return label.includes(":jury") || label.includes(":flagship");
}
export function noteModelSpend(model: string | undefined, costUsd: number, toolName?: string, costExempt?: boolean): void {
  // Count only METERED, cost-CAPPED-lane Claude spend. The flat-rate Claude
  // Runner records ~$0 (excluded by costUsd>0). Cost-exempt lanes (jury +
  // flagship recap) are skipped — they are the allowed high-value Opus uses and
  // must never trip the shared breaker. `costExempt` lets a caller (e.g. MoA,
  // whose ledger toolName is the bare "ensemble_query" so shouldThrottlePremium
  // can still see the 5x cost) mark the spend exempt WITHOUT mutating toolName.
  if (!model || !/^claude/i.test(model) || !(costUsd > 0)) return;
  if (costExempt || isCostExemptLane(toolName)) return;
  _rollDay();
  _anthropicSpendUsdToday += costUsd;
}
// Test-only: reset today's metered-Anthropic running total. Lets the breaker
// regression suite drive noteModelSpend deterministically without a DB.
export function __resetAnthropicDailySpendForTest(): void {
  _anthropicSpendDayKey = _dayKeyUTC();
  _anthropicSpendUsdToday = 0;
}
export function isOwnerUnlimitedMode(): boolean {
  return process.env.OWNER_UNLIMITED_MODE === "1";
}
export function meteredAnthropicCeiling(): { exceeded: boolean; spent: number; ceiling: number } {
  _rollDay();
  if (isOwnerUnlimitedMode()) {
    return { exceeded: false, spent: _anthropicSpendUsdToday, ceiling: 100_000 };
  }
  return {
    exceeded: _anthropicSpendUsdToday >= ANTHROPIC_DAILY_CEILING_USD,
    spent: _anthropicSpendUsdToday,
    ceiling: ANTHROPIC_DAILY_CEILING_USD,
  };
}

// ── Owner explicit-jury METERED daily ceiling (Bob 2026-06-26) ────────────
// When the OWNER (admin tenant) EXPLICITLY runs ensemble_query / jury_triage,
// the jury is allowed REAL cross-provider metered models (Claude + Gemini +
// DeepSeek) instead of collapsing every proposer onto the single free modelfarm
// lane — which 429s under the parallel burst and silently drops proposers (κ
// collapses to a singleton). This is the cost backstop so that capability can
// NEVER repeat the $933 Jun-11/12 burst: an in-memory running total of TODAY's
// owner-jury metered spend. Once it crosses the ceiling the override stops
// granting metered for the rest of the UTC day and the jury falls back to the
// distinct-free-model lanes (it still answers — just without paid diversity).
// Resets on process boot (a runaway happens within one process lifetime).
// Tune via OWNER_JURY_DAILY_CEILING_USD (default $20); kill-switch
// OWNER_JURY_METERED=true explicitly enables the paid override.
const OWNER_JURY_DAILY_CEILING_USD = Number(process.env.OWNER_JURY_DAILY_CEILING_USD || "20");
let _ownerJurySpendDayKey = "";
let _ownerJurySpendUsdToday = 0;
function _rollOwnerJuryDay(): void {
  const k = _dayKeyUTC();
  if (k !== _ownerJurySpendDayKey) { _ownerJurySpendDayKey = k; _ownerJurySpendUsdToday = 0; }
}
export function ownerJuryMeteredEnabled(): boolean {
  const v = (process.env.OWNER_JURY_METERED || "").trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes" || v === "on";
}
export function ownerJuryCeiling(): { exceeded: boolean; spent: number; ceiling: number } {
  _rollOwnerJuryDay();
  if (isOwnerUnlimitedMode()) {
    return { exceeded: false, spent: _ownerJurySpendUsdToday, ceiling: 100_000 };
  }
  return {
    exceeded: _ownerJurySpendUsdToday >= OWNER_JURY_DAILY_CEILING_USD,
    spent: _ownerJurySpendUsdToday,
    ceiling: OWNER_JURY_DAILY_CEILING_USD,
  };
}
export function noteOwnerJurySpend(costUsd: number): void {
  if (!(costUsd > 0)) return;
  _rollOwnerJuryDay();
  _ownerJurySpendUsdToday += costUsd;
}
// Reserve-then-settle (process-local concurrency guard): the ceiling pre-check in
// moa.ts is read-only, so two OVERLAPPING owner-initiated jury runs in the same
// process could both pass `exceeded` before either accrued, overshooting the
// ceiling. To close that, moa.ts accrues this conservative per-run RESERVATION the
// instant the metered override is granted (so a concurrent run sees the in-flight
// spend in its own pre-check), then accrues only the EXCESS of actual-over-reserved
// at settle. Both steps are additive, so a throw between reserve and settle fails
// SAFE (over-counts, never under-counts) and self-heals on the daily roll / reboot.
// Tune via OWNER_JURY_RUN_RESERVE_USD (default $0.50 — a typical metered 3-proposer
// + aggregator run; low enough not to prematurely trip a $20 ceiling).
const OWNER_JURY_RUN_RESERVE_USD = Number(process.env.OWNER_JURY_RUN_RESERVE_USD || "0.50");
export function ownerJuryRunReserveUsd(): number {
  return OWNER_JURY_RUN_RESERVE_USD > 0 ? OWNER_JURY_RUN_RESERVE_USD : 0;
}
// Test-only: reset today's owner-jury metered running total.
export function __resetOwnerJurySpendForTest(): void {
  _ownerJurySpendDayKey = _dayKeyUTC();
  _ownerJurySpendUsdToday = 0;
}

// ── Mission-scoped cost attribution (CPT 5.6 priority 4) ────────────────────
// AsyncLocalStorage context: mission code wraps its LLM/tool work in
// withMissionCostAttribution(missionId, fn) and EVERY recordCost fired inside
// (including the provider-instrumentation call sites that know nothing about
// missions) lands with mission_id stamped. One chokepoint — no per-call-site
// threading. Nullable column: non-mission spend is untouched.
import { AsyncLocalStorage } from "node:async_hooks";
import { quotaLedgerOperation } from "../lib/protected-workflow-quota";
const missionCostContext = new AsyncLocalStorage<{ missionId: number }>();

export function currentMissionCostId(): number | null {
  const id = missionCostContext.getStore()?.missionId;
  return Number.isSafeInteger(id) && (id as number) > 0 ? (id as number) : null;
}

export async function withMissionCostAttribution<T>(missionId: number, fn: () => Promise<T>): Promise<T> {
  if (!Number.isSafeInteger(missionId) || missionId <= 0) return fn(); // junk id: no attribution, never break the work
  return missionCostContext.run({ missionId }, fn);
}

export async function recordCost(params: {
  tenantId: number;
  toolName: string;
  model?: string;
  costUsd?: number;
  tokensIn?: number;
  tokensOut?: number;
  // Prompt-cache subsets of tokensIn (see providers.ts::extractUsageTokens).
  cachedTokensIn?: number;
  cacheWriteTokens?: number;
  operation?: string;
  runId?: number | null;
  // R125+14 — optional budget attribution. department is derived from personaId
  // when not given. Both nullable so existing call-sites are unaffected.
  personaId?: number | null;
  department?: string | null;
  // Marks the spend exempt from the metered-Anthropic breaker tally without
  // changing the persisted toolName (used by cost-exempt lanes like the MoA jury).
  costExempt?: boolean;
  idempotencyKey?: string | null;
}): Promise<boolean> {
  // Snapshot mission attribution SYNCHRONOUSLY at call time — before any await —
  // so a caller's fire-and-forget recordCost can never observe a torn-down ALS
  // scope regardless of event-loop ordering (defense-in-depth; ALS does bind
  // context at continuation registration, verified by probe 2026-08-06).
  const missionIdSnapshot = currentMissionCostId();
  const operationSnapshot = quotaLedgerOperation(params.tenantId, params.operation);
  try {
    const cost = params.costUsd ?? estimateCostUsd(
      params.model ?? "",
      params.tokensIn ?? 0,
      params.tokensOut ?? 0,
      params.cachedTokensIn ?? 0,
      params.cacheWriteTokens ?? 0,
    );
    noteModelSpend(params.model, cost, params.toolName, params.costExempt);
    let department = params.department ?? null;
    if (!department && params.personaId) {
      try {
        const { personaToDepartment } = await import("./department-budgets");
        department = personaToDepartment(params.personaId);
      } catch (_silentErr) { logSilentCatch("server/agentic/cost-ledger.ts", _silentErr); }
    }
    await db.insert(agentCostLedger).values({
      tenantId: params.tenantId,
      toolName: params.toolName,
      model: params.model ?? null,
      costUsd: cost.toFixed(6),
      tokensIn: params.tokensIn ?? 0,
      tokensOut: params.tokensOut ?? 0,
      cachedTokensIn: params.cachedTokensIn ?? 0,
      cacheWriteTokens: params.cacheWriteTokens ?? 0,
      operation: operationSnapshot,
      runId: params.runId ?? null,
      missionId: missionIdSnapshot,
      personaId: params.personaId ?? null,
      department,
      idempotencyKey: params.idempotencyKey ?? null,
    }).onConflictDoNothing({
      target: [agentCostLedger.tenantId, agentCostLedger.idempotencyKey],
      where: sql`${agentCostLedger.idempotencyKey} IS NOT NULL`,
    });
    return true;
  } catch (err) {
    console.warn("[cost-ledger] record failed:", (err as Error)?.message);
    return false;
  }
}

export async function getCostSummary(tenantId: number, days = 7) {
  const since = new Date(Date.now() - days * 24 * 3600 * 1000);
  const rows = await db.select({
    toolName: agentCostLedger.toolName,
    model: agentCostLedger.model,
    count: sql<number>`COUNT(*)::int`.as("count"),
    totalCost: sql<string>`COALESCE(SUM(${agentCostLedger.costUsd}::numeric), 0)::text`.as("totalCost"),
    tokensIn: sql<number>`COALESCE(SUM(${agentCostLedger.tokensIn}), 0)::int`.as("tokensIn"),
    tokensOut: sql<number>`COALESCE(SUM(${agentCostLedger.tokensOut}), 0)::int`.as("tokensOut"),
    cachedTokensIn: sql<number>`COALESCE(SUM(${agentCostLedger.cachedTokensIn}), 0)::int`.as("cachedTokensIn"),
    cacheWriteTokens: sql<number>`COALESCE(SUM(${agentCostLedger.cacheWriteTokens}), 0)::int`.as("cacheWriteTokens"),
  }).from(agentCostLedger)
    .where(and(eq(agentCostLedger.tenantId, tenantId), gte(agentCostLedger.createdAt, since)))
    .groupBy(agentCostLedger.toolName, agentCostLedger.model);

  const total = rows.reduce((s, r) => s + parseFloat(r.totalCost || "0"), 0);
  const totalTokensIn = rows.reduce((s, r) => s + (r.tokensIn || 0), 0);
  const totalCachedIn = rows.reduce((s, r) => s + (r.cachedTokensIn || 0), 0);
  const totalCacheWrite = rows.reduce((s, r) => s + (r.cacheWriteTokens || 0), 0);
  // Cache-hit rate = share of input tokens served from the prompt cache.
  const cacheHitRate = totalTokensIn > 0 ? totalCachedIn / totalTokensIn : 0;
  return {
    periodDays: days,
    totalCostUsd: total,
    cache: {
      tokensIn: totalTokensIn,
      cachedTokensIn: totalCachedIn,
      cacheWriteTokens: totalCacheWrite,
      hitRate: cacheHitRate,
      hitRatePct: Math.round(cacheHitRate * 1000) / 10,
    },
    byTool: rows.map(r => ({
      tool: r.toolName,
      model: r.model,
      calls: r.count,
      costUsd: parseFloat(r.totalCost || "0"),
      tokensIn: r.tokensIn,
      tokensOut: r.tokensOut,
      cachedTokensIn: r.cachedTokensIn,
      cacheWriteTokens: r.cacheWriteTokens,
      cacheHitRatePct: r.tokensIn > 0 ? Math.round((r.cachedTokensIn / r.tokensIn) * 1000) / 10 : 0,
    })).sort((a, b) => b.costUsd - a.costUsd),
  };
}

export async function getRevenueVsCost(tenantId: number, days = 7) {
  const since = new Date(Date.now() - days * 24 * 3600 * 1000);
  const costs = await getCostSummary(tenantId, days);

  let stripeRevenue = 0;
  let coinbaseRevenue = 0;
  try {
    const stripeResult = await db.execute(sql`
      SELECT COALESCE(SUM(amount_total), 0)::numeric / 100 AS total
      FROM stripe_checkout_sessions
      WHERE tenant_id = ${tenantId} AND status = 'complete' AND created_at >= ${since}
    `);
    stripeRevenue = parseFloat((stripeResult.rows?.[0] as any)?.total || "0");
  } catch (_silentErr) { logSilentCatch("server/agentic/cost-ledger.ts", _silentErr); }

  try {
    const coinbaseResult = await db.execute(sql`
      SELECT COALESCE(SUM(amount_usd::numeric), 0) AS total
      FROM coinbase_charges
      WHERE tenant_id = ${tenantId} AND status = 'completed' AND created_at >= ${since}
    `);
    coinbaseRevenue = parseFloat((coinbaseResult.rows?.[0] as any)?.total || "0");
  } catch (_silentErr) { logSilentCatch("server/agentic/cost-ledger.ts", _silentErr); }

  const totalRevenue = stripeRevenue + coinbaseRevenue;
  const net = totalRevenue - costs.totalCostUsd;
  const burnRatio = totalRevenue > 0 ? costs.totalCostUsd / totalRevenue : (costs.totalCostUsd > 0 ? 99 : 0);

  return {
    periodDays: days,
    revenue: { stripe: stripeRevenue, coinbase: coinbaseRevenue, total: totalRevenue },
    cost: { total: costs.totalCostUsd, breakdown: costs.byTool.slice(0, 10) },
    net,
    burnRatio,
    shouldThrottlePremium: burnRatio > 0.5,
    verdict: burnRatio > 1 ? "UNPROFITABLE" : burnRatio > 0.5 ? "WARNING" : burnRatio > 0 ? "HEALTHY" : "NO_REVENUE",
  };
}

const _throttleCache = new Map<number, { at: number; throttle: boolean }>();
export async function shouldThrottlePremium(tenantId: number): Promise<boolean> {
  const cached = _throttleCache.get(tenantId);
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.throttle;
  try {
    const summary = await getRevenueVsCost(tenantId, 7);
    _throttleCache.set(tenantId, { at: Date.now(), throttle: summary.shouldThrottlePremium });
    return summary.shouldThrottlePremium;
  } catch (err: any) {
    // 72h-review HIGH: a billing guard must not silently disable itself on a
    // query failure. Prefer the last known decision (even stale); with no
    // prior signal, fail toward caution (throttle) and say so loudly.
    console.error(`[cost-ledger] shouldThrottlePremium query failed for tenant ${tenantId} — ${cached ? `reusing stale cached decision (${cached.throttle})` : "failing CLOSED (throttle=true)"}: ${err?.message || err}`);
    if (cached) return cached.throttle;
    return true;
  }
}
