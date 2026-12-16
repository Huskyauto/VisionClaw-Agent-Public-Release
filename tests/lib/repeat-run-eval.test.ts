import test from "node:test";
import assert from "node:assert/strict";
import { evaluateRepeatRuns, summarizeRepeatRuns } from "../../server/lib/repeat-run-eval";

test("reports mid-list divergence between first passing and first failing attempt", () => {
  const report = summarizeRepeatRuns(3, [
    {
      id: "mid-div",
      name: "Diverges at step 2",
      outcomes: [
        { passed: false, tools: ["search", "read_file", "write_file"] },
        { passed: true, tools: ["search", "read_file", "send_email", "log_done"] },
        { passed: false, tools: ["search", "other_tool"] },
      ],
    },
  ]);

  const summary = report.scenarios[0];
  assert.equal(summary.passAtK, true);
  assert.equal(summary.passPowK, false);
  assert.deepEqual(summary.divergence, {
    attemptA: 2,
    attemptB: 1,
    stepIndex: 2,
    toolA: "send_email",
    toolB: "write_file",
  });
});

test("reports prefix divergence when one tool list is a strict prefix of the other", () => {
  const report = summarizeRepeatRuns(2, [
    {
      id: "prefix-a-shorter",
      name: "Passing attempt is shorter prefix",
      outcomes: [
        { passed: true, tools: ["search", "read_file"] },
        { passed: false, tools: ["search", "read_file", "delete_file"] },
      ],
    },
    {
      id: "prefix-b-shorter",
      name: "Failing attempt is shorter prefix",
      outcomes: [
        { passed: true, tools: ["search", "read_file", "verify_output"] },
        { passed: false, tools: ["search"] },
      ],
    },
  ]);

  assert.deepEqual(report.scenarios[0].divergence, {
    attemptA: 1,
    attemptB: 2,
    stepIndex: 2,
    toolB: "delete_file",
  });
  assert.equal(report.scenarios[0].divergence?.toolA, undefined);

  assert.deepEqual(report.scenarios[1].divergence, {
    attemptA: 1,
    attemptB: 2,
    stepIndex: 1,
    toolA: "read_file",
  });
  assert.equal(report.scenarios[1].divergence?.toolB, undefined);
});

test("omits divergence when all outcomes pass or all outcomes fail", () => {
  const report = summarizeRepeatRuns(3, [
    {
      id: "all-pass",
      name: "All pass",
      outcomes: [
        { passed: true, tools: ["search", "read_file"] },
        { passed: true, tools: ["search", "different_tool"] },
        { passed: true, tools: ["search"] },
      ],
    },
    {
      id: "all-fail",
      name: "All fail",
      outcomes: [
        { passed: false, tools: ["search"] },
        { passed: false, tools: ["read_file"] },
        { passed: false, tools: ["write_file"] },
      ],
    },
  ]);

  assert.equal("divergence" in report.scenarios[0], false);
  assert.equal("divergence" in report.scenarios[1], false);
});

test("omits divergence when tools is absent on either compared attempt", () => {
  const report = summarizeRepeatRuns(2, [
    {
      id: "missing-both",
      name: "No tools recorded",
      outcomes: [{ passed: true }, { passed: false }],
    },
    {
      id: "missing-pass-tools",
      name: "Passing attempt missing tools",
      outcomes: [{ passed: true }, { passed: false, tools: ["search"] }],
    },
    {
      id: "missing-fail-tools",
      name: "Failing attempt missing tools",
      outcomes: [{ passed: true, tools: ["search"] }, { passed: false }],
    },
  ]);

  for (const scenario of report.scenarios) {
    assert.equal(scenario.passAtK, true);
    assert.equal(scenario.passPowK, false);
    assert.equal("divergence" in scenario, false);
  }
});

test("evaluateRepeatRuns preserves tools from runner outcomes and computes divergence", async () => {
  const report = await evaluateRepeatRuns(
    [{ id: "eval-1", name: "Runner trace", input: {} }],
    2,
    async (_scenario, attempt) => ({
      passed: attempt === 1,
      latencyMs: 10,
      costUsd: 0.001,
      tools: attempt === 1 ? ["list_files", "read_file"] : ["list_files", "write_file"],
    }),
  );

  assert.equal(report.passAtKRate, 1);
  assert.equal(report.passPowKRate, 0);
  assert.deepEqual(report.scenarios[0].divergence, {
    attemptA: 1,
    attemptB: 2,
    stepIndex: 1,
    toolA: "read_file",
    toolB: "write_file",
  });
});
