/**
 * Hands the owner's attached documents to the jury word for word, so the
 * answering model never has to retype (and shorten) them into a tool argument.
 * Files are read from tenant-scoped storage only.
 */
export const MAX_JURY_DOCUMENT_CHARS = 150_000;
const RECENT_USER_TURNS = 3;
const TEXT_EXTS = new Set([".md", ".markdown", ".txt", ".csv", ".json"]);
const DOC_EXTS = new Set([".docx", ".doc", ".pdf"]);

export interface JuryDocument { name: string; chars: number; truncated: boolean; read: boolean }

export function recentAttachments(messages: { role: string; content: string }[]): { url: string; name: string }[] {
  const turns = messages.filter(m => m.role === "user").slice(-RECENT_USER_TURNS).reverse();
  for (const m of turns) {
    const match = m.content.match(/^<!-- attachments:(\[[\s\S]*?\]) -->/);
    if (!match) continue;
    try {
      const list = JSON.parse(match[1]).filter((a: any) => typeof a?.url === "string" && a.url.startsWith("/uploads/"));
      if (list.length) return list;
    } catch { /* malformed marker: treat as no attachment */ }
  }
  return [];
}

/** Uploads keep text as plain text and other files as base64; the recorded size says which. */
export function storedBytes(data: string, size: number): Buffer | null {
  for (const encoding of ["utf-8", "base64"] as const) {
    const bytes = Buffer.from(data, encoding);
    if (bytes.length === size) return bytes;
  }
  return null;
}

async function readStoredDocument(tenantId: number, filename: string, ext: string): Promise<string | null> {
  const { isPrivateOwnerApplicationFile } = await import("./private-business-pilot-files");
  if (isPrivateOwnerApplicationFile(filename)) return null;
  const { db } = await import("../db");
  const { fileStorage } = await import("@shared/schema");
  const { and, eq } = await import("drizzle-orm");
  const [row] = await db.select().from(fileStorage)
    .where(and(eq(fileStorage.filename, filename), eq(fileStorage.tenantId, tenantId))).limit(1);
  if (!row) return null;
  const bytes = row.storageKey
    ? Buffer.from(await (await import("../object-storage")).downloadTenantFile(tenantId, row.storageKey))
    : storedBytes(row.data, row.size);
  if (!bytes) return null;
  if (TEXT_EXTS.has(ext)) return bytes.toString("utf-8");
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const os = await import("node:os");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "jury-doc-"));
  try {
    const file = path.join(dir, `document${ext}`);
    await fs.writeFile(file, bytes);
    if (ext === ".pdf") {
      const result = await (await import("../pdf-tool")).extractPdfText(file);
      return result.success ? result.text || null : null;
    }
    return await (await import("../upload-handling")).extractTextFromFile(file, ext) || null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

export async function buildJuryDocuments(
  messages: { role: string; content: string }[],
  tenantId: number,
  read: typeof readStoredDocument = readStoredDocument,
): Promise<{ context: string; documents: JuryDocument[] }> {
  let context = "";
  let room = MAX_JURY_DOCUMENT_CHARS;
  const documents: JuryDocument[] = [];
  for (const attachment of recentAttachments(messages)) {
    const filename = attachment.url.split(/[?#]/)[0].split("/").pop() || "";
    const name = String(attachment.name || filename).replace(/[\r\n\t"]/g, " ").slice(0, 160);
    const ext = (name.match(/\.[a-z0-9]+$/i)?.[0] || "").toLowerCase();
    if (!TEXT_EXTS.has(ext) && !DOC_EXTS.has(ext)) continue;
    const text = await read(tenantId, filename, ext).catch(() => null);
    if (!text) { documents.push({ name, chars: 0, truncated: false, read: false }); continue; }
    const part = text.slice(0, room);
    room -= part.length;
    const truncated = part.length < text.length;
    documents.push({ name, chars: part.length, truncated, read: true });
    context += `\n\nATTACHED DOCUMENT "${name}" (reference material from the requester, verbatim)\n<<<\n${part}\n>>>` +
      (truncated ? "\n[TRUNCATED: the rest of this document was not provided]" : "");
  }
  return { context, documents };
}
