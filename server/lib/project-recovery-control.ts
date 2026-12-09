import { sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { currentTenantId } from "./tenant-context";

export function projectApprovalSnapshot(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}
export function renewedProjectPayload(kind: string, payload: any, snapshot: string, now = Date.now()): any {
  if (!["company_report_package", "business_report_review"].includes(kind) ||
      payload?.projectRecovery?.reason !== "approval_expired" || projectApprovalSnapshot(payload) !== snapshot) {
    throw new Error("Approval subject changed; refresh before renewing");
  }
  const updated = { ...payload, projectRecovery: { ...payload.projectRecovery,
    reason: "owner_renewed", attentionRequired: false, ownerRenewedAt: new Date(now).toISOString() } };
  if (kind === "company_report_package") updated.processingWindowStartedAt = new Date(now).toISOString();
  else {
    if (!payload.state || !Number.isFinite(Date.parse(payload.state.expiresAt))) throw new Error("Invalid retained review");
    updated.state = { ...payload.state, expiresAt: new Date(now + 86_400_000).toISOString() };
  }
  return updated; // Never clear claims, completed work, models, approvals or ceilings.
}
export async function renewProjectApproval(id: number, snapshot: string): Promise<void> {
  if (currentTenantId() !== 1) throw new Error("Trusted owner context required");
  const { db } = await import("../db");
  await db.transaction(async tx => {
    const found: any = await tx.execute(sql`SELECT kind,payload FROM agent_jobs
      WHERE id=${id} AND tenant_id=1 AND status='pending' AND lease_until IS NULL FOR UPDATE`);
    const job = (found.rows ?? found)[0];
    if (!job) throw new Error("Project is no longer waiting");
    const payload = renewedProjectPayload(job.kind, job.payload, snapshot);
    const changed: any = await tx.execute(sql`UPDATE agent_jobs SET payload=${JSON.stringify(payload)}::jsonb,
      next_run_at=NOW(),error=NULL WHERE id=${id} AND tenant_id=1 AND status='pending'
      AND lease_until IS NULL RETURNING id`);
    if ((changed.rows ?? changed).length !== 1) throw new Error("Project renewal lost its fenced subject");
  });
}

export const PROJECT_RECOVERY_CONTROL_KIND = "project_recovery_control";
export function validateRecoveryControl(payload: any): boolean {
  if (payload === undefined) return false;
  if (!payload || typeof payload.paused !== "boolean") throw new Error("Invalid project recovery control; paid admission refused");
  return payload.paused;
}
export async function paidRequestsPaused(connection: { execute(query: any): Promise<any> }): Promise<boolean> {
  const result: any = await connection.execute(sql`SELECT payload FROM agent_jobs
    WHERE tenant_id=1 AND kind=${PROJECT_RECOVERY_CONTROL_KIND} ORDER BY id DESC LIMIT 1`);
  return validateRecoveryControl((result.rows ?? result)[0]?.payload);
}
export async function setPaidRequestsPaused(paused: boolean): Promise<void> {
  if (currentTenantId() !== 1) throw new Error("Trusted owner context required");
  if (typeof paused !== "boolean") throw new Error("Pause must be a boolean");
  const { db } = await import("../db");
  await db.transaction(async tx => {
    // The SAME lock used by paid admission: after this transaction commits no
    // later reservation can use a stale unpaused read.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('aggregate-ai-spend-budget'),0)`);
    const result: any = await tx.execute(sql`SELECT id FROM agent_jobs
      WHERE tenant_id=1 AND kind=${PROJECT_RECOVERY_CONTROL_KIND} ORDER BY id DESC LIMIT 1 FOR UPDATE`);
    const row = (result.rows ?? result)[0];
    const payload = JSON.stringify({ paused });
    if (row) await tx.execute(sql`UPDATE agent_jobs SET payload=${payload}::jsonb
      WHERE id=${row.id} AND tenant_id=1 AND kind=${PROJECT_RECOVERY_CONTROL_KIND}`);
    else await tx.execute(sql`INSERT INTO agent_jobs(kind,tenant_id,status,payload)
      VALUES(${PROJECT_RECOVERY_CONTROL_KIND},1,'succeeded',${payload}::jsonb)`);
  });
}
