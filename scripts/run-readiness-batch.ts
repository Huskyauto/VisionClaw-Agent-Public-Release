/**
 * Paced, Resumable AI Readiness Batch Runner (15-Page Full Report + Derived 3-Page Teaser)
 * Built on the verified Fix Brief v1.0 Libertyville Dental Associates acceptance pipeline.
 *
 * Usage:
 *   npx tsx scripts/run-readiness-batch.ts [--start=2] [--end=20]
 */

import fs from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { generateStyledPdf, type StyledSection } from "../server/pdf-create";
import { readDriveFileBytes, getDriveFileInfo, listDriveFiles } from "../server/google-drive";
import { runLlmTask } from "../server/llm-task";
import {
  verifyReadinessRunFolder,
  detectPersonalPhoneLeak,
  APPROVED_BUSINESS_IDENTITY_LINES,
} from "../server/lib/readiness-build-verifier";

const TENANT_ID = 1;
const LEDGER_PATH = path.resolve("generated-artifacts/readiness-batch-2026-12-13.json");
const PDF_SPACING_MS = 12_000;

interface BatchTarget {
  num: number;
  company: string;
  slug: string;
  url: string;
  city: string;
  industry: string;
  email?: string;
}

const TARGETS: BatchTarget[] = [
  { num: 2, company: "Nova Dental Care", slug: "Nova-Dental-Care", url: "https://novateeth.com", city: "Mundelein, IL", industry: "Dental & Orthodontic Practice" },
  { num: 3, company: "SPS Dental", slug: "SPS-Dental", url: "https://spsdental.com", city: "Kenosha, WI", industry: "Dental Practice" },
  { num: 4, company: "Grayslake Animal Hospital", slug: "Grayslake-Animal-Hospital", url: "https://grayslakeanimalhospital.com", city: "Grayslake, IL", industry: "Veterinary Hospital", email: "glah1490@gmail.com" },
  { num: 5, company: "Companion Lake Zurich", slug: "Companion-Lake-Zurich", url: "https://www.companionlz.com", city: "Lake Zurich, IL", industry: "Veterinary Hospital", email: "mailbox@companionlz.com" },
  { num: 6, company: "Modern Heating & Plumbing", slug: "Modern-Heating-and-Plumbing", url: "https://modernheatingco.com", city: "[Your City, ST]", industry: "Residential HVAC & Plumbing", email: "info@modernheatingco.com" },
  { num: 7, company: "Legendary Service", slug: "Legendary-Service", url: "https://legendaryservice.com", city: "Mundelein, IL", industry: "HVAC & Plumbing Contractor", email: "info@legendaryservice.com" },
  { num: 8, company: "Kenosha Heating & Cooling", slug: "Kenosha-Heating-and-Cooling", url: "https://www.kenoshaheatingandcooling.com", city: "Kenosha, WI", industry: "HVAC Contractor", email: "info@kenoshaheatingandcooling.com" },
  { num: 9, company: "Roe Automotive", slug: "Roe-Automotive", url: "https://www.roeautomotive.com", city: "Zion, IL", industry: "Auto & Fleet Repair Shop", email: "shop@roeautomotiveclinic.com" },
  { num: 10, company: "Gustafson Body Shop", slug: "Gustafson-Body-Shop", url: "https://www.gustafsonbodyshop.com", city: "Mundelein, IL", industry: "Auto Body & Collision Repair" },
  { num: 11, company: "Cruise Property Management", slug: "Cruise-Property-Management", url: "https://www.cruisepm.com", city: "Lindenhurst / Lake County, IL", industry: "Property Management", email: "info@cruisepm.com" },
  { num: 12, company: "Grand Realty Group", slug: "Grand-Realty-Group", url: "https://www.grandrealtygroup.com", city: "Lake Villa, IL", industry: "Property Management & Real Estate", email: "jim@grandrealtygroup.com" },
  { num: 13, company: "Churchill, Quinn, Hamilton & Van Donselaar", slug: "Churchill-Quinn-Hamilton-Van-Donselaar", url: "https://grayslakelaw.com", city: "Grayslake, IL", industry: "Law Firm", email: "mvandonselaar@grayslakelaw.com" },
  { num: 14, company: "O'Flaherty Law", slug: "OFlaherty-Law-Kenosha", url: "https://www.oflaherty-law.com", city: "Kenosha, WI", industry: "Law Firm", email: "kenosha.wi@oflaherty-law.com" },
  { num: 15, company: "Rebecca Mason Law", slug: "Rebecca-Mason-Law", url: "https://rebeccamasonlaw.com", city: "Racine, WI", industry: "Estate Planning Law Firm", email: "info@rebeccamasonlaw.com" },
  { num: 16, company: "Primo / Khayat Enterprises", slug: "Primo-Khayat-Enterprises", url: "https://khayatenterprises.com", city: "[Your City, ST]", industry: "Hospitality & Restaurant Group", email: "primo@khayatenterprises.com" },
  { num: 17, company: "Chef Davids Catered Events", slug: "Chef-Davids-Catered-Events", url: "https://chefdavids.com", city: "Kenosha, WI", industry: "Catering & Event Services", email: "events@chefdavids.com" },
  { num: 18, company: "Sheet Metal Supply", slug: "Sheet-Metal-Supply", url: "https://sheetmetalsupplyltd.com", city: "Grayslake, IL", industry: "Architectural Sheet Metal & Roofing Fabrication", email: "info@sheetmetalsupplyltd.com" },
  { num: 19, company: "A. L. Hansen Manufacturing", slug: "AL-Hansen-Manufacturing", url: "https://alhansen.com", city: "Waukegan, IL", industry: "Industrial Hardware Manufacturing", email: "info@alhansen.com" },
  { num: 20, company: "R Hobbs Insurance", slug: "R-Hobbs-Insurance", url: "https://www.rhobbsinsurance.com", city: "Libertyville / Lincolnshire, IL", industry: "Independent Insurance Agency", email: "chris@rhobbsinsurance.com" },
];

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

async function fetchUrl(url: string): Promise<{ status: number; text: string; contentType: string; finalUrl: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: { "User-Agent": "Mozilla/5.0 (compatible; VisionClaw-ReadinessAudit/1.0; +https://agenticcorporation.net)" },
    });
    const text = await res.text();
    return { status: res.status, text, contentType: res.headers.get("content-type") || "", finalUrl: res.url || url };
  } catch (err: any) {
    return { status: 0, text: `FETCH_ERROR: ${err?.message || String(err)}`, contentType: "", finalUrl: url };
  } finally {
    clearTimeout(timer);
  }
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
      /* ignore invalid href */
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
  } catch (err: any) {
    console.warn("[batch] pdf-parse fallback:", err?.message || err);
  }
  return { pageCount, charCount: text.length, text };
}

async function generatePdfWithBackoff(opts: Parameters<typeof generateStyledPdf>[0], label: string) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await generateStyledPdf(opts);
    if (res.success && res.fileId) return res;
    const isRateLimit = /429|rate.?limit|too many/i.test(String(res.error || ""));
    if (!isRateLimit || attempt === 3) {
      throw new Error(`${label} failed (attempt ${attempt}): ${res.error || "unknown error"}`);
    }
    const waitMs = attempt * 25_000;
    console.warn(`[batch] ${label} hit rate limit (attempt ${attempt}/3) — backing off ${waitMs / 1000}s...`);
    await sleep(waitMs);
  }
  throw new Error(`${label} exhausted retries`);
}

function loadLedger(): Record<string, any> {
  try {
    if (fs.existsSync(LEDGER_PATH)) {
      return JSON.parse(fs.readFileSync(LEDGER_PATH, "utf8"));
    }
  } catch {
    /* ignore */
  }
  return { startedAt: new Date().toISOString(), companies: {} };
}

function saveLedger(ledger: Record<string, any>) {
  fs.mkdirSync(path.dirname(LEDGER_PATH), { recursive: true });
  ledger.updatedAt = new Date().toISOString();
  fs.writeFileSync(LEDGER_PATH, JSON.stringify(ledger, null, 2));
}

async function buildOneCompany(target: BatchTarget) {
  const runFolderLabel = `2026-12-13_${target.slug}`;
  const cleanOrigin = target.url.replace(/\/$/, "");
  console.log(`\n[batch] === #${target.num} ${target.company} (${target.url}) -> ${runFolderLabel} ===`);

  // 1. Live crawl
  const homeRaw = await fetchUrl(target.url);
  if (homeRaw.status < 200 || homeRaw.status >= 400) {
    throw new Error(`Live site ${target.url} unreachable (HTTP ${homeRaw.status})`);
  }
  const actualOrigin = new URL(homeRaw.finalUrl).origin;
  const home = parsePage(homeRaw.finalUrl, homeRaw.status, homeRaw.text);

  const [robotsRaw, llmsRaw, sitemapRaw] = await Promise.all([
    fetchUrl(`${actualOrigin}/robots.txt`),
    fetchUrl(`${actualOrigin}/llms.txt`),
    fetchUrl(`${actualOrigin}/sitemap.xml`),
  ]);

  const priorityLinks = home.links
    .filter((l) => l !== actualOrigin && l !== cleanOrigin)
    .sort((a, b) => {
      const score = (u: string) =>
        /(about|team|service|contact|book|appointment|schedule|quote|estimate|practice|attorney|menu|product|catalog|pricing|insurance|emergency)/i.test(u)
          ? 0
          : 1;
      return score(a) - score(b);
    })
    .slice(0, 6);

  const subPages: CrawledPage[] = [];
  for (const link of priorityLinks) {
    const r = await fetchUrl(link);
    if (r.status >= 200 && r.status < 400) {
      subPages.push(parsePage(r.finalUrl, r.status, r.text));
    }
  }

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

  console.log(
    `[batch] #${target.num} crawled ${allPages.length} pages (llms.txt=${evidencePacket.technicalChecks.llmsTxtStatus}, robots=${robotsRaw.status}, sitemap=${sitemapRaw.status})`,
  );

  // 2. Draft 3 deep parts in parallel for 15-page / ~35,000-42,000 char full report
  const draftPart = async (partName: string, instructions: string): Promise<StyledSection[]> => {
    const res = await runLlmTask({
      model: process.env.GEMINI_HYDROGEN_API_KEY ? "gemini-4-hydrogen" : "claude-sonnet-5",
      requiresTools: false,
      costExempt: true,
      thinking: "low",
      maxTokens: 16_000,
      timeoutMs: 120_000,
      tenantId: TENANT_ID,
      prompt: `You are a senior AI Readiness & Digital Strategy Auditor for [Your Company] (VisionClaw).
Write ${partName} of a comprehensive, executive-grade AI Readiness Audit Report for "${target.company}" (${target.industry}, ${target.city}, ${homeRaw.finalUrl}).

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

  console.log(`[batch] #${target.num} drafting all 3 full-report parts in parallel...`);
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

  // 3. Render & upload Full Report PDF
  console.log(`[batch] #${target.num} rendering Full Report PDF (${fullSections.length} sections)...`);
  const fullFileName = `${target.company.replace(/[^a-zA-Z0-9]+/g, "_")}_AI_Readiness_Full_Report.pdf`;
  const fullPdfRes = await generatePdfWithBackoff(
    {
      tenantId: TENANT_ID,
      title: `${target.company} — Complete AI Readiness & Growth Audit`,
      subtitle: `Verified Live-Site Technical, GEO, Conversion & Opportunity Report (${homeRaw.finalUrl})`,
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
    },
    `#${target.num} Full Report PDF`,
  );

  // Polite Browserless pacing pause before Teaser render
  await sleep(PDF_SPACING_MS);

  // 4. Derive 3-Page Teaser strictly from the Full Report
  console.log(`[batch] #${target.num} deriving 3-page Teaser PDF...`);
  const teaserDraft = await runLlmTask({
    model: process.env.GEMINI_HYDROGEN_API_KEY ? "gemini-4-hydrogen" : "claude-sonnet-5",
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
      website: homeRaw.finalUrl,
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

  const teaserFileName = `${target.company.replace(/[^a-zA-Z0-9]+/g, "_")}_AI_Readiness_3Page_Teaser.pdf`;
  const teaserPdfRes = await generatePdfWithBackoff(
    {
      tenantId: TENANT_ID,
      title: `${target.company} — AI Readiness 3-Page Teaser`,
      subtitle: "Verified Preview Derived from Complete Researched Audit Report",
      companyLines: [`Prepared for: ${target.company}`, ...APPROVED_BUSINESS_IDENTITY_LINES],
      coverStats: [
        { value: `${allPages.length}`, label: "Live Pages Audited" },
        { value: evidencePacket.technicalChecks.llmsTxtPresent ? "Present" : "Missing", label: "llms.txt" },
        { value: `${fullSections.length}`, label: "Full Report Sections" },
      ],
      sections: (teaserDraft.json as any).sections as StyledSection[],
      footerLines: [
        "Full researched AI Readiness report is complete and ready upon request.",
        ...APPROVED_BUSINESS_IDENTITY_LINES,
      ],
      includePlatformBranding: true,
      fileName: teaserFileName,
      folderLabel: runFolderLabel,
    },
    `#${target.num} 3-Page Teaser PDF`,
  );

  // 5. Drive read-back verification
  const [fullInfo, fullDriveBuf, teaserDriveBuf] = await Promise.all([
    getDriveFileInfo(fullPdfRes.fileId!),
    readDriveFileBytes(fullPdfRes.fileId!),
    readDriveFileBytes(teaserPdfRes.fileId!),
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
          { id: fullPdfRes.fileId!, name: fullFileName, size: fullDriveBuf.length, mimeType: "application/pdf", webViewLink: fullPdfRes.viewUrl },
          { id: teaserPdfRes.fileId!, name: teaserFileName, size: teaserDriveBuf.length, mimeType: "application/pdf", webViewLink: teaserPdfRes.viewUrl },
        ],
    fullReportReadback: {
      fileId: fullPdfRes.fileId!,
      fileName: fullFileName,
      bytes: fullDriveBuf.length,
      pageCount: fullStats.pageCount,
      charCount: fullStats.charCount,
      text: fullStats.text,
    },
    teaserReadback: {
      fileId: teaserPdfRes.fileId!,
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
    website: homeRaw.finalUrl,
    runFolderLabel,
    runFolderId: String(parentFolderId),
    ok: verification.ok,
    status: verification.status,
    failures: verification.failures,
    fullReport: {
      fileId: fullPdfRes.fileId,
      bytes: fullDriveBuf.length,
      pageCount: fullStats.pageCount,
      charCount: fullStats.charCount,
      personalPhoneLeak: detectPersonalPhoneLeak(fullStats.text),
    },
    teaser: {
      fileId: teaserPdfRes.fileId,
      bytes: teaserDriveBuf.length,
      pageCount: teaserStats.pageCount,
      charCount: teaserStats.charCount,
      personalPhoneLeak: detectPersonalPhoneLeak(teaserStats.text),
    },
    completedAt: new Date().toISOString(),
  };

  console.log(
    `[batch] #${target.num} ${target.company} => ${verification.ok ? "PASS" : "FAIL"} | Full=${fullStats.pageCount}p/${fullStats.charCount}ch/${Math.round(fullDriveBuf.length / 1024)}KB | Teaser=${teaserStats.pageCount}p/${teaserStats.charCount}ch/${Math.round(teaserDriveBuf.length / 1024)}KB | phoneLeak=${receipt.fullReport.personalPhoneLeak || receipt.teaser.personalPhoneLeak}`,
  );
  return receipt;
}

async function main() {
  const args = process.argv.slice(2);
  const startArg = Number(args.find((a) => a.startsWith("--start="))?.split("=")[1] || 2);
  const endArg = Number(args.find((a) => a.startsWith("--end="))?.split("=")[1] || 20);
  const force = args.includes("--force");

  const ledger = loadLedger();
  const slice = TARGETS.filter((t) => t.num >= startArg && t.num <= endArg);
  console.log(`[batch] Starting paced 15-page AI Readiness batch for #${startArg}..#${endArg} (${slice.length} companies)`);

  let passed = 0;
  let failed = 0;

  for (const target of slice) {
    const existing = ledger.companies[String(target.num)];
    if (!force && existing && existing.ok) {
      console.log(`[batch] #${target.num} ${target.company} already verified PASS — skipping.`);
      passed++;
      continue;
    }
    try {
      const receipt = await buildOneCompany(target);
      ledger.companies[String(target.num)] = receipt;
      saveLedger(ledger);
      if (receipt.ok) passed++;
      else failed++;
    } catch (err: any) {
      console.error(`[batch] #${target.num} ${target.company} ERROR:`, err?.message || err);
      ledger.companies[String(target.num)] = {
        num: target.num,
        company: target.company,
        ok: false,
        error: String(err?.message || err),
        failedAt: new Date().toISOString(),
      };
      saveLedger(ledger);
      failed++;
    }
    // Polite spacing between companies so Browserless stays well under rate limits
    await sleep(PDF_SPACING_MS);
  }

  console.log(`\n[batch] BATCH_COMPLETE: passed=${passed}, failed=${failed}, total=${slice.length}`);
}

main().catch((err) => {
  console.error("[batch] FATAL:", err);
  process.exit(1);
});
