import { z } from "zod";
import { playbookSchema, suiteSchema, unsupportedSteps, PLAYBOOK_CONFIG,
  type PlaybookWorkspace, type Playbook, type Run } from "../../shared/playbooks";
import { owner, uid, now, digest, revise, current, identity, currentIdentity, verifiedRun,
  PlaybookError, safeText, safeObject } from "./core";
import { applyLaunch, launchStatus, launchProof } from "./launch";
import { applyInspection } from "./inspection";
import { captureOwnerBudgetReceipt } from "../lib/tenant-context";
import { ownerBudgetSubject } from "./owner-budget";

const actionSchema = z.object({
  action: z.enum(["enable", "create", "save", "suite", "archive", "run", "convert",
    "propose", "approve", "control", "export", "drive", "launch", "inspection"]),
  bookId: z.string().uuid().optional(), expectedRevisionId: z.string().uuid().optional(),
  expectedSuiteId: z.string().uuid().nullable().optional(),
  data: z.record(z.string(), z.unknown()).default({}),
}).strict();
export type Action = z.infer<typeof actionSchema>;
export const parseAction = (input: unknown) => actionSchema.parse(input);
const activeStatuses = ["queued", "running", "paused", "waiting"];
function outstanding(r: Run) {
  return r.status === "uncertain" || r.lease && (r.leaseUntil ?? 0) > Date.now() ||
    r.steps.some(e => e.phase === "claimed") && !(r.auxiliary as any)?.ownerReconciliation;
}
export function bookFor(state: PlaybookWorkspace, id: unknown): Playbook {
  const book = state.books.find(b => b.id === id);
  if (!book) throw new PlaybookError("Playbook not found", 404);
  return book;
}
export function runFor(book: Playbook, id: unknown): Run {
  const run = book.runs.find(r => r.id === id);
  if (!run) throw new PlaybookError("Run not found", 404);
  return run;
}
export function expected(book: Playbook, action: Action, withSuite = false) {
  if (action.expectedRevisionId !== book.currentRevisionId ||
    withSuite && action.expectedSuiteId !== book.currentSuiteId)
    throw new PlaybookError("The playbook or suite changed. Reload before approving this operation.");
}
function roomForRun(state: PlaybookWorkspace) {
  if (state.books.some(b => b.runs.some(r => activeStatuses.includes(r.status) || outstanding(r))))
    throw new PlaybookError("An existing run is active, draining or uncertain. Finish or reconcile it before starting another.");
  if (state.books.reduce((n, b) => n + b.runs.length, 0) >= 150)
    throw new PlaybookError("Run retention limit reached; evidence has not been deleted.");
}
export function addRun(state: PlaybookWorkspace, book: Playbook, operation: Run["operation"],
  input?: string, parentId?: string, auxiliary?: unknown) {
  if (!state.enabled) throw new PlaybookError("Enable draft execution first. No model request was sent.");
  if (book.archived) throw new PlaybookError("Restore this archived playbook first.");
  roomForRun(state);
  const { revision, suite } = current(book);
  const unsupported = unsupportedSteps(revision.document);
  if (["suite", "manual"].includes(operation) && unsupported.length)
    throw new PlaybookError(`Blocked: ${unsupported.join("; ")}`);
  if (operation === "suite" && !suite?.reviewed) throw new PlaybookError("Save and explicitly review a complete suite first.");
  const id = uid();
  const run: Run = { id, operation, revisionId: revision.id,
    suiteId: operation === "suite" || operation === "correction" ? suite?.id ?? null : null,
    identity: identity(revision.digest, operation === "suite" || operation === "correction" ? suite?.digest ?? null : null, operation),
    parentId: parentId ?? id, status: "queued", createdAt: now(), updatedAt: now(),
    steps: [], calls: 0, cashReservedCents: 0, ...(input !== undefined ? { input } : {}), auxiliary };
  run.ownerBudgetAuthorization = captureOwnerBudgetReceipt(ownerBudgetSubject(book, run));
  book.runs.push(run);
  return run;
}
/** All transitions execute under the repository's tenant transaction lock. */
export function applyAction(tenant: number, state: PlaybookWorkspace, a: Action) {
  owner(tenant);
  const data = a.data;
  if (a.action === "enable") {
    state.enabled = z.boolean().parse(data.enabled);
    if (!state.enabled) for (const b of state.books) for (const r of b.runs)
      if (["queued", "running", "waiting"].includes(r.status)) {
        r.status = "paused"; r.updatedAt = now();
        r.error = "Owner paused execution; any in-flight response is retained, never replayed automatically.";
      }
    return;
  }
  if (a.action === "create") {
    if (state.books.length >= 25) throw new PlaybookError("25-playbook retention limit reached; no history was deleted.");
    const revision = revise(playbookSchema.parse(data.document));
    const suite = data.suite ? safeObject(suiteSchema.parse(data.suite)) : null;
    const suiteVersion = suite ? { id: uid(), digest: digest(suite), suite, createdAt: now(), reviewed: false } : null;
    state.books.push({ id: uid(), archived: false, source: safeText(data.source ?? ""),
      revisions: [revision], currentRevisionId: revision.id,
      suites: suiteVersion ? [suiteVersion] : [], currentSuiteId: suiteVersion?.id ?? null,
      runs: [], corrections: [], exports: [] });
    return;
  }
  const b = bookFor(state, a.bookId);
  if (a.action === "inspection") {
    // Revocation stays available even when a book is archived or stale.
    if (data.operation !== "revoke") expected(b, a, true);
    applyInspection(b, data); return;
  }
  if (a.action === "archive") {
    b.archived = z.boolean().parse(data.archived);
    if (b.archived) for (const r of b.runs) if (activeStatuses.includes(r.status)) {
      r.status = "cancelled"; r.error = "Playbook archived by owner"; r.updatedAt = now();
    }
    return;
  }
  if (b.archived && !["control"].includes(a.action)) throw new PlaybookError("Restore this archived playbook first.");
  if (a.action === "launch") {
    expected(b, a, true);
    applyLaunch(b, data);
  } else if (a.action === "save") {
    expected(b, a);
    if (b.revisions.length >= 100) throw new PlaybookError("Revision retention limit reached");
    const r = revise(playbookSchema.parse(data.document));
    b.revisions.push(r); b.currentRevisionId = r.id;
  } else if (a.action === "suite") {
    expected(b, a, true);
    z.literal(true).parse(data.reviewed);
    if (b.suites.length >= 100) throw new PlaybookError("Suite retention limit reached");
    const suite = safeObject(suiteSchema.parse(data.suite));
    const s = { id: uid(), digest: digest(suite), suite, createdAt: now(), reviewed: true };
    b.suites.push(s); b.currentSuiteId = s.id;
  } else if (a.action === "run") {
    expected(b, a, true);
    const mode = z.enum(["suite", "manual"]).parse(data.mode);
    addRun(state, b, mode, mode === "manual" ? z.string().min(1).parse(safeText(data.input, 16000)) : undefined);
  } else if (a.action === "convert") {
    expected(b, a);
    const source = z.string().min(1).parse(safeText(data.source));
    b.source = source;
    addRun(state, b, "convert", source);
  } else if (a.action === "propose") {
    const failed = runFor(b, data.runId);
    if (failed.operation !== "suite" || failed.status !== "failed" || failed.identity !== currentIdentity(b))
      throw new PlaybookError("Corrections require a failed suite for the exact current version.");
    if (b.runs.filter(r => r.parentId === failed.parentId && r.operation === "correction").length >= 2)
      throw new PlaybookError("Two correction rounds consumed. Retained evidence is ready for manual review.");
    if (b.corrections.some(c => c.runId === failed.id)) throw new PlaybookError("A proposal already exists for this run.");
    addRun(state, b, "correction", undefined, failed.parentId, { failedRunId: failed.id });
  } else if (a.action === "approve") {
    expected(b, a, true);
    const c = b.corrections.find(c => c.id === data.correctionId);
    if (!c || c.status !== "proposed" || c.afterDigest !== data.afterDigest ||
      c.revisionId !== b.currentRevisionId || c.suiteId !== b.currentSuiteId ||
      c.beforeDigest !== current(b).revision.digest) throw new PlaybookError("Correction approval is stale or does not match the exact diff.");
    const failed = runFor(b, c.runId);
    const r = revise(playbookSchema.parse(c.after));
    if (r.digest !== c.afterDigest) throw new PlaybookError("Correction bytes changed");
    b.revisions.push(r); b.currentRevisionId = r.id;
    c.status = "approved"; c.approvedRevisionId = r.id;
    addRun(state, b, "suite", undefined, failed.parentId);
  } else if (a.action === "control") {
    const r = runFor(b, data.runId);
    const command = z.enum(["pause", "cancel", "resume", "confirm_stopped"]).parse(data.command);
    if (command === "confirm_stopped") {
      if (r.status !== "uncertain" || r.lease && (r.leaseUntil ?? 0) > Date.now())
        throw new PlaybookError("Only a non-running uncertain operation may be reconciled.");
      z.literal("I confirmed the provider operation has stopped").parse(data.confirmation);
      const note = z.string().min(10).max(2000).parse(safeText(data.note, 4000));
      r.status = "cancelled";
      delete r.lease; delete r.leaseUntil;
      r.auxiliary = { ...r.auxiliary as any, ownerReconciliation: { at: now(), note, outcome: "confirmed_stopped" } };
      r.error = "Owner attested that the provider operation stopped. Unknown output was not regenerated or certified.";
      r.updatedAt = now(); return;
    }
    if (["passed", "failed", "blocked", "uncertain", "cancelled"].includes(r.status))
      throw new PlaybookError("This terminal run cannot be replayed. Inspect its retained evidence.");
    if (command === "resume") {
      if (!state.enabled || b.archived) throw new PlaybookError("Enable execution and restore this playbook first.");
      if (r.lease && (r.leaseUntil ?? 0) > Date.now())
        throw new PlaybookError("A worker is still finishing its bounded operation. Wait for its checkpoint.");
      if (r.steps.some(s => s.phase === "claimed")) {
        r.status = "uncertain"; r.error = "An operation may already have run; no automatic replay.";
      } else {
        if (state.books.some(x => x.runs.some(y => y.id !== r.id && (activeStatuses.includes(y.status) || outstanding(y)))))
          throw new PlaybookError("Another run is active.");
        r.status = "queued"; delete r.error;
        r.ownerBudgetAuthorization = captureOwnerBudgetReceipt(ownerBudgetSubject(b, r));
      }
    } else { r.status = command === "pause" ? "paused" : "cancelled"; r.error = `Owner requested ${command}`; }
    r.updatedAt = now();
  }
}
export function view(state: PlaybookWorkspace) {
  return { ...state, books: state.books.map(b => ({ ...b, currentIdentity: currentIdentity(b),
    runs: b.runs.map(({ ownerBudgetAuthorization: _authorization, ...run }) => run),
    launchStatus: launchStatus(b), launchProof: launchProof(b),
    verifiedRunId: verifiedRun(b)?.id ?? null, unsupported: unsupportedSteps(current(b).revision.document),
    limits: PLAYBOOK_CONFIG })) };
}
