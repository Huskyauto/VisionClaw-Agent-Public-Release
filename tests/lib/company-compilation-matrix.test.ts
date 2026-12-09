import test from "node:test";
import assert from "node:assert/strict";
import { advanceCompilationMatrix, newCompilationMatrix, compilationOperations, compilationOutputTokens, CompilationPreflightRejection } from "../../server/lib/company-compilation-matrix";
import { advanceParallelCompilation } from "../../server/lib/company-compilation-parallel";
import { SharedBudgetUnavailable } from "../../server/lib/shared-completion-budget";
import { ProjectProcessingWindowExpired } from "../../server/lib/project-processing-window";

test("every author has output headroom and the larger synthesis has its own allowance", () => {
  for (const op of compilationOperations()) {
    assert.equal(compilationOutputTokens(op), op.stage === "author" ? 16_384 : 32_768, op.key);
  }
});

test("three authors each compile all three categories; fourth model synthesizes once per category", async () => {
  let state = newCompilationMatrix("bound-intake-and-evidence");
  const calls: string[] = [], synthesisInputs: string[][] = [];
  const ports = {
    checkpoint: async (s: any) => { state = structuredClone(s); },
    request: async (op: any, drafts: string[]) => {
      calls.push(op.key);
      if (op.stage === "synthesis") synthesisInputs.push([...drafts]);
      return { text: `${op.kind} ${op.model} complete compilation`, model: op.model };
    },
    accept: (_op: any, value: any) => value.text,
  };
  for (let i = 0; i < 12; i++) await advanceCompilationMatrix(state, ports);
  assert.equal(calls.length, 12);
  assert.equal(calls.filter(k => k.startsWith("author:")).length, 9);
  assert.equal(calls.filter(k => k.startsWith("synthesis:")).length, 3);
  assert.ok(synthesisInputs.every(d => d.length === 3 && new Set(d).size === 3));
  assert.equal(state.phase, "complete");
  await advanceCompilationMatrix(state, ports);
  assert.equal(calls.length, 12, "Restart never repeats completed work");
});

for (const cause of [new SharedBudgetUnavailable(Date.now() + 900000, "daily_cap"), new ProjectProcessingWindowExpired()]) {
  test(`parallel ${cause.name} retains siblings and a serialized restart reuses them`, async () => {
    let state = newCompilationMatrix("fixed-input"), persisted: any, reject = true;
    const target = compilationOperations()[0].key, calls = new Map<string, number>();
    const ports = {
      checkpoint: async (value: any) => { persisted = JSON.parse(JSON.stringify(value)); },
      request: async (op: any) => {
        calls.set(op.key, (calls.get(op.key) ?? 0) + 1);
        if (op.key === target && reject) throw new CompilationPreflightRejection(cause);
        return { text: `Complete ${op.key}`, model: op.model };
      },
      accept: (_op: any, value: any) => value.text,
    };
    await assert.rejects(advanceParallelCompilation(state, ports), error =>
      error instanceof CompilationPreflightRejection && error.cause === cause);
    assert.equal(state.phase, "authors");
    assert.ok(Object.values(persisted.slots).filter((slot: any) => slot.phase === "complete").length >= 8);
    const saved = Object.entries(persisted.slots).filter(([, slot]: any) => slot.phase === "complete").map(([key]) => key);
    const before = new Map(calls);
    state = JSON.parse(JSON.stringify(persisted)); reject = false;
    await advanceParallelCompilation(state, ports);
    assert.equal(state.phase, "complete");
    for (const key of saved) assert.equal(calls.get(key), before.get(key), `no replay: ${key}`);
    assert.equal(calls.get(target), 2, "only the proven pre-dispatch rejection is tried again");
  });
}

test("a later uncertain sibling cannot be hidden by an earlier resource rejection", async () => {
  const state = newCompilationMatrix("fixed-input"), operations = compilationOperations();
  const uncertain = new Error("native completion uncertain");
  await assert.rejects(advanceParallelCompilation(state, {
    checkpoint: async () => {},
    request: async op => {
      if (op.key === operations[0].key) throw new CompilationPreflightRejection(new SharedBudgetUnavailable(Date.now() + 900000, "daily_cap"));
      if (op.key === operations[1].key) throw uncertain;
      return { text: "complete", model: op.model };
    },
    accept: (_op, value: any) => value.text,
  }), error => error === uncertain);
  assert.equal(state.phase, "blocked");
});
