import test from "node:test";
import assert from "node:assert/strict";
import { auditModelSource } from "../../scripts/lib/model-retirement-audit";
import { auditModelRetirements } from "../../scripts/audit-model-retirements";

test("the actual active source, runtime registry and known overrides contain no retiring selections", () => {
  assert.deepEqual(auditModelRetirements(), []);
});

test("detects active defaults, fallback arrays, SDK requests and schema defaults", () => {
  const source = `
    const CLASSIFIER_MODEL = process.env.CLASSIFIER_MODEL || "claude-sonnet-4-5";
    const request = { model: "gpt-5" };
    getClientForModel("openai/gpt-5-nano");
    const config = { fallbackModels: ["gpt-4o-mini"] };
    const schema = { model: text("model").default("gpt-5-mini") };
  `;
  assert.deepEqual(auditModelSource("server/example.ts", source).map(f => f.model),
    ["claude-sonnet-4-5", "gpt-5", "openai/gpt-5-nano", "gpt-4o-mini", "gpt-5-mini"]);
});

test("does not confuse historical pricing, deny checks or valid new versions with dispatch", () => {
  const source = `
    // model: "gpt-5"
    const historicalPrices = { "gpt-5": [1,2] };
    const request = { model: "gpt-5.4" };
    const final = { model: "gpt-5.6-sol" };
    assertModelNotRetiring(params.model || "gpt-4o-mini-tts");
    const message = "My old model was gpt-5";
  `;
  assert.deepEqual(auditModelSource("server/example.ts", source), []);
});
