import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  resolveCompletionRoundTimeoutMs,
  withCompletionRoundTimeout,
} from "../../server/lib/completion-round-timeout";
import { capToolsForProviderApi, MAX_PROVIDER_TOOLS } from "../../server/lib/tool-cap";

test("withCompletionRoundTimeout resolves fast completions without aborting", async () => {
  let aborted = false;
  const out = await withCompletionRoundTimeout(async (signal) => {
    signal.addEventListener("abort", () => { aborted = true; });
    return "ok";
  }, { timeoutMs: 200, modelId: "gpt-5.6-sol" });
  assert.equal(out, "ok");
  assert.equal(aborted, false);
});

test("withCompletionRoundTimeout aborts signal and throws retryable ETIMEDOUT on hung socket", async () => {
  let signalAborted = false;
  await assert.rejects(
    () => withCompletionRoundTimeout(
      (signal) => new Promise((_resolve, reject) => {
        const keepAlive = setTimeout(() => {}, 5000);
        signal.addEventListener("abort", () => {
          clearTimeout(keepAlive);
          signalAborted = true;
          reject(new Error("aborted"));
        });
      }),
      { timeoutMs: 30, modelId: "gpt-5.6-sol" },
    ),
    (err: any) => {
      assert.match(String(err?.message), /LLM completion timed out after/);
      assert.equal(err?.code, "ETIMEDOUT");
      assert.equal(err?.isTimeout, true);
      return true;
    },
  );
  assert.equal(signalAborted, true);
});

test("resolveCompletionRoundTimeoutMs clamps env bounds cleanly", () => {
  assert.equal(resolveCompletionRoundTimeoutMs({}), 120_000);
  assert.equal(resolveCompletionRoundTimeoutMs({ PROCESS_MESSAGE_ROUND_TIMEOUT_MS: "5000" }), 15_000);
  assert.equal(resolveCompletionRoundTimeoutMs({ PROCESS_MESSAGE_ROUND_TIMEOUT_MS: "90000" }), 90_000);
  assert.equal(resolveCompletionRoundTimeoutMs({ PROCESS_MESSAGE_ROUND_TIMEOUT_MS: "999999" }), 300_000);
});

test("nested delegate_task is blocked at depth >= 1 in chat-engine and tools chokepoint", () => {
  const chatEngine = fs.readFileSync("server/chat-engine.ts", "utf8");
  assert.match(chatEngine, /else if \(depth >= 1\) \{\s*blockedTools\.add\("delegate_task"\);/);
  const tools = fs.readFileSync("server/tools.ts", "utf8");
  assert.match(tools, /case "delegate_task": \{\s*if \(Number\(params\._depth \|\| 0\) >= 1\)/);
});

test("delegation-live uses authenticated fetch SSE with getAuthHeaders instead of raw EventSource", () => {
  const src = fs.readFileSync("client/src/components/delegation-live.tsx", "utf8");
  assert.match(src, /getAuthHeaders/);
  assert.match(src, /credentials: "include"/);
  assert.doesNotMatch(src, /new EventSource\(/);
});

test("capToolsForProviderApi enforces 128-tool provider limit while preserving priority tools", () => {
  const tools = Array.from({ length: 424 }, (_, i) => ({ function: { name: `tool_${i}` } }));
  const priority = new Set(["tool_400", "tool_423"]);
  const res = capToolsForProviderApi(tools, priority);
  assert.equal(res.tools.length, MAX_PROVIDER_TOOLS);
  assert.equal(res.trimmed, 424 - MAX_PROVIDER_TOOLS);
  assert.ok(res.tools.some((t) => t.function.name === "tool_400"));
  assert.ok(res.tools.some((t) => t.function.name === "tool_423"));

  const small = tools.slice(0, 40);
  const resSmall = capToolsForProviderApi(small, priority);
  assert.equal(resSmall.tools.length, 40);
  assert.equal(resSmall.trimmed, 0);

  const chatEngine = fs.readFileSync("server/chat-engine.ts", "utf8");
  const routes = fs.readFileSync("server/routes.ts", "utf8");
  assert.match(chatEngine, /capToolsForProviderApi/);
  assert.match(routes, /capToolsForProviderApi/);
});

test("discord and telegram handlers bind explicit tenant context around processMessage", () => {
  const discord = fs.readFileSync("server/discord.ts", "utf8");
  const telegram = fs.readFileSync("server/telegram.ts", "utf8");
  assert.match(discord, /withTenantContext\(\s*\{\s*tenantId:\s*ADMIN_TENANT_ID,\s*source:\s*"explicit"\s*\}/);
  assert.match(telegram, /withTenantContext\(\s*\{\s*tenantId:\s*ADMIN_TENANT_ID,\s*source:\s*"explicit"\s*\}/);
  assert.doesNotMatch(discord, /\|\|\*\*Thinking:/);
});

test("processMessage failover keeps primaryRegistryModelId stable and tracks triedFallbackModels", () => {
  const chatEngine = fs.readFileSync("server/chat-engine.ts", "utf8");
  assert.match(chatEngine, /const primaryRegistryModelId = currentRegistryModelId;/);
  assert.match(chatEngine, /findFallbackModel\(primaryRegistryModelId,/);
  assert.match(chatEngine, /triedFallbackModels\.add\(fallback\.id\)/);
});

test("providers filters dynamicFreePromos to MODEL_REGISTRY and hyde uses valid reasoning_effort", () => {
  const providers = fs.readFileSync("server/providers.ts", "utf8");
  assert.match(providers, /getActiveFreePromoModels\(tier\)\s*\.filter\(\(model\) => MODEL_REGISTRY\.some\(\(m\) => m\.id === model\)\)/);
  const hyde = fs.readFileSync("server/lib/hyde.ts", "utf8");
  assert.doesNotMatch(hyde, /reasoning_effort:\s*"minimal"/);
});

test("opencode-go uses bounded timeout with zero retries, marks unhealthy on timeout, and title generation has 10s abort", () => {
  const providers = fs.readFileSync("server/providers.ts", "utf8");
  assert.match(providers, /baseURL:\s*OPENCODE_GO_BASE_URL,\s*timeout:\s*25_000,\s*maxRetries:\s*0,/);
  assert.match(providers, /isConnOrTimeout[\s\S]*markProviderUnhealthy\("opencode-go"/);
  const chatEngine = fs.readFileSync("server/chat-engine.ts", "utf8");
  assert.match(chatEngine, /const titleAbort = new AbortController\(\);\s*const titleTimer = setTimeout\(\(\) => titleAbort\.abort\(\), 10_000\);/);
});
