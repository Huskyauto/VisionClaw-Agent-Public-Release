import OpenAI from "openai";
import { NEON_GOOGLE_BASE_URL, neonCreate, neonGoogleCreate } from "./lib/gemini-neon-route";
import { replitAdmissionFetch } from "./lib/replit-admission";
import { replitCooldownActive } from "./lib/replit-admission-postgres";
import fs from "fs";
import path from "path";
import { storage } from "./storage";
import { getSubscriptionAccessToken } from "./oauth-subscriptions";
import { decryptApiKey } from "./crypto";
import crypto from "crypto";
import { isClaudeRunnerAvailable, getClaudeRunnerBaseUrl } from "./claude-runner";
export {
  TEST_MODEL_IDS,
  checkModelFreshness,
  getTestModelForProvider,
  isModelFreshnessCheckDue,
} from "./model-freshness";
import {
  OPENCODE_GO_BASE_URL,
  OPENCODE_GO_MODEL_MAP,
  adaptOpenCodeGoParams,
  buildOpenCodeGoHeaders,
  getOpenCodeGoKey,
  hasOpenCodeGoKey,
  isOpenCodeGoQuotaAvailableSync,
} from "./lib/opencode-go";
import {
  adaptPromotionalFreeParams,
  getActiveFreePromoModels,
  markFreePromoModelUnavailable,
} from "./lib/free-model-rotation";

import { logSilentCatch } from "./lib/silent-catch";
import { hasFelixExpertGrant, isFelixExpertTransportAmbiguous } from "./felix-expert-route";
import { hasIncomeClaudeApiGrant } from "./lib/income-claude-route";
import { hasIncomeOpenaiApiGrant } from "./lib/income-openai-route";
import { hasOwnerJuryApiGrant } from "./lib/owner-jury-api-route";
import { assertStandardComputeAccess, standardComputeModelId, standardComputeReady, validateStandardComputeCompletion } from "./lib/standard-compute";
import { assertCheaperInferenceAccess, cheaperInferenceReady, cheaperInferenceCostFields,
  guardCheaperInferenceRequest, CHEAPER_INFERENCE_BASE_URL } from "./lib/cheaper-inference";
import { cheaperAutomaticAllowed, getCheaperCatalog, catalogUsageCost,
  cheaperRequestMaximum, runCheaperBudgeted, cheaperMinimumDiscount, chooseCheaperAutomaticLuna,
  CHEAPER_LUNA_6_UPSTREAM } from "./lib/cheaper-inference-automatic";

export const COST_LEDGER_RECORDED = Symbol.for("visionclaw.cost-ledger-recorded");
import { normalizeRetiredModelId, wrapClientWithParamAdaptation } from "./lib/param-adaptation";
import { assertModelNotRetiring } from "../shared/model-retirement-policy";
import { wrapProfundoTransientRetry } from "./lib/profundo-transient-retry";
import { MAMMOUTH_BASE_URL, mammouthModel } from "./lib/mammouth-catalog";
import { mammouthReady, assertMammouthAccess, mammouthRequest, mammouthUsageCost, runMammouthBudgeted } from "./lib/mammouth";
import { META_BASE_URL, META_MODEL_ID, metaReady, metaPrimaryAllowed, metaUsageCost, metaModel, metaModelForTier } from "./lib/meta";
import { createMetaClient } from "./lib/meta-client";
import { FABLE_52_MODEL, createFable52Completion, fable52Timeout } from "./lib/fable-5-2";
import { CARBON_MODEL, CARBON_TIMEOUT_MS, carbonReady, createCarbonCompletion } from "./lib/gemini-carbon";
import {
  HYDROGEN_BASE_URL,
  HYDROGEN_MODEL,
  HYDROGEN_TIMEOUT_MS,
  adaptHydrogenParams,
  getGeminiHydrogenKey,
  hasGeminiHydrogenKey,
  isHydrogenAvailableSync,
  isHydrogenRateLimitOrTransient,
  markHydrogenUnavailable,
} from "./lib/gemini-hydrogen";
import { GPT_62_TIMEOUT_MS, createGpt62Completion, gpt62Ready, isGpt62Model } from "./lib/gpt-6-2";
import { GPT_63_TIMEOUT_MS, createGpt63Completion, gpt63Ready, isGpt63Model } from "./lib/gpt-6-3";
import { isGpt6LunaDisabled, isGpt6LunaModel, wrapGpt6LunaClient } from "./lib/gpt-6-luna";
import { FELIX_GPT_63_MODEL_ID, getActiveFelixGpt63Grant, recordFelixGpt63Audit } from "./lib/felix-gpt-6-3-grant";
import { createGlm54Completion, Glm54PreDispatchDenied } from "./lib/glm-5-4";
// R94 SECURITY — static import (tsx/ESM does NOT define `require`; the previous
// dynamic require() silently threw and made every cost lookup fall back to ADMIN).
import { currentTenantId } from "./lib/tenant-context";
import { PROFUNDO_CLIENT_MARKER, configureProviderRecovery, trySubscriptionAuth, markSubscriptionFailed, markProviderUnhealthy, markProviderUnhealthyOnce, isProviderHealthy, getUnhealthyProviders, resetProviderHealth, resetProviderHealthForRoute, createBackgroundCompletion, preferOAuthSubscriptions, meteredLlmEnabled, LAST_RESORT_MODEL, lastResortEnabled, claimLastResortSlot } from "./provider-recovery";
export { PROFUNDO_CLIENT_MARKER, markSubscriptionFailed, markProviderUnhealthy, markProviderUnhealthyOnce, isProviderHealthy, getUnhealthyProviders, resetProviderHealth, resetProviderHealthForRoute, createBackgroundCompletion, preferOAuthSubscriptions, meteredLlmEnabled, LAST_RESORT_MODEL, lastResortEnabled, claimLastResortSlot } from "./provider-recovery";

// R64.C — sentinel for cost-attribution fallback ONLY. Authn/authz happens
// upstream via storage.getTenantProviderKey(tenantId, provider). This sentinel
// exists so missing-tenant-context bugs are loud (warn + stack) rather than
// silently misattributing cost to whoever happens to be tenant 1.
// Task 104 girth split — the static model catalog lives in model-registry.ts;
// imported + re-exported here so existing importers are unchanged.
import {
  type ModelInfo,
  MODEL_REGISTRY,
  RETIRED_MODEL_IDS,
  isOwnerOnlyFinalDecisionModel,
  isSyntheticEvaluationModel,
  getMultimodalModelsForTier,
  getMaxOutputTokens,
} from "./model-registry";
import {
  UNION_ALPHA_SYNTHETIC_FIXTURES,
  type UnionAlphaFixtureOutput,
  validateUnionAlphaCompletion,
} from "./lib/union-alpha-eval-core";
export {
  type ModelInfo,
  MODEL_REGISTRY,
  RETIRED_MODEL_IDS,
  isExplorationFriendly,
  isModelMultimodal,
  isSyntheticEvaluationModel,
  getMultimodalModelsForTier,
  getMaxOutputTokens,
  TIER_COST_ESTIMATES,
} from "./model-registry";

const ADMIN_TENANT_ID_FALLBACK = 1;
/**
 * Round 31 — single source of truth for cost-tracking a chat.completions.create
 * call, supporting both the non-streaming shape (await → object with .usage)
 * and the streaming shape (await → AsyncIterable of chunks where the final
 * chunk carries .usage when stream_options.include_usage=true). For streaming
 * calls we auto-inject stream_options.include_usage=true if the caller didn't
 * set it, so we can actually see the usage. We also wrap the iterator so the
 * caller's for-await loop is unaffected.
 *
 * Best-effort: any cost-track failure must never break the underlying LLM
 * call. Both call sites (wrapClientWithCostTracking and the replitOpenai
 * monkey-patch) use this.
 */
/**
 * Normalize a provider usage object into a single billing shape across OpenAI,
 * Anthropic (native) and Gemini. Prompt-cache fields differ per provider:
 *   - OpenAI / Gemini-OpenAI-compat: prompt_tokens INCLUDES cached; the cached
 *     subset is prompt_tokens_details.cached_tokens.
 *   - Anthropic native: input_tokens EXCLUDES cache read/creation — they are
 *     reported separately (cache_read_input_tokens, cache_creation_input_tokens),
 *     so we ADD them back so tokensIn is the TRUE total (this also fixes a latent
 *     under-count of Anthropic input whenever the cache is active).
 *   - Gemini native: usageMetadata.cachedContentTokenCount (subset of prompt).
 * Returns cachedTokensIn + cacheWriteTokens as SUBSETS of the returned tokensIn,
 * which is the contract estimateCostUsd() relies on for discounting.
 */
function extractUsageTokens(u: any): {
  tokensIn: number;
  tokensOut: number;
  cachedTokensIn: number;
  cacheWriteTokens: number;
} {
  if (!u) return { tokensIn: 0, tokensOut: 0, cachedTokensIn: 0, cacheWriteTokens: 0 };
  const tokensOut = u.completion_tokens || u.output_tokens || u.candidatesTokenCount || 0;
  const cachedTokensIn =
    u.prompt_tokens_details?.cached_tokens ??
    u.cache_read_input_tokens ??
    u.cachedContentTokenCount ??
    0;
  const cacheWriteTokens = u.cache_creation_input_tokens ?? 0;
  let tokensIn = u.prompt_tokens ?? u.input_tokens ?? u.promptTokenCount ?? 0;
  // Anthropic native shape: input_tokens does NOT include cache read/creation.
  // Detect it (input_tokens present, prompt_tokens absent) and add the cache
  // tokens so tokensIn is the total and the subsets stay valid.
  if (u.prompt_tokens === undefined && u.input_tokens !== undefined) {
    tokensIn = (u.input_tokens || 0) + cachedTokensIn + cacheWriteTokens;
  }
  return { tokensIn, tokensOut, cachedTokensIn, cacheWriteTokens };
}

export function buildPatchedCreate(
  origCreate: Function,
  modelResolver: (params: any) => string,
  tenantResolver: () => number,
  providerLabel: string,
  recordCostOverride?: (entry: any) => Promise<boolean>,
  billingFieldsOverride?: (label: string, usage: any) => { costUsd?: number },
  admissionOverride?: typeof import("./lib/shared-completion-budget").runSharedCompletionBudget,
  budgetProviderLabel?: string,
) {
  return async function patchedCreate(params: any, options?: any) {
    params = { ...(params || {}) };
    const requestedModel = String(params?.model || "");
    const normalizedModel = normalizeRetiredModelId(requestedModel);
    if (normalizedModel !== requestedModel) {
      params.model = normalizedModel;
    }
    const isStream = params?.stream === true;
    if (isStream) {
      // Auto-inject usage tracking so the final chunk carries .usage.
      // Never overwrite an explicit caller setting.
      params.stream_options = { ...(params.stream_options || {}) };
      if (params.stream_options.include_usage === undefined) {
        params.stream_options.include_usage = true;
      }
    }

    // R92 — Anthropic system_and_3 prompt caching. When this client is bound
    // to an Anthropic-style endpoint and the caller hasn't already set
    // cache_control on any message, mark the system message + last 3
    // non-system messages as cacheable so long persistent prompts (CORPORATE
    // IDENTITY + TOOL PLAYBOOK + SOUL + ACTIVE SKILLS, ~10–40K tokens) get
    // billed at the cached rate on the second turn onward. Best-effort;
    // errors here never break the call. Provider labels can be "anthropic",
    // "llm.anthropic", or model-id-prefixed — match by substring.
    // Profundo flat-rate lane: bare claude-* ids served on Bob's flat $20/mo
    // membership. They must NOT be treated as metered Anthropic — skip the
    // Anthropic cache-control injection (OpenAI-compatible proxy, not the
    // Anthropic API), skip the metered-Anthropic daily breaker (flat plan can
    // never be a runaway spend), and record $0 in the cost ledger below.
    const isFlatRate =
      providerLabel.startsWith("llm.profundo") ||
      providerLabel.startsWith("llm.standard-compute") ||
      providerLabel.startsWith("llm.openference") ||
      providerLabel.startsWith("llm.opencode-go") ||
      providerLabel.startsWith("llm.gemini-hydrogen") ||
      providerLabel.startsWith("llm.claude-runner");
    const isAnthropic =
      !isFlatRate &&
      (providerLabel.toLowerCase().includes("anthropic") ||
        String(modelResolver(params) || "").toLowerCase().startsWith("claude"));
    const fableVersion = modelResolver(params) === FABLE_52_MODEL ? "5.2" : "5.1";
    const mandatoryFableAccounting =
      isAnthropic && ["claude-fable-5-1", FABLE_52_MODEL].includes(modelResolver(params));
    if (isAnthropic && modelResolver(params) !== FABLE_52_MODEL && Array.isArray(params?.messages)) {
      try {
        const callerSetCache = params.messages.some((m: any) => {
          if (m?.cache_control) return true;
          if (Array.isArray(m?.content)) return m.content.some((b: any) => b?.cache_control);
          return false;
        });
        if (!callerSetCache) {
          const { applyAnthropicCacheControl } = await import("./anthropic-prompt-cache");
          params.messages = applyAnthropicCacheControl(params.messages, "5m");
        }
      } catch (_e) { logSilentCatch("server/providers.ts", _e); }
    }

    // ── Metered-Anthropic daily circuit breaker (Bob 2026-06-12) ──────────
    // Opus/Claude is jury-only + cost-capped. Once today's METERED Claude spend
    // crosses the ceiling, fail CLOSED on any further Anthropic completion so a
    // runaway loop (cf. the $440 / 752-call burst) can't keep burning. The
    // flat-rate Claude Runner records ~$0 and so never trips this; callers with
    // a fallback chain (now non-Anthropic) catch the throw and reroute to a
    // free/cheap lane. Best-effort import mirrors the cost-track pattern below.
    // Cost-exempt lanes (jury vote + once-weekly BWB flagship recap) bypass the
    // breaker — same policy as the spend tally, centralized in isCostExemptLane.
    // Imported here (not top-level) to mirror the dynamic-import cost-track
    // pattern below and avoid a providers⇄cost-ledger module cycle.
    if (isAnthropic) {
      let gate: { exceeded: boolean; spent: number; ceiling: number } | null = null;
      let exempt = false;
      try {
        const { meteredAnthropicCeiling, isCostExemptLane } = await import("./agentic/cost-ledger");
        exempt = isCostExemptLane(providerLabel);
        if (!exempt) gate = meteredAnthropicCeiling();
      } catch (e: any) {
        // FAIL CLOSED: this is a SPEND BACKSTOP (Bob added it after a $440 /
        // 752-call burst). If the guard itself can't run — e.g. the dynamic
        // cost-ledger import throws — it must NOT silently disable the cap and
        // let metered Anthropic spend run uncapped. Block the call instead;
        // callers with a fallback chain catch the throw and reroute to a
        // free/cheap lane (graceful, not a hard outage). Exempt lanes (jury +
        // flagship recap) must never be blocked, so mirror isCostExemptLane's
        // rule inline as a last resort when the canonical fn is unreachable
        // (keep in sync with server/agentic/cost-ledger.ts::isCostExemptLane).
        // Operator escape hatch: ANTHROPIC_BREAKER_FAIL_OPEN=1.
        logSilentCatch("server/providers.ts", e);
        const exemptFallback =
          typeof providerLabel === "string" &&
          (providerLabel.includes(":jury") || providerLabel.includes(":flagship"));
        if (!exemptFallback && process.env.ANTHROPIC_BREAKER_FAIL_OPEN !== "1") {
          throw new Error(
            `[providers] metered Anthropic breaker guard failed to evaluate (${e?.message}); ` +
            `failing CLOSED to prevent uncapped spend. Route to a free/cheap lane, ` +
            `or set ANTHROPIC_BREAKER_FAIL_OPEN=1 to override.`,
          );
        }
      }
      if (gate?.exceeded && !exempt) {
        throw new Error(
          `[providers] metered Anthropic daily ceiling reached ($${gate.spent.toFixed(2)} ≥ $${gate.ceiling}). ` +
          `Claude/Opus is jury-only and cost-capped (Bob 2026-06-12). Call blocked to prevent a cost runaway — ` +
          `route this to a free/cheap lane, or raise ANTHROPIC_DAILY_CEILING_USD.`,
        );
      }
    }

    const requestOptions = mandatoryFableAccounting
      ? { ...(options || {}), timeout: modelResolver(params) === FABLE_52_MODEL ? fable52Timeout(options?.timeout) : 60_000, maxRetries: 0 }
      : options;
    const result: any = (budgetProviderLabel ?? providerLabel).startsWith("llm.") &&
      !["llm.cheaperinference", "llm.meta-direct", "llm.mammouth"].includes(providerLabel) &&
      !(providerLabel === "llm.anthropic" && modelResolver(params) === FABLE_52_MODEL)
      ? await (admissionOverride ?? (await import("./lib/shared-completion-budget")).runSharedCompletionBudget)({
        tenantId: tenantResolver(), model: modelResolver(params),
        provider: budgetProviderLabel ?? (providerLabel === "llm.report-argon" ? "llm.openrouter" : providerLabel),
        operation: "chat", params, options: requestOptions,
        invoke: (bounded, opts) => origCreate(bounded, opts),
      })
      : await origCreate(params, requestOptions);

    // Non-streaming path: usage is on the result object itself.
    if (!isStream) {
      try {
        const { tokensIn, tokensOut, cachedTokensIn, cacheWriteTokens } = extractUsageTokens(result?.usage);
        if (tokensIn || tokensOut) {
          const recordCost = recordCostOverride ?? (await import("./agentic/cost-ledger")).recordCost;
          const recorded = await recordCost({
            tenantId: tenantResolver(),
            toolName: providerLabel,
            model: modelResolver(params),
            tokensIn,
            tokensOut,
            cachedTokensIn,
            cacheWriteTokens,
            operation: "chat.completions.create",
            // Flat membership: $0 marginal regardless of model id. Without this,
            // claude-* ids served via Profundo would be priced as metered
            // Anthropic spend AND increment the Anthropic daily breaker.
            ...(isFlatRate ? { costUsd: 0 } : {}),
            ...(billingFieldsOverride ?? cheaperInferenceCostFields)(providerLabel, result?.usage),
          });
          Object.defineProperty(result, COST_LEDGER_RECORDED, {
            value: recorded === true,
            enumerable: false,
            configurable: true,
          });
          if (mandatoryFableAccounting && recorded !== true) {
            throw new Error(`mandatory Claude Fable ${fableVersion} usage record was not persisted`);
          }
        } else if (mandatoryFableAccounting) {
          throw new Error(`missing mandatory Claude Fable ${fableVersion} usage`);
        } else if (providerLabel === "llm.cheaperinference") {
          console.warn("[providers] CheaperInference omitted token usage; cost accounting unavailable");
        }
      } catch (e: any) {
        if (result && typeof result === "object") {
          Object.defineProperty(result, COST_LEDGER_RECORDED, {
            value: false,
            enumerable: false,
            configurable: true,
          });
        }
        console.warn(`[providers] cost-track failed (${providerLabel}): ${e?.message}`);
        if (mandatoryFableAccounting) throw e;
      }
      return result;
    }

    // Streaming path: wrap the async iterable so we can sniff .usage on
    // the final chunk without disturbing the caller's iteration. The
    // OpenAI SDK's stream returned from .create() is itself an
    // AsyncIterable<ChatCompletionChunk> — we delegate to its iterator
    // and intercept each chunk.
    if (!result || typeof result[Symbol.asyncIterator] !== "function") {
      // Not an iterable (defensive — shouldn't happen for stream:true)
      if (mandatoryFableAccounting) {
        throw new Error(`malformed Claude Fable ${fableVersion} stream`);
      }
      return result;
    }
    const streamLedgerTarget: { current?: AsyncGenerator<any> } = {};
    const markStreamLedgerRecorded = (recorded: boolean) => {
      if (!streamLedgerTarget.current) return;
      Object.defineProperty(streamLedgerTarget.current, COST_LEDGER_RECORDED, {
        value: recorded,
        enumerable: false,
        configurable: true,
      });
    };
    const wrapped = (async function* () {
      if (mandatoryFableAccounting) {
        const buffered: any[] = [];
        let mandatoryUsage: any = null;
        for await (const chunk of result as AsyncIterable<any>) {
          if (chunk?.usage) mandatoryUsage = chunk.usage;
          buffered.push(chunk);
        }
        const { tokensIn, tokensOut, cachedTokensIn, cacheWriteTokens } = extractUsageTokens(mandatoryUsage);
        if (!tokensIn && !tokensOut) {
          throw new Error(`missing mandatory Claude Fable ${fableVersion} usage`);
        }
        const recordCost = recordCostOverride ?? (await import("./agentic/cost-ledger")).recordCost;
        const recorded = await recordCost({
          tenantId: tenantResolver(),
          toolName: providerLabel,
          model: modelResolver(params),
          tokensIn,
          tokensOut,
          cachedTokensIn,
          cacheWriteTokens,
          operation: "chat.completions.create.stream",
        });
        if (recorded !== true) {
          throw new Error(`mandatory Claude Fable ${fableVersion} usage record was not persisted`);
        }
        markStreamLedgerRecorded(true);
        for (const chunk of buffered) yield chunk;
        return;
      }
      let lastUsage: any = null;
      let ledgerRecorded = false;
      try {
        for await (const chunk of result as AsyncIterable<any>) {
          if (chunk?.usage) lastUsage = chunk.usage;
          yield chunk;
        }
      } finally {
        try {
          if (lastUsage) {
            const { tokensIn, tokensOut, cachedTokensIn, cacheWriteTokens } = extractUsageTokens(lastUsage);
            if (tokensIn || tokensOut) {
              const recordCost = recordCostOverride ?? (await import("./agentic/cost-ledger")).recordCost;
              ledgerRecorded = await recordCost({
                tenantId: tenantResolver(),
                toolName: providerLabel,
                model: modelResolver(params),
                tokensIn,
                tokensOut,
                cachedTokensIn,
                cacheWriteTokens,
                operation: "chat.completions.create.stream",
                ...(isFlatRate ? { costUsd: 0 } : {}),
                ...(billingFieldsOverride ?? cheaperInferenceCostFields)(providerLabel, lastUsage),
              });
            }
          }
          if (!ledgerRecorded && providerLabel === "llm.cheaperinference") {
            console.warn("[providers] CheaperInference stream usage was not recorded; cost accounting unavailable");
          }
          markStreamLedgerRecorded(ledgerRecorded);
        } catch (e: any) {
          markStreamLedgerRecorded(false);
          console.warn(`[providers] streaming cost-track failed (${providerLabel}): ${e?.message}`);
        }
      }
    })();
    streamLedgerTarget.current = wrapped;
    // Preserve any extra props the original stream object might expose
    // (controller, response, etc.) by copying them onto the wrapped iterator.
    for (const key of Object.keys(result)) {
      if (!(key in wrapped)) {
        try { (wrapped as any)[key] = result[key]; } catch (_silentErr) { logSilentCatch("server/providers.ts", _silentErr); }
      }
    }
    return wrapped;
  };
}

export function buildPatchedResponsesCreate(
  origCreate: Function,
  modelId: string,
  tenantId: number,
  providerLabel: string,
  recordCostOverride?: (entry: any) => Promise<boolean | void>,
  admissionOverride?: typeof import("./lib/shared-completion-budget").runSharedCompletionBudget,
) {
  return async function patchedResponsesCreate(params: any, options?: any) {
    params = { ...(params || {}) };
    const requestedModel = String(params.model || modelId);
    const normalizedModel = normalizeRetiredModelId(requestedModel);
    if (normalizedModel !== requestedModel || !params.model) {
      params.model = normalizedModel;
    }
    const requestOptions = {
      ...options,
      timeout: options?.timeout ?? 60_000,
      maxRetries: options?.maxRetries ?? 1,
    };
    const isFlatRate =
      providerLabel.startsWith("llm.profundo") ||
      providerLabel.startsWith("llm.standard-compute") ||
      providerLabel.startsWith("llm.openference") ||
      providerLabel.startsWith("llm.opencode-go") ||
      providerLabel.startsWith("llm.gemini-hydrogen") ||
      providerLabel.startsWith("llm.claude-runner");
    const result: any = providerLabel.startsWith("llm.")
      ? await (admissionOverride ?? (await import("./lib/shared-completion-budget")).runSharedCompletionBudget)({
        tenantId, model: normalizedModel, provider: providerLabel, operation: "responses",
        params, options: requestOptions, invoke: (bounded, opts) => origCreate(bounded, opts),
      })
      : await origCreate(params, requestOptions);
    const accountingModel =
      modelId === "gpt-6-astra" && params?.service_tier === "flex"
        ? "gpt-6-astra:flex"
        : normalizedModel;
    const recordUsage = async (usage: any, operation: string) => {
      if (!usage) {
        if (modelId === "gpt-6-astra") throw new Error("GPT-6 Astra response omitted mandatory usage");
        return;
      }
      try {
        const { tokensIn, tokensOut, cachedTokensIn, cacheWriteTokens } = extractUsageTokens(usage);
        if (!tokensIn && !tokensOut) {
          if (modelId === "gpt-6-astra") throw new Error("GPT-6 Astra response reported zero mandatory usage");
          return;
        }
        const recorder = recordCostOverride || (await import("./agentic/cost-ledger")).recordCost;
        const recorded = await recorder({
          tenantId,
          toolName: providerLabel,
          model: accountingModel,
          tokensIn,
          tokensOut,
          cachedTokensIn,
          cacheWriteTokens,
          operation,
          ...(isFlatRate ? { costUsd: 0 } : {}),
        });
        if (modelId === "gpt-6-astra" && recorded === false) {
          throw new Error("mandatory GPT-6 Astra usage record was not persisted");
        }
      } catch (e: any) {
        console.warn(`[providers] Responses API cost-track failed (${providerLabel}): ${e?.message}`);
        if (modelId === "gpt-6-astra") throw e;
      }
    };

    if (params?.stream !== true) {
      await recordUsage(result?.usage, "responses.create");
      return result;
    }
    if (!result || typeof result[Symbol.asyncIterator] !== "function") return result;

    const wrapped = (async function* () {
      let finalUsage: any = null;
      try {
        for await (const event of result as AsyncIterable<any>) {
          if (
            /^response\.(completed|incomplete|failed)$/.test(String(event?.type || "")) &&
            event?.response?.usage
          ) {
            finalUsage = event.response.usage;
          }
          yield event;
        }
      } finally {
        await recordUsage(finalUsage, "responses.create.stream");
      }
    })();
    for (const key of Object.keys(result)) {
      if (!(key in wrapped)) {
        try { (wrapped as any)[key] = result[key]; } catch (_silentErr) { logSilentCatch("server/providers.ts", _silentErr); }
      }
    }
    return wrapped;
  };
}

// R125+137.93 SECURITY/CORRECTNESS — request-local cost-tracking facade.
// The previous implementation MUTATED the shared cached client's
// chat.completions.create in place on EVERY getClientForModel call. Because
// clients are process-wide cached (getUserClient / getSubscriptionClient /
// getIntegrationClient / getVertexExpressClient), each call stacked another
// recording layer on top of the last: one API call was recorded N times in the
// cost ledger (probe measured 3 inserts after 3 wraps), inflating spend
// tallies and the metered circuit breakers, and tenant/model attribution was
// whatever the LATEST concurrent wrap had set (cross-tenant mis-billing race).
// The facade never touches the shared client: it returns a Proxy whose
// chat.completions.create is a per-call patched fn; everything else delegates.
function wrapClientWithCostTracking(client: OpenAI, modelId: string, tenantId: number, providerLabel: string): OpenAI {
  const patchedCreate = buildPatchedCreate(
    client.chat.completions.create.bind(client.chat.completions),
    () => modelId,
    () => tenantId,
    providerLabel,
  );
  const patchedResponsesCreate = buildPatchedResponsesCreate(
    (client as any).responses.create.bind((client as any).responses),
    modelId,
    tenantId,
    providerLabel,
  );
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === "responses") {
        const responses = (target as any).responses;
        return new Proxy(responses, {
          get(responsesTarget, responsesProp) {
            if (responsesProp === "create") return patchedResponsesCreate;
            const value = responsesTarget[responsesProp];
            return typeof value === "function" ? value.bind(responsesTarget) : value;
          },
        });
      }
      if (prop !== "chat") {
        const v = Reflect.get(target, prop, target);
        return typeof v === "function" ? v.bind(target) : v;
      }
      const chat = (target as any).chat;
      return new Proxy(chat, {
        get(chatT, chatP) {
          if (chatP !== "completions") {
            const v = (chatT as any)[chatP];
            return typeof v === "function" ? v.bind(chatT) : v;
          }
          const completions = (chatT as any).completions;
          return new Proxy(completions, {
            get(compT, compP) {
              if (compP === "create") return patchedCreate;
              const v = (compT as any)[compP];
              return typeof v === "function" ? v.bind(compT) : v;
            },
          });
        },
      });
    },
  }) as OpenAI;
}

export const replitOpenai = new OpenAI({
  apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
  maxRetries: 0,
  timeout: 60_000,
  fetch: replitAdmissionFetch,
});

// Round 30 — cost telemetry instrumentation. ~30 sites across the codebase
// call replitOpenai.chat.completions.create directly (task-planner,
// critique-agent, memory-graph, research-pipeline, voice, self-improvement,
// agent-eval, agentic-features, debate-engine, …) — every one of them was
// invisible to the cost ledger. Patch the prototype'd create() once at
// export so all of them flow through recordCost without touching each
// caller. The wrapper reads model from params, defaults tenantId=1
// (single-tenant deployment), and is best-effort: cost-track failures
// must never break the underlying LLM call.
{
  const origCreate = replitOpenai.chat.completions.create.bind(replitOpenai.chat.completions);
  // R94 SECURITY — read tenant from AsyncLocalStorage context set by the
  // auth middleware (or the background-job wrapper). This eliminates the
  // hardcoded `() => 1` cross-tenant cost-leak: tenant A's request now
  // bills tenant A even though replitOpenai is a process-wide singleton.
  // Falls back to ADMIN_TENANT_ID_FALLBACK with a one-line warn for
  // genuinely contextless calls (boot-time health checks, etc.).
  const replitTenantWarned = new Set<string>();
  // Round 31 — same wrapper now handles streaming responses (auto-injects
  // stream_options.include_usage and intercepts the final chunk's .usage).
  (replitOpenai.chat.completions as any).create = buildPatchedCreate(
    origCreate,
    (params) => params?.model || "unknown",
    () => {
      try {
        const tid = currentTenantId();
        if (typeof tid === "number") return tid;
      } catch (_silentErr) { logSilentCatch("server/providers.ts", _silentErr); }
      const stack = new Error().stack?.split("\n").slice(2, 5).join(" | ") || "";
      const stackKey = stack.slice(0, 120);
      if (!replitTenantWarned.has(stackKey)) {
        replitTenantWarned.add(stackKey);
        console.warn(`[providers] replitOpenai called without tenant context — billing ADMIN. caller: ${stackKey}`);
      }
      return ADMIN_TENANT_ID_FALLBACK;
    },
    "replit-openai",
  );
  console.log("[providers] replitOpenai cost-tracking wrapper installed (R94 — AsyncLocalStorage tenant context)");
}

export const PROVIDER_CONFIG: Record<string, { name: string; baseUrl: string; description: string }> = {
  mammouth: { name: "Mammouth API (credits)", baseUrl: MAMMOUTH_BASE_URL, description: "Owner-selected GLM 5.3 Flash and Mistral Large 4; metered API credits, not unlimited subscription calls" },
  "meta-direct": { name: "Meta Model API (owner credits)", baseUrl: META_BASE_URL, description: "Owner primary: approved Spark Contributor for simple work, standard Spark for general work, Wonder for high-end thinking; shared paid-AI daily ceiling" },
  cheaperinference: { name: "CheaperInference", baseUrl: CHEAPER_INFERENCE_BASE_URL, description: "Owner-selected Luna reasoning; metered wallet billing, not a flat-rate lane" },
  replit: { name: "Replit AI (Built-in)", baseUrl: "", description: "Built-in - GPT-5.4, GPT-5.1, no API key needed" },
  openai: { name: "OpenAI", baseUrl: "https://api.openai.com/v1", description: "GPT-5, GPT-5.4, GPT-6 Luna" },
  anthropic: { name: "Anthropic", baseUrl: "https://api.anthropic.com/v1", description: "Claude Opus 4.6, Sonnet 4.6, Haiku 4.5" },
  xai: { name: "xAI (Grok)", baseUrl: "https://api.x.ai/v1", description: "Grok 4.7 and Grok Build (metered direct API)" },
  google: { name: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", description: "Gemini 3.1 Pro, 3 Pro, 3 Flash, 2.5 Pro - cheapest & fastest" },
  perplexity: { name: "Perplexity", baseUrl: "https://api.perplexity.ai", description: "Web research - Sonar, Sonar Pro, Deep Research" },
  openrouter: { name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", description: "MiMo V2, Grok 4.1 Fast, DeepSeek V3.2, Qwen 3.6, Gemma 4, GLM 5.2, Llama 4 & more — one key, frontier models" },
  profundo: { name: "Profundo AI", baseUrl: "https://api.profundoai.com/v1", description: "Flat-rate lane — GPT-5.6 Sol/Luna, Kimi K3, Claude Sonnet 5, Opus 4.8/5, and Fable 5; no token meter" },
  zai: { name: "Z.AI (direct)", baseUrl: "https://api.z.ai/api/paas/v4", description: "Direct Z.AI lane — GLM-5.4 replaces full GLM-5.3 in the existing owner-funded, budget-capped metered lane" },
  openference: { name: "Openference", baseUrl: "https://api.openference.com/v1", description: "Auto Agent flat-rate lane — DeepSeek V4, Kimi K3, MiniMax M3, Qwen 3.8, GLM 5.4 & more" },
  "opencode-go": { name: "OpenCode Go", baseUrl: OPENCODE_GO_BASE_URL, description: "OpenCode Go flat-rate subscription lane — GLM 5.4, Kimi K3.1 Pro, MiMo V2.6 Pro, Muse Ember 1.1 Free & more ($0 marginal within Go quota)" },
};

// A provider lane is a concrete account/transport identity, not merely the
// registry provider named by a model. MoA uses this to keep simultaneous jury
// seats independently paced and health-scoped instead of letting the generic
// fallback ladder collapse every vote onto one endpoint.
export type ProviderLane = "replit" | "openference" | "opencode-go" | "profundo" | "standard-compute" | "claude-runner" | "anthropic-api" | "openai-api" | "zai" | "openrouter" | "xai" | "mammouth" | "meta-direct" | "cheaperinference";

export function providerLaneCanServeModel(lane: ProviderLane, modelId: string): boolean {
  modelId = normalizeModelId(modelId);
  switch (lane) {
    case "cheaperinference":
      return modelId === "cheaperinference/gpt-5.6-luna" || modelId === "cheaperinference/gpt-6-luna";
    case "meta-direct": return !!metaModel(modelId);
    case "mammouth": return !!mammouthModel(modelId);
    case "replit":
      return modelId === "gpt-5.4";
    case "openai-api":
      return modelId === "gpt-5.4" || modelId === "gpt-6.3-astra" || isGpt6LunaModel(modelId);
    case "openference":
      return !!OPENFERENCE_MODEL_MAP[modelId];
    case "opencode-go":
      return !!OPENCODE_GO_MODEL_MAP[modelId];
    case "profundo":
      return !!PROFUNDO_MODEL_MAP[modelId];
    case "standard-compute":
      return !!standardComputeModelId(modelId);
    case "claude-runner":
      return MODEL_REGISTRY.some((model) => model.id === modelId && model.provider === "anthropic");
    case "anthropic-api":
      return MODEL_REGISTRY.some((model) => model.id === modelId && model.provider === "anthropic");
    case "zai":
      return !!ZAI_MODEL_MAP[modelId];
    case "openrouter":
      return MODEL_REGISTRY.some((model) => model.id === modelId && model.provider === "openrouter");
    case "xai":
      return modelId === "grok-4.7";
  }
}

// ── Profundo flat-rate lane (Bob 2026-08-08) ────────────────────────────────
// Bob's $20/mo unlimited plan at api.profundoai.com (OpenAI-compatible, Bearer
// key, chat completions incl. tools; Responses API exists but tool OUTPUT compat
// is unsupported — always use chat completions). Registry ids map to Profundo's
// bare catalog ids. Marginal cost is $0 (flat membership), so this lane runs
// BEFORE the $0-policy substitution: a mapped metered model routes here at full
// quality instead of being downgraded to free modelfarm. 429 = fair-use pacing
// (pace, don't parallelize); 401 = key revoked.
const PROFUNDO_MODEL_MAP: Record<string, string> = {
  "moonshotai/kimi-k3": "kimi-k3",
  "claude-opus-5": "claude-opus-5",
  "claude-opus-4-8": "claude-opus-4-8",
  // Fable-5 stays LAST-RESORT by doctrine (never a default), but when it IS
  // reached it now serves flat-rate instead of metered Anthropic key.
  "claude-fable-5": "claude-fable-5",
  // Catalog narrowed by Profundo's 2026-09-07 retirement notice. Keep this map
  // fail-closed to the exact seven IDs the provider says remain available.
  "gpt-5.6-sol": "gpt-5.6-sol",
  "gpt-5.6-luna": "gpt-5.6-luna",
  "claude-sonnet-5": "claude-sonnet-5",
};

function getProfundoKey(): string | null {
  if (process.env.PROFUNDO_ENABLED === "0") return null;
  // The stored secret can carry a stray whitespace char from the paste — strip
  // ALL whitespace, not just trim (verified live 2026-08-08: raw key 401s,
  // stripped key authenticates).
  const raw = process.env.PROFUNDO_API_KEY;
  if (!raw) return null;
  const key = raw.replace(/\s+/g, "");
  return key.length >= 20 ? key : null;
}

/** Local access readiness only: no inference, credential disclosure or uptime claim. */
export function providerLaneLocallyReady(lane: ProviderLane): boolean {
  if (!isProviderHealthy(lane)) return false;
  switch (lane) {
    case "cheaperinference": return cheaperInferenceReady();
    case "meta-direct": return metaReady();
    case "mammouth": return mammouthReady();
    case "claude-runner": return isClaudeRunnerAvailable();
    case "profundo": return getProfundoKey() !== null;
    case "standard-compute": return standardComputeReady();
    case "openference": return hasOpenferenceKey();
    case "opencode-go": return hasOpenCodeGoKey();
    case "replit": return !!process.env.AI_INTEGRATIONS_OPENAI_API_KEY && !!process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
    case "openai-api": return !!process.env.OPENAI_API_KEY?.trim();
    case "anthropic-api": return !!process.env.ANTHROPIC_API_TOKEN?.trim();
    case "openrouter": return !!process.env.OPENROUTER_API_KEY?.trim();
    case "zai": return !!process.env.ZAI_GLM5_API_KEY?.trim();
    case "xai": return !!process.env.XAI_API_KEY?.trim();
  }
}

function getProfundoClient(): OpenAI | null {
  const key = getProfundoKey();
  if (!key) return null;
  const cacheKey = "profundo-flat";
  if (!clientCache.has(cacheKey)) {
    clientCache.set(cacheKey, new OpenAI({
      apiKey: key,
      baseURL: PROVIDER_CONFIG.profundo.baseUrl,
      timeout: 90_000,
      maxRetries: 0,
    }));
  }
  return wrapClientWithParamAdaptation(clientCache.get(cacheKey)!);
}

// Request-local facade (never an in-place patch of the cached client) that marks
// the "profundo" health identity on auth/rate-limit/outage errors so the router
// stops routing to a dead Profundo lane for the health TTL, WITHOUT poisoning the
// registry provider (openrouter/google) whose health state is unrelated transport.
export function wrapProfundoFailureMarking(client: OpenAI): OpenAI {
  const wrapped = Object.create(client);
  const completions = Object.create(client.chat.completions);
  const origCreate = client.chat.completions.create.bind(client.chat.completions);
  completions.create = (async (...args: Parameters<typeof origCreate>) => {
    try {
      return await origCreate(...args);
    } catch (err: any) {
      const status = err?.status ?? err?.response?.status;
      const errorName = String(err?.name || "");
      const errorCode = String(err?.code || "");
      const isTransportFailure =
        status == null &&
        (
          errorName === "APIConnectionError" ||
          errorName === "APIConnectionTimeoutError" ||
          ["ECONNABORTED", "ECONNREFUSED", "ECONNRESET", "ENETUNREACH", "ETIMEDOUT"].includes(errorCode)
        );
      if (
        status === 401 ||
        status === 403 ||
        status === 429 ||
        (status >= 500 && status <= 599) ||
        isTransportFailure
      ) {
        const reason = status
          ? `HTTP ${status}: ${String(err?.message || "").slice(0, 60)}`
          : `${errorName || errorCode || "transport failure"}: ${String(err?.message || "").slice(0, 60)}`;
        markProviderUnhealthyOnce("profundo", err, reason);
      }
      throw err;
    }
  }) as typeof origCreate;
  const chat = Object.create(client.chat);
  chat.completions = completions;
  wrapped.chat = chat;
  return wrapped as OpenAI;
}

const profundoStartGate = createProfundoStartGate();

function wrapProfundoPacing(client: OpenAI): OpenAI {
  const wrapped = Object.create(client);
  const completions = Object.create(client.chat.completions);
  const origCreate = client.chat.completions.create.bind(client.chat.completions);
  completions.create = async (...args: Parameters<typeof origCreate>) => {
    await profundoStartGate.waitForStart(args[1]?.signal ?? undefined);
    return origCreate(...args);
  };
  const chat = Object.create(client.chat);
  chat.completions = completions;
  wrapped.chat = chat;
  return wrapped as OpenAI;
}

// Shared Profundo flat-lane resolver (R125+154): returns a cost-tracked client
// when the model is on Bob's flat $20/mo membership and the lane is healthy,
// else null so the caller falls through to its normal ladder. Used both by the
// main non-replit path AND early in the replit branch (so gpt-5.6-sol / gpt-5.5
// serve the REAL model via Profundo instead of the modelfarm gpt-5.4 downgrade).
function tryProfundoLane(
  modelId: string,
  tenantId: number | undefined,
): { client: OpenAI; actualModelId: string } | null {
  const profundoId = PROFUNDO_MODEL_MAP[modelId];
  if (!profundoId || !isProviderHealthy("profundo")) return null;
  const profundoClient = getProfundoClient();
  if (!profundoClient) return null;
  const profundoTenant = (() => {
    if (typeof tenantId === "number" && tenantId > 0) return tenantId;
    console.warn(`[providers] missing tenantId for profundo/${modelId} cost attribution — falling back to ADMIN_TENANT_ID. Stack:\n${new Error().stack?.split("\n").slice(2, 6).join("\n")}`);
    return ADMIN_TENANT_ID_FALLBACK;
  })();
  console.log(`[providers] Routing ${modelId} → Profundo flat-rate lane as ${profundoId} ($0 marginal — flat membership, no token meter)`);
  return {
    client: Object.assign(wrapClientWithCostTracking(
      wrapProfundoPacing(wrapProfundoFailureMarking(wrapProfundoTransientRetry(profundoClient))),
      profundoId,
      profundoTenant,
      "llm.profundo",
    ), { [PROFUNDO_CLIENT_MARKER]: true }),
    actualModelId: profundoId,
  };
}

// ── Openference Auto Agent lane ─────────────────────────────────────────────
// The Auto Agent plan authorizes generic runtimes such as VisionClaw. Its
// OpenAI-compatible API uses Bearer authentication and charges a flat plan fee,
// so each completion has zero marginal ledger cost. The provider can still
// return 429s, so all request creation shares one modest paced queue.
const OPENFERENCE_MODEL_MAP: Record<string, string> = {
  "openference/deepseek-v4-pro": "DeepSeek-V4-Pro",
  "openference/deepseek-v4-pro-0813": "DeepSeek-V4-Pro-0813",
  "openference/deepseek-v4-flash-vision-exp": "DeepSeek-V4-Flash-Vision-Exp",
  "openference/kimi-k3": "Kimi K3",
  "openference/minimax-m3": "MiniMax M3",
  "openference/qwen3.8-27b": "Qwen3.8 27b",
  "openference/glm-5.4": "GLM-5.4",
  "openference/glm-5.2": "GLM-5.2",
  "openference/ox-alpha": "Ox Alpha",
};

function getOpenferenceKey(): string | null {
  if (process.env.OPENFERENCE_ENABLED === "0") return null;
  const raw = process.env.OPENFERENCE_API_KEY;
  if (!raw) return null;
  const key = raw.replace(/\s+/g, "");
  return key.length >= 20 ? key : null;
}

export function hasOpenferenceKey(): boolean {
  return !!getOpenferenceKey();
}

function getOpenferenceClient(): OpenAI | null {
  const key = getOpenferenceKey();
  if (!key) return null;
  const cacheKey = `openference-${crypto.createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
  if (!clientCache.has(cacheKey)) {
    clientCache.set(cacheKey, new OpenAI({
      apiKey: key,
      baseURL: PROVIDER_CONFIG.openference.baseUrl,
      timeout: 90_000,
      maxRetries: 0,
    }));
  }
  return wrapClientWithParamAdaptation(clientCache.get(cacheKey)!);
}

function createProviderStartGate(
  provider: string,
  options: { intervalMs?: number; queueTimeoutMs?: number } = {},
) {
  const intervalMs = Math.max(0, Math.min(options.intervalMs ?? 250, 60_000));
  const queueTimeoutMs = Math.max(1, Math.min(options.queueTimeoutMs ?? 10_000, 60_000));
  let queue: Promise<void> = Promise.resolve();
  let nextAllowedAt = 0;

  return {
    waitForStart(signal?: AbortSignal): Promise<void> {
      if (signal?.aborted) return Promise.reject(new Error(`${provider} paced request was aborted`));

      let cancelled = false;
      const scheduled = queue.then(async () => {
        if (cancelled) return;
        const waitMs = Math.max(0, nextAllowedAt - Date.now());
        if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
        if (cancelled) return;
        nextAllowedAt = Date.now() + intervalMs;
      });
      // Release the FIFO after granting a start slot, never after the completion
      // itself. A slow upstream response must not turn pacing into a global stall.
      queue = scheduled.then(() => undefined, () => undefined);

      return new Promise<void>((resolve, reject) => {
        let settled = false;
        const finish = (callback: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          signal?.removeEventListener("abort", onAbort);
          callback();
        };
        const onAbort = () => {
          cancelled = true;
          finish(() => reject(new Error(`${provider} paced request was aborted`)));
        };
        const timeout = setTimeout(() => {
          cancelled = true;
          finish(() => reject(new Error(`${provider} pacing queue exceeded ${queueTimeoutMs}ms`)));
        }, queueTimeoutMs);
        signal?.addEventListener("abort", onAbort, { once: true });
        scheduled.then(
          () => {
            if (!cancelled) finish(resolve);
          },
          (error) => finish(() => reject(error)),
        );
      });
    },
  };
}

export function createOpenferenceStartGate(options: { intervalMs?: number; queueTimeoutMs?: number } = {}) {
  return createProviderStartGate("Openference", options);
}

export function createProfundoStartGate(options: { intervalMs?: number; queueTimeoutMs?: number } = {}) {
  return createProviderStartGate("Profundo", { intervalMs: 500, queueTimeoutMs: 15_000, ...options });
}

export function createClaudeRunnerStartGate(options: { intervalMs?: number; queueTimeoutMs?: number } = {}) {
  return createProviderStartGate("Claude Runner", { intervalMs: 400, queueTimeoutMs: 15_000, ...options });
}

const openferenceStartGate = createOpenferenceStartGate();

function wrapOpenferencePacing(client: OpenAI): OpenAI {
  const wrapped = Object.create(client);
  const completions = Object.create(client.chat.completions);
  const origCreate = client.chat.completions.create.bind(client.chat.completions);
  completions.create = async (...args: Parameters<typeof origCreate>) => {
    await openferenceStartGate.waitForStart(args[1]?.signal ?? undefined);
    return origCreate(...args);
  };
  const chat = Object.create(client.chat);
  chat.completions = completions;
  wrapped.chat = chat;
  return wrapped as OpenAI;
}

/** Retry an explicit Openference rate-limit/unavailable response once; never retry an ambiguous transport failure. */
export function wrapOpenferenceRateLimitRetry(
  client: OpenAI,
  deps: {
    sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
    now?: () => number;
    random?: () => number;
  } = {},
): OpenAI {
  const sleep = deps.sleep ?? ((ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Openference retry was aborted"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("Openference retry was aborted"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  }));
  const now = deps.now ?? Date.now;
  const random = deps.random ?? Math.random;
  const maxRetryWaitMs = 20_000;
  const wrapped = Object.create(client);
  const completions = Object.create(client.chat.completions);
  const origCreate = client.chat.completions.create.bind(client.chat.completions);
  completions.create = async (...args: Parameters<typeof origCreate>) => {
    try {
      return await origCreate(...args);
    } catch (err: any) {
      const status = Number(err?.status ?? err?.response?.status);
      if (
        args[1]?.maxRetries === 0 ||
        (status !== 429 && status !== 503) ||
        isFelixExpertTransportAmbiguous(err)
      ) throw err;

      const headers = err?.headers;
      const responseHeaders = err?.response?.headers;
      const rawRetryAfter =
        headers?.get?.("retry-after") ?? headers?.["retry-after"] ??
        responseHeaders?.get?.("retry-after") ?? responseHeaders?.["retry-after"];
      let retryAfterMs: number | undefined;
      if (rawRetryAfter !== undefined && rawRetryAfter !== null && String(rawRetryAfter).trim()) {
        const seconds = Number(rawRetryAfter);
        if (Number.isFinite(seconds) && seconds >= 0) {
          retryAfterMs = seconds * 1_000;
        } else {
          const date = Date.parse(String(rawRetryAfter));
          if (Number.isFinite(date)) retryAfterMs = Math.max(0, date - now());
        }
      }
      // Do not retry earlier than the provider's requested delay. If its delay
      // exceeds this bounded wait, let the expert lane resolver fail over.
      if (retryAfterMs !== undefined && retryAfterMs > maxRetryWaitMs) throw err;
      const fallbackMs = 250 * (0.75 + random() * 0.5);
      const waitMs = retryAfterMs ?? Math.round(fallbackMs);
      console.warn(`[providers] Openference HTTP ${status}; retrying once in ${waitMs}ms`);
      await sleep(waitMs, args[1]?.signal ?? undefined);
      return origCreate(...args);
    }
  };
  const chat = Object.create(client.chat);
  chat.completions = completions;
  wrapped.chat = chat;
  return wrapped as OpenAI;
}

export function wrapOpenferenceFailureMarking(client: OpenAI): OpenAI {
  const wrapped = Object.create(client);
  const completions = Object.create(client.chat.completions);
  const origCreate = client.chat.completions.create.bind(client.chat.completions);
  completions.create = (async (...args: Parameters<typeof origCreate>) => {
    try {
      return await origCreate(...args);
    } catch (err: any) {
      const status = err?.status ?? err?.response?.status;
      if (status === 401 || status === 403 || status === 429 || (status >= 500 && status <= 599)) {
        // 529 reports upstream model capacity, not account/transport failure.
        // Quarantining every model here disables working subscription backups.
        const requestedModel = String((args[0] as any)?.model || "");
        const modelOverload = status === 529 && Object.values(OPENFERENCE_MODEL_MAP).includes(requestedModel);
        markProviderUnhealthyOnce(
          modelOverload ? `openference:model:${requestedModel}` : "openference",
          err,
          `HTTP ${status}: ${String(err?.message || "").slice(0, 60)}`,
        );
      }
      throw err;
    }
  }) as typeof origCreate;
  const chat = Object.create(client.chat);
  chat.completions = completions;
  wrapped.chat = chat;
  return wrapped as OpenAI;
}

function tryOpenferenceLane(
  modelId: string,
  tenantId: number | undefined,
): { client: OpenAI; actualModelId: string } | null {
  const actualModelId = OPENFERENCE_MODEL_MAP[modelId];
  if (!actualModelId || !isProviderHealthy("openference") ||
      !isProviderHealthy(`openference:model:${actualModelId}`)) return null;
  const client = getOpenferenceClient();
  if (!client) return null;
  const costTenant = typeof tenantId === "number" && tenantId > 0 ? tenantId : ADMIN_TENANT_ID_FALLBACK;
  console.log(`[providers] Routing ${modelId} → Openference Auto Agent as ${actualModelId} ($0 marginal — provider pacing enabled)`);
  return {
    client: wrapClientWithCostTracking(
      wrapOpenferenceFailureMarking(
        wrapOpenferenceRateLimitRetry(wrapOpenferencePacing(client)),
      ),
      actualModelId,
      costTenant,
      "llm.openference",
    ),
    actualModelId,
  };
}

// ── OpenCode Go flat-rate subscription lane ─────────────────────────────────
// Uses OPENCODE_API_KEY with validated client headers (User-Agent +
// x-opencode-session), live 5h/weekly/monthly quota check, and automatic
// minimal-reasoning adaptation for mandatory-reasoning models like
// muse-ember-1.1-free. Billed at $0 marginal against Bob's active Go plan.
function getOpenCodeGoClient(): OpenAI | null {
  const key = getOpenCodeGoKey();
  if (!key) return null;
  const cacheKey = `opencode-go-${crypto.createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
  if (!clientCache.has(cacheKey)) {
    clientCache.set(cacheKey, new OpenAI({
      apiKey: key,
      baseURL: OPENCODE_GO_BASE_URL,
      timeout: 25_000,
      maxRetries: 0,
      defaultHeaders: buildOpenCodeGoHeaders(),
    }));
  }
  return clientCache.get(cacheKey)!;
}

function wrapOpenCodeGoAdapter(client: OpenAI, upstreamModelId: string): OpenAI {
  const wrapped = Object.create(client);
  const completions = Object.create(client.chat.completions);
  const origCreate = client.chat.completions.create.bind(client.chat.completions);
  completions.create = (async (...args: Parameters<typeof origCreate>) => {
    const adaptedParams = adaptOpenCodeGoParams(upstreamModelId, args[0] as any);
    try {
      const result = await origCreate(adaptedParams, args[1]);
      return result;
    } catch (err: any) {
      const status = err?.status ?? err?.statusCode;
      const errName = String(err?.name || "");
      const errMsg = String(err?.message || err);
      const isConnOrTimeout =
        status == null && (
          errName === "APIConnectionTimeoutError" ||
          errName === "APIConnectionError" ||
          err?.code === "ETIMEDOUT" ||
          err?.code === "ECONNABORTED" ||
          err?.code === "ECONNRESET" ||
          /timed out|timeout|aborted|socket|econn/i.test(errMsg)
        );
      if (
        status === 401 ||
        status === 403 ||
        status === 429 ||
        (typeof status === "number" && status >= 500) ||
        isConnOrTimeout
      ) {
        markProviderUnhealthy("opencode-go", `${status != null ? `HTTP ${status}` : (errName || "timeout")}: ${errMsg.slice(0, 120)}`);
      }
      throw err;
    }
  }) as typeof origCreate;
  const chat = Object.create(client.chat);
  chat.completions = completions;
  wrapped.chat = chat;
  return wrapped as OpenAI;
}

function tryOpenCodeGoLane(
  modelId: string,
  tenantId: number | undefined,
): { client: OpenAI; actualModelId: string } | null {
  const actualModelId = OPENCODE_GO_MODEL_MAP[modelId];
  if (!actualModelId || !hasOpenCodeGoKey() || !isProviderHealthy("opencode-go") || !isOpenCodeGoQuotaAvailableSync()) {
    return null;
  }
  const client = getOpenCodeGoClient();
  if (!client) return null;
  const costTenant = typeof tenantId === "number" && tenantId > 0 ? tenantId : ADMIN_TENANT_ID_FALLBACK;
  console.log(`[providers] Routing ${modelId} → OpenCode Go subscription lane as ${actualModelId} ($0 marginal)`);
  return {
    client: wrapClientWithCostTracking(
      wrapOpenCodeGoAdapter(client, actualModelId),
      actualModelId,
      costTenant,
      "llm.opencode-go",
    ),
    actualModelId,
  };
}

function wrapOpenRouterFreePromoSafety(client: OpenAI, modelId: string): OpenAI {
  if (!modelId.endsWith(":free")) return client;
  const wrapped = Object.create(client);
  const completions = Object.create(client.chat.completions);
  const origCreate = client.chat.completions.create.bind(client.chat.completions);
  completions.create = (async (...args: Parameters<typeof origCreate>) => {
    const adaptedParams = adaptPromotionalFreeParams(modelId, args[0] as any);
    try {
      return await origCreate(adaptedParams, args[1]);
    } catch (err: any) {
      const status = err?.status ?? err?.statusCode;
      if (status === 402 || status === 404 || status === 410) {
        markFreePromoModelUnavailable(modelId, `runtime_http_${status}`);
      }
      throw err;
    }
  }) as typeof origCreate;
  const chat = Object.create(client.chat);
  chat.completions = completions;
  wrapped.chat = chat;
  return wrapped as OpenAI;
}

// ── Z.AI direct lane (Bob 2026-08-14) ───────────────────────────────────────
// Owner-requested GLM-5.4 replacement of the existing funded full GLM-5.3 lane.
// Standard API, never Coding Plan. The pinned jury's owner/metered gates remain;
// generic routing does not gain access to this account. No automatic paid retry.
const ZAI_MODEL_MAP: Record<string, string> = {
  "z-ai/glm-5.4": "glm-5.4",
};

function getZaiKey(): string | null {
  const raw = process.env.ZAI_GLM5_API_KEY;
  if (!raw) return null;
  const key = raw.replace(/\s+/g, "");
  return key.length >= 20 ? key : null;
}

function getZaiClient(): OpenAI | null {
  const key = getZaiKey();
  if (!key) return null;
  const cacheKey = "zai-direct";
  if (!clientCache.has(cacheKey)) {
    clientCache.set(cacheKey, new OpenAI({ apiKey: key, baseURL: PROVIDER_CONFIG.zai.baseUrl,
      maxRetries: 0, timeout: 60_000 }));
  }
  return wrapClientWithParamAdaptation(clientCache.get(cacheKey)!);
}

// Request-local facade (same pattern as wrapProfundoFailureMarking — never an
// in-place patch of the cached client). Marks the "zai" health identity on
// auth/permission/rate-limit/outage errors so the router stops paying the
// round-trip while the lane is dead; the caller falls to the normal ladder.
export function wrapZaiFailureMarking(client: OpenAI, checkAccess: () => Promise<void>): OpenAI {
  const wrapped = Object.create(client);
  const completions = Object.create(client.chat.completions);
  const origCreate = client.chat.completions.create.bind(client.chat.completions);
  completions.create = (async (...args: Parameters<typeof origCreate>) => {
    try {
      // This wrapper is INSIDE accounting: admission may have awaited a DB lock.
      // Recheck revocation immediately before the physical SDK invocation.
      try {
        await checkAccess();
        (args[1] as any)?.signal?.throwIfAborted();
      } catch (error) {
        throw new Glm54PreDispatchDenied(error);
      }
      const response = await origCreate(...args);
      const expected = (args[0] as any)?.model;
      if (expected === "glm-5.4") {
        const validUsage = (usage: any) => Number.isSafeInteger(usage?.prompt_tokens) &&
          usage.prompt_tokens >= 0 && Number.isSafeInteger(usage?.completion_tokens) &&
          usage.completion_tokens >= 0 && usage.prompt_tokens + usage.completion_tokens > 0;
        if ((args[0] as any)?.stream) {
          return (async function* () {
            let modelSeen = false, usage: any;
            for await (const chunk of response as any) {
              if (chunk.model && chunk.model !== expected) throw new Error("Z.AI served model identity mismatch");
              if (chunk.model === expected) modelSeen = true;
              if (chunk.usage) usage = chunk.usage;
              yield chunk;
            }
            if (!modelSeen) throw new Error("Z.AI stream omitted served model identity; reservation retained");
            if (!validUsage(usage)) {
              console.warn("[zai] Missing streamed usage receipt; reservation retained, no cost invented");
              throw new Error("Z.AI stream omitted valid usage; reservation retained");
            }
          })();
        }
        if ((response as any)?.model !== expected) throw new Error("Z.AI served model identity mismatch");
        if (!validUsage((response as any)?.usage)) {
          console.warn("[zai] Missing usage receipt; reservation retained, no cost invented");
          throw new Error("Z.AI omitted valid usage; reservation retained");
        }
      }
      return response;
    } catch (err: any) {
      const status = err?.status ?? err?.response?.status;
      if (status === 401 || status === 403 || status === 429 || (status >= 500 && status <= 599)) {
        markProviderUnhealthy("zai", `HTTP ${status}: ${String(err?.message || "").slice(0, 60)}`);
      }
      throw err;
    }
  }) as typeof origCreate;
  const chat = Object.create(client.chat);
  chat.completions = completions;
  wrapped.chat = chat;
  return wrapped as OpenAI;
}

function tryZaiLane(
  modelId: string,
  tenantId: number | undefined,
): { client: OpenAI; actualModelId: string } | null {
  if (tenantId !== ADMIN_TENANT_ID_FALLBACK || process.env.ZAI_GLM54_DISABLED === "1") return null;
  const zaiId = ZAI_MODEL_MAP[modelId];
  if (!zaiId || !isProviderHealthy("zai")) return null;
  const zaiClient = getZaiClient();
  if (!zaiClient) return null;
  const zaiTenant = (() => {
    if (typeof tenantId === "number" && tenantId > 0) return tenantId;
    console.warn(`[providers] missing tenantId for zai/${modelId} cost attribution — falling back to ADMIN_TENANT_ID. Stack:\n${new Error().stack?.split("\n").slice(2, 6).join("\n")}`);
    return ADMIN_TENANT_ID_FALLBACK;
  })();
  console.log(`[providers] Routing ${modelId} → Z.AI direct lane as ${zaiId} (metered — owner-funded Z.AI account, Bob 2026-08-14)`);
  const checkAccess = async () => {
    const { ownerJuryMeteredEnabled } = await import("./agentic/cost-ledger");
    if (tenantId !== ADMIN_TENANT_ID_FALLBACK || currentTenantId() !== tenantId ||
        process.env.ZAI_GLM54_DISABLED === "1" || !isProviderHealthy("zai") ||
        !ownerJuryMeteredEnabled()) {
      throw new Error("Direct GLM 5.4 owner context or provider permission unavailable");
    }
  };
  const tracked = wrapClientWithCostTracking(wrapZaiFailureMarking(zaiClient, checkAccess), zaiId, zaiTenant, "llm.zai");
  const create = createGlm54Completion(tracked.chat.completions.create.bind(tracked.chat.completions), checkAccess);
  return { client: { chat: { completions: { create } } } as unknown as OpenAI, actualModelId: zaiId };
}

const INTEGRATION_ENV: Record<string, { apiKeyEnv: string; baseUrlEnv: string }> = {
  anthropic: { apiKeyEnv: "AI_INTEGRATIONS_ANTHROPIC_API_KEY", baseUrlEnv: "AI_INTEGRATIONS_ANTHROPIC_BASE_URL" },
  google: { apiKeyEnv: "AI_INTEGRATIONS_GEMINI_API_KEY", baseUrlEnv: "AI_INTEGRATIONS_GEMINI_BASE_URL" },
};

function getIntegrationClient(provider: string): OpenAI | null {
  const env = INTEGRATION_ENV[provider];
  if (!env) return null;
  const apiKey = process.env[env.apiKeyEnv];
  const baseURL = process.env[env.baseUrlEnv];
  if (!apiKey || !baseURL) return null;
  const cacheKey = `integration-${provider}`;
  if (!clientCache.has(cacheKey)) {
    clientCache.set(cacheKey, new OpenAI({ apiKey, baseURL }));
  }
  return wrapClientWithParamAdaptation(clientCache.get(cacheKey)!);
}

export function hasIntegrationFallback(provider: string): boolean {
  const env = INTEGRATION_ENV[provider];
  if (!env) return false;
  return !!(process.env[env.apiKeyEnv] && process.env[env.baseUrlEnv]);
}

const clientCache = new Map<string, OpenAI>();
const claudeRunnerStartGate = createClaudeRunnerStartGate();

// Exported to keep the real Claude Runner bridge path regression-testable
// without needing to start a subscription-backed CLI process in node:test.
export function wrapClaudeRunnerPacing(
  client: OpenAI,
  startGate = claudeRunnerStartGate,
): OpenAI {
  const wrapped = Object.create(client);
  const completions = Object.create(client.chat.completions);
  const origCreate = client.chat.completions.create.bind(client.chat.completions);
  completions.create = async (...args: Parameters<typeof origCreate>) => {
    await startGate.waitForStart(args[1]?.signal ?? undefined);
    return origCreate(...args);
  };
  const chat = Object.create(client.chat);
  chat.completions = completions;
  wrapped.chat = chat;
  return wrapped as OpenAI;
}

function getReplit(): OpenAI {
  if (!clientCache.has("replit")) {
    clientCache.set("replit", new OpenAI({
      apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
      baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
      maxRetries: 0,
      timeout: 60_000,
      fetch: replitAdmissionFetch,
    }));
  }
  return wrapClientWithParamAdaptation(clientCache.get("replit")!);
}

const SUBSCRIPTION_BASE_URLS: Record<string, string> = {
  openai: "https://api.openai.com/v1",
};

function getSubscriptionClient(provider: string, token: string): OpenAI {
  // R94 SECURITY — cache by SHA256(full token) instead of last-8-chars suffix
  // to eliminate cross-tenant client/token confusion via suffix collision.
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex").slice(0, 32);
  const cacheKey = `sub-${provider}-${tokenHash}`;
  if (!clientCache.has(cacheKey)) {
    clientCache.set(cacheKey, new OpenAI({
      apiKey: token,
      baseURL: SUBSCRIPTION_BASE_URLS[provider] || PROVIDER_CONFIG[provider]?.baseUrl,
    }));
  }
  return wrapClientWithParamAdaptation(clientCache.get(cacheKey)!);
}

configureProviderRecovery({
  resolveClientForModel: getClientForModel,
  getSubscriptionClient,
  supportsSubscription: (provider) => !!SUBSCRIPTION_BASE_URLS[provider],
});

export const LEGACY_MODEL_ALIASES: Record<string, string> = {
  "gpt-4o-mini": "gpt-5.4",
  "gpt-4o": "gpt-5.4",
  "gpt-4": "gpt-5.4",
  "gpt-4-turbo": "gpt-5.4",
  "gpt-4.1": "gpt-5.4",
  "claude-3-opus": "claude-opus-4-8",
  "claude-3-sonnet": "claude-sonnet-5",
  "claude-3-haiku": "claude-haiku-4-5",
  "gemini-pro": "gemini-3-flash-preview",
  "gemini-1.5-pro": "gemini-3-flash-preview",
  "gemini-3.5-flash": "google/gemini-3.7-flash",
};

/**
 * Normalize a (possibly legacy/persisted) model id to its current canonical
 * registry id. Conversations/settings persisted before the gpt-5.4 upgrade
 * can carry retired IDs; request paths that hard-validate against
 * MODEL_REGISTRY must run this BEFORE the registry lookup or those rows fail
 * with "Unknown model" even though getClientForModel would have aliased them.
 */
export function normalizeModelId(modelId: string): string {
  return normalizeRetiredModelId(LEGACY_MODEL_ALIASES[modelId] || modelId);
}

function tryClaudeRunnerLane(
  modelId: string,
  tenantId: number | undefined,
  requiresTools: boolean | undefined,
): { client: OpenAI; actualModelId: string } | null {
  if (requiresTools || !isClaudeRunnerAvailable()) return null;
  const cacheKey = "claude-runner-bridge";
  if (!clientCache.has(cacheKey)) {
    clientCache.set(cacheKey, new OpenAI({
      apiKey: "claude-runner-local",
      baseURL: getClaudeRunnerBaseUrl(),
    }));
  }
  const costTenant = typeof tenantId === "number" && tenantId > 0 ? tenantId : ADMIN_TENANT_ID_FALLBACK;
  console.log(`[providers] Routing ${modelId} through Claude Runner bridge (subscription lane, $0 marginal)`);
  return {
    client: wrapClientWithCostTracking(
      wrapClaudeRunnerPacing(wrapClientWithParamAdaptation(clientCache.get(cacheKey)!)),
      modelId,
      costTenant,
      "llm.claude-runner",
    ),
    actualModelId: modelId,
  };
}

export function wrapOpenRouterFailureMarking(client: OpenAI): OpenAI {
  const wrapped = Object.create(client);
  const completions = Object.create(client.chat.completions);
  const origCreate = client.chat.completions.create.bind(client.chat.completions);
  completions.create = (async (...args: Parameters<typeof origCreate>) => {
    try {
      return await origCreate(...args);
    } catch (err: any) {
      const status = err?.status ?? err?.response?.status;
      const errorName = String(err?.name || "");
      const errorCode = String(err?.code || "");
      const isTransportFailure =
        status == null &&
        (
          errorName === "APIConnectionError" ||
          errorName === "APIConnectionTimeoutError" ||
          ["ECONNABORTED", "ECONNREFUSED", "ECONNRESET", "ENETUNREACH", "ETIMEDOUT"].includes(errorCode)
        );
      if (
        status === 401 ||
        status === 403 ||
        status === 429 ||
        (status >= 500 && status <= 599) ||
        isTransportFailure
      ) {
        const failureIdentity = status ?? (errorCode || errorName || "transport");
        markProviderUnhealthy("openrouter", `HTTP ${failureIdentity}: ${String(err?.message || "").slice(0, 60)}`);
      }
      throw err;
    }
  }) as typeof origCreate;
  const chat = Object.create(client.chat);
  chat.completions = completions;
  wrapped.chat = chat;
  return wrapped as OpenAI;
}

function tryPinnedOpenRouterLane(
  modelId: string,
  tenantId: number | undefined,
): { client: OpenAI; actualModelId: string } | null {
  if (!isProviderHealthy("openrouter")) return null;
  const key = (process.env.OPENROUTER_API_KEY || "").trim();
  if (!key.startsWith("sk-or-")) return null;
  const costTenant = typeof tenantId === "number" && tenantId > 0
    ? tenantId
    : ADMIN_TENANT_ID_FALLBACK;
  console.log(`[providers] Routing ${modelId} → OpenRouter metered recovery lane (health-aware provider fallback enabled)`);
  return {
    client: wrapClientWithCostTracking(
      wrapOpenRouterFailureMarking(getUserClient("openrouter", key)),
      modelId,
      costTenant,
      "llm.openrouter",
    ),
    actualModelId: modelId,
  };
}

export async function runUnionAlphaSyntheticFixture(
  fixtureId: string,
): Promise<UnionAlphaFixtureOutput> {
  if (process.env.UNION_ALPHA_SYNTHETIC_EVAL_ENABLED !== "1") {
    throw new Error("[union-alpha-eval] UNION_ALPHA_SYNTHETIC_EVAL_ENABLED must be exactly 1");
  }
  const fixture = UNION_ALPHA_SYNTHETIC_FIXTURES.find((candidate) => candidate.id === fixtureId);
  if (!fixture) {
    throw new Error(`[union-alpha-eval] unknown bundled fixture "${fixtureId}"`);
  }
  if (!isProviderHealthy("openrouter")) {
    throw new Error("[union-alpha-eval] OpenRouter is unavailable");
  }
  const key = (process.env.OPENROUTER_API_KEY || "").trim();
  if (!key.startsWith("sk-or-")) {
    throw new Error("[union-alpha-eval] OpenRouter credential is unavailable");
  }

  const client = wrapClientWithParamAdaptation(new OpenAI({
    apiKey: key,
    baseURL: PROVIDER_CONFIG.openrouter.baseUrl,
    timeout: 60_000,
    maxRetries: 0,
    defaultHeaders: {
      "HTTP-Referer": process.env.REPLIT_DOMAINS
        ? `https://${process.env.REPLIT_DOMAINS.split(",")[0]}`
        : "https://localhost:5000",
      "X-Title": "VisionClaw Union Alpha Synthetic Evaluation",
    },
  }));
  const usesTool = fixture.kind === "tool";
  const completion = await client.chat.completions.create({
    model: "stealth/union-alpha",
    messages: [
      {
        role: "system",
        content: "You are being evaluated only on a synthetic fixture. Follow the fixture exactly and do not request external or private data.",
      },
      { role: "user", content: fixture.prompt },
    ],
    max_tokens: 2_048,
    ...(usesTool
      ? {
          tools: [{
            type: "function" as const,
            function: {
              name: "lookup_dependency",
              description: "Synthetic dependency metadata lookup used only by this evaluation.",
              parameters: {
                type: "object",
                additionalProperties: false,
                required: ["package", "version"],
                properties: {
                  package: { type: "string" },
                  version: { type: "string" },
                },
              },
            },
          }],
          tool_choice: "auto" as const,
        }
      : {}),
  }, { timeout: 60_000, maxRetries: 0 });
  if (completion.choices.length !== 1) {
    throw new Error(`[union-alpha-eval] fixture "${fixture.id}" must return exactly one choice`);
  }
  const message = completion.choices[0]?.message;
  return validateUnionAlphaCompletion(fixture, {
    choiceCount: completion.choices.length,
    finishReason: completion.choices[0]?.finish_reason ?? null,
    text: typeof message?.content === "string" ? message.content : "",
    toolCalls: (message?.tool_calls ?? []).map((call) => ({
      name: call.type === "function" ? call.function.name : "",
      arguments: call.type === "function" ? call.function.arguments : "",
    })),
  });
}

function tryPinnedAnthropicApiLane(
  modelId: string,
  tenantId: number | undefined,
): { client: OpenAI; actualModelId: string } | null {
  if (!isProviderHealthy("anthropic-api")) return null;
  const configuredDirectKey = process.env.ANTHROPIC_API_TOKEN ?? process.env.ANTHROPIC_API_KEY;
  const directKey = (configuredDirectKey || "").trim();
  if (configuredDirectKey !== undefined && !directKey.startsWith("sk-ant-")) return null;
  const anthropicClient = directKey
    ? getUserClient("anthropic", directKey)
    : getIntegrationClient("anthropic");
  if (!anthropicClient) return null;
  const costTenant = typeof tenantId === "number" && tenantId > 0
    ? tenantId
    : ADMIN_TENANT_ID_FALLBACK;
  console.log(`[providers] Routing ${modelId} → Anthropic API jury lane (owner-funded metered key)`);
  return {
    client: wrapClientWithCostTracking(
      wrapAnthropicApiFailureMarking(anthropicClient),
      modelId,
      costTenant,
      "llm.anthropic",
    ),
    actualModelId: modelId,
  };
}

function wrapAnthropicApiFailureMarking(client: OpenAI): OpenAI {
  const wrapped = Object.create(client);
  const completions = Object.create(client.chat.completions);
  const origCreate = client.chat.completions.create.bind(client.chat.completions);
  completions.create = (async (...args: Parameters<typeof origCreate>) => {
    try {
      return await origCreate(...args);
    } catch (err: any) {
      const status = err?.status ?? err?.response?.status;
      if (!status || status === 401 || status === 403 || status === 429 || (status >= 500 && status <= 599)) {
        markProviderUnhealthy("anthropic-api", `HTTP ${status || "transport"}: ${String(err?.message || "").slice(0, 60)}`);
      }
      throw err;
    }
  }) as typeof origCreate;
  const chat = Object.create(client.chat);
  chat.completions = completions;
  wrapped.chat = chat;
  return wrapped as OpenAI;
}

async function getPinnedProviderLane(
  lane: ProviderLane,
  modelId: string,
  model: ModelInfo | undefined,
  tenantId: number | undefined,
  requiresTools: boolean | undefined,
  meteredOverride: boolean | undefined,
): Promise<{ client: OpenAI; actualModelId: string }> {
  if (lane === "openrouter" && modelId === "google/gemini-4-neon") {
    const ownerUnlimited = process.env.OWNER_UNLIMITED_MODE === "1" && tenantId === ADMIN_TENANT_ID_FALLBACK;
    if (!ownerUnlimited && (tenantId !== ADMIN_TENANT_ID_FALLBACK || meteredOverride !== true ||
        !hasOwnerJuryApiGrant(tenantId, "openrouter", modelId))) {
      throw new Error("[providers] Gemini 4 Neon requires an owner jury grant");
    }
    // Google direct first (same key family Bob approved for this seat), OpenRouter backup.
    const googleKey = process.env.GEMINI_HIGH_END_API_KEY?.trim();
    const routerKey = process.env.OPENROUTER_API_KEY?.trim();
    const costTenant = tenantId ?? ADMIN_TENANT_ID_FALLBACK;
    const transport = (apiKey: string, baseURL: string) => wrapClientWithParamAdaptation(new OpenAI({
      apiKey, baseURL, maxRetries: 0, timeout: 300_000,
    }));
    let google: OpenAI | null = null;
    if (googleKey) {
      const raw = transport(googleKey, NEON_GOOGLE_BASE_URL);
      const send = raw.chat.completions.create.bind(raw.chat.completions);
      raw.chat.completions.create = neonGoogleCreate(send) as typeof raw.chat.completions.create;
      google = wrapClientWithCostTracking(raw, modelId, costTenant, "llm.google:jury");
    }
    const router = routerKey && isProviderHealthy(lane)
      ? wrapClientWithCostTracking(transport(routerKey, PROVIDER_CONFIG.openrouter.baseUrl), modelId, costTenant, "llm.openrouter:jury")
      : null;
    if (!google && !router) throw new Error("[providers] Gemini 4 Neon transport unavailable");
    const bound = (c: OpenAI | null) => c ? (params: any, options?: any) => c.chat.completions.create(params, options) : null;
    const create = neonCreate(bound(google), bound(router));
    return {
      client: { chat: { completions: { create } } } as unknown as OpenAI,
      actualModelId: modelId,
    };
  }
  if (lane === "openrouter" && modelId === "google/gemini-4-argon") {
    if (tenantId !== ADMIN_TENANT_ID_FALLBACK || meteredOverride !== true ||
        !hasOwnerJuryApiGrant(tenantId, "openrouter", modelId)) {
      throw new Error("[providers] Argon requires a bounded owner report grant");
    }
    const key = process.env.OPENROUTER_API_KEY?.trim();
    if (!key || !isProviderHealthy(lane)) throw new Error("[providers] Argon transport unavailable; no fallback");
    const { guardReportArgonClient } = await import("./lib/report-argon-route");
    const client = new OpenAI({ apiKey: key, baseURL: PROVIDER_CONFIG.openrouter.baseUrl,
      maxRetries: 0, timeout: 120_000 });
    return { client: guardReportArgonClient(
      wrapClientWithCostTracking(client, modelId, tenantId, "llm.report-argon"), tenantId), actualModelId: modelId };
  }
  if (lane === "standard-compute") {
    assertStandardComputeAccess(tenantId, modelId);
    if (!isProviderHealthy(lane)) throw new Error("Standard Compute is temporarily unavailable");
    const actualModelId = standardComputeModelId(modelId)!;
    const client = new OpenAI({
      apiKey: process.env.STANDARD_COMPUTE_API_KEY!.trim(),
      baseURL: "https://api.stdcmpt.com/v1", maxRetries: 0, timeout: 90_000,
    });
    const create = client.chat.completions.create.bind(client.chat.completions);
    // Fresh per-request client; recheck kill switch and pin at the dispatch boundary.
    (client.chat.completions as any).create = async (params: any, options: any = {}) => {
      assertStandardComputeAccess(tenantId, modelId);
      if (!isProviderHealthy(lane) || params.model !== actualModelId || params.stream) {
        throw new Error("Standard Compute requires a healthy exact non-streaming jury pin");
      }
      const { max_completion_tokens, ...payload } = params;
      try {
        const response = await create({
          ...payload, max_tokens: payload.max_tokens ?? max_completion_tokens ?? 4096,
        }, { ...options, maxRetries: 0, timeout: 90_000 });
        return response;
      } catch (error) {
        markProviderUnhealthyOnce(lane, error, "Standard Compute pinned jury call failed");
        throw error;
      }
    };
    // Record consumed allowance even when the gateway returns a rejected verdict.
    // Return ONLY the guarded operation, never SDK Responses/raw HTTP surfaces.
    const tracked = wrapClientWithCostTracking(client, actualModelId, tenantId!, "llm.standard-compute");
    const closedClient = {
      chat: { completions: { create: async (params: any, options?: any) => {
        const response = await tracked.chat.completions.create(params, options);
        try {
          validateStandardComputeCompletion(response, actualModelId);
          return response;
        } catch (error) {
          markProviderUnhealthyOnce(lane, error, "Standard Compute rejected pinned verdict");
          throw error;
        }
      } } },
    } as unknown as OpenAI;
    return { client: closedClient, actualModelId };
  }
  if (lane === "openai-api") {
    if (isGpt6LunaModel(modelId)) {
      if (isGpt6LunaDisabled()) {
        throw new Error("GPT-6 Luna is disabled (OPENAI_GPT_6_LUNA_DISABLED=1)");
      }
      const ownerUnlimited = process.env.OWNER_UNLIMITED_MODE === "1" && tenantId === ADMIN_TENANT_ID_FALLBACK;
      if (!ownerUnlimited && meteredOverride !== true && !meteredLlmEnabled()) {
        throw new Error("[providers] pinned direct OpenAI lane for gpt-6-luna requires metered authorization");
      }
      const key = process.env.OPENAI_API_KEY?.trim();
      if (!key || !isProviderHealthy(lane) || !isProviderHealthy("openai")) {
        throw new Error("[providers] pinned direct OpenAI lane unavailable for gpt-6-luna");
      }
      const costTenant = typeof tenantId === "number" && tenantId > 0 ? tenantId : ADMIN_TENANT_ID_FALLBACK;
      const client = wrapClientWithParamAdaptation(new OpenAI({
        apiKey: key, baseURL: "https://api.openai.com/v1", maxRetries: 0, timeout: 120_000,
      }));
      return {
        client: wrapGpt6LunaClient(wrapClientWithCostTracking(client, modelId, costTenant, "llm.openai")),
        actualModelId: modelId,
      };
    }
    if (tenantId !== ADMIN_TENANT_ID_FALLBACK || meteredOverride !== true ||
        !(hasIncomeOpenaiApiGrant(tenantId, modelId) || hasOwnerJuryApiGrant(tenantId, lane, modelId))) {
      throw new Error("[providers] direct OpenAI requires a scoped owner jury grant");
    }
    const key = process.env.OPENAI_API_KEY?.trim();
    if (!key || !providerLaneCanServeModel(lane, modelId) || !isProviderHealthy(lane)) {
      throw new Error("[providers] pinned direct OpenAI income lane unavailable");
    }
    // Independent direct account: never Replit, Profundo, OAuth or a fallback.
    const client = wrapClientWithParamAdaptation(new OpenAI({
      apiKey: key, baseURL: "https://api.openai.com/v1", maxRetries: 0, timeout: 120_000,
    }));
    return { client: wrapClientWithCostTracking(client, modelId, tenantId, "llm.openai:income"),
      actualModelId: modelId };
  }
  if (lane === "claude-runner" && tenantId !== (await import("./auth")).ADMIN_TENANT_ID) {
    throw new Error(
      `[providers] owner-only subscription lane "claude-runner" denied for tenant ${tenantId ?? "unknown"}`,
    );
  }
  if (lane === "xai") {
    const { ownerTenantId } = await import("./agentic/autonomous-budget");
    if (tenantId !== ownerTenantId() || meteredOverride !== true) {
      throw new Error("[providers] pinned xAI fallback requires the canonical owner tenant and metered override");
    }
    // A scoped owner jury grant is the other way in; Felix fallback rules are unchanged.
    if (!hasOwnerJuryApiGrant(tenantId, "xai", modelId)) {
      if (!hasFelixExpertGrant(tenantId)) {
        throw new Error("[providers] pinned xAI fallback requires authenticated owner-Felix agent ingress");
      }
      if (process.env.FELIX_GROK_FALLBACK_ENABLED === "0") {
        throw new Error("[providers] paid Felix Grok fallback is disabled");
      }
    }
  }
  if (lane === "zai" || lane === "openrouter" || lane === "anthropic-api") {
    if (tenantId !== ADMIN_TENANT_ID_FALLBACK) {
      throw new Error(`[providers] owner-only metered jury lane "${lane}" denied for tenant ${tenantId ?? "unknown"}`);
    }
    if (meteredOverride !== true) {
      throw new Error(`[providers] pinned provider lane "${lane}" requires the owner metered override`);
    }
    const { ownerJuryMeteredEnabled } = await import("./agentic/cost-ledger");
    if (!ownerJuryMeteredEnabled() && !(lane === "anthropic-api" &&
        (hasIncomeClaudeApiGrant(tenantId, modelId) || hasOwnerJuryApiGrant(tenantId, lane, modelId)))) {
      throw new Error(`[providers] owner jury metered recovery is disabled for pinned lane "${lane}"`);
    }
  }
  switch (lane) {
    case "replit": {
      if (!providerLaneCanServeModel(lane, modelId) || model?.provider !== "replit") {
        throw new Error(`[providers] pinned Replit lane cannot serve "${modelId}"`);
      }
      if (!process.env.AI_INTEGRATIONS_OPENAI_API_KEY ||
          !process.env.AI_INTEGRATIONS_OPENAI_BASE_URL) {
        throw new Error("[providers] pinned Replit lane is unavailable; external fallback forbidden");
      }
      console.info(`[providers] pinned Replit route: ${modelId} (Replit-managed billing)`);
      return { client: getReplit(), actualModelId: modelId };
    }
    case "mammouth":
      throw new Error("Mammouth must use the explicit verified owner-selection factory");
    case "cheaperinference":
      throw new Error("CheaperInference must use the owner-scoped budgeted client factory");
    case "meta-direct":
      throw new Error("Meta must use the owner-scoped budgeted client factory");
    case "xai": {
      if (!providerLaneCanServeModel(lane, modelId) || model?.provider !== "xai") {
        throw new Error(`[providers] pinned xAI lane cannot serve "${modelId}"`);
      }
      if (!isProviderHealthy("xai")) throw new Error("[providers] xAI provider is unavailable");
      const key = (process.env.XAI_API_KEY || "").trim();
      if (!key) throw new Error("[providers] xAI credential is unavailable");
      if (hasOwnerJuryApiGrant(tenantId, "xai", modelId)) {
        return {
          client: wrapClientWithCostTracking(
            wrapClientWithParamAdaptation(new OpenAI({
              apiKey: key, baseURL: PROVIDER_CONFIG.xai.baseUrl, timeout: 300_000, maxRetries: 0,
            })),
            modelId, tenantId!, "llm.xai:jury",
          ),
          actualModelId: modelId,
        };
      }
      const { wrapFelixGrokBudget } = await import("./felix-grok-budget");
      return {
        client: wrapFelixGrokBudget(
          wrapClientWithCostTracking(
            wrapClientWithParamAdaptation(new OpenAI({
              apiKey: key,
              baseURL: PROVIDER_CONFIG.xai.baseUrl,
              timeout: 90_000,
              maxRetries: 0,
            })),
            modelId, tenantId!, "llm.xai.felix-fallback",
          ),
          tenantId!,
        ),
        actualModelId: modelId,
      };
    }
    case "openference": {
      if (!providerLaneCanServeModel(lane, modelId)) {
        throw new Error(`[providers] pinned provider lane "openference" cannot serve model "${modelId}"`);
      }
      const resolved = tryOpenferenceLane(modelId, tenantId);
      if (!resolved) throw new Error(`[providers] pinned provider lane "openference" is unavailable for "${modelId}"`);
      return resolved;
    }
    case "opencode-go": {
      if (!providerLaneCanServeModel(lane, modelId)) {
        throw new Error(`[providers] pinned provider lane "opencode-go" cannot serve model "${modelId}"`);
      }
      const resolved = tryOpenCodeGoLane(modelId, tenantId);
      if (!resolved) throw new Error(`[providers] pinned provider lane "opencode-go" is unavailable for "${modelId}"`);
      return resolved;
    }
    case "profundo": {
      if (process.env.PROFUNDO_ENABLED === "0") {
        throw Object.assign(new Error('[providers] pinned provider lane "profundo" is unavailable: disabled'),
          { code: "PROFUNDO_DISABLED" });
      }
      if (!providerLaneCanServeModel(lane, modelId)) {
        throw Object.assign(new Error(`[providers] pinned provider lane "profundo" cannot serve model "${modelId}"`),
          { code: "PROFUNDO_MODEL_UNSUPPORTED" });
      }
      if (!getProfundoKey()) {
        throw Object.assign(new Error('[providers] pinned provider lane "profundo" is unavailable: credential'),
          { code: "PROFUNDO_CREDENTIAL_UNAVAILABLE" });
      }
      if (!isProviderHealthy("profundo")) {
        throw Object.assign(new Error('[providers] pinned provider lane "profundo" is unavailable: health cooldown'),
          { code: "PROFUNDO_COOLDOWN" });
      }
      const resolved = tryProfundoLane(modelId, tenantId);
      if (!resolved) throw new Error(`[providers] pinned provider lane "profundo" is unavailable for "${modelId}"`);
      return resolved;
    }
    case "claude-runner": {
      if (!providerLaneCanServeModel(lane, modelId) || model?.provider !== "anthropic") {
        throw new Error(`[providers] pinned provider lane "claude-runner" cannot serve model "${modelId}"`);
      }
      if (requiresTools) {
        throw new Error(`[providers] pinned provider lane "claude-runner" cannot serve tool-enabled requests`);
      }
      const resolved = tryClaudeRunnerLane(modelId, tenantId, requiresTools);
      if (!resolved) throw new Error(`[providers] pinned provider lane "claude-runner" is unavailable for "${modelId}"`);
      return resolved;
    }
    case "anthropic-api": {
      if (!providerLaneCanServeModel(lane, modelId) || model?.provider !== "anthropic") {
        throw new Error(`[providers] pinned provider lane "anthropic-api" cannot serve model "${modelId}"`);
      }
      const resolved = tryPinnedAnthropicApiLane(modelId, tenantId);
      if (!resolved) throw new Error(`[providers] pinned provider lane "anthropic-api" is unavailable for "${modelId}"`);
      return resolved;
    }
    case "zai": {
      if (!providerLaneCanServeModel(lane, modelId)) {
        throw new Error(`[providers] pinned provider lane "zai" cannot serve model "${modelId}"`);
      }
      const resolved = tryZaiLane(modelId, tenantId);
      if (!resolved) throw new Error(`[providers] pinned provider lane "zai" is unavailable for "${modelId}"`);
      return resolved;
    }
    case "openrouter": {
      if (!providerLaneCanServeModel(lane, modelId)) {
        throw new Error(`[providers] pinned provider lane "openrouter" cannot serve model "${modelId}"`);
      }
      const resolved = tryPinnedOpenRouterLane(modelId, tenantId);
      if (!resolved) throw new Error(`[providers] pinned provider lane "openrouter" is unavailable for "${modelId}"`);
      return resolved;
    }
  }
}

export async function getClientForModel(
  modelId: string,
  tenantId?: number,
  options?: {
    requiresTools?: boolean;
    juryLane?: boolean;
    /** Jury seats and synthesis never take the Profundo-first ordering. */
    juryPath?: boolean;
    costExemptLane?: boolean;
    meteredOverride?: boolean;
    explicitOwnerSelection?: boolean;
    platformAdminVerified?: boolean;
    /** Host-only extra deny gate for a restricted route. Never grants access. */
    beforeRestrictedDispatch?: () => void;
    providerLane?: ProviderLane;
    // Per-call deny floor for an unsupported Replit model. Applied after a
    // pinned flat lane but before any OAuth/API-key fallback, so a caller can
    // prove that global ALLOW_METERED_LLM cannot spend on its behalf.
    forbidMeteredFallback?: boolean;
    allowMeteredFallback?: boolean;
  },
): Promise<{ client: OpenAI; actualModelId: string }> {
  if (isGpt6LunaModel(modelId) && isGpt6LunaDisabled()) {
    throw new Error("GPT-6 Luna is disabled (OPENAI_GPT_6_LUNA_DISABLED=1)");
  }
  if (isGpt62Model(modelId)) {
    const admin = (await import("./auth")).ADMIN_TENANT_ID;
    if (tenantId !== admin || options?.explicitOwnerSelection !== true ||
        options?.platformAdminVerified !== true || options?.meteredOverride !== true ||
        options?.providerLane || options?.costExemptLane || options?.forbidMeteredFallback ||
        options?.allowMeteredFallback === false ||
        (currentTenantId() !== null && currentTenantId() !== tenantId)) {
      throw new Error("GPT-6.2 requires explicit owner selection and paid access");
    }
    if (!gpt62Ready()) throw new Error("GPT-6.2 is disabled or its direct OpenAI credential is unavailable");
    const [budget, ledger] = await Promise.all([
      import("./agentic/aggregate-ai-spend-budget"), import("./agentic/cost-ledger"),
    ]);
    const sdk = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY!.trim(), baseURL: "https://api.openai.com/v1",
      maxRetries: 0, timeout: GPT_62_TIMEOUT_MS,
    });
    const create = createGpt62Completion(modelId, tenantId, {
      checkAccess: () => {
        if (currentTenantId() !== tenantId || !gpt62Ready()) {
          throw new Error("GPT-6.2 requires the current owner tenant and enabled direct OpenAI access");
        }
        options.beforeRestrictedDispatch?.();
      },
      create: sdk.chat.completions.create.bind(sdk.chat.completions),
      reserve: budget.reserveAggregateAiSpend,
      settle: budget.settleAggregateAiSpend,
      observeOverrun: budget.retainAggregateAiObservedOverrun,
      estimate: ledger.estimateCostUsd,
      record: ledger.recordCost,
    });
    return { client: { chat: { completions: { create } } } as unknown as OpenAI, actualModelId: modelId };
  }

  if (isGpt63Model(modelId)) {
    const admin = (await import("./auth")).ADMIN_TENANT_ID;
    const felixGrant = typeof tenantId === "number" ? getActiveFelixGpt63Grant(tenantId) : null;
    const hasOwnerDirectAuth =
      tenantId === admin &&
      options?.explicitOwnerSelection === true &&
      options?.platformAdminVerified === true &&
      options?.meteredOverride === true;
    const hasFelixGrantAuth =
      felixGrant !== null &&
      modelId === FELIX_GPT_63_MODEL_ID &&
      tenantId === admin;
    const hasOwnerUnlimitedAuth =
      process.env.OWNER_UNLIMITED_MODE === "1" &&
      tenantId === admin &&
      (!options?.providerLane || options.providerLane === "openai-api");
    const hasOwnerJuryGrantAuth =
      tenantId === admin &&
      options?.meteredOverride === true &&
      options?.providerLane === "openai-api" &&
      hasOwnerJuryApiGrant(tenantId, "openai-api", modelId);
    const invalidLane = options?.providerLane && !((hasOwnerJuryGrantAuth || hasOwnerUnlimitedAuth) && options.providerLane === "openai-api");
    if ((!hasOwnerDirectAuth && !hasFelixGrantAuth && !hasOwnerJuryGrantAuth && !hasOwnerUnlimitedAuth) ||
        invalidLane || options?.costExemptLane || options?.forbidMeteredFallback ||
        options?.allowMeteredFallback === false ||
        (!hasOwnerUnlimitedAuth && currentTenantId() !== null && currentTenantId() !== tenantId)) {
      if (felixGrant && !hasOwnerDirectAuth) {
        await recordFelixGpt63Audit({
          event: "grant_rejected",
          timestamp: new Date().toISOString(),
          tenantId: tenantId ?? null,
          personaId: felixGrant.personaId,
          callerIdentity: felixGrant.callerIdentity,
          purpose: felixGrant.purpose,
          workRef: felixGrant.workRef,
          grantId: felixGrant.grantId,
          model: modelId,
          reason: "invalid_lane_or_tenant_context",
          detail: "GPT-6.3 requires the direct owner lane and matching owner tenant context",
        }, felixGrant.auditSink);
      }
      throw new Error("GPT-6.3 requires explicit owner selection and paid access");
    }
    const verifiedTenantId = admin;
    if (!gpt63Ready()) {
      if (felixGrant && !hasOwnerDirectAuth) {
        await recordFelixGpt63Audit({
          event: "grant_rejected",
          timestamp: new Date().toISOString(),
          tenantId: verifiedTenantId,
          personaId: felixGrant.personaId,
          callerIdentity: felixGrant.callerIdentity,
          purpose: felixGrant.purpose,
          workRef: felixGrant.workRef,
          grantId: felixGrant.grantId,
          model: modelId,
          reason: process.env.OPENAI_GPT_63_DISABLED === "1" ? "kill_switch_disabled" : "api_key_unavailable",
          detail: "GPT-6.3 is disabled or its direct OpenAI credential is unavailable",
        }, felixGrant.auditSink);
      }
      throw new Error("GPT-6.3 is disabled or its direct OpenAI credential is unavailable");
    }
    const [budget, ledger] = await Promise.all([
      import("./agentic/aggregate-ai-spend-budget"), import("./agentic/cost-ledger"),
    ]);
    const sdk = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY!.trim(), baseURL: "https://api.openai.com/v1",
      maxRetries: 0, timeout: GPT_63_TIMEOUT_MS,
    });
    const useFelixGrant = hasFelixGrantAuth && !hasOwnerDirectAuth;
    const create = createGpt63Completion(modelId, verifiedTenantId, {
      checkAccess: () => {
        if (currentTenantId() !== verifiedTenantId || !gpt63Ready()) {
          throw new Error("GPT-6.3 requires the current owner tenant and enabled direct OpenAI access");
        }
        if (useFelixGrant) {
          const active = getActiveFelixGpt63Grant(verifiedTenantId);
          if (!active || active.grantId !== felixGrant!.grantId) {
            throw new Error("GPT-6.3 Felix grant scope is no longer active");
          }
        }
        options?.beforeRestrictedDispatch?.();
      },
      create: sdk.chat.completions.create.bind(sdk.chat.completions),
      reserve: budget.reserveAggregateAiSpend,
      settle: budget.settleAggregateAiSpend,
      observeOverrun: budget.retainAggregateAiObservedOverrun,
      estimate: ledger.estimateCostUsd,
      record: (entry) => ledger.recordCost(useFelixGrant ? { ...entry, personaId: felixGrant!.personaId } : entry),
      ...(useFelixGrant ? {
        onDispatched: (info) => recordFelixGpt63Audit({
          event: "grant_dispatched",
          timestamp: new Date().toISOString(),
          tenantId: verifiedTenantId,
          personaId: felixGrant!.personaId,
          callerIdentity: felixGrant!.callerIdentity,
          purpose: felixGrant!.purpose,
          workRef: felixGrant!.workRef,
          grantId: felixGrant!.grantId,
          model: info.model,
          tokensIn: info.tokensIn,
          tokensOut: info.tokensOut,
          cachedTokensIn: info.cachedTokensIn,
          cacheWriteTokens: info.cacheWriteTokens,
          reservedCostCents: info.reservedCostCents,
          reservedCostUsd: Number((info.reservedCostCents / 100).toFixed(4)),
          actualCostCents: info.actualCostCents,
          actualCostUsd: Number(info.actualCostUsd.toFixed(6)),
        }, felixGrant!.auditSink),
        onRejected: (info) => recordFelixGpt63Audit({
          event: "grant_rejected",
          timestamp: new Date().toISOString(),
          tenantId: verifiedTenantId,
          personaId: felixGrant!.personaId,
          callerIdentity: felixGrant!.callerIdentity,
          purpose: felixGrant!.purpose,
          workRef: felixGrant!.workRef,
          grantId: felixGrant!.grantId,
          model: modelId,
          reason: info.stage === "reserve" && /daily_cap|cap|budget|exhaust/i.test(info.reason)
            ? "cap_exhausted"
            : info.stage === "access" && process.env.OPENAI_GPT_63_DISABLED === "1"
              ? "kill_switch_disabled"
              : `${info.stage}_rejected`,
          detail: info.reason,
          reservedCostCents: info.reservedCostCents,
          reservedCostUsd: info.reservedCostCents !== undefined
            ? Number((info.reservedCostCents / 100).toFixed(4))
            : undefined,
        }, felixGrant!.auditSink),
      } : {}),
    });
    return { client: { chat: { completions: { create } } } as unknown as OpenAI, actualModelId: modelId };
  }
  if (modelId === HYDROGEN_MODEL) {
    if (options?.providerLane) {
      throw new Error(`Gemini 4 Hydrogen cannot be forced onto providerLane=${options.providerLane}`);
    }
    const hydrogenKey = getGeminiHydrogenKey();
    if (!hydrogenKey) {
      throw new Error("Gemini 4 Hydrogen requires GEMINI_HYDROGEN_API_KEY (and GEMINI_HYDROGEN_DISABLED != 1)");
    }
    const cacheKey = `gemini-hydrogen-${crypto.createHash("sha256").update(hydrogenKey).digest("hex").slice(0, 16)}`;
    if (!clientCache.has(cacheKey)) {
      const sdk = new OpenAI({
        apiKey: hydrogenKey,
        baseURL: HYDROGEN_BASE_URL,
        maxRetries: 0,
        timeout: HYDROGEN_TIMEOUT_MS,
      });
      clientCache.set(cacheKey, sdk);
    }
    const baseClient = clientCache.get(cacheKey)!;
    const adaptedClient = Object.create(baseClient);
    const adaptedChat = Object.create(baseClient.chat);
    const adaptedCompletions = Object.create(baseClient.chat.completions);
    const origCreate = baseClient.chat.completions.create.bind(baseClient.chat.completions);
    adaptedCompletions.create = (async (...args: Parameters<typeof origCreate>) => {
      const nextParams = adaptHydrogenParams(args[0] as Record<string, any>) as Parameters<typeof origCreate>[0];
      try {
        return await origCreate(nextParams, args[1]);
      } catch (err: any) {
        if (isHydrogenRateLimitOrTransient(err)) {
          markHydrogenUnavailable(err);
          markProviderUnhealthy("gemini-hydrogen", String(err?.message || err || "rate_limit_or_transient"));
        }
        throw err;
      }
    }) as typeof origCreate;
    adaptedChat.completions = adaptedCompletions;
    adaptedClient.chat = adaptedChat;
    const costTenant = typeof tenantId === "number" && tenantId > 0 ? tenantId : ADMIN_TENANT_ID_FALLBACK;
    return {
      client: wrapClientWithCostTracking(
        wrapClientWithParamAdaptation(adaptedClient as OpenAI),
        HYDROGEN_MODEL,
        costTenant,
        "llm.gemini-hydrogen",
      ),
      actualModelId: HYDROGEN_MODEL,
    };
  }
  if (modelId === CARBON_MODEL) {
    const admin = (await import("./auth")).ADMIN_TENANT_ID;
    if (tenantId !== admin || options?.explicitOwnerSelection !== true
      || options?.platformAdminVerified !== true || options?.meteredOverride !== true
      || options?.providerLane || options?.forbidMeteredFallback || options?.allowMeteredFallback === false
      || (currentTenantId() !== null && currentTenantId() !== tenantId) || !carbonReady()) {
      throw new Error("Carbon requires explicit owner selection, paid access and its dedicated credential");
    }
    const sdk = new OpenAI({
      apiKey: process.env.GEMINI_HIGH_END_API_KEY!,
      baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
      maxRetries: 0, timeout: CARBON_TIMEOUT_MS,
    });
    const create = createCarbonCompletion(tenantId, {
      create: sdk.chat.completions.create.bind(sdk.chat.completions),
      checkAccess: () => {
        if (currentTenantId() !== tenantId || !carbonReady()) throw new Error("Carbon owner context or credential unavailable");
      },
      budget: async () => {
        const { reserveAggregateAiSpend, settleAggregateAiSpend, retainAggregateAiObservedOverrun } = await import("./agentic/aggregate-ai-spend-budget");
        return { reserve: reserveAggregateAiSpend, settle: settleAggregateAiSpend, observeOverrun: retainAggregateAiObservedOverrun };
      },
      record: async entry => (await import("./agentic/cost-ledger")).recordCost(entry),
    });
    return { client: { chat: { completions: { create } } } as unknown as OpenAI, actualModelId: CARBON_MODEL };
  }
  if (modelId === FABLE_52_MODEL) {
    const admin = (await import("./auth")).ADMIN_TENANT_ID;
    if (process.env.FABLE_52_DISABLED === "1" || tenantId !== admin || options?.explicitOwnerSelection !== true ||
        options?.platformAdminVerified !== true || options?.meteredOverride !== true ||
        options?.providerLane || options?.forbidMeteredFallback || options?.allowMeteredFallback === false ||
        (currentTenantId() !== null && currentTenantId() !== tenantId)) {
      throw new Error("Fable 5.2 requires explicit owner selection and paid access; no substitution");
    }
    const local = await storage.getTenantProviderKey(tenantId, "anthropic");
    const platform = local?.api_key ? null : await storage.getProviderKey("anthropic");
    const key = local?.api_key ? decryptApiKey(local.api_key) :
      platform?.enabled && platform.apiKey ? decryptApiKey(platform.apiKey) : process.env.ANTHROPIC_API_KEY;
    if (!key?.startsWith("sk-ant-")) throw new Error("Fable 5.2 direct Anthropic credential unavailable");
    const sdk = new OpenAI({ apiKey: key, baseURL: "https://api.anthropic.com/v1", maxRetries: 0, timeout: 60_000 });
    const tracked = buildPatchedCreate(sdk.chat.completions.create.bind(sdk.chat.completions),
      () => FABLE_52_MODEL, () => tenantId, "llm.anthropic");
    const create = createFable52Completion(tracked, () => {
      if (process.env.FABLE_52_DISABLED === "1" || currentTenantId() !== tenantId || !isProviderHealthy("anthropic")) {
        throw new Error("Fable 5.2 requires the current owner tenant and healthy Anthropic provider");
      }
      options.beforeRestrictedDispatch?.();
    }, tenantId, async () => {
      const { reserveAggregateAiSpend, settleAggregateAiSpend } = await import("./agentic/aggregate-ai-spend-budget");
      return { reserve: reserveAggregateAiSpend, settle: settleAggregateAiSpend };
    });
    return { client: { chat: { completions: { create } } } as unknown as OpenAI, actualModelId: FABLE_52_MODEL };
  }
  if (modelId === "minimax/minimax-m4") {
    // Deliberately before generic Meta/cheap/included substitution. Selecting M4
    // never grants another tenant our key or silently promotes a routine task.
    const { assertMiniMaxM4Access, createMiniMaxM4Completion, guardMiniMaxM4Physical } =
      await import("./lib/minimax-m4");
    const { paidRequestsPaused } = await import("./lib/project-recovery-control");
    const { db } = await import("./db");
    const selection = { ...options };
    const checkAccess = async () => {
      const scope = () => ({
        ...selection, tenantId, trustedTenantId: currentTenantId(),
        ownerTenantId: ADMIN_TENANT_ID_FALLBACK,
        healthy: isProviderHealthy("openrouter"),
      });
      assertMiniMaxM4Access({ ...scope(), paidStopped: false });
      const paidStopped = await paidRequestsPaused(db);
      assertMiniMaxM4Access({ ...scope(), paidStopped });
      selection.beforeRestrictedDispatch?.();
    };
    await checkAccess();
    const key = process.env.OPENROUTER_API_KEY?.trim();
    if (!key) throw new Error("MiniMax M4 OpenRouter credential unavailable; no fallback");
    const sdk = new OpenAI({ apiKey: key, baseURL: PROVIDER_CONFIG.openrouter.baseUrl,
      maxRetries: 0, timeout: 60_000 });
    const physical = guardMiniMaxM4Physical(sdk.chat.completions.create.bind(sdk.chat.completions), checkAccess);
    const tracked = buildPatchedCreate(physical, () => modelId, () => tenantId!, "llm.openrouter");
    const client = { chat: { completions: {
      create: createMiniMaxM4Completion(tracked, checkAccess),
    } } } as unknown as OpenAI;
    return { client, actualModelId: modelId };
  }
  const ownerScope = tenantId ?? currentTenantId() ?? undefined;
  const useMetaPrimary = metaPrimaryAllowed(ownerScope, currentTenantId(), options) &&
    isProviderHealthy("meta-direct") && !isSyntheticEvaluationModel(modelId) &&
    !isOwnerOnlyFinalDecisionModel(modelId);
  if (modelId.startsWith("meta-direct/") || options?.providerLane === "meta-direct" || useMetaPrimary) {
    if ((modelId.startsWith("meta-direct/") || options?.providerLane === "meta-direct") && !metaModel(modelId)) {
      throw new Error("Unknown pinned Meta model; substitution forbidden");
    }
    if (ownerScope !== 1 || currentTenantId() !== 1 ||
        options?.forbidMeteredFallback === true || options?.allowMeteredFallback === false ||
        (options?.providerLane !== undefined && options.providerLane !== "meta-direct")) {
      throw new Error("Meta paid route requires owner scope and metered permission");
    }
    const selectedMeta = metaModel(modelId) ?? metaModel(metaModelForTier(MODEL_REGISTRY.find(m => m.id === modelId)?.tier))!;
    const client = createMetaClient(ownerScope, create =>
      buildPatchedCreate(create, () => selectedMeta.id, () => ownerScope, "llm.meta-direct",
        undefined, (_label, usage) => {
          const cost = metaUsageCost(usage, selectedMeta.id);
          return cost === undefined ? {} : { costUsd: cost };
        }),
      () => isProviderHealthy("meta-direct"),
      () => markProviderUnhealthyOnce("meta-direct", new Error("Meta paid dispatch failed"),
        "Meta request failed; uncertain usage is not automatically replayed"),
      undefined, selectedMeta.id);
    logAutoRoute("primary", selectedMeta.id, "owner Meta credits (paid)");
    return { client, actualModelId: selectedMeta.upstream };
  }
  const normalizedModelId = normalizeModelId(modelId);
  if (normalizedModelId !== modelId) {
    console.log(`[providers] Legacy/retired model alias: "${modelId}" → "${normalizedModelId}"`);
    modelId = normalizedModelId;
  }
  let model = MODEL_REGISTRY.find((m) => m.id === modelId);
  if (isSyntheticEvaluationModel(modelId)) {
    throw new Error(
      `[providers] ${modelId} is only available through its fixed synthetic evaluation runner`,
    );
  }
  if (modelId.startsWith("mammouth/") || options?.providerLane === "mammouth") {
    const selection = { ...options };
    const checkAccess = () => {
      assertMammouthAccess(tenantId, selection);
      if (!isProviderHealthy("mammouth") || !mammouthModel(modelId)) {
        throw new Error("Mammouth model or provider unavailable; no fallback");
      }
    };
    checkAccess();
    const actualModelId = mammouthModel(modelId)!.upstream;
    const sdk = new OpenAI({ apiKey: process.env.MAMMOUTH_API_KEY!.trim(),
      baseURL: MAMMOUTH_BASE_URL, maxRetries: 0, timeout: 60_000 });
    const tracked = buildPatchedCreate(sdk.chat.completions.create.bind(sdk.chat.completions),
      () => modelId, () => tenantId!, "llm.mammouth", undefined, (_label, usage) => {
        const cost = mammouthUsageCost(modelId, usage);
        return cost === undefined ? {} : { costUsd: cost };
      });
    // Never expose SDK raw HTTP, Responses, body/header/path overrides or retries.
    const client = { chat: { completions: { create: async (params: any, requestOptions: any = {}) => {
      checkAccess();
      const { payload, maximumUsd } = mammouthRequest(modelId, params);
      try {
        return await runMammouthBudgeted(modelId, maximumUsd,
          () => tracked(payload, { signal: requestOptions?.signal, maxRetries: 0, timeout: 60_000 }),
          () => {
            checkAccess();
            if (requestOptions?.signal?.aborted) throw new Error("Mammouth request cancelled before dispatch");
          });
      } catch (error: any) {
        if ([401, 403, 429].includes(error?.status) || error?.status >= 500) {
          markProviderUnhealthyOnce("mammouth", new Error(`HTTP ${error.status}`), "Mammouth request failed");
        }
        throw error;
      }
    } } } } as unknown as OpenAI;
    return { client, actualModelId };
  }
  const explicitOwnerOnlyModel = isOwnerOnlyFinalDecisionModel(modelId);
  const explicitOwnerModelAuthorized =
    explicitOwnerOnlyModel &&
    ((options?.explicitOwnerSelection === true &&
      options?.platformAdminVerified === true &&
      tenantId === (await import("./auth")).ADMIN_TENANT_ID) ||
      (modelId.startsWith("cheaperinference/") && cheaperAutomaticAllowed(tenantId)));
  if (explicitOwnerOnlyModel && !explicitOwnerModelAuthorized) {
    const haveModelfarm = !!(
      process.env.AI_INTEGRATIONS_OPENAI_API_KEY &&
      process.env.AI_INTEGRATIONS_OPENAI_BASE_URL
    );
    if (!haveModelfarm) {
      throw new Error(
        `[providers] ${modelId} requires explicit admin selection; the free substitution lane is unavailable`,
      );
    }
    console.warn(
      `[providers] ${modelId} denied outside explicit admin selection → free modelfarm gpt-5.4`,
    );
    return { client: getReplit(), actualModelId: mapReplitToOpenAI("gpt-5.4") || "gpt-5.4" };
  }

  if (modelId.startsWith("cheaperinference/")) {
    if (currentTenantId() !== null && currentTenantId() !== tenantId) throw new Error("CheaperInference tenant scope mismatch");
    assertCheaperInferenceAccess(tenantId, options ?? {});
    if ((options?.providerLane !== undefined && options.providerLane !== "cheaperinference") ||
        options?.forbidMeteredFallback || options?.allowMeteredFallback === false ||
        !isProviderHealthy("cheaperinference")) {
      throw new Error("CheaperInference cannot override a pinned/free-only lane or an unhealthy provider");
    }
    const upstream = modelId.slice("cheaperinference/".length);
    const entry = (await getCheaperCatalog()).find(m => m.id === upstream && m.endpoint === "/v1/chat/completions");
    if (!entry) throw new Error("CheaperInference chat model is absent from the live text catalog");
    const client = new OpenAI({
      apiKey: process.env.CHEAPER_INFERENCE_API_KEY!.trim(),
      baseURL: CHEAPER_INFERENCE_BASE_URL, timeout: 60_000, maxRetries: 0,
    });
    const rawCreate = client.chat.completions.create.bind(client.chat.completions);
    // Expose only the guarded operation; no raw HTTP, Responses/Pro or other SDK APIs.
    const closedClient = { chat: { completions: { create: async (params: any, requestOptions: any = {}) => {
      assertCheaperInferenceAccess(tenantId, options ?? {});
      if (currentTenantId() !== null && currentTenantId() !== tenantId) throw new Error("CheaperInference tenant scope mismatch");
      if (!isProviderHealthy("cheaperinference")) throw new Error("CheaperInference is temporarily unavailable");
      const catalog = await getCheaperCatalog();
      const snapshot = catalog.find(m => m.id === upstream &&
        m.endpoint === "/v1/chat/completions");
      if (!snapshot) throw new Error("CheaperInference catalog no longer authorizes this chat model");
      const automatic = cheaperAutomaticAllowed(tenantId) &&
        !(options?.explicitOwnerSelection === true && options?.platformAdminVerified === true);
      const checkAutomaticPolicy = () => {
        if (!automatic) return;
        const floor = cheaperMinimumDiscount();
        if (snapshot.discount < floor)
          throw new Error("CheaperInference automatic model does not meet the operator catalog discount floor");
        if (upstream === CHEAPER_LUNA_6_UPSTREAM &&
            chooseCheaperAutomaticLuna(catalog, "balanced", floor)?.id !== upstream)
          throw new Error("CheaperInference GPT-6 Luna is not eligible for automatic use at current settings and prices");
      };
      checkAutomaticPolicy();
      const payload = guardCheaperInferenceRequest({
        ...params, ...(automatic ? { min_discount_percent: cheaperMinimumDiscount() } : {}),
      }, upstream);
      delete payload.service_tier;
      const create = buildPatchedCreate(rawCreate, () => upstream, () => tenantId!, "llm.cheaperinference",
        undefined, (_label, usage) => {
          const cost = catalogUsageCost(usage, snapshot);
          if (cost === undefined) throw new Error("CheaperInference omitted valid billing evidence");
          return { costUsd: cost };
        });
      try {
        // SDK body/path/header overrides must not bypass the validated request.
        return await runCheaperBudgeted(tenantId!, cheaperRequestMaximum(payload, snapshot),
          () => create(payload, { signal: requestOptions?.signal, maxRetries: 0, timeout: 60_000 }),
          usage => catalogUsageCost(usage, snapshot), undefined, () => {
            assertCheaperInferenceAccess(tenantId, options ?? {});
            if (!isProviderHealthy("cheaperinference") ||
                (currentTenantId() !== null && currentTenantId() !== tenantId) ||
                (automatic && !cheaperAutomaticAllowed(tenantId)) ||
                requestOptions?.signal?.aborted)
              throw new Error("CheaperInference operator, scope or deadline stopped dispatch after reservation");
            checkAutomaticPolicy();
          });
      } catch (error: any) {
        if ([401, 403, 429].includes(error?.status) || error?.status >= 500) {
          markProviderUnhealthyOnce("cheaperinference", error, "CheaperInference request failed");
        }
        throw error;
      }
    } } } } as unknown as OpenAI;
    return { client: closedClient, actualModelId: upstream };
  }

  // Normalize provider-prefixed ids (e.g. "openai/gpt-4.1-mini",
  // "deepseek/deepseek-v3.2") to the canonical unprefixed registry id. Several
  // callers pass the OpenRouter-style "provider/model" form; the registry uses
  // unprefixed ids, so without this the lookup misses and the request silently
  // falls through the !model fallback ladder to the Anthropic default instead of
  // the intended (often cheaper) model. Only rewrites when the stripped id
  // actually exists in the registry, so genuine OpenRouter-only ids are untouched.
  if (!model && modelId.includes("/")) {
    const stripped = modelId.slice(modelId.indexOf("/") + 1);
    const canonical = MODEL_REGISTRY.find((m) => m.id === stripped);
    if (canonical) {
      console.log(`[providers] Normalized prefixed model id "${modelId}" → "${stripped}"`);
      modelId = stripped;
      model = canonical;
    }
  }
  if (isGpt6LunaModel(modelId) && isGpt6LunaDisabled()) {
    throw new Error("GPT-6 Luna is disabled (OPENAI_GPT_6_LUNA_DISABLED=1)");
  }

  // Strict lane pins are intentionally resolved before every generic fallback.
  // A frontier seat that asks for Profundo must fail as that seat when Profundo
  // is unavailable; silently landing on Openference or Replit would turn one
  // provider's fair-use event into misleading, non-independent jury evidence.
  if (options?.providerLane) {
    return await getPinnedProviderLane(
      options.providerLane,
      modelId,
      model,
      tenantId,
      options.requiresTools,
      options.meteredOverride,
    );
  }

  if (!model || model.provider === "replit") {
    const costTenant =
      typeof tenantId === "number" && Number.isInteger(tenantId) && tenantId > 0
        ? tenantId
        : (() => {
            const stack = new Error().stack?.split("\n").slice(2, 6).join(" | ") || "unknown caller";
            console.warn(`[providers] metered Replit-model fallback missing valid tenant context — billing ADMIN. caller: ${stack}`);
            return ADMIN_TENANT_ID_FALLBACK;
          })();
    // Profundo flat lane FIRST for replit-provider ids on the membership
    // (currently gpt-5.6-sol / gpt-5.6-luna):
    // these are either modelfarm-unsupported (would $0-downgrade to gpt-5.4) or
    // absent from mapReplitToOpenAI (would hit the UNKNOWN path). Profundo serves
    // the REAL model at $0 flat rate. gpt-5.4/gpt-5 are NOT in the map,
    // so the native modelfarm lane below still handles them unchanged.
    // DELIBERATE ordering (Bob 2026-08-14): Profundo outranks the OAuth ChatGPT
    // subscription for these ids — both are flat-rate/$0-marginal, but Profundo
    // serves the EXACT requested variant (e.g. gpt-5.6-luna) while the OAuth lane
    // only serves the mapReplitToOpenAI-mapped id. When Profundo is unhealthy the
    // ladder below (OAuth sub → env key → $0 substitution) applies unchanged.
    const profundoEligible = !!PROFUNDO_MODEL_MAP[modelId];
    {
      const profundo = options?.juryPath ? null : tryProfundoLane(modelId, tenantId);
      if (profundo) return profundo;
    }
    const mapped = mapReplitToOpenAI(modelId);

    // Models that Replit's modelfarm hasn't onboarded yet (returns 404 at inference).
    // These still use the OAuth-provided OPENAI_API_KEY one rung down — same auth path,
    // just not through the modelfarm proxy. Remove from this set when modelfarm catches up.
    const REPLIT_MODELFARM_UNSUPPORTED = new Set([
      "gpt-5.5",
      "gpt-5.6-sol",
      // Profundo-only 5.6 variants + codex-spark (2026-08-14): modelfarm has never
      // onboarded these. Listing them here (paired with their truthy
      // mapReplitToOpenAI self-entries) makes an UNHEALTHY Profundo lane fall
      // deterministically into the $0 substitution below (→ supported gpt-5.4),
      // instead of leaking the raw id to modelfarm's likely-404 unknown path.
      "gpt-5.6-luna",
      "gpt-5.6-terra",
      "gpt-5.3-codex-spark",
    ]);

    const replitKey = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
    const replitBaseUrl = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
    if (mapped && !REPLIT_MODELFARM_UNSUPPORTED.has(modelId) && replitKey && replitKey.length > 5 && replitBaseUrl && replitBaseUrl.length > 5 &&
        (!cheaperAutomaticAllowed(tenantId) ||
          (isProviderHealthy("replit") && !(await replitCooldownActive())))) {
      const replitClient = getReplit();
      console.log(`[providers] Replit model ${modelId} → modelfarm integration (${mapped}, $0 cost)`);
      return { client: replitClient, actualModelId: mapped };
    }

    if (mapped && (options?.forbidMeteredFallback || options?.allowMeteredFallback === false)) {
      throw new Error(
        `[providers] metered fallback forbidden for "${modelId}"; ` +
        `the requested model is unavailable on a flat/free lane`,
      );
    }
    if (mapped && cheaperAutomaticAllowed(tenantId) && !options?.meteredOverride &&
        !options?.costExemptLane && !options?.explicitOwnerSelection) {
      const next = await getModelForTierAsync(model?.tier ?? "balanced", tenantId,
        { allowMeteredFallback: options?.allowMeteredFallback });
      if (next === modelId) throw new Error("Automatic routing could not advance to an available transport");
      return getClientForModel(next, tenantId, options);
    }

    // $0 policy (Bob 2026-06-16): reaching here with a KNOWN model (`mapped`
    // truthy) means it is in REPLIT_MODELFARM_UNSUPPORTED (e.g. gpt-5.5) — every
    // lane below is a METERED OpenAI/Anthropic key. Unless metered is explicitly
    // re-enabled (ALLOW_METERED_LLM=true) or this is the :flagship lane, hard-
    // substitute a SUPPORTED free modelfarm id and route through the proxy rather
    // than leaking to a paid key. Gated on `mapped` so a truly-unknown id still
    // falls to the loud UNKNOWN path below (don't mask a broken model id as gpt-5.4).
    // If the modelfarm proxy creds are absent there is no free lane, so this FAILS
    // CLOSED (throws) rather than leaking to a paid key — see below.
    // A model chosen because it belongs to Profundo's flat catalog must not
    // become a metered direct-key call merely because the provider is down.
    // Only an explicit per-call metered override may cross that cost boundary;
    // the global metered switch is insufficient for an automatic flat-lane pick.
    const forceZeroCostFallback = profundoEligible && !options?.meteredOverride;
    if (
      mapped &&
      (!meteredLlmEnabled() || forceZeroCostFallback) &&
      !options?.costExemptLane &&
      !options?.meteredOverride
    ) {
      const haveModelfarm = !!(
        replitKey &&
        replitKey.length > 5 &&
        replitBaseUrl &&
        replitBaseUrl.length > 5
      );
      const freeId = "gpt-5.4";
      // Fail CLOSED: if the free modelfarm lane is unavailable, do NOT silently fall
      // through to a metered OpenAI/Anthropic key — that would defeat the explicit
      // $0 policy. meteredLlmEnabled()=false is a cost-safety guard, so it fails
      // closed (throw loudly) like the other cost/safety guards. Restore modelfarm
      // creds or set ALLOW_METERED_LLM=true to deliberately allow metered billing.
      if (!haveModelfarm) {
        throw new Error(
          `[providers] $0 policy fail-closed: "${modelId}" would fall through to a METERED ` +
            `OpenAI/Anthropic key, but the free modelfarm lane is unavailable ` +
            `(AI_INTEGRATIONS_OPENAI_API_KEY / AI_INTEGRATIONS_OPENAI_BASE_URL missing). ` +
            `Restore modelfarm creds or set ALLOW_METERED_LLM=true to allow metered billing.`,
        );
      }
      const mappedFree = mapReplitToOpenAI(freeId) || freeId;
      console.warn(
        `[providers] $0 policy: unavailable flat/unsupported Replit model ${modelId} → free modelfarm ${freeId} ` +
          `(metered OpenAI/Anthropic lanes skipped). Set ALLOW_METERED_LLM=true to use the metered key.`,
      );
      return { client: getReplit(), actualModelId: mappedFree };
    }

    // Prefer Bob's ChatGPT subscription over the metered OpenAI key lanes below
    // (env key / tenant key / global DB key). Fails through to those when no
    // subscription is connected.
    if (mapped && preferOAuthSubscriptions()) {
      const subClient = await trySubscriptionAuth("openai", tenantId);
      if (subClient) {
        console.log(`[providers] Replit model ${modelId} → OpenAI subscription (preferred — flat-rate plan, not per-token API billing)`);
        return { client: subClient, actualModelId: mapped };
      }
    }

    const openaiEnvKey = process.env.OPENAI_API_KEY;
    if (mapped && openaiEnvKey && openaiEnvKey.length > 5) {
      console.log(`[providers] Replit model ${modelId} → OpenAI env key direct (${mapped})`);
      return { client: wrapClientWithCostTracking(getUserClient("openai", openaiEnvKey), mapped, costTenant, "llm.openai"), actualModelId: mapped };
    }

    const tenantKey = tenantId ? await storage.getTenantProviderKey(tenantId, "openai") : null;
    if (tenantKey?.api_key && mapped) {
      return { client: wrapClientWithCostTracking(getUserClient("openai", decryptApiKey(tenantKey.api_key)), mapped, costTenant, "llm.openai"), actualModelId: mapped };
    }
    const openaiUserKey = await storage.getProviderKey("openai");
    if (openaiUserKey && openaiUserKey.enabled && openaiUserKey.apiKey && mapped) {
      return { client: wrapClientWithCostTracking(getUserClient("openai", decryptApiKey(openaiUserKey.apiKey)), mapped, costTenant, "llm.openai"), actualModelId: mapped };
    }

    if (mapped) {
      const subClient = await trySubscriptionAuth("openai", tenantId);
      if (subClient) return { client: subClient, actualModelId: mapped };
    }

    // R125+52.33 SECURITY — the Anthropic last-resort fallbacks below are gated
    // on `mapped` (a real Replit→OpenAI mapping exists). Without this gate a
    // TRULY-UNKNOWN model id (typo / unregistered) — for which every `mapped`
    // OpenAI lane above is skipped — would silently land here and execute as
    // claude-sonnet-4 with the WRONG cost attribution. Gating on `mapped` keeps
    // the legit "real Replit model, all OpenAI lanes down → Anthropic" path
    // intact while routing unknown ids to the loud UNKNOWN-model warn path below.
    const anthropicIntegration = getIntegrationClient("anthropic");
    if (mapped && anthropicIntegration) {
      console.log(`[providers] Replit model ${modelId} → Anthropic integration fallback (claude-sonnet-5)`);
      return { client: wrapClientWithCostTracking(anthropicIntegration, "claude-sonnet-5", costTenant, "llm.anthropic"), actualModelId: "claude-sonnet-5" };
    }

    const anthropicKey = process.env.ANTHROPIC_API_KEY;
    if (mapped && anthropicKey && anthropicKey.length > 5) {
      console.log(`[providers] Replit model ${modelId} → Anthropic env key fallback (claude-sonnet-5)`);
      return { client: wrapClientWithCostTracking(getUserClient("anthropic", anthropicKey), "claude-sonnet-5", costTenant, "llm.anthropic"), actualModelId: "claude-sonnet-5" };
    }

    const mappedFinal = mapReplitToOpenAI(modelId);
    if (!model && !mappedFinal) {
      // Truly-unknown model id (not in MODEL_REGISTRY, no Replit mapping) — do
      // NOT silently route it as the raw id; log loud so wrong-model/wrong-cost
      // routing is visible instead of a quiet 404 at inference.
      console.warn(`[providers] UNKNOWN model id "${modelId}" — no registry entry and no Replit mapping; falling back to modelfarm with raw id (likely 404). Check the caller's model id against MODEL_REGISTRY.`);
    }
    return { client: getReplit(), actualModelId: mappedFinal || modelId };
  }

  let actualModelId = modelId;

  // ── Profundo flat-rate lane (Bob 2026-08-08) ────────────────────────────────
  // Before the $0 substitution: if the requested model is on Bob's flat $20/mo
  // Profundo membership, serve it there at $0 marginal cost — full model quality
  // instead of the modelfarm downgrade. Supports tools via chat completions.
  {
    const profundo = explicitOwnerModelAuthorized || options?.juryPath ? null : tryProfundoLane(modelId, tenantId);
    if (profundo) return profundo;
  }

  {
    const openference = tryOpenferenceLane(modelId, tenantId);
    if (openference) return openference;
  }

  {
    const opencodeGo = tryOpenCodeGoLane(modelId, tenantId);
    if (opencodeGo) return opencodeGo;
  }

  // ── $0-cost substitution (Bob 2026-06-16) ────────────────────────────────────
  // At this point `model` is a registry model with a real per-token-billed provider
  // (anthropic/google/openai/openrouter/xai/perplexity) — the "replit" modelfarm
  // models already returned above, and the flat-rate Claude Runner just returned if
  // available. Unless metered is explicitly re-enabled (ALLOW_METERED_LLM=true) or
  // this is the cost-exempt :flagship lane (weekly BWB recap), SUBSTITUTE
  // the free modelfarm OpenAI-family equivalent instead of falling through to the
  // metered key lanes below. Substitution (not refusal) keeps every caller working —
  // including the direct, hardcoded `getClientForModel("claude-opus-4-8")` callsites
  // that bypass tier/jury config and produced the untagged Jun-11/12 burst. Reverse
  // with ALLOW_METERED_LLM=true. See meteredLlmEnabled() for the full rationale.
  // NOTE: the jury lane (:jury) is intentionally NOT exempt — the platform defaults to
  // ensemble_query for "thinking", so leaving it metered would keep burning Claude on
  // every vote. The jury still runs, on the free modelfarm models pinned in
  // data/model-tiers.json. Only :flagship (once-weekly BWB recap, ≤3 Opus calls) stays
  // metered by default. Full metered restore: ALLOW_METERED_LLM=true (+ revert tiers).
  const isZeroCostOpenRouterFree = model.provider === "openrouter" && modelId.endsWith(":free");
  // Owner-authorized Claude Sonnet 5.6 reasoning lane (Bob 2026-12-21): routes
  // reasoning work via Direct Anthropic API (ANTHROPIC_API_TOKEN) without opening
  // general metered routing for baseline tiers or non-owner tenants. Requires an
  // explicit owner tenant (never treats undefined tenantId as owner). Kill switch:
  // CLAUDE_SONNET_56_REASONING_DISABLED=1.
  const resolvedOwnerTenant = tenantId ?? currentTenantId() ?? undefined;
  const isOwnerSonnet56Reasoning =
    modelId === "claude-sonnet-5-6" &&
    resolvedOwnerTenant === ADMIN_TENANT_ID_FALLBACK &&
    process.env.CLAUDE_SONNET_56_REASONING_DISABLED !== "1" &&
    !options?.forbidMeteredFallback &&
    options?.allowMeteredFallback !== false;
  const costExemptCall = !!options?.costExemptLane || isZeroCostOpenRouterFree || isOwnerSonnet56Reasoning;
  if (cheaperAutomaticAllowed(tenantId) && !options?.forbidMeteredFallback &&
      !costExemptCall && !options?.meteredOverride && !options?.explicitOwnerSelection) {
    const next = await getModelForTierAsync(model.tier, tenantId,
      { allowMeteredFallback: options?.allowMeteredFallback });
    if (next === modelId) throw new Error("Automatic routing could not advance to an available transport");
    return getClientForModel(next, tenantId, options);
  }
  if ((options?.forbidMeteredFallback || options?.allowMeteredFallback === false ||
      (!meteredLlmEnabled() && !costExemptCall && !options?.meteredOverride)) && !isZeroCostOpenRouterFree) {
    const freeId = "gpt-5.4";
    const mappedFree = mapReplitToOpenAI(freeId) || freeId;
    console.warn(
      `[providers] $0 policy: ${model.provider}/${modelId} (metered) → free modelfarm ${freeId}. ` +
        `Set ALLOW_METERED_LLM=true to use the metered ${model.provider} key.`,
    );
    return { client: getReplit(), actualModelId: mappedFree };
  }

  const ENV_KEY_FALLBACK: Record<string, string> = {
    openrouter: "OPENROUTER_API_KEY",
    openai: "OPENAI_API_KEY",
    google: "GOOGLE_API_KEY",
    anthropic: "ANTHROPIC_API_KEY",
    xai: "XAI_API_KEY",
    perplexity: "PERPLEXITY_API_KEY",
  };
  const PROVIDER_KEY_PREFIXES: Record<string, string> = {
    openrouter: "sk-or-",
    openai: "sk-",
    anthropic: "sk-ant-",
  };

  // R64.C — cost-attribution tenant. If caller didn't pass tenantId we fall
  // back to ADMIN_TENANT_ID (1) but emit a stack-traced warning so we can
  // hunt the missing-context callsite. Never silent. Authn/authz still
  // happen earlier in storage.getTenantProviderKey — this is purely the
  // billing-attribution sentinel.
  const costTenant = (() => {
    if (typeof tenantId === "number" && tenantId > 0) return tenantId;
    console.warn(`[providers] missing tenantId for ${model.provider}/${modelId} cost attribution — falling back to ADMIN_TENANT_ID. Stack:\n${new Error().stack?.split("\n").slice(2, 6).join("\n")}`);
    return ADMIN_TENANT_ID_FALLBACK;
  })();

  // Cost-exempt lane markers (Bob 2026-06-12): tag the providerLabel so the
  // metered-Anthropic daily circuit breaker AND the spend tally both exempt the
  // two owner-blessed high-value Opus uses. Everyday metered Claude stays capped.
  //   • ":jury"     — the MoA multi-model decision vote (never block the vote).
  //   • ":flagship" — the once-weekly Built With Bob recap (bounded ≤3 Opus
  //                   calls/run; must never be killed mid-render). Threaded in
  //                   via runLlmTask({costExempt:true}) → resilientChatCompletion.
  const laneMarker = options?.juryLane ? ":jury" : options?.costExemptLane ? ":flagship" : "";
  const provLabel = `llm.${model.provider}${laneMarker}`;

  // Provider quarantine is a transport-level circuit breaker, not merely a
  // tier-selection hint. Enforce it before every credential path so direct
  // requests and selection-to-execution races cannot revive an unhealthy lane.
  if (!isProviderHealthy(model.provider)) {
    throw new Error(
      `${PROVIDER_CONFIG[model.provider]?.name || model.provider} is temporarily unavailable after repeated provider failures`,
    );
  }

  // Prefer Bob's flat-rate subscription over the metered key lanes below (tenant
  // key → global DB key → env key). In practice this activates only for providers
  // in SUBSCRIPTION_BASE_URLS (currently OpenAI/ChatGPT) — trySubscriptionAuth
  // returns null for any other provider or for a tenant without a connected
  // subscription, so it cleanly falls through to the metered lanes. Google is
  // intentionally NOT eligible (Gemini has no programmatic subscription; see the
  // note on preferOAuthSubscriptions). Anthropic/Claude uses the Claude Runner
  // bridge above, not this lane.
  if (preferOAuthSubscriptions() && !isGpt6LunaModel(modelId)) {
    const preferredSub = await trySubscriptionAuth(model.provider, tenantId);
    if (preferredSub) {
      console.log(`[providers] ${model.provider}/${modelId} → OAuth subscription (preferred — flat-rate plan, not per-token API billing)`);
      return { client: wrapClientWithCostTracking(preferredSub, actualModelId, costTenant, provLabel), actualModelId };
    }
  }

  const wrapDirectClient = (c: OpenAI): OpenAI => {
    const tracked = wrapClientWithCostTracking(c, actualModelId, costTenant, provLabel);
    return isGpt6LunaModel(actualModelId) ? wrapGpt6LunaClient(tracked) : tracked;
  };

  const tenantKey = tenantId ? await storage.getTenantProviderKey(tenantId, model.provider) : null;
  if (tenantKey?.api_key) {
    console.log(`[providers] ${model.provider}/${modelId} → tenant direct key (priority lane)`);
    const c = getUserClient(model.provider, decryptApiKey(tenantKey.api_key));
    return { client: wrapDirectClient(c), actualModelId };
  }

  const providerKey = await storage.getProviderKey(model.provider);
  const rawDbKey = providerKey?.enabled && providerKey?.apiKey ? providerKey.apiKey : null;
  const dbKey = rawDbKey ? decryptApiKey(rawDbKey) : null;

  const expectedPrefix = PROVIDER_KEY_PREFIXES[model.provider];
  const dbKeyValid = dbKey && (!expectedPrefix || dbKey.startsWith(expectedPrefix));

  if (dbKeyValid && dbKey) {
    console.log(`[providers] ${model.provider}/${modelId} → DB direct key (priority lane)`);
    const c = getUserClient(model.provider, dbKey);
    return { client: wrapDirectClient(c), actualModelId };
  }

  if (dbKey && !dbKeyValid) {
    console.warn(`[providers] DB key for ${model.provider} has invalid prefix (len=${dbKey.length}), skipping`);
  }

  const envVarName = ENV_KEY_FALLBACK[model.provider];
  const envKey = model.provider === "anthropic"
    ? (process.env.ANTHROPIC_API_TOKEN ?? process.env.ANTHROPIC_API_KEY)
    : (envVarName ? process.env[envVarName] : undefined);
  const resolvedEnvVarName = model.provider === "anthropic" && process.env.ANTHROPIC_API_TOKEN
    ? "ANTHROPIC_API_TOKEN"
    : envVarName;
  if (envKey && envKey.length > 5) {
    const envKeyValid = !expectedPrefix || envKey.startsWith(expectedPrefix);
    if (envKeyValid) {
      console.log(`[providers] ${model.provider}/${modelId} → env var ${resolvedEnvVarName} direct key`);
      const c = model.provider === "openrouter"
        ? wrapOpenRouterFreePromoSafety(getUserClient(model.provider, envKey), actualModelId)
        : getUserClient(model.provider, envKey);
      return { client: wrapDirectClient(c), actualModelId };
    }
  }

  // Vertex AI express-mode lane (google provider only) — sits after the explicit
  // GOOGLE_API_KEY env lane and before the Replit-metered integration fallback,
  // so Bob's GCP-billed express key is preferred over Replit metering for Gemini.
  // NOTE: cost tracking records the BARE model id (pricing maps are keyed bare);
  // the returned actualModelId carries the "google/" prefix this endpoint requires.
  if (model.provider === "google") {
    const vertexClient = getVertexExpressClient();
    if (vertexClient) {
      const vertexModelId = actualModelId.startsWith("google/") ? actualModelId : `google/${actualModelId}`;
      console.log(`[providers] google/${modelId} → Vertex AI express key (GCP-billed lane)`);
      return { client: wrapClientWithCostTracking(vertexClient, actualModelId, costTenant, provLabel), actualModelId: vertexModelId };
    }
  }

  const subClient = await trySubscriptionAuth(model.provider, tenantId);
  if (subClient) {
    console.log(`[providers] ${model.provider}/${modelId} → Replit subscription (fallback lane)`);
    return { client: wrapClientWithCostTracking(subClient, actualModelId, costTenant, provLabel), actualModelId };
  }

  const fallbackClient = getIntegrationClient(model.provider);
  if (fallbackClient) {
    return { client: wrapClientWithCostTracking(fallbackClient, actualModelId, costTenant, provLabel), actualModelId };
  }

  throw new Error(`No API key configured for ${PROVIDER_CONFIG[model.provider]?.name || model.provider}. Add it in Settings > API Keys.`);
}

export function maskApiKey(key: string): string {
  if (!key || key.length < 8) return "****";
  const prefix = key.slice(0, Math.min(key.indexOf("-") + 1 || 3, 6));
  const suffix = key.slice(-4);
  return `${prefix}...${suffix}`;
}

function mapReplitToOpenAI(modelId: string): string | null {
  const map: Record<string, string> = {
    "gpt-5.6-sol": "gpt-5.6-sol",
    // Truthy entries ONLY so the $0-policy substitution (gated on `mapped`) can
    // catch these when Profundo is down — REPLIT_MODELFARM_UNSUPPORTED blocks the
    // direct modelfarm return, so these values are never sent to modelfarm.
    "gpt-5.6-luna": "gpt-5.6-luna",
    "gpt-5.6-terra": "gpt-5.6-terra",
    "gpt-5.3-codex-spark": "gpt-5.3-codex-spark",
    "gpt-5.5": "gpt-5.5",
    "gpt-5.4": "gpt-5.4",
    "gpt-5": "gpt-5.4", // Compatibility input only; never dispatch the retired base.
    "o4-mini": "gpt-5.4",
  };
  return map[modelId] || null;
}

function getUserClient(provider: string, apiKey: string): OpenAI {
  const cleanKey = apiKey.replace(/[^\x20-\x7E]/g, (ch) => {
    const c = ch.charCodeAt(0);
    if (c === 0x2014 || c === 0x2013) return "-";
    return "";
  });
  // R94 SECURITY — cache by SHA256(full key) instead of last-8-chars suffix
  // (suffix collision could route tenant A's request through tenant B's client).
  const keyHash = crypto.createHash("sha256").update(cleanKey).digest("hex").slice(0, 32);
  const cacheKey = `${provider}-${keyHash}`;
  if (!clientCache.has(cacheKey)) {
    const baseUrl = PROVIDER_CONFIG[provider].baseUrl;
    const opts: any = { apiKey: cleanKey, baseURL: baseUrl };
    if (provider === "openrouter") {
      opts.defaultHeaders = {
        "HTTP-Referer": process.env.REPLIT_DOMAINS ? `https://${process.env.REPLIT_DOMAINS.split(",")[0]}` : (process.env.PRODUCTION_DOMAIN ? `https://${process.env.PRODUCTION_DOMAIN}` : "https://localhost:5000"),
        "X-Title": "VisionClaw Agent",
      };
    }
    clientCache.set(cacheKey, new OpenAI(opts));
  }
  return wrapClientWithParamAdaptation(clientCache.get(cacheKey)!);
}

// R125+137.92 — Google Vertex AI express-mode lane. Bob's GCP key (GOOGLE_CLOUD_API_KEY)
// is a Vertex express key: it is REJECTED by generativelanguage.googleapis.com (403 blocked)
// and by Bearer auth, but works against the aiplatform OpenAI-compatibility endpoint when
// sent as the x-goog-api-key header. Model ids on this endpoint need a "google/" prefix.
// Bills to Bob's GCP project — reachable only through the metered google lanes (the $0
// policy short-circuits to free modelfarm long before this, unchanged).
function getVertexExpressClient(): OpenAI | null {
  const key = process.env.GOOGLE_CLOUD_API_KEY;
  const project = process.env.GOOGLE_CLOUD_PROJECT_NUMBER;
  if (!key || key.length < 20 || !project || !/^\d+$/.test(project)) return null;
  const cacheKey = "vertex-express";
  if (!clientCache.has(cacheKey)) {
    clientCache.set(cacheKey, new OpenAI({
      apiKey: "unused-vertex-express-auth-is-header", // real auth is x-goog-api-key
      baseURL: `https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/endpoints/openapi`,
      // Authorization: null strips the SDK's Bearer header — Google 401s any request
      // carrying an invalid Bearer even when a valid x-goog-api-key is present.
      defaultHeaders: { "x-goog-api-key": key, Authorization: null as unknown as string },
    }));
  }
  return wrapClientWithParamAdaptation(clientCache.get(cacheKey)!);
}

export function clearClientCache() {
  clientCache.delete("replit");
  for (const key of clientCache.keys()) {
    if (key !== "replit") clientCache.delete(key);
  }
}

// .unref() so this housekeeping timer never holds the event loop open — a bare
// interval here made every node:test suite that transitively imports providers
// hang at exit (60s timeout → exit 124 under tests/run.sh).
setInterval(() => {
  const platformKeys = new Set(["replit", "openai", "anthropic", "google", "xai", "openrouter", "perplexity"]);
  let pruned = 0;
  for (const key of clientCache.keys()) {
    if (!platformKeys.has(key) && !key.startsWith("openference-")) {
      clientCache.delete(key);
      pruned++;
    }
  }
  if (pruned > 0) console.log(`[providers] Pruned ${pruned} cached tenant clients`);
}, 60 * 60 * 1000).unref();

const _lastAutoRouteLog = new Map<string, { model: string; ts: number }>();
const AUTO_ROUTE_LOG_TTL = 60_000;

function logAutoRoute(tier: string, model: string, via: string) {
  const last = _lastAutoRouteLog.get(tier);
  if (last && last.model === model && Date.now() - last.ts < AUTO_ROUTE_LOG_TTL) return;
  _lastAutoRouteLog.set(tier, { model, ts: Date.now() });
  console.log(`[auto-route] ${tier} → ${model} via ${via}`);
}

export async function getModelForTierAsync(
  tier: "fast" | "balanced" | "powerful" | "reasoning",
  tenantId?: number,
  options?: { freeTierOnly?: boolean; allowMeteredFallback?: boolean },
): Promise<string> {
  if (metaPrimaryAllowed(tenantId ?? currentTenantId() ?? undefined, currentTenantId(), {
    ...options, freeTierOnly: options?.freeTierOnly ?? (process.env.BACKGROUND_FREE_TIER_ONLY === "true"),
  }) && isProviderHealthy("meta-direct")) {
    const selected = metaModelForTier(tier);
    logAutoRoute(tier, selected, "owner Meta credits (paid)");
    return selected;
  }
  const freeTierOnly = options?.freeTierOnly ?? (process.env.BACKGROUND_FREE_TIER_ONLY === "true");
  const effectiveTenantForOwnerLanes = tenantId ?? currentTenantId() ?? undefined;
  const isOwnerLaneTenant =
    effectiveTenantForOwnerLanes === undefined || effectiveTenantForOwnerLanes === ADMIN_TENANT_ID_FALLBACK;
  const isExplicitOwnerTenant = effectiveTenantForOwnerLanes === ADMIN_TENANT_ID_FALLBACK;
  // Owner-authorized Claude Sonnet 5.6 reasoning tier (Bob 2026-12-21): route
  // reasoning workloads directly to Claude Sonnet 5.6 via Direct Anthropic API
  // while leaving fast/balanced baseline tiers on the existing free/baseline models.
  // Requires an explicit owner tenant (never treats undefined tenantId as owner).
  const hasDirectAnthropicToken =
    (process.env.ANTHROPIC_API_TOKEN ?? process.env.ANTHROPIC_API_KEY ?? "").trim().startsWith("sk-ant-");
  if (
    tier === "reasoning" &&
    !freeTierOnly &&
    options?.allowMeteredFallback !== false &&
    isExplicitOwnerTenant &&
    process.env.CLAUDE_SONNET_56_REASONING_DISABLED !== "1" &&
    isProviderHealthy("anthropic") &&
    (hasDirectAnthropicToken || hasIntegrationFallback("anthropic"))
  ) {
    logAutoRoute(tier, "claude-sonnet-5-6", "Direct Anthropic API (owner reasoning tier)");
    return "claude-sonnet-5-6";
  }
  // Owner-enabled Google AI Studio free developer tier (Gemini 4 Hydrogen, $0 in/out).
  // Restricted to the owner/admin tenant (Google's free tier is not ZDR — never auto-route
  // other customer tenants' prompts to it). Automatically fails over to Profundo / OpenCode Go /
  // Replit on free-tier 429, auth error, or when GEMINI_HYDROGEN_DISABLED=1 is set.
  if (isOwnerLaneTenant && isHydrogenAvailableSync() && isProviderHealthy("gemini-hydrogen")) {
    logAutoRoute(tier, HYDROGEN_MODEL, "Gemini 4 Hydrogen free developer tier ($0 marginal)");
    return HYDROGEN_MODEL;
  }
  const replitReady = isProviderHealthy("replit") &&
    (!cheaperAutomaticAllowed(tenantId) || !(await replitCooldownActive()));
  // Flat subscription lanes count as free for routing purposes, matching the
  // existing Openference behavior in the freeTierOnly branch below.
  const preferredProfundoByTier: Partial<Record<typeof tier, string>> = {
    fast: "gpt-5.6-luna",
    balanced: "gpt-5.6-luna",
    powerful: "gpt-5.6-sol",
    reasoning: "gpt-5.6-sol",
  } as const;
  const preferredProfundo = preferredProfundoByTier[tier];
  if (
    preferredProfundo &&
    getProfundoKey() &&
    isProviderHealthy("profundo") &&
    providerLaneCanServeModel("profundo", preferredProfundo)
  ) {
    logAutoRoute(tier, preferredProfundo, "Profundo flat-rate plan ($0 marginal)");
    return preferredProfundo;
  }
  const keys = await storage.getProviderKeys();
  const enabled = new Set(keys.filter((k) => k.enabled && k.apiKey).map((k) => k.provider));
  if (hasOpenferenceKey()) enabled.add("openference");
  if (hasOpenCodeGoKey()) enabled.add("opencode-go");

  const subscriptionProviders = new Set<string>();
  if (tenantId) {
    for (const provider of Object.keys(SUBSCRIPTION_BASE_URLS)) {
      try {
        const token = await getSubscriptionAccessToken(provider, tenantId);
        if (token) subscriptionProviders.add(provider);
      } catch (_silentErr) { logSilentCatch("server/providers.ts", _silentErr); }
    }
  }

  const dynamicFreePromos = getActiveFreePromoModels(tier)
    .filter((model) => MODEL_REGISTRY.some((m) => m.id === model))
    .map((model) => ({
      provider: "openrouter",
      model,
    }));

  const tierModels: Record<string, { provider: string; model: string }[]> = {
    // R81 — promoted by hard-bench (5 reasoning tasks): llama-4-maverick 25/25 @ 145 tok,
    // ling-2.6-flash 21/25 @ 173 tok, ling-2.6-1t:free 22/25 @ 171 tok. Order = quality-then-efficiency.
    fast: [
      { provider: "replit", model: "gpt-5.4" },
      { provider: "opencode-go", model: "opencode-go/glm-5.3-flash" },
      { provider: "opencode-go", model: "opencode-go/muse-ember-1.1-free" },
      ...dynamicFreePromos,
      { provider: "openai", model: "gpt-6-luna" },
      { provider: "openrouter", model: "meta-llama/llama-4-maverick" },     // 25/25 hard, 145 tok — winner
      { provider: "openrouter", model: "inclusionai/ling-2.6-flash" },      // 21/25 hard, 173 tok — execution-first
      { provider: "openrouter", model: "inclusionai/ling-2.6-1t:free" },    // 22/25 hard, 171 tok — FREE
      { provider: "google", model: "gemini-2.5-flash" },                    // 23/25 hard, 202 tok
      { provider: "google", model: "gemini-3-flash-preview" },
      { provider: "anthropic", model: "claude-sonnet-5" },
      { provider: "openrouter", model: "z-ai/glm-4.7-flash" },
      { provider: "openrouter", model: "xiaomi/mimo-v2-flash" },
      { provider: "openrouter", model: "google/gemma-4-31b-it" },
    ],
    balanced: [
      { provider: "replit", model: "gpt-5.4" },
      { provider: "opencode-go", model: "opencode-go/glm-5.4" },
      { provider: "opencode-go", model: "opencode-go/glm-5.3-flash" },
      ...dynamicFreePromos,
      { provider: "replit", model: "gpt-5.4" },
      { provider: "openai", model: "gpt-6-luna" },
      { provider: "openrouter", model: "meta-llama/llama-4-maverick" },     // 25/25 hard, 145 tok
      { provider: "openrouter", model: "inclusionai/ling-2.6-1t:free" },    // 22/25 hard, 171 tok — FREE
      { provider: "openrouter", model: "inclusionai/ling-2.6-flash" },      // 21/25 hard, 173 tok
      { provider: "google", model: "gemini-2.5-flash" },                    // 23/25 hard, 202 tok
      { provider: "google", model: "gemini-3-flash-preview" },
      { provider: "anthropic", model: "claude-sonnet-5" },
      { provider: "openrouter", model: "xiaomi/mimo-v2-flash" },
      { provider: "openrouter", model: "google/gemma-4-31b-it" },
      { provider: "openrouter", model: "z-ai/glm-4.5-air:free" },
    ],
    // Cost policy (Bob 2026-06-12): the everyday powerful/reasoning tiers no longer
    // list any Anthropic model. Claude is metered-only for tool-bearing calls (the
    // flat-rate runner bridge can't carry tools) so it's reserved for the high-value
    // jury (server/moa.ts) — NOT the everyday workhorse. Free Gemini + OpenAI(-sub)
    // lanes lead; OpenRouter lanes backstop. Restore CLAUDE_CODE_OAUTH_TOKEN to make
    // the jury's (toolless) Claude calls bill the Max plan instead of the metered key.
    powerful: [
      { provider: "openference", model: "openference/deepseek-v4-pro" },
      { provider: "openference", model: "openference/kimi-k3" },
      { provider: "openference", model: "openference/glm-5.4" },
      { provider: "openference", model: "openference/qwen3.8-27b" },
      { provider: "replit", model: "gpt-5.4" },
      { provider: "opencode-go", model: "opencode-go/glm-5.4" },
      { provider: "opencode-go", model: "opencode-go/kimi-k3.1-pro" },
      { provider: "opencode-go", model: "opencode-go/kimi-k3" },
      ...dynamicFreePromos,
      { provider: "replit", model: "gpt-5.4" },
      { provider: "openai", model: "gpt-6-luna" },
      // Preferred paid OpenRouter fallback: strong agent/tool model at
      // $0.085/M input + $0.40/M output (live rate verified 2026-09-03).
      { provider: "openrouter", model: "nvidia/nemotron-3-super-120b-a12b" },
      { provider: "openrouter", model: "google/gemini-3.7-flash" },
      { provider: "google", model: "gemini-3.1-pro-preview" },
      { provider: "google", model: "gemini-3.1-pro-preview" },
      { provider: "openrouter", model: "z-ai/glm-5.2" },  // OpenRouter default GLM (Bob 2026-06-23) — top-tier flagship
      { provider: "openrouter", model: "x-ai/grok-4.20-multi-agent" },  // R81 — top-tier multi-agent orchestration workhorse
      { provider: "openrouter", model: "moonshotai/kimi-k2.6" },
      { provider: "openrouter", model: "deepseek/deepseek-v3.2" },
      { provider: "openrouter", model: "xiaomi/mimo-v2-omni" },
      { provider: "openrouter", model: "z-ai/glm-5" },
      { provider: "openrouter", model: "z-ai/glm-5.1" },
      { provider: "openrouter", model: "meta-llama/llama-4-maverick" },
    ],
    reasoning: [
      { provider: "anthropic", model: "claude-sonnet-5-6" },
      { provider: "openference", model: "openference/deepseek-v4-pro" },
      { provider: "openference", model: "openference/glm-5.4" },
      { provider: "openference", model: "openference/kimi-k3" },
      { provider: "replit", model: "gpt-5.4" },
      { provider: "replit", model: "gpt-5.4" },
      { provider: "openai", model: "gpt-6-luna" },
      { provider: "openrouter", model: "nvidia/nemotron-3-super-120b-a12b" },
      { provider: "openrouter", model: "google/gemini-3.7-flash" },
      { provider: "google", model: "gemini-3.1-pro-preview" },
      { provider: "openrouter", model: "z-ai/glm-5.2" },
      { provider: "openrouter", model: "deepseek/deepseek-r1" },
      { provider: "openrouter", model: "deepseek/deepseek-v3.2" },
      { provider: "openrouter", model: "z-ai/glm-5.1" },
    ],
  };

  const candidates = tierModels[tier] || tierModels.balanced;

  // Pass 1: zero-marginal and subscription lanes. Provider order inside a tier
  // expresses task fit, but a metered integration can never leapfrog a healthy
  // flat/free lane merely because its API key is configured.
  for (const c of candidates) {
    if (c.provider === "anthropic" && isClaudeRunnerAvailable()) {
      logAutoRoute(tier, c.model, "Claude Runner (OAuth — plan quota)");
      return c.model;
    }
    if (subscriptionProviders.has(c.provider) && isProviderHealthy(c.provider)) {
      logAutoRoute(tier, c.model, `${c.provider} OAuth subscription`);
      return c.model;
    }
    if (c.provider === "replit") {
      const mapped = mapReplitToOpenAI(c.model);
      if (mapped && subscriptionProviders.has("openai") && isProviderHealthy("openai")) {
        logAutoRoute(tier, c.model, "replit→openai OAuth");
        return c.model;
      }
      if (mapped && replitReady &&
          process.env.AI_INTEGRATIONS_OPENAI_API_KEY && process.env.AI_INTEGRATIONS_OPENAI_BASE_URL) {
        logAutoRoute(tier, c.model, "replit modelfarm ($0 marginal)");
        return c.model;
      }
    }
    if (
      c.provider === "openference" &&
      hasOpenferenceKey() &&
      isProviderHealthy("openference") &&
      !!OPENFERENCE_MODEL_MAP[c.model] &&
      isProviderHealthy(`openference:model:${OPENFERENCE_MODEL_MAP[c.model]}`)
    ) {
      logAutoRoute(tier, c.model, "Openference Auto Agent flat-rate plan");
      return c.model;
    }
    if (
      c.provider === "opencode-go" &&
      hasOpenCodeGoKey() &&
      isProviderHealthy("opencode-go") &&
      !!OPENCODE_GO_MODEL_MAP[c.model] &&
      isOpenCodeGoQuotaAvailableSync()
    ) {
      logAutoRoute(tier, c.model, "OpenCode Go flat-rate subscription ($0 marginal)");
      return c.model;
    }
    if (
      c.provider === "openrouter" &&
      c.model.endsWith(":free") &&
      (enabled.has("openrouter") || hasIntegrationFallback("openrouter")) &&
      isProviderHealthy("openrouter")
    ) {
      logAutoRoute(tier, c.model, "OpenRouter free lane");
      return c.model;
    }
  }

  if (freeTierOnly) {
    for (const c of candidates) {
      if (c.provider === "replit" && replitReady &&
          process.env.AI_INTEGRATIONS_OPENAI_API_KEY && process.env.AI_INTEGRATIONS_OPENAI_BASE_URL) {
        logAutoRoute(tier, c.model, "replit modelfarm (free-tier-only mode — no paid lane)");
        return c.model;
      }
      if (c.provider === "openference" && hasOpenferenceKey() && isProviderHealthy("openference") &&
          !!OPENFERENCE_MODEL_MAP[c.model] &&
          isProviderHealthy(`openference:model:${OPENFERENCE_MODEL_MAP[c.model]}`)) {
        logAutoRoute(tier, c.model, "Openference Auto Agent flat-rate plan (free-tier-only mode)");
        return c.model;
      }
      if (c.provider === "opencode-go" && hasOpenCodeGoKey() && isProviderHealthy("opencode-go") &&
          !!OPENCODE_GO_MODEL_MAP[c.model] && isOpenCodeGoQuotaAvailableSync()) {
        logAutoRoute(tier, c.model, "OpenCode Go flat-rate subscription (free-tier-only mode)");
        return c.model;
      }
      if (
        c.provider === "openrouter" &&
        c.model.endsWith(":free") &&
        (enabled.has("openrouter") || hasIntegrationFallback("openrouter")) &&
        isProviderHealthy("openrouter")
      ) {
        logAutoRoute(tier, c.model, "OpenRouter free lane (free-tier-only mode)");
        return c.model;
      }
    }
    throw new Error(`[auto-route] no healthy zero-marginal lane available for tier=${tier}`);
  }

  // Owner-approved exception, after all free/flat lanes; per-call false is a floor.
  if (options?.allowMeteredFallback !== false && cheaperAutomaticAllowed(tenantId) &&
      isProviderHealthy("cheaperinference")) {
    try {
      const candidate = chooseCheaperAutomaticLuna(await getCheaperCatalog(), tier, cheaperMinimumDiscount());
      if (candidate) {
        const selected = `cheaperinference/${candidate.id}`;
        logAutoRoute(tier, selected, "CheaperInference owner wallet (bounded paid reservation; existing daily exceptions)");
        return selected;
      }
    } catch (error) {
      console.warn("[auto-route] CheaperInference paid fallback not admitted: catalog unavailable", error);
    }
  }

  // Pass 2: other metered lanes require all three authorizers: the global kill switch,
  // an explicit caller opt-in, and an authenticated tenant. Global credentials
  // are owner-only; other tenants must supply their own provider credential.
  // GPT-6 Luna is the bounded cheap fallback; Sol remains explicit-only.
  if (meteredLlmEnabled() && options?.allowMeteredFallback === true && tenantId) for (const c of candidates) {
    if (isGpt6LunaModel(c.model) && isGpt6LunaDisabled()) continue;
    if (c.provider === "anthropic") {
      if (isClaudeRunnerAvailable()) {
        logAutoRoute(tier, c.model, "Claude Runner (fallback)");
        return c.model;
      }
      // Cost policy (Bob 2026-06-12): the tier resolver must NEVER fall back to the
      // metered Anthropic API key. Claude is flat-rate (runner) or jury-only — never
      // the everyday metered workhorse. Skip and let a free/sub lane win.
      continue;
    }
    // An enabled key is not sufficient: repeated auth/rate-limit/transport
    // failures quarantine the provider temporarily so tier routing can advance
    // to a healthy fallback instead of repeatedly selecting a known-bad lane.
    const tenantKey = c.provider === "replit" || tenantId === ADMIN_TENANT_ID_FALLBACK
      ? null
      : await storage.getTenantProviderKey(tenantId, c.provider);
    const tenantAuthorized =
      !!tenantKey?.api_key ||
      (tenantId === ADMIN_TENANT_ID_FALLBACK &&
        (enabled.has(c.provider) || hasIntegrationFallback(c.provider)));
    if (c.provider !== "replit" && tenantAuthorized && isProviderHealthy(c.provider)) {
      logAutoRoute(tier, c.model, `${c.provider} direct key (fallback — PAID API)`);
      return c.model;
    }
  }
  throw new Error(`[auto-route] no healthy authorized model lane available for tier=${tier}`);
}

export function getModelForTier(tier: "fast" | "balanced" | "powerful" | "reasoning"): string {
  if (metaPrimaryAllowed(currentTenantId() ?? undefined, currentTenantId(), {
    freeTierOnly: process.env.BACKGROUND_FREE_TIER_ONLY === "true",
  }) && isProviderHealthy("meta-direct")) return metaModelForTier(tier);
  // Cost policy (Bob 2026-06-14): cheap/autonomous tiers run on the FREE modelfarm
  // lane (gemini-2.5-flash); only heavier tiers may use metered Gemini 3.7 Flash.
  // The central metered-authorization guard still remaps unauthorized traffic to
  // a distinct free model, so naming 3.7 here never forces paid usage.
  const tierMap: Record<string, string> = {
    fast: "gemini-2.5-flash",
    balanced: "gemini-2.5-flash",
    powerful: hasOpenferenceKey() ? "openference/deepseek-v4-pro" : "google/gemini-3.7-flash",
    reasoning: hasOpenferenceKey() ? "openference/glm-5.4" : "google/gemini-3.7-flash",
  };
  return tierMap[tier] || "gemini-2.5-flash";
}

export async function getAvailableModels(): Promise<ModelInfo[]> {
  const keys = await storage.getProviderKeys();
  const enabledProviders = new Set(keys.filter((k) => k.enabled).map((k) => k.provider));
  enabledProviders.add("replit");
  if (hasOpenferenceKey()) enabledProviders.add("openference");
  for (const provider of Object.keys(INTEGRATION_ENV)) {
    if (hasIntegrationFallback(provider)) {
      enabledProviders.add(provider);
    }
  }
  return MODEL_REGISTRY.filter(
    (m) =>
      (m.id === HYDROGEN_MODEL ? hasGeminiHydrogenKey() : enabledProviders.has(m.provider)) &&
      !(isGpt6LunaModel(m.id) && isGpt6LunaDisabled()) &&
      !RETIRED_MODEL_IDS.has(m.id) &&
      !isSyntheticEvaluationModel(m.id) &&
      !isOwnerOnlyFinalDecisionModel(m.id),
  );
}

export async function getAvailableModelsForTenant(tenantId: number, isAdmin: boolean): Promise<ModelInfo[]> {
  const keys = await storage.getProviderKeys();
  const userKeyProviders = new Set(keys.filter((k) => k.enabled).map((k) => k.provider));

  const enabledProviders = new Set<string>();
  if (tenantId === 1 && isAdmin && carbonReady()) enabledProviders.add("google");
  if (tenantId === 1 && isAdmin && metaReady()) enabledProviders.add("meta-direct");
  if (tenantId === 1 && isAdmin && mammouthReady()) enabledProviders.add("mammouth");
  if (tenantId === 1 && isAdmin && cheaperInferenceReady()) enabledProviders.add("cheaperinference");
  if (hasOpenferenceKey()) enabledProviders.add("openference");

  if (isAdmin) {
    for (const p of userKeyProviders) enabledProviders.add(p);
    enabledProviders.add("replit");
    for (const provider of Object.keys(INTEGRATION_ENV)) {
      if (hasIntegrationFallback(provider)) {
        enabledProviders.add(provider);
      }
    }
  } else {
    enabledProviders.add("openrouter");
    for (const provider of userKeyProviders) {
      enabledProviders.add(provider);
    }
  }

  for (const provider of Object.keys(SUBSCRIPTION_BASE_URLS)) {
    try {
      const token = await getSubscriptionAccessToken(provider, tenantId);
      if (token) enabledProviders.add(provider);
    } catch (_silentErr) { logSilentCatch("server/providers.ts", _silentErr); }
  }

  const fable52Ready = tenantId === 1 && isAdmin && process.env.FABLE_52_DISABLED !== "1" &&
    (userKeyProviders.has("anthropic") || !!process.env.ANTHROPIC_API_KEY?.startsWith("sk-ant-") ||
      !!(await storage.getTenantProviderKey(tenantId, "anthropic"))?.api_key);
  const models = MODEL_REGISTRY.filter(
    (m) =>
      (m.id === HYDROGEN_MODEL ? tenantId === ADMIN_TENANT_ID_FALLBACK && isAdmin && hasGeminiHydrogenKey() :
        isGpt62Model(m.id) ? tenantId === 1 && isAdmin && gpt62Ready() :
        isGpt63Model(m.id) ? tenantId === 1 && isAdmin && gpt63Ready() :
        m.id === FABLE_52_MODEL ? fable52Ready : enabledProviders.has(m.provider)) &&
      !(isGpt6LunaModel(m.id) && isGpt6LunaDisabled()) &&
      (!["cheaperinference", "mammouth", "meta-direct"].includes(m.provider) || (tenantId === 1 && isAdmin)) &&
      !RETIRED_MODEL_IDS.has(m.id) &&
      !isSyntheticEvaluationModel(m.id) &&
      (!isOwnerOnlyFinalDecisionModel(m.id) || isAdmin) &&
      (m.id !== CARBON_MODEL || (tenantId === 1 && isAdmin && carbonReady())),
  );
  if (!models.find(m => m.id === "auto")) {
    const auto = MODEL_REGISTRY.find(m => m.id === "auto");
    if (auto) models.unshift(auto);
  }
  if (tenantId === 1 && isAdmin && cheaperInferenceReady()) {
    try {
      for (const entry of (await getCheaperCatalog()).filter(m => m.endpoint === "/v1/chat/completions")) {
        const id = `cheaperinference/${entry.id}`;
        if (!models.some(m => m.id === id)) models.push({
          id, label: `${entry.id} (CheaperInference, paid)`, provider: "cheaperinference",
          tier: "powerful", costClass: "paid",
          description: `Owner wallet; ${entry.discount}% catalog discount. ${entry.vision ? "Vision supported." : "Text only."}`,
          capabilities: entry.vision ? ["vision"] : [],
        });
      }
    } catch (error) {
      console.warn("[providers] CheaperInference catalog unavailable; existing picker remains usable", error);
    }
  }
  return models;
}

/**
 * Round 35 — Single metered OpenAI client factory.
 *
 * Code review (Round 34/35) found ~6 sites that constructed raw
 * `new OpenAI(...)` clients and so escaped the Round 30/31
 * `replitOpenai` chat-completions monkey-patch entirely:
 *   - server/auto-qa.ts (chat)
 *   - server/embeddings.ts (embeddings)
 *   - server/voice.ts (TTS, STT)
 *   - server/tools.ts generate_audio (TTS, primary + fallback)
 *
 * This factory wraps a fresh client's chat / embeddings / audio APIs
 * with `recordCost` calls so every endpoint shows up in the cost
 * ledger. Each wrapper is best-effort — cost-track failures must
 * never break the underlying call.
 *
 * Pricing for embeddings + audio lives in `agentic/cost-ledger.ts`
 * MODEL_COST_PER_1K (Round 35 entries). For TTS we record the input
 * character count in the `tokensOut` column — the cost-ledger formula
 * `(tokensOut * pricing.out) / 1000` then yields correct $ for the
 * gpt-4o-mini-tts and tts-1/-hd entries.
 */
export function createMeteredOpenAIClient(opts: {
  apiKey: string;
  baseURL?: string;
  providerLabel: string;
  tenantId?: number;
}): OpenAI {
  const client = new OpenAI({
    apiKey: opts.apiKey,
    ...(opts.baseURL ? { baseURL: opts.baseURL } : {}),
  });
  // R94 SECURITY — tenant resolution priority for retrospective usage only:
  //   1) explicit opts.tenantId (caller passed it deliberately)
  //   2) AsyncLocalStorage context (set by auth middleware / job worker)
  //   3) ADMIN_TENANT_ID_FALLBACK (warn-once; truly contextless system call)
  // This means voice.ts/embeddings.ts/etc. callsites that don't pass tenantId
  // still get correct attribution as long as they run inside an authenticated
  // request — no per-callsite plumbing needed.
  const explicitTenantId = opts.tenantId;
  const label = opts.providerLabel;
  const meteredWarned = new Set<string>();

  const resolveTenant = (): number => {
    if (typeof explicitTenantId === "number") return explicitTenantId;
    try {
      const tid = currentTenantId();
      if (typeof tid === "number") return tid;
    } catch (_silentErr) { logSilentCatch("server/providers.ts", _silentErr); }
    if (!meteredWarned.has(label)) {
      meteredWarned.add(label);
      console.warn(`[providers] ${label} called without tenant context — billing ADMIN`);
    }
    return ADMIN_TENANT_ID_FALLBACK;
  };
  const admitTenant = (): number => {
    const endpoint = new URL(client.baseURL);
    if (endpoint.origin !== "https://api.openai.com" ||
        endpoint.pathname.replace(/\/+$/, "") !== "/v1" ||
        endpoint.search || endpoint.hash || endpoint.username || endpoint.password) {
      throw new Error("Metered OpenAI admission requires its verified native endpoint");
    }
    const active = currentTenantId();
    if (!Number.isSafeInteger(active) || active! <= 0 || explicitTenantId != null && explicitTenantId !== active)
      throw new Error("Metered request requires matching trusted tenant context");
    return active!;
  };

  // chat.completions.create — reuse the existing patcher (handles
  // streaming + non-streaming + auto-injects stream_options.include_usage)
  const origChatCreate = client.chat.completions.create.bind(client.chat.completions);
  (client.chat.completions as any).create = buildPatchedCreate(
    origChatCreate,
    (params: any) => params?.model || "unknown",
    admitTenant,
    label,
    undefined, undefined, undefined, "llm.openai",
  );

  // embeddings.create — record prompt_tokens via recordCost
  if (client.embeddings && typeof client.embeddings.create === "function") {
    const origEmbeddings = client.embeddings.create.bind(client.embeddings);
    (client.embeddings as any).create = async function patchedEmbeddings(params: any, options?: any) {
      const { runSharedCompletionBudget } = await import("./lib/shared-completion-budget");
      const admitted: any = await runSharedCompletionBudget({
        tenantId: admitTenant(), model: params.model, provider: "llm.openai.embeddings", operation: "chat",
        params: { ...params, max_completion_tokens: 1 }, options,
        invoke: async (_bounded, requestOptions) => {
          const value: any = await origEmbeddings(params, requestOptions);
          return { value, usage: value?.usage ? { ...value.usage, completion_tokens: 0 } : undefined };
        },
      });
      const result: any = admitted.value;
      try {
        const tokensIn = result?.usage?.prompt_tokens || result?.usage?.total_tokens || 0;
        if (tokensIn) {
          const { recordCost } = await import("./agentic/cost-ledger");
          await recordCost({
            tenantId: resolveTenant(),
            toolName: label,
            model: params?.model,
            tokensIn,
            tokensOut: 0,
            operation: "embeddings.create",
          });
        }
      } catch (e: any) {
        console.warn(`[providers] cost-track failed (${label}.embeddings): ${e?.message}`);
      }
      return result;
    };
  }

  // audio.speech.create (TTS) — bill input character count as tokensOut
  if (client.audio?.speech && typeof client.audio.speech.create === "function") {
    const origSpeech = client.audio.speech.create.bind(client.audio.speech);
    (client.audio.speech as any).create = async function patchedSpeech(params: any, options?: any) {
      assertModelNotRetiring(params?.model || "gpt-4o-mini-tts");
      const result = await origSpeech(params, options);
      try {
        const chars = (params?.input || "").length;
        if (chars) {
          const { recordCost } = await import("./agentic/cost-ledger");
          await recordCost({
            tenantId: resolveTenant(),
            toolName: label,
            model: params?.model,
            tokensIn: 0,
            tokensOut: chars,
            operation: "audio.speech.create",
          });
        }
      } catch (e: any) {
        console.warn(`[providers] cost-track failed (${label}.tts): ${e?.message}`);
      }
      return result;
    };
  }

  // audio.transcriptions.create (STT/Whisper) — log a marker; precise
  // cost is duration-based and not always recoverable from the response.
  if (client.audio?.transcriptions && typeof client.audio.transcriptions.create === "function") {
    const origStt = client.audio.transcriptions.create.bind(client.audio.transcriptions);
    (client.audio.transcriptions as any).create = async function patchedStt(params: any, options?: any) {
      assertModelNotRetiring(params?.model || "whisper-1");
      const result = await origStt(params, options);
      try {
        const { recordCost } = await import("./agentic/cost-ledger");
        await recordCost({
          tenantId: resolveTenant(),
          toolName: label,
          model: params?.model || "gpt-transcribe",
          tokensIn: 0,
          tokensOut: 0,
          operation: "audio.transcriptions.create",
        });
      } catch (e: any) {
        console.warn(`[providers] cost-track failed (${label}.stt): ${e?.message}`);
      }
      return result;
    };
  }

  return client;
}
