import { requirePilotInvocation } from "../lib/business-pilot-invocation";
import { inspectPackage } from "./inspection";
import type { ToolContext, ToolResult } from "../tools/types";
import type { Repository } from "./store";

export async function inspectForFelix(raw: Record<string, unknown>, ctx: ToolContext, repo?: Repository): Promise<ToolResult> {
  try {
    // Reuse the host-minted interactive-owner receipt, never caller booleans.
    requirePilotInvocation(raw, ctx);
    if (ctx.tenantId !== 1 || ctx.personaId !== 2) return { error: "Owner Felix conversation required" };
    const args = Object.fromEntries(Object.entries(raw).filter(([k]) => !k.startsWith("_") && k !== "conversationId"));
    return await inspectPackage(1, { channel: "felix" }, args, repo);
  } catch { return { error: "Exact-package inspection refused or unavailable; ask the owner to check the grant. Do not use file, skill-install or execution workarounds." }; }
}
