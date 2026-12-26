/**
 * Bob's standing spend allowance (2026-12-26). A spend under $15.00 that keeps
 * the day's auto-approved total (America/Chicago) at or under $25.00 runs without
 * an approval request. Everything else waits for him. It covers spend only:
 * never a full shell, email or approval rules.
 *
 * The ledger is agent_approvals rows with requestedBy = STANDING_ALLOWANCE. They
 * are reserved before dispatch and stay counted even if the call then fails,
 * because a failed payment call can still have moved money.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { agentApprovals } from "@shared/schema";
import { EXTERNAL_CHANNELS, isFullShell, isSpendAction, type ApprovalScope } from "./spend-tools";

export const STANDING_ALLOWANCE = "standing-allowance";
export const PER_SPEND_LIMIT_CENTS = 1500; // a spend must be under this
export const DAILY_LIMIT_CENTS = 2500; // the day's total may reach this

/**
 * Only tools whose amount field and unit are declared (see maxValue in
 * destructive-tool-policy.ts). Any other tool has no determinable amount.
 */
const AMOUNT_IN_CENTS: ReadonlySet<string> = new Set(["stripe_create_payout", "stripe_create_transfer"]);
/** An unrecognized field could raise what is charged, so it voids the amount. */
const KNOWN_FIELDS: ReadonlySet<string> = new Set(["amount", "currency", "destination", "description", "metadata"]);

export function spendAmountCents(toolName: string, args: unknown): number | null {
  if (!AMOUNT_IN_CENTS.has(toolName) || !args || typeof args !== "object" || Array.isArray(args)) return null;
  const input = args as Record<string, unknown>;
  if (Object.keys(input).some(k => !k.startsWith("_") && k !== "tenantId" && !KNOWN_FIELDS.has(k))) return null;
  if (input.currency !== undefined && String(input.currency).toLowerCase() !== "usd") return null;
  const amount = input.amount;
  return typeof amount === "number" && Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

export function chicagoDay(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

async function spentCents(tx: Pick<typeof db, "select">, tenantId: number, day: string): Promise<number> {
  const [row] = await tx.select({
    total: sql<string>`COALESCE(SUM((${agentApprovals.context}->>'amountCents')::bigint), 0)`,
  }).from(agentApprovals).where(and(
    eq(agentApprovals.tenantId, tenantId),
    eq(agentApprovals.requestedBy, STANDING_ALLOWANCE),
    sql`${agentApprovals.context}->>'day' = ${day}`,
  ));
  return Number(row?.total ?? 0);
}

/** The amount, when this call is the kind the allowance may cover at all. */
function coverable(toolName: string, args: unknown, scope: ApprovalScope): number | null {
  const owner = Number(process.env.ADMIN_TENANT_ID) || 1;
  if (scope.tenantId !== owner || !scope.invokedVia || EXTERNAL_CHANNELS.has(scope.invokedVia)) return null;
  if (!isSpendAction(toolName, args) || isFullShell(toolName, args)) return null;
  const cents = spendAmountCents(toolName, args);
  return cents !== null && cents < PER_SPEND_LIMIT_CENTS ? cents : null;
}

/** Read-only check, used to decide whether to prompt. reserve() is what counts. */
export async function fitsAllowance(toolName: string, args: unknown, scope: ApprovalScope): Promise<boolean> {
  const cents = coverable(toolName, args, scope);
  if (cents === null) return false;
  try { return await spentCents(db, scope.tenantId!, chicagoDay()) + cents <= DAILY_LIMIT_CENTS; }
  catch (e: any) {
    console.error(`[spend-allowance] total unreadable, asking the owner: ${e?.message}`);
    return false;
  }
}

/** Atomically record the spend against today. False means it needs a human. */
export async function reserveAllowance(
  toolName: string, args: unknown, scope: ApprovalScope & { conversationId?: number },
): Promise<boolean> {
  const cents = coverable(toolName, args, scope);
  if (cents === null) return false;
  const tenantId = scope.tenantId!;
  return db.transaction(async (tx) => {
    // One reservation at a time per tenant, across every server instance.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${STANDING_ALLOWANCE}), ${tenantId})`);
    const day = chicagoDay();
    if (await spentCents(tx, tenantId, day) + cents > DAILY_LIMIT_CENTS) return false;
    const now = new Date();
    await tx.insert(agentApprovals).values({
      tenantId, requestedBy: STANDING_ALLOWANCE, status: "approved", decidedBy: STANDING_ALLOWANCE,
      decidedAt: now, expiresAt: now,
      question: `Standing allowance: ${toolName} $${(cents / 100).toFixed(2)}`,
      context: { toolName, amountCents: cents, day, conversationId: scope.conversationId ?? null, invokedVia: scope.invokedVia },
    });
    return true;
  });
}

export async function allowanceState(tenantId: number) {
  const day = chicagoDay();
  const cents = await spentCents(db, tenantId, day);
  return {
    day, timeZone: "America/Chicago",
    autoApprovedTodayUsd: cents / 100,
    remainingTodayUsd: Math.max(0, DAILY_LIMIT_CENTS - cents) / 100,
    dailyLimitUsd: DAILY_LIMIT_CENTS / 100,
    perSpendMustBeUnderUsd: PER_SPEND_LIMIT_CENTS / 100,
  };
}
