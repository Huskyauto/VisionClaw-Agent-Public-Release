import { db } from "../db";
import { ADMIN_TENANT_ID } from "../tenant-constants";
import { currentTenantId, withTenantContext } from "./tenant-context";
import { resolveOwnerEmail } from "./owner-email";
import { ownerSpendNoticesEnabled, runOwnerSpendNotices } from "./owner-spend-notices";
import { createOwnerSpendNoticeStore } from "./owner-spend-notice-store";

const store = createOwnerSpendNoticeStore(db);
let active: Promise<void> | null = null;
let nextCheckAt = 0;
const permitted = () => ownerSpendNoticesEnabled(process.env) &&
  (currentTenantId() === null || currentTenantId() === ADMIN_TENANT_ID);

/** Detached from health/admission, single flight and at most one DB scan per 5 minutes. */
export function checkOwnerSpendNotices(): void {
  if (!permitted() || active || Date.now() < nextCheckAt) return;
  nextCheckAt = Date.now() + 300_000;
  active = withTenantContext({ tenantId: ADMIN_TENANT_ID, source: "cron" }, async () => {
    // Missing destination is a setup failure, not a claimed/delivered notice.
    const to = resolveOwnerEmail();
    if (!to) {
      console.warn("[owner-spend-notices] Owner mailbox unavailable; no notification claimed");
      return;
    }
    const result = await runOwnerSpendNotices(new Date(), {
      ...store, permitted,
      send: async notice => {
        const { sendOwnerEmailVerified } = await import("./owner-delivery-email");
        await sendOwnerEmailVerified({
          tenantId: ADMIN_TENANT_ID, to, subject: notice.subject, text: notice.text,
          stableMessageKey: notice.key,
        });
      },
    });
    if (result.failed) console.warn("[owner-spend-notices] Observation/delivery unavailable or uncertain; no automatic resend");
  }).catch(() => {
    console.warn("[owner-spend-notices] Observer unavailable; owner work unchanged");
  }).finally(() => { active = null; });
}
