import { upgradeGlmModel } from "../../shared/glm-model-upgrade";

export const GLM54_TIMEOUT_MS = 60_000;
const MODELS = new Set(["glm-5.4", "GLM-5.4", "z-ai/glm-5.4"]);

/** Constructed only by the host immediately before any physical SDK invocation. */
export class Glm54PreDispatchDenied extends Error {
  constructor(cause: unknown) {
    super(`GLM 5.4 stopped before dispatch: ${cause instanceof Error ? cause.message : "access denied"}`, { cause });
    this.name = "Glm54PreDispatchDenied";
  }
}

/** Full GLM only: Flash/other families must never inherit these parameters. */
export function isGlm54WireModel(model: string): boolean {
  return MODELS.has(upgradeGlmModel(model));
}

export function prepareGlm54Request(params: any): any {
  const model = upgradeGlmModel(String(params?.model ?? ""));
  if (!MODELS.has(model)) throw new Error("GLM 5.4 requires an exact model");
  const output = params.max_tokens ?? params.max_completion_tokens ?? 4096;
  if (!Number.isSafeInteger(output) || output < 1 || output > 128000 ||
      Object.hasOwn(params, "max_tokens") && params.max_tokens !== output ||
      Object.hasOwn(params, "max_completion_tokens") && params.max_completion_tokens !== output ||
      params.n !== undefined && params.n !== 1 ||
      params.stream !== undefined && typeof params.stream !== "boolean") {
    throw new Error("GLM 5.4 requires one bounded output limit");
  }
  const efforts: Record<string, string> = {
    none: "low", minimal: "low", low: "low", medium: "high",
    high: "high", max: "max", xhigh: "max",
  };
  const requestedEffort = params.reasoning_effort ?? "low";
  if (typeof requestedEffort !== "string" || !Object.hasOwn(efforts, requestedEffort)) {
    throw new Error("GLM 5.4 reasoning effort is invalid");
  }
  const payload = { ...params, model, max_tokens: output,
    thinking: { type: "enabled", clear_thinking: false },
    reasoning_effort: efforts[requestedEffort] };
  delete payload.max_completion_tokens;
  // Some hosts inject OpenRouter-style reasoning. Do not send conflicting controls.
  delete payload.reasoning;
  if (payload.stream) {
    payload.stream_options = { include_usage: true };
    if (payload.tools?.length) payload.tool_stream = true;
  }
  // Conservative text bound; media remains refused by ordinary paid admission.
  if (Buffer.byteLength(JSON.stringify(payload), "utf8") * 4 + 8192 + output > 1_000_000) {
    throw new Error("GLM 5.4 request exceeds the conservative context bound");
  }
  return payload;
}

/** Wrap the already budgeted/ledger-tracked operation, not a raw SDK surface. */
export function createGlm54Completion(
  create: (params: any, options?: any) => Promise<any>,
  checkAccess: () => void | Promise<void>,
) {
  let uncertain = false;
  return async (params: any, options: any = {}) => {
    await checkAccess();
    if (uncertain) throw new Error("GLM 5.4 previous dispatch is uncertain; no automatic replay");
    if (params?.model !== "glm-5.4") throw new Error("Direct GLM 5.4 requires its exact model");
    if (Object.keys(options).some(key => !["signal", "timeout", "maxRetries"].includes(key))) {
      throw new Error("GLM 5.4 refuses transport overrides");
    }
    const payload = prepareGlm54Request(params);
    options.signal?.throwIfAborted();
    const timeout = Number.isSafeInteger(options.timeout) && options.timeout > 0
      ? Math.min(options.timeout, GLM54_TIMEOUT_MS) : GLM54_TIMEOUT_MS;
    const signal = options.signal
      ? AbortSignal.any([AbortSignal.timeout(timeout), options.signal]) : AbortSignal.timeout(timeout);
    await checkAccess();
    signal.throwIfAborted();
    try {
      const result = await create(payload, { signal, timeout, maxRetries: 0 });
      if (!payload.stream) return result;
      // Keep the deadline and no-replay contract through stream consumption.
      return (async function* () {
        try { for await (const chunk of result) { signal.throwIfAborted(); yield chunk; } }
        catch (error) { uncertain = true; throw error; }
      })();
    } catch (error) {
      if (!(error instanceof Glm54PreDispatchDenied)) uncertain = true;
      throw error;
    }
  };
}
