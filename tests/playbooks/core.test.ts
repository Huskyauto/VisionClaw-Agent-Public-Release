import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { meetingPilot, emptyWorkspace } from "../../shared/playbooks";
import { checksFor, digest, identity, revise, safeText } from "../../server/playbooks/core";
import { ownerBudgetSubject } from "../../server/playbooks/owner-budget";
import { signOwnerBudgetReceipt, verifyOwnerBudgetReceipt } from "../../server/lib/owner-budget-receipt";

test("correction budget authorization binds failed output, checks and suite visibility, not only the failed ID", () => {
  process.env.SESSION_SECRET = "offline-correction-budget-source-binding-fixture";
  const failed: any = { id: "failed", operation: "suite", identity: "failed-identity", suiteId: "suite",
    status: "failed", steps: [{ caseId: "normal", stepId: "draft", output: "old evidence",
      checks: [{ label: "required", passed: false }] }] };
  const correction: any = { id: "correction", operation: "correction", parentId: failed.id,
    revisionId: "revision", suiteId: "suite", identity: "correction-identity", auxiliary: { failedRunId: failed.id } };
  const book: any = { id: "book", revisions: [{ id: "revision", document: meetingPilot.document }],
    suites: [{ id: "suite", suite: { cases: [{ id: "normal", category: "normal" }] } }],
    runs: [failed, correction] };
  const before = ownerBudgetSubject(book, correction), receipt = signOwnerBudgetReceipt(before);
  assert.ok(verifyOwnerBudgetReceipt(receipt, before));
  for (const change of [
    (b: any) => { b.runs[0].steps[0].output = "new evidence"; },
    (b: any) => { b.runs[0].steps[0].checks[0].passed = true; },
    (b: any) => { b.suites[0].suite.cases[0].category = "held_out"; },
    (b: any) => { b.runs[0].identity = "other-failed-identity"; },
  ]) {
    const changed = structuredClone(book); change(changed);
    const after = ownerBudgetSubject(changed, changed.runs[1]);
    assert.notEqual(after, before);
    assert.equal(verifyOwnerBudgetReceipt(receipt, after), false);
  }
  delete process.env.SESSION_SECRET;
});

test("checks are deterministic, invalid JSON and incomplete arrays fail", () => {
  assert.equal(checksFor("{}", meetingPilot.document.checks).every(c => c.passed), false);
  assert.equal(checksFor('{"decisions":[],"actions":[],"owners":[],"deadlines":[],"unresolved_questions":[]}',
    meetingPilot.document.checks).every(c => c.passed), true);
});
test("revision clones do not mutate prior evidence; config is part of identity", () => {
  const d = structuredClone(meetingPilot.document), r = revise(d);
  d.title = "changed";
  assert.notEqual(r.document.title, d.title);
  assert.notEqual(identity(r.digest, "suite-a"), identity(r.digest, "suite-b"));
  assert.equal(digest({ a: 1, b: 2 }), digest({ b: 2, a: 1 }));
  assert.equal(emptyWorkspace().enabled, false);
});
test("input storage rejects secrets, oversize and binary data", () => {
  assert.throws(() => safeText("sk-" + "z".repeat(30)));
  assert.throws(() => safeText("x".repeat(65537)));
  assert.throws(() => safeText("abc\0def"));
});
test("browser DOM operations never reference the playbook document state", () => {
  const source = readFileSync(new URL("../../client/src/pages/playbook-builder.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /(?<!window\.)\bdocument\.(?:createElement|addEventListener|removeEventListener|body)\b/);
  assert.match(source, /window\.document\.createElement/);
  assert.match(source, /Review mode: create and edit safely/);
  const row = source.slice(source.indexOf("function RunRow"), source.indexOf("function Evidence"));
  assert.doesNotMatch(row, /\bsetConversionResult\b/);
  assert.match(row, /onApply=\{onStageConversion\}/);
});
test("source-owned guide stays importable and is not provisioned into customer catalogs", () => {
  const refresh = readFileSync(new URL("../../scripts/agent-knowledge-refresh.ts", import.meta.url), "utf8");
  assert.match(refresh, /import \{ PLAYBOOK_AGENT_GUIDE \} from "\.\.\/server\/playbooks\/guide"/);
  assert.match(refresh, /b\.title === PLAYBOOK_AGENT_GUIDE\.title && tenantId !== ADMIN_TENANT_ID\) continue/);
});
