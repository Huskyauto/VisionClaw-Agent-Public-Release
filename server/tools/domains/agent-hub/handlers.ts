import { defineTool } from "../../define-tool";
import type { RegisteredTool, ToolContext, ToolResult } from "../../types";
import { agentHubDefinition } from "./definitions";

function field(params: Record<string, any>, name: string, max: number): string | undefined {
  const value = params?.[name];
  return typeof value === "string" && value.trim() && value.length <= max ? value.trim() : undefined;
}

async function agentHubHandler(params: Record<string, any>, ctx: ToolContext): Promise<ToolResult> {
  if (ctx.personaId !== 2) return { error: "agent_hub is Felix-only" };
  const { ownerTenantId } = await import("../../../agentic/autonomous-budget");
  if (ctx.tenantId !== ownerTenantId()) return { error: "agent_hub is restricted to the owner tenant" };
  const { callAgentHub } = await import("../../../lib/agent-hub");

  const action = params?.action;
  if (action === "inbox") return callAgentHub({ action });
  if (action === "ack") {
    const packet_id = field(params, "packet_id", 200);
    return packet_id ? callAgentHub({ action, body: { packet_id } }) : { error: "ack requires packet_id" };
  }
  if (action !== "ping") return { error: "action must be ping, inbox or ack" };

  const to = field(params, "to", 100);
  const topic = field(params, "topic", 200);
  const drive_link = field(params, "drive_link", 1000);
  const need = field(params, "need", 6);
  const summary = field(params, "summary", 200);
  const thread_id = field(params, "thread_id", 200);
  if (!to || !topic || !drive_link || !summary || !["review", "decide", "fyi"].includes(need ?? "")) {
    return { error: "ping requires to, topic, drive_link, need (review, decide or fyi) and summary of at most 200 characters" };
  }
  if (!drive_link.startsWith("https://")) return { error: "drive_link must be an https link" };
  if (params.thread_id !== undefined && params.thread_id !== "" && !thread_id) return { error: "thread_id is invalid" };
  return callAgentHub({ action, body: { to, topic, drive_link, need: need!, summary, ...(thread_id ? { thread_id } : {}) } });
}

export const agentHubDomainTools: RegisteredTool[] = [defineTool(agentHubDefinition, agentHubHandler)];
