import { currentTenantId } from "./tenant-context";
import { runSharedCompletionBudget } from "./shared-completion-budget";
import { normalizeRetiredTextModel } from "../../shared/model-retirement-policy";

/** Normalize and validate the native transport body before it can affect
 * admission/pricing or reach Anthropic's SDK.
 */
export function prepareNativeAnthropicParams(params: any): any {
  if (!params || typeof params.model !== "string" || !params.model.trim()) {
    throw new Error("Native Anthropic request needs a Claude model id");
  }
  const model = normalizeRetiredTextModel(params.model);
  if (!/^claude-/i.test(model)) {
    throw new Error(`Native Anthropic transport only accepts Claude model ids (received ${params.model})`);
  }
  const normalized = { ...params, model };
  if (/^claude-(?:sonnet-5(?:-|$)|opus-4-(?:[7-9]|\d{2,})(?:-|$))/i.test(model)) {
    delete normalized.temperature;
    delete normalized.top_k;
    delete normalized.top_p;
  }
  return normalized;
}

/** Native SDK callers keep their native response and existing selection/grants,
 * but cannot bypass system admission simply by avoiding the OpenAI facade.
 * Missing scope is a prerequisite failure, never an implicit owner grant.
 */
export async function createBudgetedAnthropic(client: any, params: any, options?: any): Promise<any> {
  const tenantId = currentTenantId();
  if (!Number.isSafeInteger(tenantId) || tenantId! <= 0) {
    throw new Error("Native paid model request needs trusted tenant context before dispatch");
  }
  const nativeParams = prepareNativeAnthropicParams(params);
  return runSharedCompletionBudget({
    tenantId: tenantId!, model: nativeParams.model, provider: "llm.anthropic.native", operation: "chat",
    nativeVision: nativeParams.messages?.some((message: any) => Array.isArray(message.content) &&
      message.content.some((part: any) => part.type === "image")) === true,
    params: nativeParams, options, invoke: (bounded, opts) => client.messages.create(bounded, opts),
  });
}
