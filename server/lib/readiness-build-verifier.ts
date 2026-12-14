/**
 * Readiness Build Completion & Run-Folder Integrity Verifier (Fix Brief v1.0, 2026-12-13).
 *
 * Enforces:
 * 1. Completion contract: a company build may NOT report complete until the full
 *    report artifact exists in Drive and is verified by read-back (non-trivial size,
 *    pages, and character count). A teaser is a by-product, never a substitute.
 * 2. Run-folder integrity: the company's dated run folder must contain both the
 *    full report PDF and the teaser PDF; an empty run folder is a hard FAILED state.
 * 3. Contact-line hygiene: personal phone numbers must never appear in customer-facing
 *    report or teaser text.
 */

export const MIN_FULL_REPORT_BYTES = 20_000;
export const MIN_FULL_REPORT_PAGES = 6;
export const MIN_FULL_REPORT_CHARS = 8_000;

export const APPROVED_BUSINESS_IDENTITY_LINES = [
  "[Your Company] | [Your City, State] | agenticcorporation.net",
  "huskyauto@gmail.com",
] as const;

export interface RunFolderFileEntry {
  id: string;
  name: string;
  size?: number;
  mimeType?: string;
  webViewLink?: string;
}

export interface PdfReadbackStats {
  fileId: string;
  fileName: string;
  bytes: number;
  pageCount: number;
  charCount: number;
  text: string;
}

export interface ReadinessVerificationResult {
  ok: boolean;
  status: "COMPLETE" | "FAILED";
  company: string;
  runFolderId: string;
  failures: string[];
  reason?: string;
  fullReport?: {
    id: string;
    name: string;
    bytes: number;
    pageCount?: number;
    charCount?: number;
    webViewLink?: string;
  };
  teaser?: {
    id: string;
    name: string;
    bytes: number;
    pageCount?: number;
    charCount?: number;
    webViewLink?: string;
  };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function detectPersonalPhoneLeak(text: string): string | null {
  if (!text) return null;
  const patterns: RegExp[] = [
    /(?:\+?1[\s.-]?)?\(?224\)?[\s.-]?406[\s.-]?1673/i,
    /\bPh\.?\s*(?:\+?1[\s.-]?)?\(?224\)?[\s.-]?406[\s.-]?1673/i,
  ];
  const envPhone = (process.env.SITE_OWNER_PHONE || "").trim();
  if (envPhone && envPhone.replace(/\D/g, "").length >= 7) {
    const digits = envPhone.replace(/\D/g, "");
    patterns.push(new RegExp(escapeRegex(envPhone), "i"));
    if (digits.length === 10) {
      patterns.push(new RegExp(`\\(?${digits.slice(0, 3)}\\)?[\\s.-]?${digits.slice(3, 6)}[\\s.-]?${digits.slice(6)}`, "i"));
    }
  }
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return m[0];
  }
  return null;
}

export function scrubPersonalPhoneFromText(text: string): string {
  if (!text) return text;
  let out = text
    .replace(/\s*\|\s*(?:Ph\.?\s*)?(?:\+?1[\s.-]?)?\(?224\)?[\s.-]?406[\s.-]?1673/gi, "")
    .replace(/(?:Ph\.?\s*)?(?:\+?1[\s.-]?)?\(?224\)?[\s.-]?406[\s.-]?1673/gi, "");
  const envPhone = (process.env.SITE_OWNER_PHONE || "").trim();
  if (envPhone && envPhone.replace(/\D/g, "").length >= 7) {
    out = out
      .replace(new RegExp(`\\s*\\|\\s*(?:Ph\\.?\\s*)?${escapeRegex(envPhone)}`, "gi"), "")
      .replace(new RegExp(`(?:Ph\\.?\\s*)?${escapeRegex(envPhone)}`, "gi"), "");
  }
  return out;
}

export function isTeaserFilename(name: string): boolean {
  return /(?:teaser|preview)/i.test(name);
}

export function verifyReadinessRunFolder(input: {
  company: string;
  runFolderId: string;
  files: RunFolderFileEntry[];
  fullReportReadback?: PdfReadbackStats;
  teaserReadback?: PdfReadbackStats;
}): ReadinessVerificationResult {
  const failures: string[] = [];
  const files = Array.isArray(input.files) ? input.files : [];

  if (files.length === 0) {
    failures.push(`EMPTY_RUN_FOLDER: Drive run folder ${input.runFolderId} for "${input.company}" is empty.`);
    return {
      ok: false,
      status: "FAILED",
      company: input.company,
      runFolderId: input.runFolderId,
      failures,
      reason: failures[0],
    };
  }

  const pdfFiles = files.filter(
    (f) => /\.pdf$/i.test(f.name) || f.mimeType === "application/pdf",
  );
  const fullCandidates = pdfFiles
    .filter((f) => !isTeaserFilename(f.name))
    .sort((a, b) => (b.size || 0) - (a.size || 0));
  const teaserCandidates = pdfFiles
    .filter((f) => isTeaserFilename(f.name))
    .sort((a, b) => (b.size || 0) - (a.size || 0));

  const fullFile = fullCandidates[0];
  const teaserFile = teaserCandidates[0];

  if (!fullFile) {
    failures.push(
      `MISSING_FULL_REPORT: No full report PDF found in run folder ${input.runFolderId} for "${input.company}". A teaser is a by-product of the full report, never a substitute.`,
    );
  } else {
    const bytes = input.fullReportReadback?.bytes ?? fullFile.size ?? 0;
    if (bytes < MIN_FULL_REPORT_BYTES) {
      failures.push(
        `TRIVIAL_FULL_REPORT: Full report "${fullFile.name}" is only ${bytes} bytes (minimum ${MIN_FULL_REPORT_BYTES} bytes required).`,
      );
    }
    if (input.fullReportReadback) {
      if (input.fullReportReadback.pageCount < MIN_FULL_REPORT_PAGES) {
        failures.push(
          `SHORT_FULL_REPORT: Full report "${fullFile.name}" has ${input.fullReportReadback.pageCount} pages (minimum ${MIN_FULL_REPORT_PAGES} pages required).`,
        );
      }
      if (input.fullReportReadback.charCount < MIN_FULL_REPORT_CHARS) {
        failures.push(
          `THIN_FULL_REPORT: Full report "${fullFile.name}" has ${input.fullReportReadback.charCount} characters (minimum ${MIN_FULL_REPORT_CHARS} characters required).`,
        );
      }
      const leaked = detectPersonalPhoneLeak(input.fullReportReadback.text);
      if (leaked) {
        failures.push(`PERSONAL_PHONE_LEAK: Full report "${fullFile.name}" contains forbidden personal phone "${leaked}".`);
      }
    }
  }

  if (!teaserFile) {
    failures.push(
      `MISSING_TEASER: No teaser PDF found in run folder ${input.runFolderId} for "${input.company}".`,
    );
  } else {
    const teaserBytes = input.teaserReadback?.bytes ?? teaserFile.size ?? 0;
    if (teaserBytes <= 0) {
      failures.push(`EMPTY_TEASER: Teaser "${teaserFile.name}" is 0 bytes.`);
    }
    if (input.teaserReadback) {
      const leaked = detectPersonalPhoneLeak(input.teaserReadback.text);
      if (leaked) {
        failures.push(`PERSONAL_PHONE_LEAK: Teaser "${teaserFile.name}" contains forbidden personal phone "${leaked}".`);
      }
    }
  }

  const ok = failures.length === 0;
  return {
    ok,
    status: ok ? "COMPLETE" : "FAILED",
    company: input.company,
    runFolderId: input.runFolderId,
    failures,
    ...(ok ? {} : { reason: failures.join(" | ") }),
    ...(fullFile
      ? {
          fullReport: {
            id: fullFile.id,
            name: fullFile.name,
            bytes: input.fullReportReadback?.bytes ?? fullFile.size ?? 0,
            pageCount: input.fullReportReadback?.pageCount,
            charCount: input.fullReportReadback?.charCount,
            webViewLink: fullFile.webViewLink,
          },
        }
      : {}),
    ...(teaserFile
      ? {
          teaser: {
            id: teaserFile.id,
            name: teaserFile.name,
            bytes: input.teaserReadback?.bytes ?? teaserFile.size ?? 0,
            pageCount: input.teaserReadback?.pageCount,
            charCount: input.teaserReadback?.charCount,
            webViewLink: teaserFile.webViewLink,
          },
        }
      : {}),
  };
}
