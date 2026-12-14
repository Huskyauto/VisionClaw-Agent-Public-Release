import test from "node:test";
import assert from "node:assert/strict";
import {
  STOREFRONT_BUILD_INSIGHTS_FOLDER_ID,
  resetStorefrontWatchdogStateForTest,
  runStorefrontSlotWatchdog,
} from "../server/lib/storefront-slot-watchdog";
import { TOOL_POLICIES } from "../server/safety/destructive-tool-policy";

const PROD_ENV = { NODE_ENV: "production" } as NodeJS.ProcessEnv;

test("storefront slot watchdog waits until after Chicago deadlines", async () => {
  resetStorefrontWatchdogStateForTest();
  // 2026-12-12 06:30 America/Chicago = 12:30 UTC
  const early = new Date("2026-12-12T12:30:00Z");
  let listCalls = 0;
  const res = await runStorefrontSlotWatchdog({
    now: early,
    env: PROD_ENV,
    listFiles: async () => {
      listCalls++;
      return { success: true, complete: true, files: [] };
    },
  });
  assert.equal(listCalls, 0);
  assert.equal(res.outcomes.every((o) => o.status === "before_deadline"), true);
});

test("storefront slot watchdog files private placeholders for missing and empty slots and alerts owner", async () => {
  resetStorefrontWatchdogStateForTest();
  // 2026-12-12 08:00 America/Chicago = 14:00 UTC (past both 7:05 and 7:35 CT)
  const afterBoth = new Date("2026-12-12T14:00:00Z");
  const uploaded: Array<{ fileName: string; content: string; parentFolderId: string }> = [];
  const alerts: Array<{ subject: string; text: string }> = [];

  const res = await runStorefrontSlotWatchdog({
    now: afterBoth,
    env: PROD_ENV,
    listFiles: async () => ({
      success: true,
      complete: true,
      files: [
        // VisionClaw Review filed an empty 0-byte file; Felix filed nothing
        { id: "empty-1", name: "2026-12-12-visionclaw-review.md", size: "0" },
      ],
    }),
    uploadPlaceholder: async (p) => {
      uploaded.push(p);
      return { success: true, fileId: `file-${uploaded.length}` };
    },
    notifyOwner: async (a) => {
      alerts.push(a);
    },
  });

  assert.equal(res.outcomes.length, 2);
  assert.equal(uploaded.length, 2);
  assert.equal(alerts.length, 2);
  assert.equal(uploaded[0].parentFolderId, STOREFRONT_BUILD_INSIGHTS_FOLDER_ID);
  assert.equal(uploaded[0].fileName, "2026-12-12-felix-no-submission.md");
  assert.match(uploaded[0].content, /no submission — no contributor file present/i);
  assert.equal(uploaded[1].fileName, "2026-12-12-visionclaw-review-no-submission.md");
  assert.match(uploaded[1].content, /no submission — empty submission/i);

  // Second run same day is idempotent
  const res2 = await runStorefrontSlotWatchdog({
    now: afterBoth,
    env: PROD_ENV,
    listFiles: async () => ({ success: true, complete: true, files: [] }),
    uploadPlaceholder: async () => {
      throw new Error("should not upload twice");
    },
  });
  assert.equal(res2.skipped, "already_checked_today");
  resetStorefrontWatchdogStateForTest();
});

test("storefront slot watchdog fails safe on incomplete Drive listing and skips present non-empty files", async () => {
  resetStorefrontWatchdogStateForTest();
  const afterBoth = new Date("2026-12-12T14:00:00Z");

  const incomplete = await runStorefrontSlotWatchdog({
    now: afterBoth,
    env: PROD_ENV,
    listFiles: async () => ({ success: false, complete: false, error: "timeout" }),
  });
  assert.match(String(incomplete.skipped), /drive_listing_incomplete/);

  const present = await runStorefrontSlotWatchdog({
    now: afterBoth,
    env: PROD_ENV,
    listFiles: async () => ({
      success: true,
      complete: true,
      files: [
        { id: "f1", name: "2026-12-12-felix-storefront.md", size: "4200" },
        { id: "f2", name: "2026-12-12-visionclaw-review.md", size: "3800" },
      ],
    }),
    uploadPlaceholder: async () => {
      throw new Error("should not upload when valid submissions exist");
    },
  });
  assert.equal(present.outcomes.every((o) => o.status === "present"), true);
  resetStorefrontWatchdogStateForTest();
});

test("R4 send_email policy enforces requiresApproval: true", () => {
  assert.equal(TOOL_POLICIES.send_email.requiresApproval, true);
  assert.equal(TOOL_POLICIES.send_email.requiresStructuredArgs, true);
});
