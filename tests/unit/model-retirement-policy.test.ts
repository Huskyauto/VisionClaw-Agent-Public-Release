import test from "node:test";
import assert from "node:assert/strict";
import { normalizeRetiredModelId, wrapClientWithParamAdaptation } from "../../server/lib/param-adaptation";
import { assertModelNotRetiring, modelRetirement, RetiredModelError } from "../../shared/model-retirement-policy";
import { MODEL_REGISTRY } from "../../server/model-registry";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

test("retiring text IDs normalize without retiring unrelated current versions", () => {
  assert.equal(normalizeRetiredModelId("claude-2.0"), "claude-sonnet-5");
  assert.ok(modelRetirement("deepseek/deepseek-v4-flash"));
  assert.ok(modelRetirement("cohere/embed-english-v2.0"));
  for (const id of ["gpt-5", "gpt-5-nano", "gpt-5-2025-08-07", "openai/gpt-4o-mini"]) {
    assert.equal(normalizeRetiredModelId(id), "gpt-5.4", id);
  }
  assert.equal(normalizeRetiredModelId("claude-sonnet-4-5-20250929"), "claude-sonnet-5");
  for (const id of ["gpt-5.4", "gpt-5.6-sol", "gpt-5.6-luna", "claude-haiku-4-5"]) {
    assert.equal(normalizeRetiredModelId(id), id);
  }
});

test("current Claude transport omits forbidden sampling before a no-retry request", async () => {
  const requests: any[] = [];
  const client = wrapClientWithParamAdaptation({ chat: { completions: {
    create: async (params: any, _options?: any) => { requests.push(params); return { choices: [] }; },
  } } });
  const input = { model: "claude-sonnet-4-5", messages: [], temperature: 0.3, top_p: 0.9, top_k: 10 };
  await client.chat.completions.create(input, { maxRetries: 0 });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, "claude-sonnet-5");
  assert.equal(requests[0].temperature, undefined);
  assert.equal(requests[0].top_p, undefined);
  assert.equal(requests[0].top_k, undefined);
  assert.equal(input.model, "claude-sonnet-4-5");
  assert.equal(input.temperature, 0.3);
});

test("scheduled snapshots, provider prefixes, Claude aliases and high-quality family replacements", () => {
  for (const id of ["anthropic/claude-sonnet-4.5", "anthropic:claude-sonnet-4-5", "claude-sonnet:4.5", "claude:sonnet:4.5"]) {
    assert.equal(normalizeRetiredModelId(id), "claude-sonnet-5", id);
  }
  assert.equal(normalizeRetiredModelId("claude-opus-4-5-20250115"), "claude-opus-4-8");
  assert.equal(normalizeRetiredModelId("claude-3-7-sonnet-20250219"), "claude-sonnet-5");
  assert.equal(normalizeRetiredModelId("gpt-4.1-mini-2025-04-14"), "gpt-5.4");
  assert.equal(normalizeRetiredModelId("gemini-3-pro-preview"), "gemini-3.1-pro-preview");
});

test("media, pro identities and fine-tunes refuse instead of inventing compatible replacements", () => {
  for (const id of ["gpt-5-pro", "o3-pro", "ft:gpt-4o-mini-2024-07-18:org:custom:key",
    "dall-e-3", "gpt-image-2", "whisper-1", "gpt-4o-mini-tts", "tts-1",
    "veo-3.1-generate-preview", "gemini-omni-1.1-flash", "gemini-2.5-flash-image",
    "gemini-embedding-001", "grok-build-0.1", "moonshot-v1-32k"]) {
    assert.throws(() => normalizeRetiredModelId(id), RetiredModelError, id);
    assert.throws(() => assertModelNotRetiring(id), /authorized lane/, id);
  }
});

test("no blanket maker or version ban; active routes and independent hosting remain distinct", () => {
  for (const id of ["gpt-5.4", "gpt-5.6-sol", "gpt-5.6-luna", "gpt-5.6-terra", "gpt-5.3-codex-spark",
    "claude-haiku-4-5", "claude-sonnet-5", "claude-opus-4-8", "gpt-transcribe", "gpt-image-2.6-sunburst",
    "gemini-omni-1.2-flash", "veo-3.1-generate-001", "z-ai/glm-5.2", "openference/glm-5.2",
    "deepseek/deepseek-v3.2", "deepseek/deepseek-r1", "rerank-v3.5", "sonar-reasoning-pro"]) {
    assert.equal(modelRetirement(id), undefined, id);
  }
  // Conservatively excluded pending host-specific lifecycle evidence, not a
  // claim that Openference stopped serving these open weights.
  assert.ok(modelRetirement("openference/deepseek-v4-flash-vision-exp"));
});

test("a fresh real registry import cannot resurrect retirement through the overlay", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "retirement-overlay-"));
  try {
    fs.mkdirSync(path.join(directory, "data"));
    const entries = ["gpt-5-nano", "anthropic/claude-sonnet-4.5", "fixture-current"]
      .map(id => ({ id, label: id, provider: "openai", tier: "fast" }));
    fs.writeFileSync(path.join(directory, "data/model-registry-overlay.json"), JSON.stringify(entries));
    const source = `
      process.chdir(${JSON.stringify(directory)});
      globalThis.fetch = () => { throw new Error("network forbidden"); };
      const { MODEL_REGISTRY } = await import(${JSON.stringify(pathToFileURL(path.resolve("server/model-registry.ts")).href)});
      if (MODEL_REGISTRY.some(m => ["gpt-5-nano","anthropic/claude-sonnet-4.5"].includes(m.id))) throw new Error("retirement resurrected");
      if (!MODEL_REGISTRY.some(m => m.id === "fixture-current")) throw new Error("fixture overlay not exercised");
    `;
    const child = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "test" },
      encoding: "utf8", timeout: 20_000, maxBuffer: 500_000,
    });
    assert.equal(child.status, 0, child.stderr || String(child.error || child.stdout));
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory, "data/model-registry-overlay.json"), "utf8")).length, 3);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("the executable active catalog contains no excluded model", () => {
  assert.ok(MODEL_REGISTRY.some(m => m.id === "gpt-5.4"));
  assert.ok(MODEL_REGISTRY.some(m => m.id === "gpt-5.6-sol"));
  assert.deepEqual(MODEL_REGISTRY.filter(m => modelRetirement(m.id)).map(m => m.id), []);
});
