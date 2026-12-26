import type { MoAOptions, MoAResult, ProposerCallSpec, ProposerResult } from "../moa";
import { callProposer, JURY_DIRECT_LANES } from "../moa";
import { currentTenantId, withTenantContext } from "./tenant-context";
import { providerLaneCanServeModel, providerLaneLocallyReady } from "../providers";
import { collectReportBallots, type ReportAttemptEvent } from "./report-ballot-collector";
import { juryEvidencePrompt } from "./jury-evidence";
import { parseReportVote } from "./report-vote-contract";
import { reportBallotHasEvidence, type ReportJuryBinding } from "./jury-package";
import { _parseVote } from "./jury-triage";
import { hashReportBytes } from "./business-report-evidence";

/** Stored audits factor source excerpts out. Restore only the exact snapshot
 * already bound by the original executed receipt; never issue a new receipt. */
export function restoreReportBallotSnapshot(result: ProposerResult, snapshot: string, binding: ReportJuryBinding): ProposerResult {
  if (hashReportBytes(snapshot) !== binding.reportSha256) throw new Error("Retained snapshot bytes changed");
  return { ...result, evidence: result.evidence && { ...result.evidence,
    receipts: result.evidence.receipts.map(receipt => {
      if (receipt.sha256 !== binding.reportSha256 || receipt.reportInspection?.reportSha256 !== binding.reportSha256 ||
          receipt.reportInspection.inputDigest !== binding.inputDigest || receipt.reportInspection.jobId !== binding.jobId ||
          receipt.reportInspection.tenantId !== binding.tenantId ||
          receipt.excerpt !== undefined && receipt.excerpt !== snapshot)
        throw new Error("Retained ballot snapshot receipt changed");
      return { ...receipt, excerpt: snapshot };
    }),
  } };
}

export function validReportBallot(result: ProposerResult, binding: ReportJuryBinding): boolean {
  if (!result.ok || !result.answer || /length|max_tokens|incomplete|content_filter/i.test(result.finishReason || "")) return false;
  const parsed = parseReportVote(result.answer, result.evidence?.receipts), vote = _parseVote(parsed.text);
  const verdicts = [...parsed.text.matchAll(/^\s*VERDICT:\s*(FIX|REJECT|ESCALATE)\s*$/gm)];
  return verdicts.length === 1 && ["FIX", "REJECT", "ESCALATE"].includes(vote.verdict) &&
    reportBallotHasEvidence({ ...vote, model: result.modelId, provider: result.provider,
      reportedModel: result.reportedModel, evidence: result.evidence, citations: parsed.citations,
      unknowns: parsed.unknowns, ok: true }, binding);
}

/** No generic synthesis, advisory inference or unpinned routing.
 * Existing paid-batch reviews keep their separately reserved execution path. */
export async function runReportBallots(options: MoAOptions, binding: ReportJuryBinding, audit: {
  record(event: ReportAttemptEvent): Promise<void>;
  assertLive(): Promise<void>;
  signal?: AbortSignal;
  budgetMs?: number;
}): Promise<MoAResult> {
  if (options.tenantId === 1 && currentTenantId() === null) {
    // The direct OpenAI adapter needs the owner tenant in background jobs.
    return withTenantContext({ tenantId: 1, source: "background-job" }, () => runReportBallots(options, binding, audit));
  }
  if (options.tenantId !== 1 || binding.tenantId !== options.tenantId ||
      options.invokedVia !== "business-report-evidence-review" || !options.collectProposerEvidence) {
    throw new Error("Report ballot runner requires owner-bound evidence");
  }
  // The owner's direct company lanes, one seat each, under the owner jury's
  // scoped API grant and daily reservation. No reseller substitutes.
  const candidates = JURY_DIRECT_LANES.map((spec): ProposerCallSpec => ({ ...spec }));
  const result = await collectReportBallots({
    candidates, signal: audit.signal, record: audit.record, budgetMs: audit.budgetMs,
    eligible: spec => !!spec.providerLane && providerLaneCanServeModel(spec.providerLane, spec.modelId) &&
      providerLaneLocallyReady(spec.providerLane),
    valid: value => validReportBallot(value, binding),
    attempt: async (spec, signal) => {
      signal.throwIfAborted();
      const evidence = await options.collectProposerEvidence!(spec);
      signal.throwIfAborted();
      const value = await callProposer({ ...spec, signal, beforeDispatch: async () => {
        await audit.assertLive();
        signal.throwIfAborted();
        if (process.env.REPORT_EVIDENCE_HANDOFFS_DISABLED === "1" ||
            !spec.providerLane || !providerLaneLocallyReady(spec.providerLane)) {
          throw new Error("Report dispatch stopped");
        }
      } }, options.question + juryEvidencePrompt(evidence, "report-json"), options.tenantId, true);
      return { ...value, evidence };
    },
  });
  return { question: options.question, tenantId: options.tenantId, proposers: result.results,
    jurySeatCount: 3, aggregated: `Report ballot collection: ${result.reason}`,
    aggregatorModel: "none:individual-report-ballots", totalLatencyMs: result.elapsedMs,
    concordance: null, shouldEscalate: !result.complete };
}
