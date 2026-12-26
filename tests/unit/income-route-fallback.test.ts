import assert from "node:assert/strict";
import test from "node:test";
import { incomeRouteBound } from "../../server/lib/income-discovery-runtime";
import { selectIncomeClaudeRoute } from "../../server/lib/income-claude-route";

test("requests outside the income bound fall back instead of throwing", () => {
  assert.equal(incomeRouteBound("x".repeat(16_001)), "over_length");
  assert.equal(incomeRouteBound("   "), "empty");
  assert.equal(incomeRouteBound(undefined), "non_string");
});

test("a short income request stays on the income route", () => {
  const request = "Run the income discovery jury and find revenue opportunities.";
  assert.equal(incomeRouteBound(request), null);
  assert.equal(incomeRouteBound("x".repeat(16_000)), null);
  assert.equal(selectIncomeClaudeRoute(request).providerLane, "anthropic-api");
});
