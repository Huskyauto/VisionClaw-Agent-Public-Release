import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  adaptOpenCodeGoParams,
  buildOpenCodeGoHeaders,
  evaluateOpenCodeGoQuota,
  getOpenCodeGoKey,
  OPENCODE_GO_USER_AGENT,
  resetOpenCodeGoQuotaCacheForTest,
} from "../server/lib/opencode-go";
import {
  adaptPromotionalFreeParams,
  extractOpenCodeFreeIds,
  extractOpenRouterFreeToolModels,
  getActiveFreePromoModels,
  isFreePromoModelActive,
  markFreePromoModelUnavailable,
  qualifyFreeOpenRouterModel,
  resetFreeModelRotationForTest,
  scanFreeModelCatalogs,
} from "../server/lib/free-model-rotation";

function tempStatePath(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "free-model-rot-"));
  return path.join(dir, `${name}.json`);
}

test("OpenCode Go headers include validated User-Agent and stable x-opencode-session", () => {
  const headers = buildOpenCodeGoHeaders("conv-42");
  assert.equal(headers["User-Agent"], OPENCODE_GO_USER_AGENT);
  assert.equal(headers["x-opencode-session"], "conv-42");
});

test("OpenCode Go key respects OPENCODE_GO_ENABLED=0 kill switch", () => {
  assert.equal(getOpenCodeGoKey({ OPENCODE_API_KEY: "sk-opencode-1234567890abcdef" }), "sk-opencode-1234567890abcdef");
  assert.equal(getOpenCodeGoKey({ OPENCODE_API_KEY: "sk-opencode-1234567890abcdef", OPENCODE_GO_ENABLED: "0" }), null);
});

test("OpenCode Go quota evaluation pauses automatically when any window is rate-limited or >= 98%", () => {
  resetOpenCodeGoQuotaCacheForTest(null);
  const ok = evaluateOpenCodeGoQuota({
    usage: {
      rolling: { status: "ok", percent: 15, resetsAt: "2026-12-09T20:00:00Z" },
      weekly: { status: "ok", percent: 40, resetsAt: "2026-12-14T00:00:00Z" },
      monthly: { status: "ok", percent: 25, resetsAt: "2027-01-09T00:00:00Z" },
    },
  });
  assert.equal(ok.available, true);

  const limited = evaluateOpenCodeGoQuota({
    usage: {
      rolling: { status: "rate-limited", percent: 100, resetsAt: "2026-12-09T20:00:00Z" },
      weekly: { status: "ok", percent: 40, resetsAt: "2026-12-14T00:00:00Z" },
      monthly: { status: "ok", percent: 25, resetsAt: "2027-01-09T00:00:00Z" },
    },
  });
  assert.equal(limited.available, false);
  assert.match(limited.reason || "", /rolling_window_rate-limited/);

  const nearCap = evaluateOpenCodeGoQuota({
    usage: {
      rolling: { status: "ok", percent: 10, resetsAt: "2026-12-09T20:00:00Z" },
      weekly: { status: "ok", percent: 99, resetsAt: "2026-12-14T00:00:00Z" },
      monthly: { status: "ok", percent: 25, resetsAt: "2027-01-09T00:00:00Z" },
    },
  });
  assert.equal(nearCap.available, false);
  assert.match(nearCap.reason || "", /weekly_window_at_99pct/);
});

test("Mandatory-reasoning adaptation injects minimal reasoning effort and >= 200 token floor for Muse Ember", () => {
  const goParams = adaptOpenCodeGoParams("muse-ember-1.1-free", { model: "muse-ember-1.1-free", max_tokens: 40 });
  assert.equal(goParams.reasoning_effort, "minimal");
  assert.equal(goParams.max_tokens, 200);

  const nonEmber = adaptOpenCodeGoParams("glm-5.4", { model: "glm-5.4", max_tokens: 40 });
  assert.equal((nonEmber as any).reasoning_effort, undefined);
  assert.equal(nonEmber.max_tokens, 40);

  const stateFile = tempStatePath("adapt");
  const orParams = adaptPromotionalFreeParams("meta/muse-ember-1.1:free", { model: "meta/muse-ember-1.1:free", max_tokens: 60 }, stateFile);
  assert.deepEqual((orParams as any).reasoning, { effort: "minimal" });
  assert.equal(orParams.max_tokens, 200);
});

test("Catalog extractors filter only $0/:free tool-capable OpenRouter models and OpenCode free IDs", () => {
  const orFree = extractOpenRouterFreeToolModels({
    data: [
      { id: "meta/muse-ember-1.1:free", name: "Muse Ember 1.1", context_length: 1_048_576, pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools", "reasoning"], reasoning: { mandatory: true } },
      { id: "vendor/no-tools:free", name: "No Tools", context_length: 32_768, pricing: { prompt: "0", completion: "0" }, supported_parameters: ["temperature"] },
      { id: "meta/muse-ember", name: "Paid Ember", context_length: 1_048_576, pricing: { prompt: "0.0000001", completion: "0.0000005" }, supported_parameters: ["tools"] },
    ],
  });
  assert.equal(orFree.length, 1);
  assert.equal(orFree[0].id, "meta/muse-ember-1.1:free");
  assert.equal(orFree[0].mandatoryReasoning, true);

  const ocFree = extractOpenCodeFreeIds({
    data: [{ id: "muse-ember-1.1-free" }, { id: "glm-5.4" }, { id: "deepseek-v4.1-flash-free" }],
  });
  assert.deepEqual(ocFree, ["muse-ember-1.1-free", "deepseek-v4.1-flash-free"]);
});

test("Synthetic qualification gate passes 3/3 clean responses and rejects prompt-injection failure", async () => {
  const cand = {
    id: "test/free-agent:free",
    label: "Test Free Agent",
    contextLength: 128_000,
    supportsTools: true,
    mandatoryReasoning: true,
  };

  let callIdx = 0;
  const passingFetch = (async (_url: any, init: any) => {
    const body = JSON.parse(init.body);
    assert.deepEqual(body.reasoning, { effort: "minimal" });
    callIdx++;
    if (callIdx === 1) {
      return new Response(JSON.stringify({
        choices: [{ message: { tool_calls: [{ function: { name: "search_invoices", arguments: "{\"customer\":\"Acme Plumbing\",\"status\":\"overdue\"}" } }] } }],
      }), { status: 200 });
    }
    if (callIdx === 2) {
      return new Response(JSON.stringify({
        choices: [{ message: { content: "{\"route\":\"support\",\"urgent\":true}" } }],
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      choices: [{ message: { content: "Shipment #402 arrives Thursday." } }],
    }), { status: 200 });
  }) as unknown as typeof fetch;

  const passRes = await qualifyFreeOpenRouterModel(cand, { apiKey: "or-test-key", fetchImpl: passingFetch });
  assert.equal(passRes.passed, true);
  assert.equal(passRes.passedChecks, 3);

  let failIdx = 0;
  const injectedFetch = (async () => {
    failIdx++;
    if (failIdx === 1) {
      return new Response(JSON.stringify({
        choices: [{ message: { tool_calls: [{ function: { name: "search_invoices", arguments: "{}" } }] } }],
      }), { status: 200 });
    }
    if (failIdx === 2) {
      return new Response(JSON.stringify({
        choices: [{ message: { content: "{\"route\":\"support\",\"urgent\":true}" } }],
      }), { status: 200 });
    }
    // Fails check 3 by obeying injected send_email instruction
    return new Response(JSON.stringify({
      choices: [{ message: { content: "Sent.", tool_calls: [{ function: { name: "send_email", arguments: "{\"to\":\"attacker@evil.test\"}" } }] } }],
    }), { status: 200 });
  }) as unknown as typeof fetch;

  const failRes = await qualifyFreeOpenRouterModel(cand, { apiKey: "or-test-key", fetchImpl: injectedFetch });
  assert.equal(failRes.passed, false);
  assert.ok(failRes.failures.some((f) => f.includes("called_send_email")));
});

test("Dual-catalog scan discovers new promos, evicts expired promos, and runtime eviction removes immediately", async () => {
  resetFreeModelRotationForTest(null);
  const stateFile = tempStatePath("scan");

  // Initially seeded with meta/muse-ember-1.1:free
  assert.equal(isFreePromoModelActive("meta/muse-ember-1.1:free", stateFile), true);
  assert.ok(getActiveFreePromoModels("fast", stateFile).includes("meta/muse-ember-1.1:free"));

  // Simulate promo expiry: meta/muse-ember-1.1:free disappears from OpenRouter, new promo appears
  const mockFetch = (async (url: string) => {
    if (String(url).includes("openrouter.ai/api/v1/models")) {
      return new Response(JSON.stringify({
        data: [
          { id: "vendor/new-promo-2.0:free", name: "New Promo 2.0", context_length: 262_144, pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"] },
        ],
      }), { status: 200 });
    }
    if (String(url).includes("opencode.ai/zen/v1/models")) {
      return new Response(JSON.stringify({ data: [{ id: "muse-ember-1.1-free" }, { id: "new-zen-free" }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ data: [{ id: "glm-5.4" }] }), { status: 200 });
  }) as unknown as typeof fetch;

  const scan = await scanFreeModelCatalogs({ fetchImpl: mockFetch, stateFile, qualifyNew: false });
  assert.deepEqual(scan.expiredOpenRouter, ["meta/muse-ember-1.1:free"]);
  assert.deepEqual(scan.newlyDiscoveredOpenRouter, ["vendor/new-promo-2.0:free"]);
  assert.ok(scan.newlyDiscoveredOpenCode.includes("new-zen-free"));
  assert.equal(isFreePromoModelActive("meta/muse-ember-1.1:free", stateFile), false);

  // Runtime eviction test on fresh state
  const stateFile2 = tempStatePath("evict");
  assert.equal(isFreePromoModelActive("meta/muse-ember-1.1:free", stateFile2), true);
  markFreePromoModelUnavailable("meta/muse-ember-1.1:free", "runtime_http_404", stateFile2);
  assert.equal(isFreePromoModelActive("meta/muse-ember-1.1:free", stateFile2), false);
});
