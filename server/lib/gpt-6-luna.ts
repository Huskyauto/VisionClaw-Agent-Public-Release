import type OpenAI from "openai";

export const GPT_6_LUNA_MODEL_ID = "gpt-6-luna" as const;
export const GPT_6_LUNA_CONTEXT_WINDOW = 1_050_000;
export const GPT_6_LUNA_MAX_OUTPUT_TOKENS = 128_000;

export const GPT_6_LUNA_REASONING_EFFORTS = [
  "none",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export type Gpt6LunaReasoningEffort = (typeof GPT_6_LUNA_REASONING_EFFORTS)[number];

const SUPPORTED_EFFORTS = new Set<string>(GPT_6_LUNA_REASONING_EFFORTS);

export function isGpt6LunaModel(id: string): id is typeof GPT_6_LUNA_MODEL_ID {
  return id === GPT_6_LUNA_MODEL_ID;
}

export function isGpt6LunaDisabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.OPENAI_GPT_6_LUNA_DISABLED === "1";
}

export function gpt6LunaReady(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return !isGpt6LunaDisabled(env) && !!env.OPENAI_API_KEY?.trim();
}

export function isSupportedGpt6LunaReasoningEffort(
  effort: unknown,
): effort is Gpt6LunaReasoningEffort {
  return typeof effort === "string" && SUPPORTED_EFFORTS.has(effort);
}

/**
 * Validate and normalize a direct OpenAI Standard-tier request for `gpt-6-luna`.
 * Does not mutate the caller's params object.
 */
export function prepareGpt6LunaRequest<T extends Record<string, any>>(params: T): T {
  const next: Record<string, any> = { ...(params || {}) };
  if (next.service_tier !== undefined && next.service_tier !== "default") {
    throw new Error("GPT-6 Luna requires Standard service_tier (default)");
  }
  next.service_tier = "default";

  if (
    next.reasoning_effort !== undefined &&
    !isSupportedGpt6LunaReasoningEffort(next.reasoning_effort)
  ) {
    throw new Error(
      `GPT-6 Luna requires a supported reasoning_effort (${GPT_6_LUNA_REASONING_EFFORTS.join(", ")})`,
    );
  }

  const maxOut =
    next.max_completion_tokens !== undefined ? next.max_completion_tokens : next.max_tokens;
  if (maxOut !== undefined) {
    if (!Number.isSafeInteger(maxOut) || maxOut < 1 || maxOut > GPT_6_LUNA_MAX_OUTPUT_TOKENS) {
      throw new Error(
        `GPT-6 Luna requires max_completion_tokens between 1 and ${GPT_6_LUNA_MAX_OUTPUT_TOKENS}`,
      );
    }
    next.max_completion_tokens = maxOut;
    delete next.max_tokens;
  }

  return next as T;
}

/**
 * Request-local facade that enforces the fail-closed `OPENAI_GPT_6_LUNA_DISABLED`
 * kill switch, Standard tier, and reasoning-effort validation on every dispatch
 * without mutating any cached SDK client.
 */
export function wrapGpt6LunaClient(
  client: OpenAI,
  checkDisabled: () => boolean = () => isGpt6LunaDisabled(),
): OpenAI {
  const origCreate = client.chat.completions.create.bind(client.chat.completions);
  const patchedCreate = async function gpt6LunaCreate(params: any, options?: any) {
    if (checkDisabled()) {
      throw new Error("GPT-6 Luna is disabled (OPENAI_GPT_6_LUNA_DISABLED=1)");
    }
    const prepared = prepareGpt6LunaRequest(params);
    return origCreate(prepared, options);
  };

  return new Proxy(client, {
    get(target, prop) {
      if (prop !== "chat") {
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      }
      const chat = (target as any).chat;
      return new Proxy(chat, {
        get(chatTarget, chatProp) {
          if (chatProp !== "completions") {
            const value = chatTarget[chatProp];
            return typeof value === "function" ? value.bind(chatTarget) : value;
          }
          const completions = chatTarget.completions;
          return new Proxy(completions, {
            get(compTarget, compProp) {
              if (compProp === "create") return patchedCreate;
              const value = compTarget[compProp];
              return typeof value === "function" ? value.bind(compTarget) : value;
            },
          });
        },
      });
    },
  }) as OpenAI;
}
