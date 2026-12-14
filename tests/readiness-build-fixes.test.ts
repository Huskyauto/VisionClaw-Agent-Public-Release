import test from "node:test";
import assert from "node:assert/strict";
import { classifyStepMode } from "../server/ceo-persona-routing";
import { buildStyledHtml } from "../server/pdf-create";
import { createPackageTeaser } from "../server/lib/company-report-teasers";
import {
  verifyReadinessRunFolder,
  detectPersonalPhoneLeak,
  scrubPersonalPhoneFromText,
} from "../server/lib/readiness-build-verifier";

test("Fix 5: customer-facing PDF HTML and teaser PDF never include personal cell phone", async () => {
  const prevPhone = process.env.SITE_OWNER_PHONE;
  process.env.SITE_OWNER_PHONE = "[YOUR-PHONE]";
  try {
    const html = buildStyledHtml({
      title: "Sample Company — AI Readiness Report",
      subtitle: "Full Verified Audit",
      companyLines: ["[Your Company] | Ph. [YOUR-PHONE]"],
      footerLines: ["[Your Company] | [Your City, State] | [YOUR-PHONE]"],
      includePlatformBranding: true,
      sections: [{ title: "Executive Summary", content: "Verified live-site findings." }],
    });
    assert.equal(detectPersonalPhoneLeak(html), null, "Styled PDF HTML leaked personal phone");
    assert.ok(!html.includes("[YOUR-PHONE]"), "Styled PDF HTML must not contain personal phone");
    assert.ok(html.includes("[Your Company]") || html.includes("agenticcorporation.net"));

    const teaserBytes = await createPackageTeaser({
      kind: "readiness",
      company: "Sample Dental",
      sections: [{ heading: "Website AI Readiness", body: "Our recommendation: Add structured dental schema and online booking." }],
      coverage: "5 URLs reviewed",
      capturedAt: "2026-12-13T12:00:00Z",
    });
    const rawPdfText = Buffer.from(teaserBytes).toString("latin1");
    assert.ok(!rawPdfText.includes("[YOUR-PHONE]"), "Teaser PDF must not contain personal phone");
    assert.ok(!rawPdfText.includes("16675 W Orchard"), "Teaser PDF must not contain personal street address");
  } finally {
    if (prevPhone === undefined) delete process.env.SITE_OWNER_PHONE;
    else process.env.SITE_OWNER_PHONE = prevPhone;
  }
});

test("Fix 3: classifyStepMode never runs tool-requiring or readiness/resume steps in zero-tool leanMode", () => {
  assert.equal(
    classifyStepMode(
      "Resume order for the 20-company AI readiness build run and save each company's outputs in Drive",
      "General",
      ["web_search", "google_drive", "create_styled_report"],
    ),
    false,
  );
  assert.equal(
    classifyStepMode(
      "Resume order for AI readiness package with live site verification and dated run-folder in Drive",
      "Research",
    ),
    false,
  );
  // Pure text-only brainstorming with no toolChain may still use leanMode
  assert.equal(classifyStepMode("Brainstorm 5 talking points for the weekly memo", "Strategy"), true);
});

test("Fix 1 & 2: verifyReadinessRunFolder fails empty folders, teaser-only folders, thin reports, and phone leaks", () => {
  const empty = verifyReadinessRunFolder({
    company: "Libertyville Dental Associates",
    runFolderId: "folder_empty",
    files: [],
  });
  assert.equal(empty.ok, false);
  assert.equal(empty.status, "FAILED");
  assert.match(empty.reason || "", /EMPTY_RUN_FOLDER/);

  const teaserOnly = verifyReadinessRunFolder({
    company: "Libertyville Dental Associates",
    runFolderId: "folder_teaser_only",
    files: [{ id: "f1", name: "AI_Readiness_3Page_Teaser_Libertyville.pdf", size: 9500, mimeType: "application/pdf" }],
  });
  assert.equal(teaserOnly.ok, false);
  assert.equal(teaserOnly.status, "FAILED");
  assert.match(teaserOnly.reason || "", /MISSING_FULL_REPORT/);

  const phoneLeak = verifyReadinessRunFolder({
    company: "Nova Dental Care",
    runFolderId: "folder_leak",
    files: [
      { id: "f_full", name: "Nova_Dental_Care_AI_Readiness_Full_Report.pdf", size: 120_000, mimeType: "application/pdf" },
      { id: "f_teaser", name: "Nova_Dental_Care_AI_Readiness_Teaser.pdf", size: 22_000, mimeType: "application/pdf" },
    ],
    fullReportReadback: {
      fileId: "f_full",
      fileName: "Nova_Dental_Care_AI_Readiness_Full_Report.pdf",
      bytes: 120_000,
      pageCount: 15,
      charCount: 38_000,
      text: "Full report text without phone.",
    },
    teaserReadback: {
      fileId: "f_teaser",
      fileName: "Nova_Dental_Care_AI_Readiness_Teaser.pdf",
      bytes: 22_000,
      pageCount: 3,
      charCount: 2_800,
      text: "Contact us at Ph. [YOUR-PHONE]",
    },
  });
  assert.equal(phoneLeak.ok, false);
  assert.match(phoneLeak.reason || "", /PERSONAL_PHONE_LEAK/);

  const good = verifyReadinessRunFolder({
    company: "Libertyville Dental Associates",
    runFolderId: "folder_good",
    files: [
      { id: "f_full", name: "Libertyville_Dental_Associates_AI_Readiness_Full_Report.pdf", size: 185_000, mimeType: "application/pdf" },
      { id: "f_teaser", name: "Libertyville_Dental_Associates_AI_Readiness_3Page_Teaser.pdf", size: 32_000, mimeType: "application/pdf" },
    ],
    fullReportReadback: {
      fileId: "f_full",
      fileName: "Libertyville_Dental_Associates_AI_Readiness_Full_Report.pdf",
      bytes: 185_000,
      pageCount: 16,
      charCount: 41_200,
      text: "[Your Company] | [Your City, State] | agenticcorporation.net | huskyauto@gmail.com",
    },
    teaserReadback: {
      fileId: "f_teaser",
      fileName: "Libertyville_Dental_Associates_AI_Readiness_3Page_Teaser.pdf",
      bytes: 32_000,
      pageCount: 3,
      charCount: 3_100,
      text: "[Your Company] | [Your City, State] | agenticcorporation.net | huskyauto@gmail.com",
    },
  });
  assert.equal(good.ok, true);
  assert.equal(good.status, "COMPLETE");
  assert.equal(good.failures.length, 0);
  assert.equal(scrubPersonalPhoneFromText("[Your Company] | Ph. [YOUR-PHONE]"), "[Your Company]");
});
