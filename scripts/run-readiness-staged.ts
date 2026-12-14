/**
 * 4-Stage Parallel AI Readiness Pipeline (scripts/run-readiness-staged.ts)
 *
 * Separates the four independent bottlenecks so multiple agents/workers can run
 * in parallel without slamming Browserless:
 *   Stage 1 (Crawl Pool):       Up to 5 companies crawled concurrently (with HTTP-0 retry)
 *   Stage 2 (Draft Pool):       Up to 3 companies drafted concurrently (3 sections + teaser)
 *   Stage 3 (PDF Render Pool):  Auto-scaled to getBrowserlessPoolSize() parallel lanes
 *                               (1 lane for 1 key, 2 for 2 keys, 3 for 3 keys, etc.)
 *                               with automatic per-key 429 failover inside browserless-pool.ts
 *   Stage 4 (Verify Pool):      Parallel Drive read-back verification + zero personal phone scan
 *
 * Usage:
 *   npx tsx scripts/run-readiness-staged.ts --targets=path/to/targets.json [--force]
 *   npx tsx scripts/run-readiness-staged.ts --start=2 --end=20 [--crawl=5] [--draft=3] [--pdf=auto]
 */

import fs from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { generateStyledPdf, type StyledSection } from "../server/pdf-create";
import { getBrowserlessPoolSize, getBrowserlessPoolStatus } from "../server/lib/browserless-pool";
import { readDriveFileBytes, getDriveFileInfo, listDriveFiles } from "../server/google-drive";
import { runLlmTask } from "../server/llm-task";
import {
  verifyReadinessRunFolder,
  detectPersonalPhoneLeak,
  APPROVED_BUSINESS_IDENTITY_LINES,
} from "../server/lib/readiness-build-verifier";

const TENANT_ID = 1;
const DEFAULT_LEDGER_PATH = path.resolve("generated-artifacts/readiness-batch-2026-12-13.json");

export interface StagedTarget {
  num: number;
  company: string;
  slug: string;
  url: string;
  city: string;
  industry: string;
  email?: string;
}

interface CrawledPage {
  url: string;
  status: number;
  title: string;
  metaDescription: string;
  h1s: string[];
  h2s: string[];
  hasJsonLd: boolean;
  jsonLdTypes: string[];
  hasViewport: boolean;
  hasOgTags: boolean;
  wordCount: number;
  textExcerpt: string;
  links: string[];
}

interface CrawledCompany {
  target: StagedTarget;
  finalUrl: string;
  allPages: CrawledPage[];
  home: CrawledPage;
  evidencePacket: Record<string, any>;
}

interface DraftedCompany extends CrawledCompany {
  fullSections: StyledSection[];
  teaserSections: StyledSection[];
}

interface RenderedCompany extends DraftedCompany {
  runFolderLabel: string;
  fullFileName: string;
  teaserFileName: string;
  fullFileId: string;
  fullViewUrl?: string;
  teaserFileId: string;
  teaserViewUrl?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<Array<{ item: T; ok: true; value: R } | { item: T; ok: false; error: string }>> {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  const results: Array<{ item: T; ok: true; value: R } | { item: T; ok: false; error: string }> = new Array(items.length);
  let nextIdx = 0;

  const runner = async () => {
    while (true) {
      const i = nextIdx++;
      if (i >= items.length) return;
      try {
        const value = await worker(items[i]);
        results[i] = { item: items[i], ok: true, value };
      } catch (err: any) {
        results[i] = { item: items[i], ok: false, error: String(err?.message || err) };
      }
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runner()));
  return results;
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchUrlWithRetry(
  url: string,
  retries = 2,
): Promise<{ status: number; text: string; contentType: string; finalUrl: string }> {
  let last = { status: 0, text: "", contentType: "", finalUrl: url };
  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 18_000);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        redirect: "follow",
        headers: { "User-Agent": "Mozilla/5.0 (compatible; VisionClaw-ReadinessAudit/1.0; +https://agenticcorporation.net)" },
      });
      const text = await res.text();
      return { status: res.status, text, contentType: res.headers.get("content-type") || "", finalUrl: res.url || url };
    } catch (err: any) {
      last = { status: 0, text: `FETCH_ERROR: ${err?.message || String(err)}`, contentType: "", finalUrl: url };
      if (attempt <= retries) await sleep(attempt * 2_000);
    } finally {
      clearTimeout(timer);
    }
  }
  return last;
}

function parsePage(url: string, status: number, html: string): CrawledPage {
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").replace(/\s+/g, " ").trim();
  const metaDescription =
    (html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)?.[1] ||
      html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i)?.[1] ||
      "").trim();
  const h1s = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => stripHtml(m[1])).filter(Boolean);
  const h2s = [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi)].map((m) => stripHtml(m[1])).filter(Boolean).slice(0, 15);
  const jsonLdBlocks = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  const jsonLdTypes: string[] = [];
  for (const b of jsonLdBlocks) {
    for (const tm of b[1].matchAll(/"@type"\s*:\s*"([^"]+)"/g)) {
      if (!jsonLdTypes.includes(tm[1])) jsonLdTypes.push(tm[1]);
    }
  }
  const hasViewport = /<meta[^>]+name=["']viewport["']/i.test(html);
  const hasOgTags = /<meta[^>]+property=["']og:/i.test(html);
  const plain = stripHtml(html);
  const words = plain.split(/\s+/).filter(Boolean);
  const origin = new URL(url).origin;
  const rawLinks = [...html.matchAll(/href=["']([^"'#]+)["']/gi)].map((m) => m[1]);
  const links: string[] = [];
  for (const href of rawLinks) {
    try {
      const resolved = new URL(href, url);
      if (resolved.origin === origin && !/\.(?:png|jpe?g|gif|svg|webp|css|js|pdf|ico|woff2?)$/i.test(resolved.pathname)) {
        const clean = `${resolved.origin}${resolved.pathname}`.replace(/\/$/, "") || resolved.origin;
        if (!links.includes(clean)) links.push(clean);
      }
    } catch {
      /* ignore */
    }
  }
  return {
    url,
    status,
    title,
    metaDescription,
    h1s,
    h2s,
    hasJsonLd: jsonLdBlocks.length > 0,
    jsonLdTypes,
    hasViewport,
    hasOgTags,
    wordCount: words.length,
    textExcerpt: plain.slice(0, 2600),
    links: links.slice(0, 30),
  };
}

async function extractPdfTextAndPages(buf: Buffer): Promise<{ pageCount: number; charCount: number; text: string }> {
  const doc = await PDFDocument.load(buf);
  const pageCount = doc.getPageCount();
  let text = "";
  try {
    const pdfParseMod: any = await import("pdf-parse");
    const pdfParse = pdfParseMod.default || pdfParseMod;
    if (typeof pdfParse === "function") {
      const parsed = await pdfParse(buf);
      text = String(parsed?.text || "").trim();
    } else if (typeof pdfParseMod.PDFParse === "function") {
      const parser = new pdfParseMod.PDFParse({ data: buf });
      const parsed = await parser.getText();
      text = String(parsed?.text || "").trim();
    }
  } catch {
    /* fallback */
  }
  return { pageCount, charCount: text.length, text };
}

async function stage1Crawl(target: StagedTarget): Promise<CrawledCompany> {
  const homeRaw = await fetchUrlWithRetry(target.url, 2);
  if (homeRaw.status < 200 || homeRaw.status >= 400) {
    throw new Error(`Live site ${target.url} unreachable (HTTP ${homeRaw.status})`);
  }
  const actualOrigin = new URL(homeRaw.finalUrl).origin;
  const home = parsePage(homeRaw.finalUrl, homeRaw.status, homeRaw.text);

  const [robotsRaw, llmsRaw, sitemapRaw] = await Promise.all([
    fetchUrlWithRetry(`${actualOrigin}/robots.txt`, 1),
    fetchUrlWithRetry(`${actualOrigin}/llms.txt`, 1),
    fetchUrlWithRetry(`${actualOrigin}/sitemap.xml`, 1),
  ]);

  const priorityLinks = home.links
    .filter((l) => l !== actualOrigin && l !== target.url.replace(/\/$/, ""))
    .sort((a, b) => {
      const score = (u: string) =>
        /(about|team|service|contact|book|appointment|schedule|quote|estimate|practice|attorney|menu|product|catalog|pricing|insurance|emergency)/i.test(u)
          ? 0
          : 1;
      return score(a) - score(b);
    })
    .slice(0, 6);

  const subRaw = await Promise.all(priorityLinks.map((link) => fetchUrlWithRetry(link, 1)));
  const subPages: CrawledPage[] = subRaw
    .filter((r) => r.status >= 200 && r.status < 400)
    .map((r) => parsePage(r.finalUrl, r.status, r.text));

  const allPages = [home, ...subPages];
  const evidencePacket = {
    company: target.company,
    industry: target.industry,
    location: target.city,
    website: homeRaw.finalUrl,
    capturedAt: new Date().toISOString(),
    pagesCrawled: allPages.length,
    technicalChecks: {
      httpsEnabled: homeRaw.finalUrl.startsWith("https://"),
      robotsTxtStatus: robotsRaw.status,
      robotsTxtPreview: robotsRaw.text.slice(0, 800),
      llmsTxtStatus: llmsRaw.status,
      llmsTxtPresent: llmsRaw.status === 200 && llmsRaw.text.trim().length > 20,
      sitemapXmlStatus: sitemapRaw.status,
      sitemapPresent: sitemapRaw.status === 200 && /<urlset|<sitemapindex/i.test(sitemapRaw.text),
      homepageTitle: home.title,
      homepageMetaDescription: home.metaDescription,
      homepageWordCount: home.wordCount,
      homepageJsonLdTypes: home.jsonLdTypes,
      homepageHasViewport: home.hasViewport,
      homepageHasOgTags: home.hasOgTags,
    },
    pages: allPages.map((p) => ({
      url: p.url,
      status: p.status,
      title: p.title,
      metaDescription: p.metaDescription,
      h1s: p.h1s,
      h2s: p.h2s,
      hasJsonLd: p.hasJsonLd,
      jsonLdTypes: p.jsonLdTypes,
      wordCount: p.wordCount,
      textExcerpt: p.textExcerpt,
    })),
  };

  console.log(`[stage1-crawl] #${target.num} ${target.company}: ${allPages.length} pages crawled`);
  return { target, finalUrl: homeRaw.finalUrl, allPages, home, evidencePacket };
}

async function stage2Draft(crawled: CrawledCompany): Promise<DraftedCompany> {
  const { target, finalUrl, evidencePacket } = crawled;
  const model = process.env.GEMINI_HYDROGEN_API_KEY ? "gemini-4-hydrogen" : "claude-sonnet-5";

  const draftPart = async (partName: string, instructions: string): Promise<StyledSection[]> => {
    const res = await runLlmTask({
      model,
      requiresTools: false,
      costExempt: true,
      thinking: "low",
      maxTokens: 16_000,
      timeoutMs: 120_000,
      tenantId: TENANT_ID,
      prompt: `You are a senior AI Readiness & Digital Strategy Auditor for [Your Company] (VisionClaw).
Write ${partName} of a comprehensive, executive-grade AI Readiness Audit Report for "${target.company}" (${target.industry}, ${target.city}, ${finalUrl}).

HARD RULES:
- Use ONLY verified facts from the LIVE SITE EVIDENCE JSON provided below. NEVER invent phone numbers, revenue figures, fake customer counts, fake reviews, or unverified claims.
- NEVER include any personal phone number (and no phone line at all in contact/footer blocks).
- Write deep, thorough, consultative prose (~11,000-14,000 characters for this part) with concrete page-level citations, specific URLs from the evidence, data tables, bullet checklists, and highlight boxes.
- ${instructions}

Return STRICT JSON matching:
{
  "sections": [
    {
      "title": "Section Title",
      "content": "Multi-paragraph detailed analysis...",
      "bullets": ["Specific verified finding or action item..."],
      "highlight": "Key executive takeaway...",
      "table": { "headers": ["Col 1", "Col 2", "Col 3"], "rows": [["...", "...", "..."]] }
    }
  ]
}`,
      input: evidencePacket,
    });
    if (!res.success || !res.json || !Array.isArray((res.json as any).sections)) {
      throw new Error(`LLM draft failed for ${partName}: ${res.error || "no sections"}`);
    }
    return (res.json as any).sections as StyledSection[];
  };

  const [part1, part2, part3] = await Promise.all([
    draftPart(
      "Part 1 (Sections 1-3)",
      "Cover: (1) Executive Summary & Overall AI Readiness Scorecard (compute an honest, transparent score out of 100 based solely on measured technical signals: HTTPS, meta tags, JSON-LD schema, llms.txt, robots.txt, sitemap, mobile viewport, content depth, conversion pathways), (2) Live-Site Technical & AI Discoverability Audit (robots.txt, llms.txt, sitemap.xml, JSON-LD schema, OpenGraph, heading hierarchy), and (3) Page-by-Page Live Evidence Inventory (include a structured table of every crawled URL with title, word count, H1, schema status, and observed gaps).",
    ),
    draftPart(
      "Part 2 (Sections 4-6)",
      `Cover: (4) Generative Engine Optimization (GEO) & AI-Agent Discovery Readiness (how ChatGPT, Perplexity, Claude, and Google AI Overviews currently interpret the site and what blocks citation/recommendation for ${target.industry} buyers), (5) Customer Conversion Funnel, Trust Signals & UX Friction Analysis (online booking/quote/intake pathways, pricing/process clarity, emergency or urgent inquiry capture, mobile usability based strictly on observed site text), and (6) Service-Line & Local Market Positioning Analysis for ${target.city}.`,
    ),
    draftPart(
      "Part 3 (Sections 7-9)",
      `Cover: (7) High-Impact AI & Revenue Growth Opportunities tailored to ${target.industry} (missed-call / after-hours AI intake & triage, automated follow-up & reactivation, high-value service education grounded in services observed on the site, review & reputation workflows — qualitative impact only, no invented dollar forecasts), (8) Practical 30 / 60 / 90-Day Implementation Roadmap (with owners, effort level, and acceptance checks in a clear table), and (9) Audit Scope, Verification Methodology & Public-Source Limitations Appendix.`,
    ),
  ]);

  const fullSections: StyledSection[] = [...part1, ...part2, ...part3];

  const teaserDraft = await runLlmTask({
    model,
    requiresTools: false,
    costExempt: true,
    thinking: "low",
    maxTokens: 4000,
    timeoutMs: 60_000,
    tenantId: TENANT_ID,
    prompt: `Extract a crisp 3-section Executive Preview Teaser strictly from the completed Full AI Readiness Report below for "${target.company}".
RULES:
- Every bullet and finding MUST come directly from the Full Report sections provided — no generic boilerplate, no invented facts, no phone numbers.
- Keep it concise so it renders cleanly as a 3-page teaser preview (cover + findings + Visit Us).
- Explicitly reference the specific live-site findings measured in the full report (URLs, schema, llms.txt, conversion gaps, top 3 priority actions).

Return STRICT JSON:
{
  "sections": [
    { "title": "1. Verified Live-Site AI Readiness Findings", "content": "...", "bullets": ["..."], "highlight": "..." },
    { "title": "2. Top Conversion & Growth Priorities (From Full Report)", "content": "...", "bullets": ["..."] }
  ]
}`,
    input: {
      company: target.company,
      website: finalUrl,
      fullReportHeadings: fullSections.map((s) => s.title),
      fullReportExcerpts: fullSections.map((s) => ({
        title: s.title,
        highlight: s.highlight,
        bullets: (s.bullets || []).slice(0, 4),
        contentSnippet: (s.content || "").slice(0, 600),
      })),
    },
  });

  if (!teaserDraft.success || !teaserDraft.json || !Array.isArray((teaserDraft.json as any).sections)) {
    throw new Error(`Teaser derivation failed: ${teaserDraft.error || "no sections"}`);
  }

  console.log(`[stage2-draft] #${target.num} ${target.company}: drafted ${fullSections.length} full sections + teaser`);
  return { ...crawled, fullSections, teaserSections: (teaserDraft.json as any).sections as StyledSection[] };
}

async function stage3Render(drafted: DraftedCompany, datePrefix: string): Promise<RenderedCompany> {
  const { target, finalUrl, allPages, home, evidencePacket, fullSections, teaserSections } = drafted;
  const runFolderLabel = `${datePrefix}_${target.slug}`;
  const fullFileName = `${target.company.replace(/[^a-zA-Z0-9]+/g, "_")}_AI_Readiness_Full_Report.pdf`;
  const teaserFileName = `${target.company.replace(/[^a-zA-Z0-9]+/g, "_")}_AI_Readiness_3Page_Teaser.pdf`;

  const fullPdfRes = await generateStyledPdf({
    tenantId: TENANT_ID,
    title: `${target.company} — Complete AI Readiness & Growth Audit`,
    subtitle: `Verified Live-Site Technical, GEO, Conversion & Opportunity Report (${finalUrl})`,
    companyLines: [`Prepared for: ${target.company}`, ...APPROVED_BUSINESS_IDENTITY_LINES],
    coverStats: [
      { value: `${allPages.length}`, label: "Live Pages Audited" },
      { value: evidencePacket.technicalChecks.llmsTxtPresent ? "Present" : "Missing", label: "llms.txt Status" },
      { value: home.hasJsonLd ? `${home.jsonLdTypes.length} Types` : "Missing", label: "JSON-LD Schema" },
      { value: `${home.wordCount}`, label: "Homepage Words" },
    ],
    sections: fullSections,
    footerLines: [
      ...APPROVED_BUSINESS_IDENTITY_LINES,
      "Verified public-source live-site audit. No invented metrics or guaranteed outcomes.",
    ],
    includePlatformBranding: true,
    readableBody: true,
    fileName: fullFileName,
    folderLabel: runFolderLabel,
  });

  if (!fullPdfRes.success || !fullPdfRes.fileId) {
    throw new Error(`Full Report PDF render failed: ${fullPdfRes.error}`);
  }

  // With a single Browserless key, pace slightly between the two PDFs; with 2+ keys, the pool routes across lanes directly.
  if (getBrowserlessPoolSize() <= 1) {
    await sleep(10_000);
  }

  const teaserPdfRes = await generateStyledPdf({
    tenantId: TENANT_ID,
    title: `${target.company} — AI Readiness 3-Page Teaser`,
    subtitle: "Verified Preview Derived from Complete Researched Audit Report",
    companyLines: [`Prepared for: ${target.company}`, ...APPROVED_BUSINESS_IDENTITY_LINES],
    coverStats: [
      { value: `${allPages.length}`, label: "Live Pages Audited" },
      { value: evidencePacket.technicalChecks.llmsTxtPresent ? "Present" : "Missing", label: "llms.txt" },
      { value: `${fullSections.length}`, label: "Full Report Sections" },
    ],
    sections: teaserSections,
    footerLines: [
      "Full researched AI Readiness report is complete and ready upon request.",
      ...APPROVED_BUSINESS_IDENTITY_LINES,
    ],
    includePlatformBranding: true,
    fileName: teaserFileName,
    folderLabel: runFolderLabel,
  });

  if (!teaserPdfRes.success || !teaserPdfRes.fileId) {
    throw new Error(`3-Page Teaser PDF render failed: ${teaserPdfRes.error}`);
  }

  console.log(`[stage3-pdf] #${target.num} ${target.company}: Full + Teaser rendered & uploaded`);
  return {
    ...drafted,
    runFolderLabel,
    fullFileName,
    teaserFileName,
    fullFileId: fullPdfRes.fileId,
    fullViewUrl: fullPdfRes.viewUrl,
    teaserFileId: teaserPdfRes.fileId,
    teaserViewUrl: teaserPdfRes.viewUrl,
  };
}

async function stage4Verify(rendered: RenderedCompany) {
  const { target, finalUrl, runFolderLabel, fullFileName, teaserFileName, fullFileId, fullViewUrl, teaserFileId, teaserViewUrl } = rendered;
  const [fullInfo, fullDriveBuf, teaserDriveBuf] = await Promise.all([
    getDriveFileInfo(fullFileId),
    readDriveFileBytes(fullFileId),
    readDriveFileBytes(teaserFileId),
  ]);
  const parentFolderId =
    (Array.isArray((fullInfo.file as any)?.parents) && (fullInfo.file as any).parents[0]) || runFolderLabel;
  const folderListing = await listDriveFiles({ folderId: String(parentFolderId), tenantId: TENANT_ID, maxResults: 50 });
  const listedFiles = (folderListing.files || []).map((f: any) => ({
    id: String(f.id),
    name: String(f.name),
    size: f.size ? Number(f.size) : undefined,
    mimeType: f.mimeType,
    webViewLink: f.webViewLink,
  }));

  const [fullStats, teaserStats] = await Promise.all([
    extractPdfTextAndPages(fullDriveBuf),
    extractPdfTextAndPages(teaserDriveBuf),
  ]);

  const verification = verifyReadinessRunFolder({
    company: target.company,
    runFolderId: String(parentFolderId),
    files: listedFiles.length
      ? listedFiles
      : [
          { id: fullFileId, name: fullFileName, size: fullDriveBuf.length, mimeType: "application/pdf", webViewLink: fullViewUrl },
          { id: teaserFileId, name: teaserFileName, size: teaserDriveBuf.length, mimeType: "application/pdf", webViewLink: teaserViewUrl },
        ],
    fullReportReadback: {
      fileId: fullFileId,
      fileName: fullFileName,
      bytes: fullDriveBuf.length,
      pageCount: fullStats.pageCount,
      charCount: fullStats.charCount,
      text: fullStats.text,
    },
    teaserReadback: {
      fileId: teaserFileId,
      fileName: teaserFileName,
      bytes: teaserDriveBuf.length,
      pageCount: teaserStats.pageCount,
      charCount: teaserStats.charCount,
      text: teaserStats.text,
    },
  });

  const receipt = {
    num: target.num,
    company: target.company,
    website: finalUrl,
    runFolderLabel,
    runFolderId: String(parentFolderId),
    ok: verification.ok,
    status: verification.status,
    failures: verification.failures,
    fullReport: {
      fileId: fullFileId,
      bytes: fullDriveBuf.length,
      pageCount: fullStats.pageCount,
      charCount: fullStats.charCount,
      personalPhoneLeak: detectPersonalPhoneLeak(fullStats.text),
    },
    teaser: {
      fileId: teaserFileId,
      bytes: teaserDriveBuf.length,
      pageCount: teaserStats.pageCount,
      charCount: teaserStats.charCount,
      personalPhoneLeak: detectPersonalPhoneLeak(teaserStats.text),
    },
    completedAt: new Date().toISOString(),
  };

  console.log(
    `[stage4-verify] #${target.num} ${target.company} => ${verification.ok ? "PASS" : "FAIL"} | Full=${fullStats.pageCount}p/${fullStats.charCount}ch | Teaser=${teaserStats.pageCount}p/${teaserStats.charCount}ch`,
  );
  return receipt;
}

function loadLedger(ledgerPath: string): Record<string, any> {
  try {
    if (fs.existsSync(ledgerPath)) return JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
  } catch {
    /* ignore */
  }
  return { startedAt: new Date().toISOString(), companies: {} };
}

function saveLedger(ledgerPath: string, ledger: Record<string, any>) {
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  ledger.updatedAt = new Date().toISOString();
  fs.writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2));
}

async function main() {
  const args = process.argv.slice(2);
  const targetsFile = args.find((a) => a.startsWith("--targets="))?.split("=")[1];
  const ledgerPath = args.find((a) => a.startsWith("--ledger="))?.split("=")[1] || DEFAULT_LEDGER_PATH;
  const datePrefix = args.find((a) => a.startsWith("--date="))?.split("=")[1] || new Date().toISOString().slice(0, 10);
  const crawlConc = Number(args.find((a) => a.startsWith("--crawl="))?.split("=")[1] || 5);
  const draftConc = Number(args.find((a) => a.startsWith("--draft="))?.split("=")[1] || 3);
  const poolSize = getBrowserlessPoolSize();
  const pdfArg = args.find((a) => a.startsWith("--pdf="))?.split("=")[1];
  const pdfConc = pdfArg && pdfArg !== "auto" ? Math.max(1, Number(pdfArg)) : Math.max(1, poolSize);
  const force = args.includes("--force");

  if (!targetsFile || !fs.existsSync(targetsFile)) {
    console.error("Usage: npx tsx scripts/run-readiness-staged.ts --targets=path/to/targets.json [--date=YYYY-MM-DD] [--crawl=5] [--draft=3] [--pdf=auto] [--force]");
    process.exit(1);
  }

  const allTargets: StagedTarget[] = JSON.parse(fs.readFileSync(targetsFile, "utf8"));
  const ledger = loadLedger(ledgerPath);
  const pending = allTargets.filter((t) => force || !(ledger.companies[String(t.num)] && ledger.companies[String(t.num)].ok));

  console.log(
    `[staged] 4-Stage Pipeline: ${pending.length}/${allTargets.length} pending | crawl=${crawlConc} | draft=${draftConc} | pdf=${pdfConc} (Browserless keys=${poolSize})`,
  );
  if (pending.length === 0) {
    console.log("[staged] All targets already verified PASS.");
    return;
  }

  // Stage 1: Parallel Crawl
  const crawledRes = await runPool(pending, crawlConc, stage1Crawl);
  const crawledOk: CrawledCompany[] = [];
  for (const r of crawledRes) {
    if (r.ok) crawledOk.push(r.value);
    else {
      console.error(`[stage1-crawl] #${r.item.num} ${r.item.company} FAILED: ${r.error}`);
      ledger.companies[String(r.item.num)] = { num: r.item.num, company: r.item.company, ok: false, stage: "crawl", error: r.error, failedAt: new Date().toISOString() };
      saveLedger(ledgerPath, ledger);
    }
  }

  // Stage 2: Parallel Draft
  const draftedRes = await runPool(crawledOk, draftConc, stage2Draft);
  const draftedOk: DraftedCompany[] = [];
  for (const r of draftedRes) {
    if (r.ok) draftedOk.push(r.value);
    else {
      console.error(`[stage2-draft] #${r.item.target.num} ${r.item.target.company} FAILED: ${r.error}`);
      ledger.companies[String(r.item.target.num)] = { num: r.item.target.num, company: r.item.target.company, ok: false, stage: "draft", error: r.error, failedAt: new Date().toISOString() };
      saveLedger(ledgerPath, ledger);
    }
  }

  // Stage 3: Multi-Key Parallel PDF Render
  const renderedRes = await runPool(draftedOk, pdfConc, (d) => stage3Render(d, datePrefix));
  const renderedOk: RenderedCompany[] = [];
  for (const r of renderedRes) {
    if (r.ok) renderedOk.push(r.value);
    else {
      console.error(`[stage3-pdf] #${r.item.target.num} ${r.item.target.company} FAILED: ${r.error}`);
      ledger.companies[String(r.item.target.num)] = { num: r.item.target.num, company: r.item.target.company, ok: false, stage: "render", error: r.error, failedAt: new Date().toISOString() };
      saveLedger(ledgerPath, ledger);
    }
  }

  // Stage 4: Parallel Drive Read-Back Verification
  const verifiedRes = await runPool(renderedOk, 4, stage4Verify);
  let passed = 0;
  let failed = 0;
  for (const r of verifiedRes) {
    if (r.ok) {
      ledger.companies[String(r.value.num)] = r.value;
      if (r.value.ok) passed++;
      else failed++;
    } else {
      console.error(`[stage4-verify] #${r.item.target.num} ${r.item.target.company} FAILED: ${r.error}`);
      ledger.companies[String(r.item.target.num)] = { num: r.item.target.num, company: r.item.target.company, ok: false, stage: "verify", error: r.error, failedAt: new Date().toISOString() };
      failed++;
    }
    saveLedger(ledgerPath, ledger);
  }

  console.log("[staged] Pool summary:", JSON.stringify(getBrowserlessPoolStatus()));
  console.log(`[staged] COMPLETE: verifiedPass=${passed}, failed=${failed + (pending.length - verifiedRes.length)}, total=${pending.length}`);
}

main().catch((err) => {
  console.error("[staged] FATAL:", err);
  process.exit(1);
});
