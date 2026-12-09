import { test } from "node:test";
import assert from "node:assert/strict";
import { makeBundle, verifyBundle } from "../../server/playbooks/exports";
import { meetingPilot } from "../../shared/playbooks";
import { digest, revise, identity } from "../../server/playbooks/core";

test("exports refuse invented worked examples and unrelated receipts", () => {
  const rev = revise(meetingPilot.document), suite = { id: "s", suite: meetingPilot.suite,
    digest: digest(meetingPilot.suite), createdAt: rev.createdAt, reviewed: true };
  const book: any = { id: "b", archived: false, revisions: [rev], suites: [suite],
    currentRevisionId: rev.id, currentSuiteId: suite.id, runs: [], corrections: [] };
  assert.throws(() => makeBundle(book, "nonexistent"));
  const run: any = { id: "r", operation: "suite", status: "passed", revisionId: rev.id,
    suiteId: suite.id, identity: identity(rev.digest, suite.digest), parentId: "r",
    steps: [], createdAt: rev.createdAt };
  book.runs.push(run);
  assert.throws(() => makeBundle(book, run.id));
});
test("corrupt ZIP bytes cannot pass a download integrity check", () => {
  assert.throws(() => verifyBundle(Buffer.from("not a zip")));
});
