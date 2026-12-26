// An explicit "Copilot: ..." owner message goes straight to copilot_chat.
// Leaving it to the chat model failed live: Felix's mandatory orchestration
// rule handed the message to sub-agents, which cannot call Copilot.
import { approvedCopilotPrompt } from "../copilot-chat-policy";

export interface CopilotWebChatContext {
  ownerAuthorized: boolean;
  tenantId: number;
  conversationTenantId: number | null | undefined;
  ownerTenantId: number;
  conversationId: number;
  persona?: { id: number; name?: string; role?: string | null } | null;
}

type Execute = (name: string, args: Record<string, unknown>, ctx: any) => Promise<any>;

/** Returns the reply to show, or null when the message is not a Copilot request. */
export async function answerCopilotFromOwnerWebChat(
  content: string, ctx: CopilotWebChatContext, execute?: Execute,
): Promise<string | null> {
  const personaId = ctx.persona?.id;
  if (!ctx.ownerAuthorized || ctx.tenantId !== ctx.ownerTenantId ||
      ctx.conversationTenantId !== ctx.tenantId ||
      (personaId !== 2 && personaId !== 3) || !approvedCopilotPrompt(content)) return null;

  let result: any;
  try {
    const run = execute ?? (await import("../guarded-tool-executor")).executeGuardedTool;
    // No model-authored arguments: the handler re-reads the saved owner message.
    result = await run("copilot_chat", {}, {
      tenantId: ctx.tenantId, conversationId: ctx.conversationId, personaId,
      personaName: ctx.persona?.name, personaRole: ctx.persona?.role ?? undefined,
      invokedVia: "main_chat", allowedToolNames: ["copilot_chat"],
    });
  } catch (error) {
    result = { error: (error as Error).message };
  }
  if (result?.success === true && typeof result.text === "string") {
    const cut = result.truncated ? "\n\n_Copilot's answer was cut off at the length limit._" : "";
    return `**Copilot (${result.model}):**\n\n${result.text}${cut}`;
  }
  return `Copilot did not answer: ${String(result?.error || "no result").slice(0, 300)}. Nothing else was asked to answer in its place.`;
}
