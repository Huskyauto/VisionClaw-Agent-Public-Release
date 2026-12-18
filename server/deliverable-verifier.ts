import { db } from "./db";
import { sql, eq } from "drizzle-orm";
import * as fs from "fs";
import * as path from "path";
import { deliverableContracts, deliveryVerifications, type DeliverableContract } from "@shared/schema";
import { logSilentCatch } from "./lib/silent-catch";
import { scanFailureModes, isTextLike } from "./lib/deliverable-failure-modes";
import AdmZip from "adm-zip";
import { DOMParser, type Document as XmlDocument } from "@xmldom/xmldom";
import { backcheckCustomerArtifact, BACKCHECK_LIMITS, type ArtifactBackcheck } from "./lib/customer-artifact-backcheck";

type ZipEntry = {
  entryName: string;
  header: { size: number };
  getData(): Buffer;
};

// R76 review fix (CRITICAL #2) — verifier path jail. filePath inputs from
// agents must resolve under one of these roots. Anything else is rejected
// (no probing /etc/passwd, /proc, other tenants' workspaces, etc.).
const WORKSPACE_ROOT = path.resolve(process.cwd());
const ALLOWED_FILE_ROOTS: string[] = [
  path.resolve(WORKSPACE_ROOT, "deliverables"),
  path.resolve(WORKSPACE_ROOT, "uploads"),
  path.resolve(WORKSPACE_ROOT, "project-assets"),
  path.resolve(WORKSPACE_ROOT, "attached_assets"),
  path.resolve(WORKSPACE_ROOT, "stress-test-output"),
  path.resolve(WORKSPACE_ROOT, "data"),
  path.resolve(WORKSPACE_ROOT, "public", "videos"),
  "/tmp",
];

// R110.21.2 (Manus AI cross-review #1) — defense-in-depth: ALWAYS realpath
// before checking. Previously this used string-prefix matching with a fallback
// realpath dance at one callsite (line 188-ish), but a symlink INSIDE an
// allowed dir (`attached_assets/escape -> /etc/passwd`) passed the direct
// check and never got escape-validated. Now strict for every callsite. Falls
// CLOSED on realpath failure.
export function isPathAllowed(absPath: string): boolean {
  const abs = path.resolve(absPath);
  // R110.21.2 architect FAIL fix: ENOENT/EACCES must NOT collapse
  // "missing file" into "path-jail rejected" (downstream stat surfaces
  // missing-file properly). Symlink-escape attacks require the target
  // to exist for realpath to follow them, so lexical fallback is safe.
  let target = abs;
  try {
    target = fs.realpathSync(abs);
  } catch (e: any) {
    if (e?.code !== "ENOENT" && e?.code !== "EACCES") {
      logSilentCatch("server/deliverable-verifier.ts:isPathAllowed", e);
      return false;
    }
  }
  for (const root of ALLOWED_FILE_ROOTS) {
    const rel = path.relative(root, target);
    if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
      return true;
    }
  }
  return false;
}

// R76 review fix (CRITICAL #2) — fileUrl handling. We do NOT fetch URLs from
// here (would open SSRF). Inferred extension/mime is used for a lightweight
// shape check only. If the contract requires content bytes (render_check or
// size bounds), URL-only deliverables are reported as "skipped", NOT "passed".
const URL_FETCH_ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  // intentionally empty — set by future opt-in. Until then, no fetches.
]);

export interface VerifyInput {
  tenantId: number;
  deliverableType: string;
  filePath?: string;
  fileUrl?: string;
  /** Original filename for in-memory delivery buffers. */
  fileName?: string;
  personaId?: number;
  conversationId?: number;
  buffer?: Buffer; // for in-memory check
  acceptanceCriteria?: unknown;
}

export interface VerifyResult {
  passed: boolean;
  status: "passed" | "failed" | "skipped";
  failures: string[];
  /** Non-blocking statistical smells (suspicious constants / repeated exact values). */
  advisories?: string[];
  contractId?: number;
  verificationId?: number;
  /** false when the audit row could NOT be persisted (verification still ran,
   *  but the durable audit trail is degraded — ops/callers should surface it). */
  auditPersisted?: boolean;
  detected: { extension?: string; mime?: string; size?: number };
  backcheck?: ArtifactBackcheck;
}

let contractCache: { rows: DeliverableContract[]; loadedAt: number } | null = null;
const CACHE_TTL_MS = 60_000;
const DEFAULT_DELIVERABLE_CONTRACTS = [
  { type: "html_page", extensions: [".html", ".htm"], mime: "text/html", minSize: 200, render: "html", description: "Standalone HTML page (landing page, report)" },
  { type: "pdf_document", extensions: [".pdf"], mime: "application/pdf", minSize: 1024, render: "pdf", description: "Polished PDF" },
  { type: "word_document", extensions: [".docx"], mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", minSize: 1024, render: "office_document", description: "Microsoft Word document" },
  { type: "slide_deck", extensions: [".pptx", ".html", ".pdf"], mime: null, minSize: 2048, render: "slide_deck", description: "Slide deck (pptx or html)" },
  { type: "image", extensions: [".png", ".jpg", ".jpeg", ".webp", ".gif"], mime: "image/*", minSize: 100, render: "image", description: "Single image" },
  { type: "video", extensions: [".mp4", ".webm", ".mov"], mime: "video/*", minSize: 4096, render: "video", description: "Video file" },
  { type: "audio", extensions: [".mp3", ".wav", ".ogg"], mime: "audio/*", minSize: 1024, render: "audio", description: "Audio file" },
  { type: "csv_data", extensions: [".csv"], mime: "text/csv", minSize: 10, render: "none", description: "CSV dataset" },
  { type: "json_data", extensions: [".json"], mime: "application/json", minSize: 2, render: "json", description: "JSON document" },
  { type: "markdown_document", extensions: [".md", ".markdown"], mime: "text/markdown", minSize: 1, render: "none", description: "Markdown document or guide" },
  { type: "text_document", extensions: [".txt"], mime: "text/plain", minSize: 1, render: "none", description: "Plain-text document" },
] as const;
let defaultContractSeedPromise: Promise<void> | null = null;

/**
 * A delivery contract is required at the irreversible upload/email boundary.
 * Provision the built-in contracts lazily and idempotently so a fresh deploy
 * never converts that security guard into an accidental delivery outage.
 */
export async function ensureDefaultDeliverableContracts(): Promise<void> {
  if (!defaultContractSeedPromise) {
    defaultContractSeedPromise = (async () => {
      for (const contract of DEFAULT_DELIVERABLE_CONTRACTS) {
        await db.execute(sql`
          INSERT INTO deliverable_contracts (deliverable_type, required_extensions, required_mime_pattern, min_size_bytes, render_check, description)
          VALUES (
            ${contract.type},
            ARRAY[${sql.join(contract.extensions.map((extension) => sql`${extension}`), sql`, `)}]::text[],
            ${contract.mime},
            ${contract.minSize},
            ${contract.render},
            ${contract.description}
          )
          ON CONFLICT (deliverable_type) DO NOTHING
        `);
      }
      invalidateContractCache();
    })().catch((err) => {
      defaultContractSeedPromise = null;
      throw err;
    });
  }
  await defaultContractSeedPromise;
}

async function loadContracts(): Promise<DeliverableContract[]> {
  if (contractCache && Date.now() - contractCache.loadedAt < CACHE_TTL_MS) return contractCache.rows;
  const rows = await db.select().from(deliverableContracts);
  contractCache = { rows, loadedAt: Date.now() };
  return rows;
}

export function invalidateContractCache(): void { contractCache = null; }

async function getContract(deliverableType: string): Promise<DeliverableContract | null> {
  const rows = await loadContracts();
  return rows.find((c) => c.deliverableType === deliverableType) || null;
}

const MAGIC_BYTES: Record<string, (buf: Buffer) => boolean> = {
  pdf: (b) => b.length >= 4 && b.slice(0, 4).toString("ascii") === "%PDF",
  png: (b) => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  jpg: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  gif: (b) => b.length >= 4 && b.slice(0, 4).toString("ascii") === "GIF8",
  webp: (b) => b.length >= 12 && b.slice(0, 4).toString("ascii") === "RIFF" && b.slice(8, 12).toString("ascii") === "WEBP",
  mp4: (b) => b.length >= 12 && b.slice(4, 8).toString("ascii") === "ftyp",
  webm: (b) => b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3,
  mp3: (b) => b.length >= 3 && ((b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)),
  wav: (b) => b.length >= 12 && b.slice(0, 4).toString("ascii") === "RIFF" && b.slice(8, 12).toString("ascii") === "WAVE",
  ogg: (b) => b.length >= 4 && b.slice(0, 4).toString("ascii") === "OggS",
  zip: (b) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05 || b[2] === 0x07),
};

const OOXML_MAIN_DOCUMENT_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const OOXML_OFFICE_DOCUMENT_RELATIONSHIP = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument";
const OOXML_WORDPROCESSING_NAMESPACE = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const MAX_OFFICE_DOCUMENT_VALIDATION_BYTES = 25 * 1024 * 1024;
const MAX_DOCX_ENTRY_COUNT = 2_048;
const MAX_DOCX_XML_PART_BYTES = 1 * 1024 * 1024;
const MAX_DOCX_XML_TOTAL_BYTES = 2 * 1024 * 1024;

function parseXml(xml: string, expectedRoot: string): XmlDocument | null {
  const errors: string[] = [];
  const document = new DOMParser({
    onError: (level, message) => {
      if (level === "error" || level === "fatalError") {
        errors.push(String(message));
      }
    },
  }).parseFromString(xml, "application/xml");
  return errors.length === 0 && document.documentElement?.localName === expectedRoot ? document : null;
}

/**
 * DOCX is an OOXML ZIP package, not merely a file beginning with PK bytes.
 * Verify the required package parts and their semantic relationships so a
 * generic ZIP cannot pass as the required Word companion in paired delivery.
 */
export function isValidDocxContainer(buf: Buffer): boolean {
  if (buf.length > MAX_OFFICE_DOCUMENT_VALIDATION_BYTES || !MAGIC_BYTES.zip(buf)) return false;
  try {
    const zip = new AdmZip(buf);
    const requiredNames = ["[Content_Types].xml", "_rels/.rels", "word/document.xml"] as const;
    const entries = zip.getEntries() as ZipEntry[];
    if (entries.length > MAX_DOCX_ENTRY_COUNT) return false;
    const requiredEntries = Object.fromEntries(requiredNames.map((name) => [
      name,
      entries.filter((entry: ZipEntry) => entry.entryName === name),
    ])) as Record<(typeof requiredNames)[number], typeof entries>;
    if (requiredNames.some((name) => requiredEntries[name].length !== 1)) return false;
    const xmlParts = requiredNames.map((name) => requiredEntries[name][0]!);
    const xmlBytes = xmlParts.reduce((total, entry) => total + entry.header.size, 0);
    if (xmlBytes > MAX_DOCX_XML_TOTAL_BYTES || xmlParts.some((entry) => entry.header.size > MAX_DOCX_XML_PART_BYTES)) return false;

    const contentTypes = parseXml(xmlParts[0]!.getData().toString("utf8"), "Types");
    const relationships = parseXml(xmlParts[1]!.getData().toString("utf8"), "Relationships");
    const document = parseXml(xmlParts[2]!.getData().toString("utf8"), "document");
    if (!contentTypes || !relationships || !document || document.documentElement?.namespaceURI !== OOXML_WORDPROCESSING_NAMESPACE) return false;

    const hasDocumentContentType = Array.from(contentTypes.getElementsByTagName("Override")).some((entry) =>
      entry.getAttribute("PartName") === "/word/document.xml" &&
      entry.getAttribute("ContentType") === OOXML_MAIN_DOCUMENT_CONTENT_TYPE,
    );
    const hasDocumentRelationship = Array.from(relationships.getElementsByTagName("Relationship")).some((entry) =>
      entry.getAttribute("Type") === OOXML_OFFICE_DOCUMENT_RELATIONSHIP &&
      entry.getAttribute("Target")?.replace(/^\//, "") === "word/document.xml" &&
      entry.getAttribute("TargetMode") !== "External",
    );
    return hasDocumentContentType && hasDocumentRelationship;
  } catch {
    return false;
  }
}

export function readAndValidateDocxFile(filePath: string): boolean {
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size > MAX_OFFICE_DOCUMENT_VALIDATION_BYTES) return false;
  return isValidDocxContainer(fs.readFileSync(filePath));
}

function inferMimeFromExtension(ext: string): string | undefined {
  const map: Record<string, string> = {
    ".html": "text/html",
    ".htm": "text/html",
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".gif": "image/gif",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".csv": "text/csv",
    ".json": "application/json",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".txt": "text/plain",
    ".md": "text/markdown",
  };
  return map[ext.toLowerCase()];
}

export function checkRender(renderCheck: string, buf: Buffer | null, ext: string): string | null {
  if (renderCheck === "none" || !buf) return null;
  switch (renderCheck) {
    case "html": {
      const head = buf.slice(0, Math.min(8192, buf.length)).toString("utf8").toLowerCase();
      if (!head.includes("<html") && !head.includes("<!doctype html")) return "html-render-check: no <html> or <!doctype html> in first 8KB";
      return null;
    }
    case "json": {
      try { JSON.parse(buf.toString("utf8")); return null; }
      catch (e) { return `json-render-check: ${(e as Error).message}`; }
    }
    case "pdf":
      if (!MAGIC_BYTES.pdf(buf)) return "pdf-render-check: missing %PDF magic header";
      return null;
    case "image": {
      const e = ext.replace(".", "");
      const checker = MAGIC_BYTES[e === "jpeg" ? "jpg" : e];
      if (checker && !checker(buf)) return `image-render-check: ${e} magic bytes invalid`;
      return null;
    }
    case "video": {
      const normalized = ext === ".mov" ? "mp4" : ext.replace(".", "");
      const checker = MAGIC_BYTES[normalized];
      return checker?.(buf) ? null : `video-container-check: ${ext || "unknown"} signature is invalid`;
    }
    case "audio": {
      const checker = MAGIC_BYTES[ext.replace(".", "")];
      return checker?.(buf) ? null : `audio-container-check: ${ext || "unknown"} signature is invalid`;
    }
    case "slide_deck": {
      if (ext === ".pptx") return MAGIC_BYTES.zip(buf) ? null : "slide-deck-container-check: pptx is not a ZIP container";
      if (ext === ".pdf") return MAGIC_BYTES.pdf(buf) ? null : "slide-deck-container-check: pdf signature is invalid";
      if (ext === ".html" || ext === ".htm") {
        const head = buf.slice(0, Math.min(8192, buf.length)).toString("utf8").toLowerCase();
        return head.includes("<html") || head.includes("<!doctype html")
          ? null
          : "slide-deck-container-check: html has no <html> or <!doctype html> in first 8KB";
      }
      return `slide-deck-container-check: unsupported extension ${ext || "(none)"}`;
    }
    case "office_document":
      return ext === ".docx" && isValidDocxContainer(buf)
        ? null
        : `office-document-container-check: ${ext || "unknown"} is not a valid DOCX OOXML container`;
    default:
      return null;
  }
}

export async function verifyDeliverable(input: VerifyInput): Promise<VerifyResult> {
  const failures: string[] = [];
  const detected: VerifyResult["detected"] = {};

  await ensureDefaultDeliverableContracts();
  const contract = await getContract(input.deliverableType);
  if (!contract) {
    const failedResult: VerifyResult = {
      passed: false, status: "failed", failures: [`unknown deliverable_type: ${input.deliverableType}`], detected,
    };
    await persistVerification(input, null, failedResult);
    return failedResult;
  }

  // A tenant/project folder is intentionally private in Google Drive. Treating
  // its URL as a delivered artifact both misleads the recipient and turns an
  // internal location into email content. Only a file-level URL can be proof.
  if (input.fileUrl) {
    try {
      const parsed = new URL(input.fileUrl);
      if (
        (parsed.hostname === "drive.google.com" || parsed.hostname.endsWith(".drive.google.com")) &&
        /^\/drive\/folders(?:\/|$)/.test(parsed.pathname)
      ) {
        failures.push("Drive folder URLs are not customer delivery proof; provide a shared file-level URL");
      }
    } catch {
      failures.push("file URL is invalid");
    }
  }

  const sourceName = input.filePath || input.fileUrl || input.fileName || "";
  const ext = sourceName ? path.extname(sourceName).toLowerCase() : "";
  detected.extension = ext || undefined;
  detected.mime = inferMimeFromExtension(ext);

  if (contract.requiredExtensions && contract.requiredExtensions.length > 0) {
    if (!ext) failures.push(`extension required (one of ${contract.requiredExtensions.join(",")}) but none detected`);
    else if (!contract.requiredExtensions.map((e) => e.toLowerCase()).includes(ext)) {
      failures.push(`extension ${ext} not in allowed [${contract.requiredExtensions.join(",")}]`);
    }
  }

  if (contract.requiredMimePattern) {
    if (!detected.mime) {
      // Fail CLOSED: a contract that requires a MIME pattern must not silently
      // pass when the MIME can't be determined (unknown/missing extension).
      failures.push(`mime required (pattern ${contract.requiredMimePattern}) but could not be determined from extension ${ext || "(none)"}`);
    } else {
      const pattern = contract.requiredMimePattern.replace("*", ".*");
      if (!new RegExp("^" + pattern + "$", "i").test(detected.mime)) {
        failures.push(`mime ${detected.mime} does not match required pattern ${contract.requiredMimePattern}`);
      }
    }
  }

  let buf: Buffer | null = input.buffer ?? null;
  let pathRejected = false;
  if (!buf && input.filePath) {
    try {
      const abs = path.resolve(input.filePath);
      // R76 review fix (CRITICAL #2) — path jail. Reject anything outside
      // approved roots (covers absolute paths, .. traversal, and symlink
      // escapes via realpath). Also reject symlinks pointing outside.
      if (!isPathAllowed(abs)) {
        pathRejected = true;
        failures.push(`file path outside allowed roots (deliverables/uploads/project-assets/attached_assets/stress-test-output/data/public/videos/tmp): ${abs}`);
      } else {
        // R110.21.2 architect (B): the redundant post-check realpath dance
        // that lived here is now folded INTO isPathAllowed (which always
        // realpaths first when the file exists). Just resolve once for the
        // file ops below.
        let realAbs = abs;
        try { realAbs = fs.realpathSync(abs); } catch (_silentErr) { logSilentCatch("server/deliverable-verifier.ts", _silentErr); }
        {
          const stat = fs.statSync(realAbs);
          if (!stat.isFile()) {
            failures.push(`path is not a regular file (mode=${stat.mode.toString(8)})`);
          } else {
            detected.size = stat.size;
            if (contract.renderCheck === "office_document" || ext === ".pdf" || /\.(txt|md|markdown|html?|csv|json)$/i.test(ext)) {
              const limit = contract.renderCheck === "office_document" ? MAX_OFFICE_DOCUMENT_VALIDATION_BYTES : BACKCHECK_LIMITS.bytes;
              if (stat.size > limit) {
                failures.push(`artifact exceeds ${limit} byte validation limit`);
              } else {
                // ZIP central directories live at the end of a DOCX. Unlike
                // header-only checks, OOXML validation must inspect the whole
                // bounded package or valid larger documents fail closed.
                buf = fs.readFileSync(realAbs);
              }
            } else {
              const readN = Math.min(stat.size, 64 * 1024);
              const fd = fs.openSync(realAbs, "r");
              try {
                buf = Buffer.alloc(readN);
                fs.readSync(fd, buf, 0, readN, 0);
              } finally { fs.closeSync(fd); }
            }
          }
        }
      }
    } catch (e) {
      failures.push(`file read failed: ${(e as Error).message}`);
    }
  } else if (buf) {
    detected.size = buf.length;
  }

  // R76 review fix (CRITICAL #2) — URL-only path. We never fetch arbitrary
  // URLs (SSRF). If the contract requires content-byte verification (render
  // check beyond "none" or any min/max size), and we have no buffer, mark the
  // verification as SKIPPED rather than passed/failed so callers know it
  // hasn't been content-verified.
  const needsBytes =
    contract.renderCheck !== "none" ||
    contract.minSizeBytes != null ||
    contract.maxSizeBytes != null;
  if (!buf && !pathRejected && input.fileUrl && !input.filePath) {
    if (URL_FETCH_ALLOWED_HOSTS.size === 0 && needsBytes) {
      const skipResult: VerifyResult = {
        passed: false,
        status: "skipped",
        failures: [
          ...failures,
          "url-only deliverable cannot be content-verified (fetch allowlist empty)",
        ],
        contractId: contract.id,
        detected,
      };
      await persistVerification(input, contract, skipResult);
      return skipResult;
    }
  }

  if (contract.minSizeBytes != null && detected.size != null && detected.size < contract.minSizeBytes) {
    failures.push(`size ${detected.size} bytes < min ${contract.minSizeBytes}`);
  }
  if (contract.maxSizeBytes != null && detected.size != null && detected.size > contract.maxSizeBytes) {
    failures.push(`size ${detected.size} bytes > max ${contract.maxSizeBytes}`);
  }

  const renderErr = checkRender(contract.renderCheck, buf, ext);
  if (renderErr) failures.push(renderErr);
  let backcheck: ArtifactBackcheck | undefined;
  if (buf && (ext === ".pdf" || /\.(txt|md|markdown|html?|csv|json)$/i.test(ext) || input.acceptanceCriteria !== undefined)) {
    const checked = await backcheckCustomerArtifact({ bytes: buf, fileName: input.fileName || input.filePath || `artifact${ext}`, criteria: input.acceptanceCriteria });
    // Other formats may only have a header sample here. Never issue an
    // exact-byte receipt for that partial buffer.
    if (checked.coverage !== "identity_only") backcheck = checked;
    if (!checked.passed) failures.push(...checked.failures.map(f => `artifact-backcheck: ${f}`));
  }

  // Enumerated failure-mode checklist (no-LLM, $0). Runs only on text-like
  // deliverables where we actually hold bytes. HARD findings block; advisory
  // findings are surfaced but never flip status. Fail-open by contract — the
  // scanner returns zero findings on any internal error.
  const advisories: string[] = [];
  if (buf && isTextLike(ext, detected.mime)) {
    const scan = scanFailureModes(buf.toString("utf8"), { ext, mime: detected.mime });
    if (scan.blocking.length) failures.push(...scan.blocking);
    if (scan.advisory.length) advisories.push(...scan.advisory);
  }

  const passed = failures.length === 0;
  const result: VerifyResult = {
    passed,
    status: passed ? "passed" : "failed",
    failures,
    advisories: advisories.length ? advisories : undefined,
    contractId: contract.id,
    detected,
    backcheck,
  };
  await persistVerification(input, contract, result);
  return result;
}

async function persistVerification(input: VerifyInput, contract: DeliverableContract | null, result: VerifyResult): Promise<void> {
  try {
    const inserted = await db.execute(sql`
      INSERT INTO delivery_verifications
        (tenant_id, persona_id, conversation_id, deliverable_type, file_path, file_url, contract_id, status, failures, detected_extension, detected_mime, detected_size)
      VALUES
        (${input.tenantId}, ${input.personaId ?? null}, ${input.conversationId ?? null}, ${input.deliverableType},
         ${input.filePath ?? null}, ${input.fileUrl ?? null}, ${contract?.id ?? null}, ${result.status},
         ${JSON.stringify([...result.failures, ...(result.advisories ?? []).map((a) => `ADVISORY: ${a}`),
           ...(result.backcheck ? [`ADVISORY: BACKCHECK_RECEIPT ${JSON.stringify(result.backcheck)}`] : [])])}::jsonb, ${result.detected.extension ?? null}, ${result.detected.mime ?? null}, ${result.detected.size ?? null})
      RETURNING id
    `);
    result.verificationId = ((inserted as any).rows?.[0]?.id ?? (inserted as any)[0]?.id) as number;
    result.auditPersisted = true;
  } catch (e) {
    // Degraded audit trail: verification ran but the audit row was NOT written.
    // Fail-open for QUALITY (don't block the deliverable) but flag it loud so
    // callers/ops can detect "verified but not persisted" (repudiation gap).
    result.auditPersisted = false;
    console.warn(`[deliverable-verifier] persist failed (audit NOT recorded): ${(e as Error).message}`);
  }
}

export async function listContracts(): Promise<DeliverableContract[]> {
  return loadContracts();
}
