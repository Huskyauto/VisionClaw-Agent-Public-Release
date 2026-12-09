/** Exact OpenRouter M4 adapter, verified against its public catalog 2026-12-04.
 * Text/function-tools only: vendor multimodality is not budgeted here. */
export const MINIMAX_M4 = "minimax/minimax-m4";
export const MINIMAX_M4_TIMEOUT_MS = 60_000;

export class MiniMaxM4PreDispatchDenied extends Error {
  constructor() {
    super("MiniMax M4 stopped before physical dispatch");
    this.name = "MiniMaxM4PreDispatchDenied";
  }
}

export function assertMiniMaxM4Access(a: {
  tenantId: number | undefined; trustedTenantId: number | null; ownerTenantId: number;
  explicitOwnerSelection?: boolean; platformAdminVerified?: boolean; meteredOverride?: boolean;
  healthy: boolean; paidStopped: boolean; providerLane?: string; costExemptLane?: boolean;
  forbidMeteredFallback?: boolean; allowMeteredFallback?: boolean;
}) {
  if (a.tenantId !== a.ownerTenantId || a.trustedTenantId !== a.ownerTenantId ||
      a.explicitOwnerSelection !== true || a.platformAdminVerified !== true ||
      a.meteredOverride !== true || !a.healthy || a.paidStopped ||
      a.providerLane !== undefined && a.providerLane !== "openrouter" ||
      a.costExemptLane || a.forbidMeteredFallback || a.allowMeteredFallback === false) {
    throw new Error("MiniMax M4 requires explicit trusted owner selection and paid access; no substitution");
  }
}

export function prepareMiniMaxM4Request(params: any): any {
  const allowed = new Set(["model", "messages", "tools", "tool_choice", "response_format",
    "temperature", "top_p", "max_tokens", "max_completion_tokens", "reasoning",
    "reasoning_effort", "stream", "stream_options", "n"]);
  if (!params || params.model !== MINIMAX_M4 || Object.keys(params).some(k => !allowed.has(k))) {
    throw new Error("MiniMax M4 requires exact model and supported text request fields");
  }
  const output = params.max_tokens ?? params.max_completion_tokens ?? 4096;
  if (!Number.isSafeInteger(output) || output < 1 || output > 32768 ||
      Object.hasOwn(params, "max_tokens") && params.max_tokens !== output ||
      Object.hasOwn(params, "max_completion_tokens") && params.max_completion_tokens !== output ||
      params.n !== undefined && params.n !== 1 ||
      params.stream !== undefined && typeof params.stream !== "boolean") {
    throw new Error("MiniMax M4 requires one bounded output");
  }
  const efforts: Record<string, string> = { none:"low", minimal:"low", low:"low",
    medium:"medium", high:"high", xhigh:"xhigh", max:"max" };
  if (params.reasoning !== undefined && (!params.reasoning || Array.isArray(params.reasoning) ||
      typeof params.reasoning !== "object" || Object.keys(params.reasoning).some(k => k !== "effort"))) {
    throw new Error("MiniMax M4 mandatory reasoning cannot be disabled or overridden");
  }
  const effort = params.reasoning_effort ?? params.reasoning?.effort ?? "low";
  if (typeof effort !== "string" || !Object.hasOwn(efforts, effort) ||
      params.reasoning_effort !== undefined && params.reasoning?.effort !== undefined &&
      params.reasoning.effort !== params.reasoning_effort) {
    throw new Error("MiniMax M4 reasoning effort is invalid or conflicting");
  }
  if (!Array.isArray(params.messages) || !params.messages.length ||
      params.messages.some((m: any) => !m || typeof m !== "object" ||
        m.content !== null && typeof m.content !== "string" &&
        !(Array.isArray(m.content) && m.content.every((c: any) =>
          c?.type === "text" && typeof c.text === "string"))) ||
      params.tools !== undefined && (!Array.isArray(params.tools) ||
        params.tools.some((t: any) => t?.type !== "function"))) {
    throw new Error("MiniMax M4 currently supports text and function tools only");
  }
  const payload = { ...params, max_tokens: output, reasoning: { effort: efforts[effort] } };
  delete payload.max_completion_tokens;
  delete payload.reasoning_effort;
  if (payload.stream) payload.stream_options = { include_usage: true };
  if (Buffer.byteLength(JSON.stringify(payload), "utf8") * 4 + 8192 + output > 1_000_000) {
    throw new Error("MiniMax M4 conservative context bound exceeded");
  }
  return payload;
}

function validUsage(usage: any): boolean {
  return Number.isSafeInteger(usage?.prompt_tokens) && usage.prompt_tokens >= 0 &&
    Number.isSafeInteger(usage?.completion_tokens) && usage.completion_tokens >= 0;
}

/** Place INSIDE shared reservation/ledger tracking so invalid evidence cannot
 * release a hold. Recheck authority after admission, immediately before SDK. */
export function guardMiniMaxM4Physical(create: (p: any, o?: any) => Promise<any>,
  checkAccess: () => void | Promise<void>) {
  let uncertain = false;
  let active = false;
  return async (params: any, options: any) => {
    try { await checkAccess(); options?.signal?.throwIfAborted(); }
    catch { throw new MiniMaxM4PreDispatchDenied(); }
    if (uncertain || active) throw new MiniMaxM4PreDispatchDenied();
    active = true;
    try {
      const result = await create(params, options);
      options?.signal?.throwIfAborted();
      if (!params.stream) {
        if (result?.model !== MINIMAX_M4 || !validUsage(result?.usage) ||
            !Array.isArray(result?.choices) || !result.choices.length) {
          throw new Error("MiniMax M4 missing exact served identity, usage or output; reservation retained");
        }
        active = false;
        return result;
      }
      return (async function* () {
        let output = false, usage = false;
        let terminalUsage: any;
        try {
          for await (const chunk of result) {
            options.signal.throwIfAborted();
            if (chunk?.model !== MINIMAX_M4) throw new Error("MiniMax M4 stream identity mismatch");
            output ||= !!chunk.choices?.length;
            if (chunk.usage) {
              if (!validUsage(chunk.usage)) throw new Error("MiniMax M4 invalid stream usage");
              usage = true;
              terminalUsage = { ...chunk, choices: [] };
              // Only expose terminal usage once the complete stream validated.
              if (chunk.choices?.length) yield { ...chunk, usage: undefined };
              continue;
            }
            yield chunk;
          }
          if (!output || !usage) throw new Error("MiniMax M4 stream missing output or usage; reservation retained");
          // Keep provider usage exactly, not reconstructed counts.
          yield terminalUsage!;
          active = false;
        } catch (error) { uncertain = true; throw error; }
        finally { if (active) uncertain = true; active = false; }
      })();
    } catch (error) { active = false; uncertain = true; throw error; }
  };
}

/** Outer request preparation runs before admission and cannot expose raw SDK
 * transport overrides. This wrapper does not itself grant any authority. */
export function createMiniMaxM4Completion(create: (p: any, o?: any) => Promise<any>,
  checkAccess: () => void | Promise<void>) {
  return async (params: any, options: any = {}) => {
    await checkAccess();
    if (Object.keys(options).some(k => !["signal", "timeout", "maxRetries"].includes(k))) {
      throw new Error("MiniMax M4 refuses transport overrides");
    }
    const payload = prepareMiniMaxM4Request(params);
    const timeout = Number.isSafeInteger(options.timeout) && options.timeout > 0
      ? Math.min(options.timeout, MINIMAX_M4_TIMEOUT_MS) : MINIMAX_M4_TIMEOUT_MS;
    const deadline = AbortSignal.timeout(timeout);
    const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
    signal.throwIfAborted();
    return create(payload, { signal, timeout, maxRetries: 0 });
  };
}
