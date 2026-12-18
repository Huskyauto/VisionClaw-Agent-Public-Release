import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { ADMIN_TENANT_ID } from "../tenant-constants";
import { currentTenantId } from "./tenant-context";
import { gpt63Ready, type Gpt63ModelId } from "./gpt-6-3";

/**
 * Owner-owned narrow grant for Felix's orchestrator identity to dispatch
 * GPT-6.3 Astra (`gpt-6.3-astra`) strictly for `root-cause-diagnosis`.
 *
 * Security invariants:
 * - Designated purpose list is immutable and owner-owned in code (no API/UI/env mutation).
 * - Grant context lives strictly in a module-private AsyncLocalStorage; caller flags cannot forge it.
 * - Every other persona, tenant, agent, and automated flow remains strictly owner-only.
 * - Existing GPT-6.3 gates (kill switch, API key, request bounds, shared $30/day cap, no-retry,
 *   and fail-closed cost ledger) are never weakened or bypassed.
 */
export const FELIX_GPT_63_MODEL_ID: Gpt63ModelId = "gpt-6.3-astra";
export const FELIX_ORCHESTRATOR_PERSONA_ID = 2 as const;
export const FELIX_ORCHESTRATOR_IDENTITY = "felix-orchestrator" as const;

export const FELIX_GPT_63_DESIGNATED_PURPOSES = Object.freeze([
  "root-cause-diagnosis",
] as const);

export type FelixGpt63Purpose = (typeof FELIX_GPT_63_DESIGNATED_PURPOSES)[number];

export type FelixGpt63AuditEventKind =
  | "grant_dispatched"
  | "grant_rejected"
  | "checkpoint_verdict"
  | "checkpoint_halted"
  | "checkpoint_retriggered"
  | "checkpoint_rejected";

export interface FelixGpt63AuditEntry {
  readonly event: FelixGpt63AuditEventKind;
  readonly timestamp: string;
  readonly tenantId: number | null;
  readonly personaId: number | null;
  readonly callerIdentity: string | null;
  readonly purpose: string | null;
  readonly workRef: string | null;
  readonly grantId?: string;
  readonly model: string;
  readonly tokensIn?: number;
  readonly tokensOut?: number;
  readonly cachedTokensIn?: number;
  readonly cacheWriteTokens?: number;
  readonly reservedCostCents?: number;
  readonly reservedCostUsd?: number;
  readonly actualCostCents?: number;
  readonly actualCostUsd?: number;
  readonly reason?: string;
  readonly detail?: string;
  readonly decisionModel?: string;
  readonly verdict?: "proceed" | "proceed-with-changes" | "stop";
  readonly reasons?: readonly string[];
  readonly budget?: { readonly maxTokens: number; readonly maxCostUsd: number };
  readonly checkpointRound?: number;
  readonly consumedTokens?: number;
  readonly consumedCostUsd?: number;
}

export type FelixGpt63AuditSink = (entry: FelixGpt63AuditEntry) => Promise<void> | void;

export interface FelixGpt63GrantRequest {
  tenantId: number;
  personaId: number | null | undefined;
  callerIdentity: string | null | undefined;
  purpose: string | null | undefined;
  workRef: string | null | undefined;
}

export interface FelixGpt63GrantContext {
  readonly grantId: string;
  readonly tenantId: typeof ADMIN_TENANT_ID;
  readonly personaId: typeof FELIX_ORCHESTRATOR_PERSONA_ID;
  readonly callerIdentity: typeof FELIX_ORCHESTRATOR_IDENTITY;
  readonly purpose: FelixGpt63Purpose;
  readonly workRef: string;
  readonly model: typeof FELIX_GPT_63_MODEL_ID;
  readonly grantedAt: string;
  /** Optional test/caller-injected audit sink; defaults to owner-alert-archive in production. */
  readonly auditSink?: FelixGpt63AuditSink;
}

export type FelixGpt63GrantRejectionReason =
  | "non_owner_tenant"
  | "tenant_context_mismatch"
  | "non_felix_identity"
  | "missing_purpose"
  | "wrong_purpose"
  | "missing_work_ref"
  | "kill_switch_disabled"
  | "api_key_unavailable";

export class FelixGpt63GrantError extends Error {
  readonly reason: FelixGpt63GrantRejectionReason;
  constructor(reason: FelixGpt63GrantRejectionReason, message: string) {
    super(message);
    this.name = "FelixGpt63GrantError";
    this.reason = reason;
  }
}

const felixGpt63GrantStorage = new AsyncLocalStorage<FelixGpt63GrantContext>();

export function isDesignatedFelixGpt63Purpose(purpose: unknown): purpose is FelixGpt63Purpose {
  return typeof purpose === "string" &&
    (FELIX_GPT_63_DESIGNATED_PURPOSES as readonly string[]).includes(purpose);
}

function normalizeWorkRef(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200 || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  return trimmed;
}

function auditSubject(entry: FelixGpt63AuditEntry): string {
  const work = entry.workRef ? ` [${entry.workRef}]` : "";
  switch (entry.event) {
    case "grant_dispatched":
      return `Felix GPT-6.3 Astra grant dispatched (${entry.purpose ?? "unknown"})${work}`;
    case "grant_rejected":
      return `Felix GPT-6.3 Astra grant rejected (${entry.reason ?? "denied"})${work}`;
    case "checkpoint_verdict":
      return `Felix GPT-6.3 decision checkpoint: ${entry.verdict ?? "unknown"}${work}`;
    case "checkpoint_halted":
      return `Felix GPT-6.3 decision checkpoint HALTED (stop)${work}`;
    case "checkpoint_retriggered":
      return `Felix GPT-6.3 decision checkpoint re-triggered (budget exceeded)${work}`;
    case "checkpoint_rejected":
      return `Felix GPT-6.3 decision checkpoint rejected (${entry.reason ?? "invalid"})${work}`;
  }
}

function auditSummaryText(entry: FelixGpt63AuditEntry): string {
  const lines = [
    `Event: ${entry.event}`,
    `Timestamp: ${entry.timestamp}`,
    `Identity: ${entry.callerIdentity ?? "(none)"} (personaId=${entry.personaId ?? "null"}, tenantId=${entry.tenantId ?? "null"})`,
    `Purpose: ${entry.purpose ?? "(missing)"}`,
    `Work Ref: ${entry.workRef ?? "(missing)"}`,
    `Model: ${entry.model}`,
  ];
  if (entry.grantId) lines.push(`Grant ID: ${entry.grantId}`);
  if (entry.tokensIn !== undefined || entry.tokensOut !== undefined) {
    lines.push(`Tokens: in=${entry.tokensIn ?? 0}, out=${entry.tokensOut ?? 0}, cached=${entry.cachedTokensIn ?? 0}, cacheWrite=${entry.cacheWriteTokens ?? 0}`);
  }
  if (entry.reservedCostCents !== undefined || entry.actualCostCents !== undefined) {
    lines.push(`Cost: reserved=${entry.reservedCostCents ?? 0}c ($${(entry.reservedCostUsd ?? 0).toFixed(4)}), actual=${entry.actualCostCents ?? 0}c ($${(entry.actualCostUsd ?? 0).toFixed(6)})`);
  }
  if (entry.decisionModel) lines.push(`Decision Model: ${entry.decisionModel}`);
  if (entry.verdict) lines.push(`Verdict: ${entry.verdict}`);
  if (entry.reasons?.length) lines.push(`Reasons: ${entry.reasons.join("; ")}`);
  if (entry.budget) lines.push(`Phase Budget: maxTokens=${entry.budget.maxTokens}, maxCostUsd=$${entry.budget.maxCostUsd}`);
  if (entry.consumedTokens !== undefined || entry.consumedCostUsd !== undefined) {
    lines.push(`Consumed: tokens=${entry.consumedTokens ?? 0}, costUsd=$${(entry.consumedCostUsd ?? 0).toFixed(6)}`);
  }
  if (entry.reason) lines.push(`Reason: ${entry.reason}`);
  if (entry.detail) lines.push(`Detail: ${entry.detail}`);
  return lines.join("\n");
}

/**
 * Persist an owner-visible audit entry for Felix GPT-6.3 grant activity or
 * decision checkpoints. Uses the existing `owner-alert-archive` (no new DB tables).
 */
export async function recordFelixGpt63Audit(
  entry: FelixGpt63AuditEntry,
  auditSink?: FelixGpt63AuditSink,
): Promise<void> {
  if (auditSink) {
    await auditSink(entry);
    return;
  }
  try {
    const { saveOwnerAlert } = await import("./owner-alert-archive");
    await saveOwnerAlert({
      subject: auditSubject(entry),
      source: entry.event.startsWith("checkpoint_") ? "felix-gpt-6-3-checkpoint" : "felix-gpt-6-3-grant",
      text: auditSummaryText(entry),
      reports: [
        {
          name: "felix-gpt-6-3-audit.json",
          content: JSON.stringify(entry, null, 2),
        },
      ],
    });
  } catch (err) {
    console.error("[felix-gpt-6-3-audit] owner-visible audit write failed:", (err as Error)?.message);
  }
}

/**
 * Return the active, verified Felix GPT-6.3 grant for the given tenant, or null.
 * Cannot be forged by caller options — bound strictly to module-private ALS.
 */
export function getActiveFelixGpt63Grant(tenantId: number): FelixGpt63GrantContext | null {
  const grant = felixGpt63GrantStorage.getStore();
  if (!grant) return null;
  if (
    tenantId !== ADMIN_TENANT_ID ||
    grant.tenantId !== ADMIN_TENANT_ID ||
    grant.personaId !== FELIX_ORCHESTRATOR_PERSONA_ID ||
    grant.callerIdentity !== FELIX_ORCHESTRATOR_IDENTITY ||
    grant.model !== FELIX_GPT_63_MODEL_ID ||
    !isDesignatedFelixGpt63Purpose(grant.purpose) ||
    !normalizeWorkRef(grant.workRef)
  ) {
    return null;
  }
  return grant;
}

/**
 * Validate Felix's orchestrator identity, designated purpose, work reference, and
 * GPT-6.3 readiness, then run `action` inside an unforgeable AsyncLocalStorage grant scope.
 * Every rejected attempt is recorded in the owner-visible audit log before throwing fail-closed.
 */
export async function withFelixGpt63Grant<T>(
  request: FelixGpt63GrantRequest,
  action: (grant: FelixGpt63GrantContext) => Promise<T>,
  deps: { auditSink?: FelixGpt63AuditSink } = {},
): Promise<T> {
  const reject = async (reason: FelixGpt63GrantRejectionReason, message: string): Promise<never> => {
    await recordFelixGpt63Audit({
      event: "grant_rejected",
      timestamp: new Date().toISOString(),
      tenantId: Number.isSafeInteger(request.tenantId) ? request.tenantId : null,
      personaId: typeof request.personaId === "number" ? request.personaId : null,
      callerIdentity: typeof request.callerIdentity === "string" ? request.callerIdentity : null,
      purpose: typeof request.purpose === "string" ? request.purpose : null,
      workRef: typeof request.workRef === "string" ? request.workRef : null,
      model: FELIX_GPT_63_MODEL_ID,
      reason,
      detail: message,
    }, deps.auditSink);
    throw new FelixGpt63GrantError(reason, message);
  };

  if (request.tenantId !== ADMIN_TENANT_ID) {
    return reject("non_owner_tenant", "Felix GPT-6.3 grant is restricted to the owner tenant");
  }
  const activeTenant = currentTenantId();
  if (activeTenant !== null && activeTenant !== ADMIN_TENANT_ID) {
    return reject("tenant_context_mismatch", "Active tenant context does not match the owner tenant");
  }
  if (
    request.personaId !== FELIX_ORCHESTRATOR_PERSONA_ID ||
    request.callerIdentity !== FELIX_ORCHESTRATOR_IDENTITY
  ) {
    return reject("non_felix_identity", "GPT-6.3 grant is restricted strictly to Felix's orchestrator identity");
  }
  const rawPurpose = typeof request.purpose === "string" ? request.purpose.trim() : "";
  if (!rawPurpose) {
    return reject("missing_purpose", "Felix GPT-6.3 grant requires an explicit owner-designated purpose tag");
  }
  if (!isDesignatedFelixGpt63Purpose(rawPurpose)) {
    return reject(
      "wrong_purpose",
      `Purpose "${rawPurpose}" is not in the owner-designated Felix GPT-6.3 purpose list`,
    );
  }
  const workRef = normalizeWorkRef(request.workRef);
  if (!workRef) {
    return reject("missing_work_ref", "Felix GPT-6.3 grant requires a non-empty work reference");
  }
  if (!gpt63Ready()) {
    const reason: FelixGpt63GrantRejectionReason =
      process.env.OPENAI_GPT_63_DISABLED === "1" ? "kill_switch_disabled" : "api_key_unavailable";
    return reject(reason, "GPT-6.3 is disabled or its direct OpenAI credential is unavailable");
  }

  const grant: FelixGpt63GrantContext = Object.freeze({
    grantId: randomUUID(),
    tenantId: ADMIN_TENANT_ID,
    personaId: FELIX_ORCHESTRATOR_PERSONA_ID,
    callerIdentity: FELIX_ORCHESTRATOR_IDENTITY,
    purpose: rawPurpose,
    workRef,
    model: FELIX_GPT_63_MODEL_ID,
    grantedAt: new Date().toISOString(),
    auditSink: deps.auditSink,
  });

  return felixGpt63GrantStorage.run(grant, () => action(grant));
}
