import { SharedBudgetUnavailable } from "./shared-completion-budget";
import { isSafeModelRejection, retryAfterMs } from "./project-model-recovery";

// Deliberate host-owned enrollment, not a payload opt-in. These coordinators
// persist stage/artifact/attempt identities. Arbitrary send/payment jobs are
// never made replayable because their last exception happened to be a 429.
const CHECKPOINTED_KINDS = new Set(["company_report_package", "business_report_review"]);
export interface ProjectDeferral {
  day: string; rounds: number; retryAt: number;
  reason: "daily_cap" | "admission_unavailable" | "provider_rejected";
  attentionRequired: boolean;
}
export function planProjectDeferral(kind: string, error: unknown, previous: any, now = Date.now()): ProjectDeferral | null {
  if (!CHECKPOINTED_KINDS.has(kind) || !isSafeModelRejection(error)) return null;
  const day = new Date(now).toISOString().slice(0, 10);
  const prior = previous?.day === day && Number.isSafeInteger(previous?.rounds) && previous.rounds >= 0
    ? previous.rounds : 0;
  const rounds = Math.min(prior + 1, 4);
  const midnight = Date.parse(`${day}T00:00:00Z`) + 24 * 60 * 60_000;
  const budget = error instanceof SharedBudgetUnavailable ? error : null;
  return {
    day, rounds, reason: budget?.reason ?? "provider_rejected",
    retryAt: Math.max(now + 15 * 60_000, budget?.retryAt ?? 0, now + Math.min(7 * 86_400_000,
      Math.max(retryAfterMs(error), Number.isFinite((error as any)?.projectRetryAfterMs) ? (error as any).projectRetryAfterMs : 0)),
      prior >= 3 ? midnight : 0),
    attentionRequired: prior >= 3,
  };
}

/** Atomic metadata-only merge under the live claim. Never replace payload/state
 * from a stale worker or refund an attempt after work may have happened.
 */
export async function deferCheckpointedProject(job: {
  id: number; kind: string; tenantId: number | null; attempts: number;
}, error: unknown, proof?: "compilation-preclaim" | "restored-compiler-preflight",
  store?: { transaction<T>(work: (tx: { execute(query: any): Promise<any> }) => Promise<T>): Promise<T> },
): Promise<boolean> {
  if (!proof || !(error instanceof SharedBudgetUnavailable)) return false;
  if (!CHECKPOINTED_KINDS.has(job.kind) || !isSafeModelRejection(error)) return false;
  if (!Number.isSafeInteger(job.tenantId) || job.tenantId! <= 0) return false;
  const [{ db }, { sql }] = await Promise.all([store ? Promise.resolve({ db: store }) : import("../db"), import("drizzle-orm")]);
  return db.transaction(async tx => {
    const found: any = await tx.execute(sql`SELECT payload->'projectRecovery' AS recovery
      FROM agent_jobs WHERE id=${job.id} AND kind=${job.kind} AND tenant_id=${job.tenantId}
      AND status='running' AND attempts=${job.attempts} AND lease_until>NOW() FOR UPDATE`);
    const rows = found.rows ?? found;
    if (rows.length !== 1) return false;
    const plan = planProjectDeferral(job.kind, error, rows[0].recovery);
    if (!plan) return false;
    const result: any = await tx.execute(sql`UPDATE agent_jobs
      SET status='pending',lease_until=NULL,next_run_at=${new Date(plan.retryAt)},error=NULL,
        payload=jsonb_set(payload,'{projectRecovery}',
          COALESCE(payload->'projectRecovery','{}'::jsonb) || ${JSON.stringify(plan)}::jsonb)
      WHERE id=${job.id} AND kind=${job.kind} AND tenant_id=${job.tenantId}
        AND status='running' AND attempts=${job.attempts} AND lease_until>NOW() RETURNING id`);
    return (result.rows ?? result).length === 1;
  });
}

/** Expired approval is a retained owner-action state, not discarded/failed work.
 * Only a fresh exact-snapshot owner approval makes this row eligible again. */
export async function holdProjectForApproval(job: {
  id: number; kind: string; tenantId: number | null; attempts: number;
}, execute?: (query: any) => Promise<any>): Promise<void> {
  if (!CHECKPOINTED_KINDS.has(job.kind) || !job.tenantId) throw new Error("Unsupported approval hold");
  const [{ db }, { sql }] = await Promise.all([execute ? Promise.resolve({ db: { execute } }) : import("../db"), import("drizzle-orm")]);
  const metadata = JSON.stringify({ reason: "approval_expired", attentionRequired: true });
  const result: any = await db.execute(sql`UPDATE agent_jobs
    SET status='pending',lease_until=NULL,next_run_at='9999-12-31T00:00:00Z'::timestamptz,error=NULL,
      payload=jsonb_set(payload,'{projectRecovery}',
        COALESCE(payload->'projectRecovery','{}'::jsonb) || ${metadata}::jsonb)
    WHERE id=${job.id} AND kind=${job.kind} AND tenant_id=${job.tenantId}
      AND status='running' AND attempts=${job.attempts} AND lease_until>NOW() RETURNING id`);
  if ((result.rows ?? result).length !== 1) throw new Error("Approval hold lost its live claim");
}
