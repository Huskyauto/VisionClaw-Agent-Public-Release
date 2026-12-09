import { test } from "node:test";
import assert from "node:assert/strict";
import { launchStatus } from "../../server/playbooks/launch";
import { launchProof } from "../../server/playbooks/launch";
import { emptyWorkspace, meetingPilot } from "../../shared/playbooks";
import { applyAction } from "../../server/playbooks/actions";
import { parseAction } from "../../server/playbooks/actions";
import { digest, identity, revise } from "../../server/playbooks/core";
import type { Playbook } from "../../shared/playbooks";
import { randomUUID } from "node:crypto";

export const offer = {
  title: "Meeting action draft kit", buyer: "Small business meeting facilitators",
  problem: "Meeting notes often omit accountable follow-ups.",
  outcome: "Draft actions while flagging missing owners and deadlines.",
  listingWords: "A draft-only meeting note worksheet and reusable skill. Review before use.",
  prerequisites: "A compatible Claude setup and plain-text meeting notes.",
  limitations: "No messages are sent. Synthetic examples are not customer results.",
  licenseAndSupport: "Internal business use; no resale. Support scope must be reviewed.",
  priceCents: 900, platforms: ["Claude"],
};

test("a private draft is never marked commercially approved by default", () => {
  const state = emptyWorkspace();
  applyAction(1, state, { action: "create", data: { document: meetingPilot.document } });
  const status = launchStatus(state.books[0]);
  assert.equal(status.ready, false);
  assert.ok(status.blockers.includes("Save an offer brief."));
  assert.ok(status.blockers.some(x => x.includes("suite")));
});
test("saving a brief is owner-only, version-bound and never an approval or model call", () => {
  const state = emptyWorkspace();
  applyAction(1, state, { action: "create", data: { document: meetingPilot.document } });
  const b = state.books[0];
  const a = parseAction({ action: "launch", bookId: b.id,
    expectedRevisionId: b.currentRevisionId, expectedSuiteId: null,
    data: { operation: "plan", version: 0, plan: offer } });
  assert.throws(() => applyAction(2, state, a), /Owner/);
  applyAction(1, state, a);
  assert.equal(b.launch?.plan?.priceCents, 900);
  assert.equal(b.launch?.version, 1);
  assert.equal(b.runs.length, 0);
  assert.equal(state.enabled, false);
  assert.equal(launchStatus(b).ready, false);
  assert.throws(() => applyAction(1, state, a), /changed/);
});

function testedBook(): Playbook {
  const revision = revise(meetingPilot.document);
  const suite = { id: randomUUID(), suite: meetingPilot.suite, digest: digest(meetingPilot.suite),
    reviewed: true, createdAt: revision.createdAt };
  const id = identity(revision.digest, suite.digest), runId = randomUUID();
  return { id: randomUUID(), archived: false, source: "", revisions: [revision], suites: [suite],
    currentRevisionId: revision.id, currentSuiteId: suite.id, corrections: [],
    runs: [{ id: runId, revisionId: revision.id, suiteId: suite.id, identity: id,
      operation: "suite", status: "passed", parentId: runId, calls: 5, cashReservedCents: 0,
      createdAt: revision.createdAt, updatedAt: revision.createdAt,
      steps: suite.suite.cases.map(c => ({ key: c.id, caseId: c.id, stepId: "extract",
        phase: "checked", startedAt: revision.createdAt, output: "synthetic retained output",
        receipt: { route: "offline-fixture", model: "offline", inputTokens: 1, outputTokens: 1,
          usageStatus: "reported", cashCents: 0 }, checks: [{ label: "offline fixture", passed: true }] })) }],
    exports: [{ id: randomUUID(), runId, identity: id, sha256: "a".repeat(64), bytes: 100, createdAt: revision.createdAt }] };
}
function context() {
  const book = testedBook();
  const state = { ...emptyWorkspace(), books: [book] };
  const act = (data: Record<string, unknown>) => applyAction(1, state, parseAction({
    action: "launch", bookId: book.id, expectedRevisionId: book.currentRevisionId,
    expectedSuiteId: book.currentSuiteId, data: { version: book.launch?.version ?? 0, ...data },
  }));
  return { book, state, act };
}
test("launch approval requires exact export platform evidence, human review and exact offer approval", () => {
  const { book, act } = context();
  act({ operation: "plan", plan: offer });
  const approve = () => act({ operation: "approve", targetDigest: launchStatus(book).targetDigest ?? "f".repeat(64),
    confirmation: "I approve this exact offer and price" });
  assert.throws(approve, /platform|review/i);
  act({ operation: "platform", platform: "Claude", exportId: book.exports[0].id, passed: true,
    environment: "Offline fixture of reviewer workflow, not a hosted run.",
    evidence: "Synthetic owner attestation for regression testing only.", attested: true });
  assert.equal(launchStatus(book).ready, false);
  const review = { operation: "quality", targetDigest: launchStatus(book).qualityTarget, passed: true,
    outcome: "Synthetic reviewer checked the stated deliverable.",
    accuracy: "Synthetic reviewer compared every owner and deadline.",
    usability: "Synthetic reviewer followed the exported instructions only.",
    rights: "Synthetic inputs and original words; no customer data.", attested: true };
  act(review);
  act({ operation: "approve", targetDigest: launchStatus(book).targetDigest,
    confirmation: "I approve this exact offer and price" });
  assert.equal(launchStatus(book).ready, true);
  assert.equal(book.launch?.platformTests[0].reviewer, "owner_attestation");
  act({ operation: "withdraw" });
  assert.equal(launchStatus(book).ready, false);
});
function reviewed() {
  const f = context();
  f.act({ operation: "plan", plan: offer });
  f.act({ operation: "platform", platform: "Claude", exportId: f.book.exports[0].id,
    passed: true, environment: "Synthetic test environment only.",
    evidence: "Synthetic evidence for a test, not a live customer run.", attested: true });
  f.act({ operation: "quality", targetDigest: launchStatus(f.book).qualityTarget, passed: true,
    outcome: "Reviewed the requested draft output.",
    accuracy: "Compared the output with the source facts.",
    usability: "Followed the package without hidden setup.",
    rights: "Original synthetic input and original instructions.", attested: true });
  f.act({ operation: "approve", targetDigest: launchStatus(f.book).targetDigest,
    confirmation: "I approve this exact offer and price" });
  return f;
}
test("failed platform retest, edited offer, new export and later failed suite invalidate approval", () => {
  const f = reviewed();
  f.act({ operation: "platform", platform: "Claude", exportId: f.book.exports[0].id,
    passed: false, environment: "Synthetic failed retest environment.",
    evidence: "Reviewer could not reproduce the promised draft.", attested: true });
  assert.equal(launchStatus(f.book).ready, false);
  for (const edit of [
    (b: Playbook) => b.exports.push({ ...b.exports[0], id: randomUUID(), sha256: "b".repeat(64) }),
    (b: Playbook) => b.runs.push({ ...b.runs[0], id: randomUUID(), status: "failed" }),
    (b: Playbook) => { b.archived = true; },
  ]) {
    const { book } = reviewed();
    edit(book);
    assert.equal(launchStatus(book).ready, false);
  }
  const g = reviewed();
  g.act({ operation: "plan", plan: { ...offer, priceCents: 1900 } });
  assert.equal(launchStatus(g.book).ready, false);
  g.act({ operation: "plan", plan: offer });
  assert.equal(launchStatus(g.book).ready, false, "reverting words must not resurrect approval");
});
test("forged evidence, unclaimed platforms, negative prices and missing attestations refuse without approval", () => {
  const { book, act } = context();
  for (const priceCents of [-1, "900", NaN, 9.5, Infinity]) {
    assert.throws(() => act({ operation: "plan", plan: { ...offer, priceCents } }));
  }
  assert.throws(() => act({ operation: "plan", plan: { ...offer, platforms: ["Claude", "claude"] } }));
  act({ operation: "plan", plan: offer });
  const record = { operation: "platform", platform: "Claude", exportId: book.exports[0].id, passed: true,
    environment: "Synthetic environment for negative tests.", evidence: "Synthetic test evidence only.", attested: true };
  assert.throws(() => act({ ...record, exportId: randomUUID() }), /exact/);
  assert.throws(() => act({ ...record, platform: "ChatGPT" }), /exact/);
  assert.throws(() => act({ ...record, attested: false }));
  assert.throws(() => act({ ...record, independentVerified: true }));
  assert.throws(() => act({ operation: "quality", targetDigest: "f".repeat(64), passed: true,
    outcome: "Tests still missing evidence.", accuracy: "Tests still missing evidence.",
    usability: "Tests still missing evidence.", rights: "Tests still missing evidence.", attested: true }));
  assert.equal(book.launch?.platformTests.length, 0);
});
test("private proof contains exact offer and scoped evidence, never raw source or generated outputs", () => {
  const { book } = reviewed();
  book.source = "PRIVATE_SOURCE_SENTINEL";
  book.runs[0].steps[0].output = "PRIVATE_OUTPUT_SENTINEL";
  const proof = launchProof(book);
  assert.ok(proof.includes("USD 9.00"));
  assert.ok(proof.includes("OWNER ATTESTATIONS"));
  assert.ok(proof.includes(book.exports[0].sha256));
  assert.ok(proof.includes("not independent certification"));
  assert.equal(proof.includes("PRIVATE_SOURCE_SENTINEL"), false);
  assert.equal(proof.includes("PRIVATE_OUTPUT_SENTINEL"), false);
});
