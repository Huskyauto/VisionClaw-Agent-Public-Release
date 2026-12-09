import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function fixture(options: { status?: number; sse?: boolean } = {}) {
  const sent: { url: string; init: RequestInit; rpc: any }[] = [];
  const module = { exports: {} as any };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync("server/lib/tubealfred-http.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    module, exports: module.exports, URL, Headers, Response, TextDecoder, AbortSignal,
    AbortController, setTimeout, clearTimeout, console,
    fetch: async (url: URL, init: RequestInit) => {
      const rpc = init.body ? JSON.parse(String(init.body)) : undefined;
      sent.push({ url: String(url), init, rpc });
      if (options.status) return new Response("DO NOT EXPOSE fixture-secret", { status: options.status });
      if (rpc.method === "notifications/initialized") return new Response(null, { status: 202 });
      const result = rpc.method === "initialize" ? { protocolVersion: "2025-03-26" } : { tools: [{ name: "youtube_video_transcript" }] };
      const payload = JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result });
      return new Response(options.sse ? `: ping\n\ndata: ${payload}\n\n` : payload, {
        headers: { "content-type": options.sse ? "text/event-stream" : "application/json", "mcp-session-id": "fixture-session" },
      });
    },
    require: (name: string) => {
      if (name === "./ssrf-jail") return {
        ssrfSafeUrl: async () => ({ ok: true, addresses: ["93.184.216.34"] }),
        pinnedDispatcher: () => ({ destroy: async () => {} }),
      };
      if (name === "./tubealfred-oauth") return { TUBEALFRED_MCP: "https://mcp.tubealfred.com/" };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  return { api: module.exports, sent };
}

test("hosted MCP initializes at the root, propagates session and supports JSON or SSE", async () => {
  for (const sse of [false, true]) {
    const { api, sent } = fixture({ sse });
    const result = await api.tubeRpc("fixture-access", "tools/list");
    assert.equal(result.tools[0].name, "youtube_video_transcript");
    assert.deepEqual(sent.map(s => s.rpc.method), ["initialize", "notifications/initialized", "tools/list"]);
    assert.ok(sent.every(s => s.url === "https://mcp.tubealfred.com/" && s.init.redirect === "error"));
    assert.equal(new Headers(sent[2].init.headers).get("mcp-session-id"), "fixture-session");
  }
});

test("credit exhaustion is explicit and never retries or exposes provider response bodies", async () => {
  const { api, sent } = fixture({ status: 402 });
  await assert.rejects(api.tubeRpc("fixture-access", "tools/call", {}), /credits exhausted; no purchase/);
  assert.equal(sent.length, 1);
});

test("OAuth and MCP destinations cannot be changed to arbitrary hosts or purchase endpoints", () => {
  const { api } = fixture();
  for (const url of ["https://attacker.example/oauth/token", "https://tubealfred.com/checkout",
    "https://mcp.tubealfred.com/tools/call", "https://tubealfred.com/oauth/token?secret=value",
    "http://tubealfred.com/oauth/token"]) assert.throws(() => api.validateTubeDestination(url), /refused/);
});
