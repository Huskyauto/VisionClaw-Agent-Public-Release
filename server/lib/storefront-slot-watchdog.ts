/**
 * Storefront Build Insights Contributor-Slot Deadline Watchdog (R3).
 *
 * Checks whether today's America/Chicago contributor submissions (Felix and
 * VisionClaw Review) exist and are non-empty in the Storefront Build Insights
 * Drive folder once their deadlines pass. If a slot is missing or empty, files
 * an explicit private dated "no submission — <reason>" placeholder and sends
 * one owner alert instead of failing silently.
 *
 * Kill switch: STOREFRONT_SLOT_WATCHDOG_DISABLED=1
 */

export const STOREFRONT_BUILD_INSIGHTS_FOLDER_ID = "1QTlcAAOZS-tBACxRmv-xz6mV5qNAS6Cb";
export const MIN_NON_EMPTY_SUBMISSION_BYTES = 40;

export interface ContributorSlotSpec {
  id: "felix" | "visionclaw-review";
  label: string;
  /** America/Chicago deadline in minutes after midnight (e.g. 7:05 AM = 425). */
  deadlineMinutesCT: number;
  matchesSubmissionName: (fileName: string, chicagoDate: string) => boolean;
  placeholderFileName: (chicagoDate: string) => string;
}

export const STOREFRONT_CONTRIBUTOR_SLOTS: readonly ContributorSlotSpec[] = [
  {
    id: "felix",
    label: "Felix",
    deadlineMinutesCT: 7 * 60 + 5, // 7:05 AM America/Chicago (5-min grace past 7:00 AM)
    matchesSubmissionName: (name, date) => {
      const lower = name.toLowerCase();
      return lower.includes(date) && lower.includes("felix") && !lower.includes("no-submission") && !lower.includes("fallback");
    },
    placeholderFileName: (date) => `${date}-felix-no-submission.md`,
  },
  {
    id: "visionclaw-review",
    label: "VisionClaw Review",
    deadlineMinutesCT: 7 * 60 + 35, // 7:35 AM America/Chicago (5-min grace past 7:30 AM)
    matchesSubmissionName: (name, date) => {
      const lower = name.toLowerCase();
      return (
        lower.includes(date) &&
        (lower.includes("visionclaw-review") ||
          lower.includes("visionclaw_review") ||
          (lower.includes("visionclaw") && lower.includes("review"))) &&
        !lower.includes("no-submission")
      );
    },
    placeholderFileName: (date) => `${date}-visionclaw-review-no-submission.md`,
  },
];

export interface DriveFileSummary {
  id?: string;
  name?: string;
  mimeType?: string;
  size?: string | number;
}

export interface WatchdogSlotOutcome {
  slotId: ContributorSlotSpec["id"];
  status: "before_deadline" | "present" | "placeholder_exists" | "placeholder_filed" | "upload_failed";
  reason?: string;
  placeholderFileName?: string;
  fileId?: string;
}

export interface WatchdogDeps {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  listFiles?: (folderId: string) => Promise<{ success: boolean; complete?: boolean; files?: DriveFileSummary[]; error?: string }>;
  uploadPlaceholder?: (params: {
    fileName: string;
    content: string;
    parentFolderId: string;
  }) => Promise<{ success: boolean; fileId?: string; error?: string }>;
  notifyOwner?: (params: { subject: string; text: string }) => Promise<void>;
  lookupDiagnosticReason?: (slot: ContributorSlotSpec, chicagoDate: string) => Promise<string | null>;
}

const handledToday = new Set<string>();

export function resetStorefrontWatchdogStateForTest(): void {
  handledToday.clear();
}

export function getChicagoClock(now: Date): { date: string; minutesSinceMidnight: number; timeLabel: string } {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const year = parts.year;
  const month = parts.month;
  const day = parts.day;
  const hour = Number(parts.hour === "24" ? "0" : parts.hour);
  const minute = Number(parts.minute);
  return {
    date: `${year}-${month}-${day}`,
    minutesSinceMidnight: hour * 60 + minute,
    timeLabel: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")} CT`,
  };
}

export function buildNoSubmissionMarkdown(params: {
  slot: ContributorSlotSpec;
  chicagoDate: string;
  checkedAtLabel: string;
  reason: string;
}): string {
  return [
    `# ${params.slot.label} — ${params.chicagoDate} (No Submission)`,
    "",
    `no submission — ${params.reason}`,
    "",
    `- **Slot:** ${params.slot.label} (${params.slot.id})`,
    `- **Date (America/Chicago):** ${params.chicagoDate}`,
    `- **Checked at:** ${params.checkedAtLabel}`,
    `- **Filed by:** VisionClaw Storefront contributor-slot deadline watchdog`,
    "",
  ].join("\n");
}

export async function runStorefrontSlotWatchdog(deps: WatchdogDeps = {}): Promise<{
  skipped?: string;
  chicagoDate?: string;
  outcomes: WatchdogSlotOutcome[];
}> {
  const env = deps.env ?? process.env;
  if (env.STOREFRONT_SLOT_WATCHDOG_DISABLED === "1") {
    return { skipped: "disabled", outcomes: [] };
  }
  const isProd = env.NODE_ENV === "production" || env.REPLIT_DEPLOYMENT === "1";
  if (!isProd && env.STOREFRONT_SLOT_WATCHDOG_ENABLED !== "1") {
    return { skipped: "non_production", outcomes: [] };
  }

  const now = deps.now ?? new Date();
  const clock = getChicagoClock(now);
  const dueSlots = STOREFRONT_CONTRIBUTOR_SLOTS.filter((s) => clock.minutesSinceMidnight >= s.deadlineMinutesCT);
  if (dueSlots.length === 0) {
    return {
      chicagoDate: clock.date,
      outcomes: STOREFRONT_CONTRIBUTOR_SLOTS.map((s) => ({ slotId: s.id, status: "before_deadline" })),
    };
  }

  const pendingSlots = dueSlots.filter((s) => !handledToday.has(`${clock.date}:${s.id}`));
  if (pendingSlots.length === 0) {
    return { skipped: "already_checked_today", chicagoDate: clock.date, outcomes: [] };
  }

  const listFiles =
    deps.listFiles ??
    (async (folderId: string) => {
      const { listDriveFiles } = await import("../google-drive");
      const { ADMIN_TENANT_ID } = await import("../tenant-constants");
      return listDriveFiles({ tenantId: ADMIN_TENANT_ID, folderId, pageSize: 100 });
    });

  const rootListing = await listFiles(STOREFRONT_BUILD_INSIGHTS_FOLDER_ID);
  if (!rootListing.success || rootListing.complete === false || !Array.isArray(rootListing.files)) {
    return {
      skipped: `drive_listing_incomplete:${rootListing.error || "unknown"}`,
      chicagoDate: clock.date,
      outcomes: [],
    };
  }

  // Scoped YYYY-MM / YYYY-MM-DD day-folder resolution (never unscoped search).
  // If the SBI root contains today's YYYY-MM subfolder, descend via explicit
  // folderId into YYYY-MM and then YYYY-MM-DD so we inspect the actual daily
  // contributor folder. Falls back to the root listing if no YYYY-MM subfolder
  // exists (e.g. legacy flat layout or flat-list unit test fixtures).
  const monthName = clock.date.slice(0, 7);
  let targetFolderId = STOREFRONT_BUILD_INSIGHTS_FOLDER_ID;
  let listing = rootListing;
  const monthFolder = rootListing.files.find(
    (f) =>
      f.id &&
      String(f.name || "").trim() === monthName &&
      (!f.mimeType || f.mimeType === "application/vnd.google-apps.folder"),
  );
  if (monthFolder?.id) {
    const monthListing = await listFiles(monthFolder.id);
    if (!monthListing.success || monthListing.complete === false || !Array.isArray(monthListing.files)) {
      return {
        skipped: `drive_listing_incomplete:month:${monthListing.error || "unknown"}`,
        chicagoDate: clock.date,
        outcomes: [],
      };
    }
    const dayFolder = monthListing.files.find(
      (f) =>
        f.id &&
        String(f.name || "").trim() === clock.date &&
        (!f.mimeType || f.mimeType === "application/vnd.google-apps.folder"),
    );
    if (dayFolder?.id) {
      const dayListing = await listFiles(dayFolder.id);
      if (!dayListing.success || dayListing.complete === false || !Array.isArray(dayListing.files)) {
        return {
          skipped: `drive_listing_incomplete:day:${dayListing.error || "unknown"}`,
          chicagoDate: clock.date,
          outcomes: [],
        };
      }
      targetFolderId = dayFolder.id;
      listing = dayListing;
    }
  }

  const uploadPlaceholder =
    deps.uploadPlaceholder ??
    (async ({ fileName, content, parentFolderId }) => {
      const { uploadToDrive } = await import("../google-drive");
      return uploadToDrive({
        fileData: Buffer.from(content, "utf8"),
        fileName,
        mimeType: "text/markdown",
        parentFolderId,
        skipSubfolder: true,
        share: false,
        description: "Storefront Build Insights contributor-slot deadline watchdog placeholder",
      });
    });

  const notifyOwner =
    deps.notifyOwner ??
    (async ({ subject, text }) => {
      const to = env.OWNER_ALERT_EMAIL || env.OWNER_EMAIL || env.SITE_OWNER_EMAIL || env.SITE_CONTACT_EMAIL;
      if (!to) return;
      const { sendEmailDirect } = await import("../email");
      await sendEmailDirect({ to, subject, text });
    });

  const listingFiles = listing.files ?? [];
  const outcomes: WatchdogSlotOutcome[] = [];

  for (const slot of pendingSlots) {
    const key = `${clock.date}:${slot.id}`;
    const placeholderName = slot.placeholderFileName(clock.date);
    const placeholderExisting = listingFiles.find(
      (f) => String(f.name || "").toLowerCase() === placeholderName.toLowerCase(),
    );
    if (placeholderExisting) {
      handledToday.add(key);
      outcomes.push({
        slotId: slot.id,
        status: "placeholder_exists",
        placeholderFileName: placeholderName,
        fileId: placeholderExisting.id,
      });
      continue;
    }

    const matches = listingFiles.filter((f) => slot.matchesSubmissionName(String(f.name || ""), clock.date));
    const nonEmptyMatch = matches.find((f) => Number(f.size || 0) >= MIN_NON_EMPTY_SUBMISSION_BYTES);
    if (nonEmptyMatch) {
      handledToday.add(key);
      outcomes.push({ slotId: slot.id, status: "present", fileId: nonEmptyMatch.id });
      continue;
    }

    const extraDiag = deps.lookupDiagnosticReason
      ? await deps.lookupDiagnosticReason(slot, clock.date).catch(() => null)
      : null;
    const baseReason =
      matches.length > 0
        ? `empty submission (${matches.map((m) => `${m.name}:${Number(m.size || 0)}B`).join(", ")}) past deadline`
        : "no contributor file present in Storefront Build Insights folder past deadline";
    const reason = extraDiag ? `${baseReason}; ${extraDiag}` : baseReason;

    const markdown = buildNoSubmissionMarkdown({
      slot,
      chicagoDate: clock.date,
      checkedAtLabel: clock.timeLabel,
      reason,
    });

    const upload = await uploadPlaceholder({
      fileName: placeholderName,
      content: markdown,
      parentFolderId: targetFolderId,
    });

    if (upload.success) {
      handledToday.add(key);
      outcomes.push({
        slotId: slot.id,
        status: "placeholder_filed",
        reason,
        placeholderFileName: placeholderName,
        fileId: upload.fileId,
      });
      console.warn(`[storefront-watchdog] Filed placeholder ${placeholderName} (fileId=${upload.fileId || "unknown"}): ${reason}`);
      await notifyOwner({
        subject: `VisionClaw Storefront slot missed: ${slot.label} (${clock.date})`,
        text: [
          `The Storefront Build Insights deadline watchdog detected a missing or empty slot for ${slot.label} on ${clock.date}.`,
          "",
          `Reason: no submission — ${reason}`,
          `Placeholder filed: ${placeholderName} (Drive file ID: ${upload.fileId || "unknown"})`,
          `Checked at: ${clock.timeLabel}`,
        ].join("\n"),
      }).catch((e: any) => {
        console.warn(`[storefront-watchdog] Owner alert email failed (non-fatal): ${e?.message?.slice(0, 120)}`);
      });
    } else {
      outcomes.push({
        slotId: slot.id,
        status: "upload_failed",
        reason: `${reason}; placeholder upload failed: ${upload.error || "unknown"}`,
        placeholderFileName: placeholderName,
      });
      console.error(`[storefront-watchdog] Failed to file placeholder ${placeholderName}: ${upload.error || "unknown"}`);
    }
  }

  return { chicagoDate: clock.date, outcomes };
}
