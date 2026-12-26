import {
  DEFAULT_CHAT_MODEL_ID,
  HIGH_END_WORK_MODEL_ID,
  LEGACY_CHAT_MODEL_ID,
  isChatLunaDefaultEnabled,
} from "./chat-model-default";
import type { ProviderLane } from "./providers";
import { META_MODEL_ID, META_WONDER_MODEL_ID, metaModel, metaPrimaryAllowed } from "./lib/meta";
import { cheaperAutomaticAllowed } from "./lib/cheaper-inference-automatic";
import { CHEAPER_INFERENCE_MODEL_ID, CHEAPER_INFERENCE_UPSTREAM_MODEL } from "./lib/cheaper-inference";
import { GPT_6_LUNA_MODEL_ID, type Gpt6LunaReasoningEffort } from "./lib/gpt-6-luna";

export const FELIX_DEFAULT_LUNA_MODEL_ID = GPT_6_LUNA_MODEL_ID;
export const FELIX_DEFAULT_REASONING_EFFORT: Gpt6LunaReasoningEffort = "high";

/**
 * Single owner-controlled rollback switch. When unset (default), Felix uses
 * `gpt-6-luna` via OpenAI direct at `reasoning_effort: "high"`. Setting exact
 * `FELIX_LUNA_DEFAULT_DISABLED=1` restores the prior Profundo/Replit default
 * (`gpt-5.6-luna` / `gpt-5.6-sol` with `gpt-5.4` fallback) with no code change.
 */
export function isFelixLunaDefaultEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.FELIX_LUNA_DEFAULT_DISABLED !== "1";
}

type FelixModelContext = {
  tenantId: number;
  ownerTenantId: number;
  personaId: number | null;
  /** Explicit override for tests; the production kill switch is default-on. */
  enabled?: boolean;
  content?: string;
};

export function getFelixDefaultReasoningEffort(
  modelId: string,
  context: Pick<FelixModelContext, "tenantId" | "ownerTenantId" | "personaId">,
  env: Record<string, string | undefined> = process.env,
): Gpt6LunaReasoningEffort | undefined {
  if (
    isFelixLunaDefaultEnabled(env) &&
    modelId === FELIX_DEFAULT_LUNA_MODEL_ID &&
    context.personaId === 2 &&
    Number.isSafeInteger(context.ownerTenantId) &&
    context.ownerTenantId > 0 &&
    context.tenantId === context.ownerTenantId
  ) {
    return FELIX_DEFAULT_REASONING_EFFORT;
  }
  return undefined;
}

/**
 * Owner work upgrades legacy preferences per turn. For Felix (persona 2),
 * defaults to `gpt-6-luna` via OpenAI direct at `reasoning_effort: "high"`,
 * reversible via `FELIX_LUNA_DEFAULT_DISABLED=1` to restore the previous
 * Profundo/Replit default (`gpt-5.6-luna` / `gpt-5.6-sol`). Explicit stronger
 * choices (including GPT-6.3 Astra) and non-owner tenants are never overridden.
 */
export function selectOwnerWorkModel(
  model: string,
  context: FelixModelContext,
  env: Record<string, string | undefined> = process.env,
): string {
  const enabled = context.enabled ?? (
    env.OWNER_WORK_MODEL_ROUTING_ENABLED !== "0" &&
    (context.personaId !== 2 || env.FELIX_HIGH_END_MODEL_ENABLED !== "0")
  );
  if (!enabled || !Number.isSafeInteger(context.ownerTenantId) || context.ownerTenantId <= 0 ||
      context.tenantId !== context.ownerTenantId) {
    return model;
  }
  // Only routine/legacy defaults are lifted. Explicit stronger selections and
  // auto-routing retain their existing semantics. Never mutate saved choices.
  if (![DEFAULT_CHAT_MODEL_ID, LEGACY_CHAT_MODEL_ID, "deepseek/deepseek-v4.1-flash", "gpt-5.4", "gpt-6-luna"].includes(model)) return model;
  if (context.personaId === 2) {
    if (isFelixLunaDefaultEnabled(env)) {
      return FELIX_DEFAULT_LUNA_MODEL_ID;
    }
    const task = (context.content ?? "").slice(0, 24_000);
    const demanding = /\b(?:comprehensive\s+(?:security\s+)?audit|tenant\s+isolation|multi[- ](?:step|module)|architecture\s+(?:review|refactor)|jury(?:\s+triage)?|complex\s+(?:project|investigation))\b/i.test(task);
    return demanding ? HIGH_END_WORK_MODEL_ID : LEGACY_CHAT_MODEL_ID;
  }
  // Luna answers all owner chat, demanding work included (Bob 2026-12-23).
  // The high-end upgrade applies only when the Luna default is switched off.
  if (isChatLunaDefaultEnabled(env)) return GPT_6_LUNA_MODEL_ID;
  const task = (context.content ?? "").slice(0, 24_000);
  const demanding = /\b(?:comprehensive\s+(?:security\s+)?audit|tenant\s+isolation|multi[- ](?:step|module)|architecture\s+(?:review|refactor)|jury(?:\s+triage)?|complex\s+(?:project|investigation))\b/i.test(task);
  return demanding ? HIGH_END_WORK_MODEL_ID : LEGACY_CHAT_MODEL_ID;
}

export function selectFelixModel(
  model: string,
  context: FelixModelContext,
  env: Record<string, string | undefined> = process.env,
): string {
  return context.personaId === 2 ? selectOwnerWorkModel(model, context, env) : model;
}

export type FelixExpertLane = Readonly<{
  modelId: string;
  actualModelId: string;
  providerLane: ProviderLane;
  reasoningEffort?: Gpt6LunaReasoningEffort;
}>;

/** Owner-only exact recovery routes; paid wallet admission remains separately guarded. */
export function getFelixExpertLanes(
  context: FelixModelContext & { source?: string; model?: string },
  env: Record<string, string | undefined> = process.env,
): readonly FelixExpertLane[] | null {
  if ((context.enabled ?? (
        env.FELIX_HIGH_END_MODEL_ENABLED !== "0" &&
        env.OWNER_WORK_MODEL_ROUTING_ENABLED !== "0")) === false ||
      !Number.isSafeInteger(context.ownerTenantId) || context.ownerTenantId <= 0 ||
      context.tenantId !== context.ownerTenantId ||
      context.personaId !== 2 ||
      (context.source !== "api-v1" && context.source !== "a2a")) {
    return null;
  }
  const requested = context.model === "auto" ? LEGACY_CHAT_MODEL_ID : context.model || LEGACY_CHAT_MODEL_ID;
  const selected = selectFelixModel(requested, context, env);
  if (selected === FELIX_DEFAULT_LUNA_MODEL_ID) {
    const task = (context.content ?? "").slice(0, 24_000);
    const demanding = /\b(?:comprehensive\s+(?:security\s+)?audit|tenant\s+isolation|multi[- ](?:step|module)|architecture\s+(?:review|refactor)|jury(?:\s+triage)?|complex\s+(?:project|investigation))\b/i.test(task);
    const legacyModel = demanding ? HIGH_END_WORK_MODEL_ID : LEGACY_CHAT_MODEL_ID;
    const lanes: FelixExpertLane[] = [
      {
        modelId: FELIX_DEFAULT_LUNA_MODEL_ID,
        actualModelId: FELIX_DEFAULT_LUNA_MODEL_ID,
        providerLane: "openai-api",
        reasoningEffort: FELIX_DEFAULT_REASONING_EFFORT,
      },
      { modelId: legacyModel, actualModelId: legacyModel, providerLane: "profundo" },
      { modelId: "gpt-5.4", actualModelId: "gpt-5.4", providerLane: "replit" },
    ];
    if (cheaperAutomaticAllowed(context.tenantId, env)) {
      lanes.push({
        modelId: CHEAPER_INFERENCE_MODEL_ID,
        actualModelId: CHEAPER_INFERENCE_UPSTREAM_MODEL,
        providerLane: "cheaperinference",
      });
    }
    if (metaPrimaryAllowed(context.tenantId, context.tenantId, {}, env)) {
      const model = metaModel(demanding ? META_WONDER_MODEL_ID : META_MODEL_ID)!;
      lanes.unshift({ modelId: model.id, actualModelId: model.upstream, providerLane: "meta-direct" });
    }
    return lanes;
  }
  if (selected !== LEGACY_CHAT_MODEL_ID && selected !== HIGH_END_WORK_MODEL_ID) return null;
  const lanes: FelixExpertLane[] = [
    { modelId: selected, actualModelId: selected, providerLane: "profundo" },
    // Retain the previously authorized fallback, not a new API-key spend lane.
    { modelId: "gpt-5.4", actualModelId: "gpt-5.4", providerLane: "replit" },
  ];
  if (cheaperAutomaticAllowed(context.tenantId, env)) {
    lanes.push({ modelId: CHEAPER_INFERENCE_MODEL_ID,
      actualModelId: CHEAPER_INFERENCE_UPSTREAM_MODEL, providerLane: "cheaperinference" });
  }
  // The A2A expert roster previously bypassed the normal owner Meta-primary
  // selector. Reuse its exact opt-in/owner policy, never a generic paid fallback.
  if (metaPrimaryAllowed(context.tenantId, context.tenantId, {}, env)) {
    const model = metaModel(selected === HIGH_END_WORK_MODEL_ID ? META_WONDER_MODEL_ID : META_MODEL_ID)!;
    lanes.unshift({ modelId: model.id, actualModelId: model.upstream, providerLane: "meta-direct" });
  }
  return lanes;
}