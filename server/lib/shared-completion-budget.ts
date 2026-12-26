import { randomUUID, createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { currentTenantId } from "./tenant-context";
import { assertModelNotRetiring } from "../../shared/model-retirement-policy";
import { Glm54PreDispatchDenied } from "./glm-5-4";
import { MiniMaxM4PreDispatchDenied } from "./minimax-m4";

export class SharedBudgetUnavailable extends Error {
  readonly code = "SHARED_AI_BUDGET_UNAVAILABLE";
  readonly dispatched = false;
  constructor(readonly retryAt: number, readonly reason: "daily_cap" | "admission_unavailable") {
    super(reason === "daily_cap"
      ? "Shared $30 UTC-day metered-AI budget exhausted; retain work for continuation"
      : "Shared AI budget admission unavailable; no paid request dispatched");
  }
}

interface Dependencies {
  /** Strict, verified tariff only. Unknown tariffs MUST throw, never return zero. */
  estimate(model: string, input: number, output: number): Promise<number>;
  reserve(args: { tenantId: number; attemptKey: string; maximumCostCents: number }): Promise<{ id: number; attemptKey: string }>;
  settle(args: { tenantId: number; reservationId: number; attemptKey: string; actualCostCents: number }): Promise<unknown>;
  overrun?(args: { tenantId: number; reservationId: number; attemptKey: string; observedCostCents: number }): Promise<unknown>;
}
interface Request {
  tenantId: number;
  model: string;
  provider: string;
  operation: "chat" | "responses";
  /** Host-only native adapter contract, never read from params/options. */
  nativeVision?: boolean;
  /** Host-only: reserve before a durable operation claim, then allow exactly
   * one identically bound inner adapter dispatch using this reservation. */
  nestedBudgetedInvocation?: boolean;
  params: any;
  options?: any;
  invoke(params: any, options: any): Promise<any>;
}

const admittedOperation = new AsyncLocalStorage<{
  tenantId: number; provider: string; signature: string; used: boolean;
}>();
function operationSignature(params: any): string {
  const normalize = (value: any): any => {
    if (Array.isArray(value)) return value.map(normalize);
    if (!value || typeof value !== "object") return value;
    const result: any = {};
    for (const key of Object.keys(value).sort()) {
      if (key === "cache_control") continue;
      let item = value[key];
      if (key === "content" && Array.isArray(item) && item.length === 1 &&
          item[0]?.type === "text" && Object.keys(item[0]).every(k => ["type", "text", "cache_control"].includes(k))) item = item[0].text;
      result[key] = normalize(item);
    }
    return result;
  };
  const signatureParams = { ...params, _boundOutput: params.max_tokens ?? params.max_completion_tokens ?? params.max_output_tokens };
  delete signatureParams.max_tokens; delete signatureParams.max_completion_tokens; delete signatureParams.max_output_tokens;
  return createHash("sha256").update(JSON.stringify(normalize(signatureParams))).digest("hex");
}

/** Server-owned labels only; never consult a request's claimed price/approval. */
export function completionBudgetLane(provider: string, model: string): "included" | "dedicated" | "shared" {
  if (["llm.profundo", "llm.standard-compute", "llm.openference", "llm.opencode-go", "llm.gemini-hydrogen", "llm.claude-runner",
    "llm.replit"].some(label => provider === label || provider.startsWith(`${label}.`))) return "included";
  // These exact adapters already reserve aggregate_ai_spend_reservations around
  // their physical request. Preserve their stricter pricing, owner and pin gates.
  if (["llm.meta-direct", "llm.mammouth", "llm.cheaperinference"].includes(provider) ||
    provider === "llm.anthropic" && model === "claude-fable-5-2") return "dedicated";
  return "shared";
}

function outputBound(params: any, operation: Request["operation"]): number {
  const values = [params.max_completion_tokens, params.max_tokens, params.max_output_tokens].filter(v => v !== undefined);
  if (values.length !== 1 || !Number.isSafeInteger(values[0]) || values[0] <= 0 || values[0] > 262144 ||
      params.n !== undefined && params.n !== 1 || params.best_of !== undefined && params.best_of !== 1 ||
      params.service_tier && !["auto", "default", "flex"].includes(params.service_tier)) {
    throw new Error("Paid completion needs one bounded output limit, one candidate and standard billing");
  }
  if (operation === "responses" && params.max_output_tokens === undefined) {
    throw new Error("Paid Responses requests require max_output_tokens");
  }
  return values[0];
}

function inputBound(params: any, nativeVision = false, openaiVision = false): number {
  // Remote media, provider-side search and file references have unknown expansion/
  // per-tool fees. Use an existing dedicated bounded adapter, never guess a price.
  if (params.previous_response_id !== undefined || params.conversation !== undefined || params.prompt !== undefined ||
    params.audio || params.mcp_servers || params.modalities?.some((v: any) => v !== "text") ||
    params.tools?.some((tool: any) => tool.type !== undefined && tool.type !== "function")) {
    throw new Error("Paid media or hosted tools require a dedicated verified cost bound");
  }
  const inspect = (value: any): void => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(inspect); return; }
    if (value.image_url && !openaiVision || value.file_id || value.file_data || value.input_audio ||
      value.type && [...(nativeVision ? [] : ["image"]), ...(openaiVision ? [] : ["image_url", "input_image"]),
        "document", "audio", "video", "input_file", "file", "item_reference", "input_audio",
        "web_search", "web_search_preview", "computer_use_preview", "code_interpreter"].includes(value.type)) {
      throw new Error("Paid media or hosted tools require a dedicated verified cost bound");
    }
    Object.values(value).forEach(inspect);
  };
  inspect(params);
  const bytes = Buffer.byteLength(JSON.stringify(params), "utf8");
  if (bytes > (nativeVision || openaiVision ? 8_000_000 : 4_000_000)) throw new Error("Paid completion input exceeds bounded admission size");
  // Include Sonnet 4.5's extended-context tier, not only its standard window.
  // Reserve the FULL context for native vision rather than guessing image tokens.
  // GPT-5.4 official model page: 1,050,000 tokens, verified 2026-11-30.
  // Full-context reservation covers image expansion; never guess from URL bytes.
  return nativeVision ? 1_000_000 : openaiVision ? 1_050_000 : bytes * 4 + 8192;
}

async function defaults(): Promise<Dependencies> {
  const [budget, ledger] = await Promise.all([
    import("../agentic/aggregate-ai-spend-budget"), import("../agentic/cost-ledger"),
  ]);
  return {
    reserve: budget.reserveAggregateAiSpend, settle: budget.settleAggregateAiSpend,
    overrun: budget.retainAggregateAiObservedOverrun,
    estimate: async (model, input, output) => ledger.verifiedMaximumCompletionCost(model, input, output),
  };
}

/** Shared reserve-before-dispatch for ordinary metered Chat and Responses.
 * Unknown/partial outcomes retain their hold. A missing receipt never means $0.
 * Dedicated adapters and included routes keep their existing authorization.
 */
export async function runSharedCompletionBudget(request: Request, injected?: Dependencies): Promise<any> {
  const { provider, model, tenantId, operation, invoke } = request;
  // Included lanes bypass dollar reservations, never model lifecycle policy.
  assertModelNotRetiring(model);
  if (process.env.OWNER_UNLIMITED_MODE === "1" && tenantId === 1) {
    return invoke(request.params, request.options);
  }
  if (completionBudgetLane(provider, model) !== "shared") {
    return invoke(request.params, request.options);
  }
  if (!Number.isSafeInteger(tenantId) || tenantId <= 0) throw new Error("Paid admission requires a trusted tenant");
  if (currentTenantId() !== tenantId) throw new Error("Paid admission requires matching trusted tenant context");
  if (request.options && Object.keys(request.options).some(key =>
    !["signal", "timeout", "maxRetries", "headers"].includes(key))) {
    throw new Error("Paid admission refuses transport body, route or billing overrides");
  }
  if (request.options?.headers) {
    const harmless = new Set(["accept", "content-type", "x-client-request-id", "anthropic-version", "anthropic-beta"]);
    for (const key of new Headers(request.options.headers).keys()) {
      if (!harmless.has(key.toLowerCase())) throw new Error("Paid admission refuses billing or authorization header overrides");
    }
  }
  const params = { ...request.params };
  if (params.model && params.model !== model) throw new Error("Paid request model differs from its bound route");
  params.model = model;
  if (params.max_tokens === undefined && params.max_completion_tokens === undefined && params.max_output_tokens === undefined) {
    params[operation === "chat" ? "max_completion_tokens" : "max_output_tokens"] = 4096;
  }
  const output = outputBound(params, operation);
  const nativeVision = request.nativeVision === true && provider === "llm.anthropic.native" &&
    model.replace(/-\d{8}$/, "") === "claude-sonnet-5";
  if (request.nativeVision && !nativeVision) throw new Error("Native vision has no verified model context bound");
  const hasVision = (value: any): boolean => !!value && typeof value === "object" &&
    (["image_url", "input_image"].includes(value.type) || Object.values(value).some(hasVision));
  const openaiVision = ["gpt-5.4", "openai/gpt-5.4", "gpt-6-luna", "openai/gpt-6-luna"].includes(model.replace(/-\d{8}$/, "")) &&
    ["llm.openai", "llm.openrouter"].includes(provider.split(":")[0]) && hasVision(params);
  const input = inputBound(params, nativeVision, openaiVision);
  const signature = operationSignature(params);
  const admitted = admittedOperation.getStore();
  if (admitted) {
    if (request.nestedBudgetedInvocation || admitted.used || admitted.tenantId !== tenantId ||
        admitted.provider !== provider.split(":")[0] || admitted.signature !== signature) {
      throw new Error("Reserved operation differs from its single authorized physical request");
    }
    admitted.used = true;
    return invoke(params, { ...request.options, maxRetries: 0 });
  }
  const deps = injected ?? await defaults();
  const maximumUsd = await deps.estimate(model, input, output);
  if (!Number.isFinite(maximumUsd) || maximumUsd <= 0) throw new Error("No verified positive paid request price");
  const maximumCostCents = Math.ceil(maximumUsd * 100);
  // The existing reservation table admits at most $20 per physical request.
  // Do not turn an impossible request bound into an endless capacity retry.
  if (maximumCostCents > 2000) throw new Error("Paid request bound exceeds the existing $20 per-request limit");
  let held: { id: number; attemptKey: string };
  try {
    held = await deps.reserve({ tenantId, attemptKey: `shared-${operation}:${randomUUID()}`, maximumCostCents });
  } catch (error) {
    if (error instanceof SharedBudgetUnavailable) throw error;
    const daily = /\$30 UTC-day/.test(String((error as Error)?.message));
    const now = Date.now();
    throw new SharedBudgetUnavailable(daily
      ? Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate() + 1)
      : now + 5 * 60_000, daily ? "daily_cap" : "admission_unavailable");
  }
  const identity = { tenantId, reservationId: held.id, attemptKey: held.attemptKey };
  const settle = async (usage: any) => {
    const inTokens = usage?.prompt_tokens ?? (usage?.input_tokens === undefined ? undefined :
      usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0));
    const outTokens = usage?.completion_tokens ?? usage?.output_tokens;
    if (!Number.isSafeInteger(inTokens) || inTokens < 0 || !Number.isSafeInteger(outTokens) || outTokens < 0) return;
    try {
      // Use the conservative verified tariff, not an untrusted response.cost.
      const actualCostCents = Math.ceil(await deps.estimate(model, inTokens, outTokens) * 100);
      if (!Number.isSafeInteger(actualCostCents) || actualCostCents < 0) return;
      if (actualCostCents > maximumCostCents) {
        await deps.overrun?.({ ...identity, observedCostCents: actualCostCents });
        console.error("[shared-ai-budget] Observed usage exceeded reservation; retained overrun");
      } else await deps.settle({ ...identity, actualCostCents });
    } catch { console.warn("[shared-ai-budget] Usage settlement unavailable; reservation retained"); }
  };
  let result: any;
  try {
    if (request.options?.signal?.aborted) throw request.options.signal.reason ?? new Error("Request aborted before dispatch");
    const dispatch = () => invoke(params, { ...request.options, maxRetries: 0 });
    result = request.nestedBudgetedInvocation
      ? await admittedOperation.run({ tenantId, provider: provider.split(":")[0], signature, used: false }, dispatch)
      : await dispatch();
  } catch (error) {
    const { isSafeModelRejection } = await import("./project-model-recovery");
    // A confirmed provider rejection with no output/usage is not an ambiguous
    // generation. Release only that proven-unused physical request reservation.
    if (error instanceof Glm54PreDispatchDenied || error instanceof MiniMaxM4PreDispatchDenied ||
        !(error instanceof SharedBudgetUnavailable) && isSafeModelRejection(error)) {
      try { await deps.settle({ ...identity, actualCostCents: 0 }); }
      catch { console.warn("[shared-ai-budget] Rejected request settlement unavailable; reservation retained"); }
    }
    throw error;
  }
  if (!result?.[Symbol.asyncIterator]) { await settle(result?.usage); return result; }
  let consumed = false;
  return new Proxy(result, {
    get(target, key) {
      if (key === Symbol.asyncIterator) return async function* () {
        if (consumed) throw new Error("Budgeted stream cannot be consumed twice");
        consumed = true;
        let usage: any;
        let nativeUsage: any = {};
        let native = false, nativeComplete = false;
        for await (const chunk of target) {
          if (chunk.usage) usage = chunk.usage;
          if (chunk.type === "message_start") { native = true; nativeUsage = { ...chunk.message?.usage }; }
          if (native && chunk.type === "message_delta") nativeUsage = { ...nativeUsage, ...chunk.usage };
          if (native && chunk.type === "message_stop") nativeComplete = true;
          if (["response.completed", "response.incomplete", "response.failed"].includes(chunk.type)) usage = chunk.response?.usage;
          yield chunk;
        }
        if (!native || nativeComplete) await settle(native ? nativeUsage : usage);
        // Not finally: interrupted/truncated native streams retain the hold.
      };
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
