import { z } from "zod";
import { PLAYBOOK_CONFIG, PLAYBOOK_EVALUATOR, PLAYBOOK_RUNTIME, type Playbook,
  type InspectionRecipient } from "../../shared/playbooks";
import { owner, uid, now, current, verifiedRun, shaBytes, PlaybookError } from "./core";
import { verifyBundle } from "./exports";
import { launchStatus } from "./launch";
import type { Repository } from "./store";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const recipient = z.discriminatedUnion("channel", [
  z.object({ channel: z.literal("api_key"), apiKeyId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }).strict(),
  z.object({ channel: z.literal("felix") }).strict(),
]);
export const inspectionRequest = z.object({ bookId: z.string().uuid(), exportId: z.string().uuid(),
  sha256: hash, grantId: z.string().uuid() }).strict();
const grantAction = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("grant"), exportId: z.string().uuid(), sha256: hash,
    recipient, confirmation: z.literal("Allow read-only inspection of this exact package") }).strict(),
  z.object({ operation: z.literal("revoke"), grantId: z.string().uuid() }).strict(),
]);
function latest(book: Playbook) {
  const run = verifiedRun(book);
  const record = run && book.exports.findLast(e => e.identity === run.identity && e.runId === run.id);
  if (!run || !record || book.archived) throw new PlaybookError("Current reviewed package unavailable", 404);
  return { run, record };
}
/** Called only inside owner-authenticated, CSRF-protected workspace actions. */
export function applyInspection(book: Playbook, raw: Record<string, unknown>) {
  const action = grantAction.parse(raw);
  if (action.operation === "revoke") {
    const grant = book.inspectionGrants?.find(g => g.id === action.grantId);
    if (!grant) throw new PlaybookError("Inspection grant not found", 404);
    grant.revokedAt ??= now(); return;
  }
  const { record } = latest(book);
  if (action.exportId !== record.id || action.sha256 !== record.sha256)
    throw new PlaybookError("Package changed; reload before granting inspection");
  if (book.inspectionGrants?.some(g => !g.revokedAt && Date.parse(g.expiresAt) > Date.now() &&
    g.exportId === record.id && g.sha256 === record.sha256 &&
    g.recipient.channel === action.recipient.channel &&
    (g.recipient.channel === "felix" || action.recipient.channel === "api_key" &&
      g.recipient.apiKeyId === action.recipient.apiKeyId))) return;
  if ((book.inspectionGrants?.length ?? 0) >= 50) throw new PlaybookError("Inspection grant history limit reached");
  (book.inspectionGrants ??= []).push({ id: uid(), exportId: record.id, sha256: record.sha256,
    identity: record.identity, recipient: action.recipient, createdAt: now(),
    expiresAt: new Date(Date.now() + 7 * 86400000).toISOString() });
}
function authorized(book: Playbook, who: InspectionRecipient, request: z.infer<typeof inspectionRequest>) {
  const { run, record } = latest(book);
  const grant = book.inspectionGrants?.find(g => g.id === request.grantId);
  if (!grant || grant.revokedAt || !(Date.parse(grant.expiresAt) > Date.now()) ||
    grant.recipient.channel !== who.channel ||
    who.channel === "api_key" && (grant.recipient.channel !== "api_key" || grant.recipient.apiKeyId !== who.apiKeyId) ||
    grant.exportId !== record.id || grant.sha256 !== record.sha256 || grant.identity !== record.identity ||
    request.exportId !== record.id || request.sha256 !== record.sha256)
    throw new PlaybookError("Inspection not authorized for this exact current package", 404);
  return { run, record, grant };
}
/** Exact allowlisted data projection, not raw ZIP, fix-log text or source notes.
 * Recheck grant after the artifact read so concurrent revocation cannot reuse
 * the earlier authorization snapshot. No callback mutates workspace state. */
export async function inspectPackage(tenant: number, principal: InspectionRecipient, raw: unknown,
  repository?: Repository) {
  owner(tenant);
  const who = recipient.parse(principal), request = inspectionRequest.parse(raw);
  const repo = repository ?? (await import("./store")).repository;
  const getBook = (books: Playbook[]) => {
    const book = books.find(b => b.id === request.bookId);
    if (!book) throw new PlaybookError("Inspection not authorized for this exact current package", 404);
    return book;
  };
  await repo.update(tenant, s => { authorized(getBook(s.books), who, request); });
  const artifact = await repo.artifact(tenant, request.bookId, request.exportId);
  if (artifact.id !== request.exportId || artifact.bookId !== request.bookId ||
    artifact.sha256 !== request.sha256 || shaBytes(artifact.data) !== request.sha256)
    throw new PlaybookError("Package integrity verification failed", 503);
  const manifest = verifyBundle(artifact.data);
  return repo.update(tenant, state => {
    const book = getBook(state.books), { run, record, grant } = authorized(book, who, request);
    const { revision, suite } = current(book);
    if (!suite || manifest.identity !== record.identity || manifest.revisionDigest !== revision.digest ||
      manifest.suiteDigest !== suite.digest || manifest.runtime !== PLAYBOOK_RUNTIME ||
      manifest.evaluator !== PLAYBOOK_EVALUATOR || artifact.data.length !== record.bytes)
      throw new PlaybookError("Package identity verification failed", 503);
    const family = book.runs.filter(r => r.parentId === run.parentId);
    const launch = launchStatus(book);
    // Do not forward free-form platform names, evidence notes, check labels,
    // case IDs, model strings, instruction diffs or archive paths.
    const blockers = launch.blockers.map(b => b.startsWith("Record a successful exact-package platform test:")
      ? "Exact-package platform attestation missing." : b);
    return { protocol: "playbook-inspection-v1", readOnly: true, bookId: book.id,
      grantId: grant.id, expiresAt: grant.expiresAt, exportId: record.id, sha256: record.sha256,
      manifest: { format: "visionclaw-playbook-package-v1", identity: record.identity,
        revisionDigest: revision.digest, suiteDigest: suite.digest, runtime: PLAYBOOK_RUNTIME,
        evaluator: PLAYBOOK_EVALUATOR, config: PLAYBOOK_CONFIG,
        requiredEntryHashes: Object.fromEntries(["01-playbook.md", "03-worked-example.md", "04-fix-log.md", "evidence.json"]
          .map(name => [name, hash.parse(manifest.hashes[name])])) },
      tests: { runId: run.id, caseCount: suite.suite.cases.length,
        checkedSteps: run.steps.filter(e => e.phase === "checked").length,
        passedChecks: run.steps.reduce((n, e) => n + (e.checks?.filter(c => c.passed).length ?? 0), 0),
        scope: "Named deterministic checks on retained synthetic cases, not hosted-platform or customer quality." },
      fixLog: { familyRuns: family.length, failedSuiteRuns: family.filter(r => r.operation === "suite" && r.status === "failed").length,
        proposedCorrections: book.corrections.filter(c => family.some(r => r.id === c.runId)).length,
        rawTextWithheld: true },
      launch: { ownerApproved: launch.ready, blockers, ownerAttestationsOnly: true },
      limitations: ["Private summary only; source, examples, run outputs, notes and skill instructions withheld.",
        "Inspection grants no run, edit, approval, installation, dispatch, listing or payment authority."],
    };
  });
}
