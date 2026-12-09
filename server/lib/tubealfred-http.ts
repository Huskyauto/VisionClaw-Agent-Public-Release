import { pinnedDispatcher, ssrfSafeUrl } from "./ssrf-jail";
import { TUBEALFRED_MCP } from "./tubealfred-oauth";

const OAUTH_PATHS = new Set([
  "/.well-known/oauth-authorization-server", "/oauth/register", "/oauth/token", "/oauth/revoke",
]);

export function validateTubeDestination(raw: string): URL {
  const url = new URL(raw);
  if (url.username || url.password || url.search || url.hash || url.protocol !== "https:"
      || !((url.origin === "https://tubealfred.com" && OAUTH_PATHS.has(url.pathname))
        || (url.origin === "https://mcp.tubealfred.com" && url.pathname === "/"))) {
    throw new Error("TubeAlfred destination refused");
  }
  return url;
}

async function request(raw: string, init: RequestInit, rpcId?: number) {
  const url = validateTubeDestination(raw);
  const safe = await ssrfSafeUrl(url.toString());
  if (!safe.ok) throw new Error("TubeAlfred destination could not be validated");
  const dispatcher = pinnedDispatcher(safe.addresses);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  const signal = init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
  let response: Response | undefined;
  try {
    response = await fetch(url, {
      ...init, signal, redirect: "error", dispatcher,
      headers: { ...Object.fromEntries(new Headers(init.headers)), "User-Agent": "VisionClaw-TubeAlfred/1.0" },
    } as RequestInit);
    if (!response.ok) {
      // Never reflect provider bodies: they may echo codes or credentials.
      throw new Error(response.status === 402
        ? "TubeAlfred credits exhausted; no purchase was attempted"
        : `TubeAlfred request failed (HTTP ${response.status}); reconnect if authorization expired`);
    }
    if (response.status === 202 || response.status === 204) {
      return { data: {} as Record<string, unknown>, headers: response.headers };
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error("TubeAlfred returned an empty response");
    const sse = response.headers.get("content-type")?.includes("text/event-stream");
    const decoder = new TextDecoder();
    let text = "";
    let bytes = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) { text += decoder.decode(); break; }
        bytes += part.value.byteLength;
        if (bytes > 4 * 1024 * 1024) throw new Error("TubeAlfred response exceeded the size limit");
        text += decoder.decode(part.value, { stream: true });
        if (sse) {
          text = text.replace(/\r\n/g, "\n");
          let boundary: number;
          while ((boundary = text.indexOf("\n\n")) >= 0) {
            const event = text.slice(0, boundary);
            text = text.slice(boundary + 2);
            const payload = event.split("\n").filter(line => line.startsWith("data:"))
              .map(line => line.slice(5).trimStart()).join("\n");
            if (!payload) continue;
            const data = JSON.parse(payload);
            if (data?.id === rpcId && ("result" in data || "error" in data)) {
              return { data: data as Record<string, unknown>, headers: response.headers };
            }
          }
        }
      }
      if (sse) throw new Error("TubeAlfred event stream ended without a matching response");
      const data = JSON.parse(text);
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid TubeAlfred response");
      return { data: data as Record<string, unknown>, headers: response.headers };
    } finally {
      await reader.cancel().catch(() => { /* socket is also destroyed below */ });
    }
  } catch (err) {
    if (err instanceof Error && /^TubeAlfred /.test(err.message)) throw err;
    throw new Error("TubeAlfred request failed or timed out; no automatic retry was made");
  } finally {
    clearTimeout(timer);
    if (response?.body && !response.body.locked) await response.body.cancel().catch(() => {});
    await dispatcher.destroy().catch(() => console.warn("[tubealfred] Connection cleanup failed"));
  }
}

export async function tubeRequest(url: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  return (await request(url, init)).data;
}

/** Real Streamable HTTP handshake at the root, not the legacy /tools/list URL. */
export async function tubeRpc(accessToken: string, method: "tools/list" | "tools/call", params?: Record<string, unknown>) {
  const signal = AbortSignal.timeout(45_000);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  const initialized = await request(TUBEALFRED_MCP, {
    method: "POST", headers, signal,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {},
        clientInfo: { name: "VisionClaw", version: "1.0" } } }),
  }, 1);
  const result = initialized.data.result as Record<string, unknown> | undefined;
  if (initialized.data.error || !result || typeof result.protocolVersion !== "string") {
    throw new Error("TubeAlfred MCP initialization failed");
  }
  headers["MCP-Protocol-Version"] = result.protocolVersion;
  const sessionId = initialized.headers.get("mcp-session-id");
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;
  await request(TUBEALFRED_MCP, {
    method: "POST", headers, signal,
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
  });
  const response = await request(TUBEALFRED_MCP, {
    method: "POST", headers, signal,
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method, ...(params ? { params } : {}) }),
  }, 2);
  if (response.data.id !== 2 || response.data.error || !response.data.result
      || typeof response.data.result !== "object") throw new Error("TubeAlfred MCP operation failed");
  return response.data.result as Record<string, unknown>;
}
