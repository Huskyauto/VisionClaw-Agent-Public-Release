import { PLAYBOOK_CONFIG, type Playbook, type Run } from "../../shared/playbooks";
import { digest } from "./core";

/** Recompute from the actual queued subject, including source bytes, not a
 * caller-provided digest. Mutable lease/cost/checkpoint fields are excluded. */
export function ownerBudgetSubject(book: Playbook, run: Run): string {
  const failedRunId = (run.auxiliary as { failedRunId?: unknown } | undefined)?.failedRunId ?? null;
  const failed = run.operation === "correction" ? book.runs.find(r => r.id === failedRunId) : undefined;
  const failedSuite = failed ? book.suites.find(s => s.id === failed.suiteId) : undefined;
  return digest({
    purpose: "playbook-run-v1", tenantId: 1, bookId: book.id, runId: run.id,
    parentId: run.parentId, operation: run.operation, identity: run.identity,
    revisionId: run.revisionId, suiteId: run.suiteId, input: run.input ?? null,
    revision: book.revisions.find(r => r.id === run.revisionId)?.document ?? null,
    suite: book.suites.find(s => s.id === run.suiteId)?.suite ?? null,
    failedRunId,
    correctionSource: failed ? {
      id: failed.id, identity: failed.identity, revisionId: failed.revisionId, suiteId: failed.suiteId,
      suite: failedSuite?.suite ?? null,
      // Keep this projection aligned with the correction prompt's visibility
      // and consumed bytes. Lease/cost/checkpoint bookkeeping is not a source.
      failures: failed.steps.filter(e =>
        failedSuite?.suite.cases.find(c => c.id === e.caseId)?.category !== "held_out")
        .map(e => ({ caseId: e.caseId, stepId: e.stepId, output: e.output, checks: e.checks })),
    } : null,
    limits: PLAYBOOK_CONFIG,
  });
}
