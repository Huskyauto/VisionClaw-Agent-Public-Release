import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyWorkspace, meetingPilot, type PlaybookWorkspace } from "../../shared/playbooks";
import { applyAction, parseAction, view } from "../../server/playbooks/actions";
import { createRunner, type ModelRoute } from "../../server/playbooks/runner";
import type { Repository } from "../../server/playbooks/store";
import { runWithTenant } from "../../server/lib/tenant-context";
import { makeBundle } from "../../server/playbooks/exports";
import AdmZip from "adm-zip";
function setup() {
  let state = emptyWorkspace();
  const repo: Repository = {
    async update(t, fn) { assert.equal(t, 1); const next = structuredClone(state); const v = fn(next); state = next; return structuredClone(v); },
    async artifact() { throw Error("not used"); },
  };
  const act = async (action: string, data: any = {}, extra: any = {}) =>
    repo.update(1, s => applyAction(1, s, parseAction({ action, data, ...extra })));
  return { repo, act, state: () => structuredClone(state) };
}
const json = JSON.stringify({ decisions: ["newsletter free tier postpone"], actions: ["review regions"], owners: ["Maya", "Omar", "Jun", "Not specified"],
  deadlines: ["Friday", "Monday", "Thursday", "Tuesday"], unresolved_questions: ["review regions unresolved"] });
const route = (invoke: ModelRoute["invoke"]): ModelRoute => ({ model: "fixture-model", maximumCents: 0, invoke });
const receipt = { route: "fixture", model: "fixture-model", cashCents: 0, inputTokens: 1, outputTokens: 1, usageStatus: "reported" as const };
async function ready(s: ReturnType<typeof setup>) {
  await s.act("create", { ...meetingPilot, source: "" });
  const b = s.state().books[0];
  const bind = { bookId: b.id, expectedRevisionId: b.currentRevisionId, expectedSuiteId: b.currentSuiteId };
  await s.act("suite", { suite: meetingPilot.suite, reviewed: true }, bind);
  bind.expectedSuiteId = s.state().books[0].currentSuiteId;
  await s.act("enable", { enabled: true });
  await s.act("run", { mode: "suite" }, bind);
  return bind;
}
test("queued owner budget authority is private and never appears in a view or exported evidence", async () => {
  process.env.SESSION_SECRET = "offline-playbook-export-budget-signing-fixture";
  const s = setup();
  let queued!: Promise<unknown>;
  runWithTenant(1, "session", () => { queued = ready(s); });
  await queued;
  const signature = s.state().books[0].runs[0].ownerBudgetAuthorization;
  assert.ok(signature);
  assert.doesNotMatch(JSON.stringify(view(s.state())), /ownerBudgetAuthorization|ob1\./);
  await createRunner(s.repo, async () => route(async (prompt, _signal, before) => {
    await before();
    const output = prompt.includes("No owner or deadline was assigned") ? JSON.stringify({
      decisions: ["update checklist"], actions: [], owners: ["Not specified"],
      deadlines: ["Not specified"], unresolved_questions: [],
    }) : json;
    return { output, receipt };
  }))(1);
  const book = s.state().books[0];
  assert.equal(book.runs[0].status, "passed");
  const evidence = new AdmZip(makeBundle(book, book.runs[0].id).bytes).readAsText("evidence.json");
  assert.doesNotMatch(evidence, /ownerBudgetAuthorization|ob1\./);
  assert.ok(!evidence.includes(signature));
  delete process.env.SESSION_SECRET;
});
test("actual instruction runner retains outputs, checks and honest failure; editing invalidates identity", async () => {
  const s = setup(), bind = await ready(s);
  let calls = 0;
  const runner = createRunner(s.repo, async () => route(async (prompt, signal, before) => {
    await before(); calls++; assert.ok(prompt.includes("Extract decisions")); return { output: json, receipt };
  }));
  await runner(1);
  assert.equal(calls, 5);
  const b = s.state().books[0];
  assert.equal(b.runs[0].status, "failed"); // missing case must not hallucinate Maya/Friday
  assert.equal(b.runs[0].steps.length, 5);
  assert.ok(b.runs[0].steps.every(e => e.phase === "checked"));
  await s.act("save", { document: { ...meetingPilot.document, title: "new" } }, bind);
  assert.equal((view(s.state()).books[0] as any).verifiedRunId, null);
});
test("ambiguous provider timeout is quarantined, never automatically replayed", async () => {
  const s = setup(); await ready(s); let calls = 0;
  const runner = createRunner(s.repo, async () => route(async () => { calls++; throw Error("timeout"); }));
  await runner(1); await runner(1);
  assert.equal(calls, 1);
  assert.equal(s.state().books[0].runs[0].status, "uncertain");
});
test("cancel during generation retains response without marking run passed", async () => {
  const s = setup(), bind = await ready(s);
  const runner = createRunner(s.repo, async () => route(async () => {
    const runId = s.state().books[0].runs[0].id;
    await s.act("control", { runId, command: "cancel" }, bind);
    await assert.rejects(() => s.act("run", { mode: "manual", input: "overlap" }, bind));
    return { output: json, receipt };
  }));
  await runner(1);
  assert.equal(s.state().books[0].runs[0].status, "cancelled");
  assert.equal(s.state().books[0].runs[0].steps[0].output, json);
});
test("invalid provider receipt quarantines but does not discard the received output", async () => {
  const s = setup(); await ready(s); let calls = 0;
  const runner = createRunner(s.repo, async () => route(async () => {
    calls++; return { output: json, receipt: { ...receipt, model: "wrong-model" } };
  }));
  await runner(1); await runner(1);
  assert.equal(calls, 1);
  const run = s.state().books[0].runs[0];
  assert.equal(run.status, "uncertain"); assert.equal(run.steps[0].output, json);
  assert.equal(run.steps[0].receipt, undefined);
});
export { setup, ready, route, receipt };
