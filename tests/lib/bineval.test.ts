import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  aggregateBinVerdicts,
  runEvaluatorTarget,
  type BinQuestion,
  type BinVerdict,
} from "../../server/lib/bineval";
import {
  createBackgroundCompletion,
  resetProviderHealth,
} from "../../server/providers";

const Q: BinQuestion[] = [
  { id: "q1", dimension: "accuracy", question: "Is it factually correct?" },
  { id: "q2", dimension: "accuracy", question: "Are all claims supported?" },
  { id: "q3", dimension: "clarity", question: "Is it easy to read?", weight: 2 },
];

describe("aggregateBinVerdicts — pure aggregation", () => {
  it("all yes → score 1.0 and no failures", () => {
    const v: BinVerdict[] = [
      { id: "q1", verdict: true },
      { id: "q2", verdict: true },
      { id: "q3", verdict: true },
    ];
    const r = aggregateBinVerdicts(Q, v);
    assert.equal(r.score, 1);
    assert.equal(r.answered, 3);
    assert.deepEqual(r.failed, []);
    assert.equal(r.dimensions.accuracy, 1);
    assert.equal(r.dimensions.clarity, 1);
  });

  it("all no → score 0.0 and every question listed as failed", () => {
    const v: BinVerdict[] = [
      { id: "q1", verdict: false },
      { id: "q2", verdict: false },
      { id: "q3", verdict: false },
    ];
    const r = aggregateBinVerdicts(Q, v);
    assert.equal(r.score, 0);
    assert.equal(r.answered, 3);
    assert.equal(r.failed.length, 3);
    assert.equal(r.dimensions.accuracy, 0);
    assert.equal(r.dimensions.clarity, 0);
  });

  it("honors per-question weights in the overall score", () => {
    // q1 yes (w1), q2 no (w1), q3 no (w2). num=1, den=4 → 0.25
    const v: BinVerdict[] = [
      { id: "q1", verdict: true },
      { id: "q2", verdict: false },
      { id: "q3", verdict: false },
    ];
    const r = aggregateBinVerdicts(Q, v);
    assert.equal(r.score, 0.25);
    // accuracy: q1 yes(1)+q2 no(1) → 1/2 = 0.5 ; clarity: q3 no(2) → 0/2 = 0
    assert.equal(r.dimensions.accuracy, 0.5);
    assert.equal(r.dimensions.clarity, 0);
  });

  it("excludes unanswered questions from the denominator (fail-open signal)", () => {
    // Only q1 answered (yes). den=1, num=1 → 1.0; answered=1.
    const v: BinVerdict[] = [{ id: "q1", verdict: true }];
    const r = aggregateBinVerdicts(Q, v);
    assert.equal(r.answered, 1);
    assert.equal(r.score, 1);
    // clarity dimension had no answered question → not present
    assert.equal(r.dimensions.clarity, undefined);
    assert.equal(r.dimensions.accuracy, 1);
  });

  it("answered === 0 → score 0 (caller decides fallback)", () => {
    const r = aggregateBinVerdicts(Q, []);
    assert.equal(r.answered, 0);
    assert.equal(r.score, 0);
    assert.deepEqual(r.failed, []);
  });

  it("ignores malformed verdicts (missing id / non-boolean)", () => {
    const v: any[] = [
      { id: "q1", verdict: true },
      { verdict: true }, // no id
      { id: "q2", verdict: "yes" }, // non-boolean
      { id: "q3", verdict: false },
    ];
    const r = aggregateBinVerdicts(Q, v as BinVerdict[]);
    // Only q1 (yes,w1) and q3 (no,w2) count. num=1, den=3 → 0.333...
    assert.equal(r.answered, 2);
    assert.ok(Math.abs(r.score - 1 / 3) < 1e-9);
    assert.equal(r.failed.length, 1);
  });

  it("failed feedback carries dimension, question, and evidence", () => {
    const v: BinVerdict[] = [
      { id: "q1", verdict: false, evidence: "date is wrong" },
      { id: "q2", verdict: true },
      { id: "q3", verdict: true },
    ];
    const r = aggregateBinVerdicts(Q, v);
    assert.equal(r.failed.length, 1);
    assert.match(r.failed[0], /\[accuracy\]/);
    assert.match(r.failed[0], /factually correct/);
    assert.match(r.failed[0], /date is wrong/);
  });
});

it("A/B target rollout does not replay an ambiguous provider failure", async () => {
  let resolutions = 0;
  await assert.rejects(runEvaluatorTarget("candidate", "input", { targetModel: "gpt-5.6-sol", tenantId: 17 },
    (params, options) => createBackgroundCompletion(params, {
      tenantId: options.tenantId,
      resolve: async () => {
        resolutions++;
        return { route: "profundo", actualModelId: "gpt-5.6-sol",
          client: { chat: { completions: { create: async () => {
            throw Object.assign(new Error("ambiguous upstream outcome"), { status: 503 });
          } } } } } as any;
      },
    })), /ambiguous upstream outcome/);
  assert.equal(resolutions, 1);
});

it("A/B target rollout recovers from a proven Profundo rejection instead of skipping the case", async () => {
  resetProviderHealth("profundo");
  const routes: string[] = [];
  let resolutions = 0;
  const complete = (params: any, options: { tenantId?: number }) =>
    createBackgroundCompletion(params, {
      tenantId: options.tenantId,
      resolve: async (_modelId, tenantId) => {
        assert.equal(tenantId, 17);
        resolutions++;
        if (resolutions === 1) {
          return {
            route: "profundo",
            actualModelId: "gpt-5.6-sol",
            client: {
              chat: {
                completions: {
                  create: async () => {
                    routes.push("profundo");
                    throw Object.assign(new Error("request rejected: quota exhausted"), { status: 429 });
                  },
                },
              },
            } as any,
          };
        }
        return {
          route: "replit",
          actualModelId: "gpt-5.4",
          client: {
            chat: {
              completions: {
                create: async (request: any) => {
                  routes.push(`fallback:${request.model}`);
                  return { choices: [{ message: { content: "usable A/B output" } }] };
                },
              },
            },
          } as any,
        };
      },
    });

  try {
    const output = await runEvaluatorTarget(
      "candidate skill",
      "evaluation input",
      { targetModel: "gpt-5.6-sol", tenantId: 17 },
      complete,
    );
    assert.equal(output, "usable A/B output");
    assert.deepEqual(routes, ["profundo", "fallback:gpt-5.4"]);
    assert.equal(resolutions, 2);
  } finally {
    resetProviderHealth("profundo");
  }
});
