import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileScenarioPicks } from "../../server/lib/ideabrowser-scenario-filing";
import { fileIncomeOpportunitySchema } from "../../shared/models/income-opportunities";

const pick = (projectId: number, name: string) => ({ projectId, name, topRisk: "No demand evidence", goToMarket: "SECRET-GTM" } as any);

test("files the top three with documented fields, deduped by title", async () => {
  const inputs: any[] = [];
  const result = await fileScenarioPicks(1, "2026-12-28",
    [pick(1, "Alpha Tool"), pick(2, "Already  there!"), pick(3, "Gamma"), pick(4, "Delta")], [],
    { list: async () => [{ id: 9, name: "already there" }],
      file: (async (_t: number, data: any) => { inputs.push(data); return { opportunity: { id: 100 + inputs.length }, created: true }; }) as any });
  assert.deepEqual(result.filed.map((f) => f.name), ["Alpha Tool", "Gamma"]);
  assert.deepEqual(result.skipped, ["Already  there!"]);
  for (const input of inputs) {
    assert.equal(fileIncomeOpportunitySchema.safeParse(input).success, true);
    assert.doesNotMatch(JSON.stringify(input), /SECRET-GTM/);
  }
});

test("one failed filing is reported without blocking the others", async () => {
  const result = await fileScenarioPicks(1, "2026-12-28", [pick(1, "Alpha"), pick(2, "Beta")], [],
    { list: async () => [], file: (async (_t: number, data: any) => {
      if (data.name === "Alpha") throw new Error("db down");
      return { opportunity: { id: 5 }, created: true };
    }) as any });
  assert.deepEqual(result.filed, [{ id: 5, name: "Beta" }]);
  assert.match(result.failed[0], /Alpha: db down/);
});

test("the weekly scenario path calls the filing step", () => {
  const source = readFileSync("scripts/ideabrowser-weekly-scenario.ts", "utf8");
  assert.match(source, /await fileScenarioPicks\(TENANT_ID, today, results, candidates\)/);
});
