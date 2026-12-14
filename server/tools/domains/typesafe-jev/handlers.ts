import type { RegisteredTool, ToolContext, ToolResult } from "../../types";
import { typesafeJevDefinition } from "./definitions";
async function handler(params: Record<string, any>, ctx: ToolContext): Promise<ToolResult> {
  try {
    // Prefer Cloudflare Clef 2 (Zero Data Retention, System One noul/choice/score)
    // when configured; fall back to TypeSafe Jev only if Clef 2 is disabled/unconfigured.
    const { askFastDecision } = await import("../../../lib/cloudflare-clef");
    return {
      ok: true,
      advisory: true,
      ...await askFastDecision(
        { state: params.state, questions: params.questions },
        {
          fetchImpl: fetch,
          signal: ctx.abortSignal,
          tenantId: ctx.tenantId,
          allowNonZdrFallback: true,
        },
      ),
    };
  }
  catch (error) { return { error: error instanceof Error ? error.message : "Decision model request failed" }; }
}
export const typesafeJevTools: RegisteredTool[] = [{ definition: typesafeJevDefinition, handler }];