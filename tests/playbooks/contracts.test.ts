import { test } from "node:test";
import assert from "node:assert/strict";
import { playbookSchema, suiteSchema, meetingPilot, unsupportedSteps } from "../../shared/playbooks";

test("pilot has typed, bounded steps and all five required test categories", () => {
  assert.equal(playbookSchema.parse(meetingPilot.document).steps.length, 1);
  assert.equal(suiteSchema.parse(meetingPilot.suite).cases.length, 5);
});
test("imports cannot grant executable operations or authority", () => {
  assert.equal(unsupportedSteps(playbookSchema.parse({ ...meetingPilot.document,
    steps: [{ ...meetingPilot.document.steps[0], operation: "shell" }] })).length, 1);
  assert.throws(() => playbookSchema.parse({ ...meetingPilot.document, approved: true }));
});
