import { z } from "zod";
import type { Playbook } from "../../shared/playbooks";
import { offerPlanSchema, type LaunchStatus } from "../../shared/playbook-launch";
import { verifiedRun, safeObject, PlaybookError, now, uid, digest, currentIdentity } from "./core";

const note = z.string().trim().min(10).max(2000);
const common = { version: z.number().int().min(0) };
const launchAction = z.discriminatedUnion("operation", [
  z.object({ ...common, operation: z.literal("plan"), plan: offerPlanSchema }).strict(),
  z.object({ ...common, operation: z.literal("platform"), platform: z.string().trim().min(2).max(80),
    exportId: z.string().uuid(), passed: z.boolean(), environment: note, evidence: note,
    attested: z.literal(true) }).strict(),
  z.object({ ...common, operation: z.literal("quality"), targetDigest: z.string().length(64),
    passed: z.boolean(), outcome: note, accuracy: note, usability: note, rights: note,
    attested: z.literal(true) }).strict(),
  z.object({ ...common, operation: z.literal("approve"), targetDigest: z.string().length(64),
    confirmation: z.literal("I approve this exact offer and price") }).strict(),
  z.object({ ...common, operation: z.literal("withdraw") }).strict(),
]);
function evidence(book: Playbook) {
  const blockers: string[] = [];
  const launch = book.launch, plan = launch?.plan, run = verifiedRun(book);
  if (book.archived) blockers.push("Restore this archived playbook.");
  if (!plan) blockers.push("Save an offer brief.");
  if (!run) blockers.push("Pass a complete suite for the current version.");
  const artifact = run ? book.exports.findLast(e => e.runId === run.id && e.identity === run.identity) : undefined;
  if (!artifact) blockers.push("Export the current passing version for a reviewer to test.");
  const tests = (plan?.platforms ?? []).map(platform => {
    const record = launch?.platformTests.findLast(t => t.platform === platform &&
      t.exportId === artifact?.id && t.sha256 === artifact?.sha256);
    if (!record?.passed) blockers.push(`Record a successful exact-package platform test: ${platform}.`);
    return record ?? null;
  });
  const qualityTarget = plan && artifact ? digest({ standard: "owner-launch-review-v1",
    revisionId: book.currentRevisionId, suiteId: book.currentSuiteId, planVersion: launch!.plans.length,
    identity: currentIdentity(book), runId: run!.id, exportId: artifact.id, sha256: artifact.sha256,
    plan, platformTests: tests }) : null;
  return { blockers, artifact, qualityTarget };
}
export function launchStatus(book: Playbook): LaunchStatus {
  const { blockers, artifact, qualityTarget } = evidence(book);
  const review = book.launch?.qualityReviews.findLast(r => r.targetDigest === qualityTarget);
  if (!review?.passed) blockers.push("Record a passing human outcome, accuracy, usability and rights review.");
  const targetDigest = qualityTarget && review?.passed ? digest({ qualityTarget, review }) : null;
  const approval = book.launch?.approvals.at(-1);
  const approved = targetDigest !== null && approval?.kind === "approved" && approval.targetDigest === targetDigest;
  if (!approved) blockers.push("Approve the exact offer, package and USD price.");
  return { ready: blockers.length === 0, blockers, version: book.launch?.version ?? 0,
    targetDigest, qualityTarget, exportId: artifact?.id ?? null };
}
export function applyLaunch(book: Playbook, input: Record<string, unknown>) {
  if (input.version !== (book.launch?.version ?? 0))
    throw new PlaybookError("Launch review changed. Reload before saving.");
  const data = launchAction.parse(safeObject(input));
  const launch = book.launch ?? { version: 0, plans: [], platformTests: [], qualityReviews: [], approvals: [] };
  const limit = (length: number) => {
    if (length >= 20) throw new PlaybookError("Launch history limit reached; evidence was not deleted.");
  };
  if (data.operation === "plan") {
    limit(launch.plans.length);
    launch.plan = data.plan;
    launch.plans.push({ at: now(), plan: data.plan });
  } else if (data.operation === "platform") {
    limit(launch.platformTests.length);
    const { artifact } = evidence(book);
    if (!launch.plan?.platforms.includes(data.platform) || !artifact || artifact.id !== data.exportId)
      throw new PlaybookError("Platform review must match the current offer and exact passing export.");
    launch.platformTests.push({ id: uid(), at: now(), platform: data.platform,
      exportId: artifact.id, sha256: artifact.sha256, passed: data.passed,
      environment: data.environment, evidence: data.evidence, reviewer: "owner_attestation" });
  } else if (data.operation === "quality") {
    limit(launch.qualityReviews.length);
    const e = evidence(book);
    if (e.blockers.length || e.qualityTarget !== data.targetDigest)
      throw new PlaybookError("Finish current package/platform evidence before human review.");
    launch.qualityReviews.push({ id: uid(), at: now(), targetDigest: data.targetDigest, passed: data.passed,
      outcome: data.outcome, accuracy: data.accuracy, usability: data.usability, rights: data.rights,
      reviewer: "owner_attestation" });
  } else if (data.operation === "approve") {
    limit(launch.approvals.length);
    const status = launchStatus(book);
    if (status.blockers.some(b => b !== "Approve the exact offer, package and USD price.") ||
      status.targetDigest !== data.targetDigest)
      throw new PlaybookError("Finish the exact package platform tests and human review before approval.");
    launch.approvals.push({ id: uid(), at: now(), targetDigest: data.targetDigest, kind: "approved" });
  } else {
    // Withdrawal must remain available even when other histories are full.
    if (launch.approvals.at(-1)?.kind === "withdrawn") return;
    launch.approvals.push({ id: uid(), at: now(), targetDigest: launchStatus(book).targetDigest ?? "",
      kind: "withdrawn" });
  }
  launch.version++;
  book.launch = launch;
}

/** Private operator report: deliberately excludes source inputs and generated outputs. */
export function launchProof(book: Playbook): string {
  const status = launchStatus(book), launch = book.launch, plan = launch?.plan;
  const artifact = book.exports.find(e => e.id === status.exportId);
  const run = artifact ? book.runs.find(r => r.id === artifact.runId) : undefined;
  return [
    "# PRIVATE — Package launch review",
    `Status: ${status.ready ? "Owner approved for the recorded offer; not listed or sold" : "NOT approved for launch"}`,
    "This is an owner review record, not independent certification or proof of sales, demand or income.",
    `Review version: ${status.version}; target: ${status.targetDigest ?? "incomplete"}`,
    `Current execution identity: ${currentIdentity(book) ?? "none"}`,
    `Exact export: ${artifact?.id ?? "none"}; SHA-256: ${artifact?.sha256 ?? "none"}`,
    `Suite run: ${run?.id ?? "none"}; recorded at: ${run?.updatedAt ?? "none"}`,
    "Automated evidence covers named deterministic checks on synthetic cases only—not overall business quality.",
    `Recorded routes/models: ${run ? [...new Set(run.steps.map(e => `${e.receipt?.route ?? "unavailable"}/${e.receipt?.model ?? "unavailable"}`))].join(", ") : "none"}`,
    "## Offer",
    ...(plan ? [`Title: ${plan.title}`, `Buyer: ${plan.buyer}`, `Problem: ${plan.problem}`,
      `Promised draft outcome: ${plan.outcome}`, `Exact listing words:\n${plan.listingWords}`,
      `Price: USD ${(plan.priceCents / 100).toFixed(2)}`, `Prerequisites: ${plan.prerequisites}`,
      `Limitations: ${plan.limitations}`, `License/support: ${plan.licenseAndSupport}`,
      `Claimed platforms: ${plan.platforms.join(", ")}`] : ["No offer brief saved."]),
    "## Platform execution records — OWNER ATTESTATIONS, not independently verified",
    ...(launch?.platformTests.map(t => `${t.at} | ${t.platform} | ${t.passed ? "owner-reported pass" : "owner-reported failure"} | export ${t.exportId} | SHA-256 ${t.sha256}\nEnvironment/model: ${t.environment}\nEvidence note: ${t.evidence}`) ?? []),
    "## Human reviews — OWNER ATTESTATIONS",
    ...(launch?.qualityReviews.map(r => `${r.at} | ${r.passed ? "pass" : "fail"} | target ${r.targetDigest}\nOutcome: ${r.outcome}\nAccuracy: ${r.accuracy}\nFirst-use usability: ${r.usability}\nRights/privacy: ${r.rights}`) ?? []),
    "## Approval history",
    ...(launch?.approvals.map(a => `${a.at}: ${a.kind} | ${a.targetDigest}`) ?? []),
    "## Remaining blockers", ...(status.blockers.length ? status.blockers.map(b => `- ${b}`) : ["None for this scoped owner review."]),
    "No listing, sale, outreach, publication, tool permission or automatic agent dispatch was performed.",
    "Recheck this report against current server state before use; edits, new tests or withdrawal can invalidate an earlier report.",
  ].join("\n\n");
}
