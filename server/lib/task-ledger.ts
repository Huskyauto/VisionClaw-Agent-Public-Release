/**
 * Persistent task ledger (fleet brief Move 2). The database is the source of
 * truth; a JSON mirror in the shared storefront folder is Spark's read path.
 * The ledger is owner-only. Ledger writes never break the work they record;
 * artifact verification fails closed.
 * Kill switch: TASK_LEDGER_DISABLED=1
 */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { ADMIN_TENANT_ID } from "../tenant-constants";

export type TaskStatus = "assigned" | "running" | "filed" | "failed" | "unavailable";

export interface TaskEntry {
  tenantId: number;
  taskKey: string;
  kind: string;
  ownerAgent: string;
  dueAt: Date | null;
  status: TaskStatus;
  outputLink: string | null;
  outputFileId: string | null;
  verified: boolean;
  fallbackAssembled: boolean;
  retryCount: number;
  missReason: string | null;
  escalatedAt: Date | null;
  receipt: any;
  createdAt: Date;
  updatedAt: Date;
}

export type TaskPatch = Partial<Omit<TaskEntry, "tenantId" | "taskKey" | "createdAt" | "updatedAt">>;

export interface LedgerStore {
  /** Insert if absent; never overwrites. */
  assign(entry: Pick<TaskEntry, "tenantId" | "taskKey" | "kind" | "ownerAgent"> & TaskPatch): Promise<void>;
  get(tenantId: number, taskKey: string): Promise<TaskEntry | null>;
  update(tenantId: number, taskKey: string, patch: TaskPatch): Promise<void>;
  list(tenantId: number, sinceDays: number): Promise<TaskEntry[]>;
}

const COLUMNS: Record<keyof TaskPatch, string> = {
  kind: "kind", ownerAgent: "owner_agent", dueAt: "due_at", status: "status", outputLink: "output_link",
  outputFileId: "output_file_id", verified: "verified", fallbackAssembled: "fallback_assembled",
  retryCount: "retry_count", missReason: "miss_reason", escalatedAt: "escalated_at", receipt: "receipt",
};

const value = (key: string, v: any) =>
  v === null || v === undefined ? sql`NULL`
    : key === "receipt" ? sql`${JSON.stringify(v)}::jsonb`
      : v instanceof Date ? sql`${v.toISOString()}::timestamptz` : sql`${v}`;

const fromRow = (r: any): TaskEntry => ({
  tenantId: r.tenant_id, taskKey: r.task_key, kind: r.kind, ownerAgent: r.owner_agent,
  dueAt: r.due_at ? new Date(r.due_at) : null, status: r.status, outputLink: r.output_link,
  outputFileId: r.output_file_id, verified: r.verified, fallbackAssembled: r.fallback_assembled,
  retryCount: r.retry_count, missReason: r.miss_reason, escalatedAt: r.escalated_at ? new Date(r.escalated_at) : null,
  receipt: r.receipt, createdAt: new Date(r.created_at), updatedAt: new Date(r.updated_at),
});

const run = async (query: any): Promise<any[]> => {
  const { db } = await import("../db");
  const result: any = await db.execute(query);
  return result.rows || result || [];
};

export const dbLedgerStore: LedgerStore = {
  async assign(entry) {
    const { tenantId, taskKey, ...rest } = entry;
    const keys = Object.keys(rest).filter((k) => k in COLUMNS) as (keyof TaskPatch)[];
    await run(sql`INSERT INTO task_ledger (tenant_id, task_key, ${sql.join(keys.map((k) => sql.identifier(COLUMNS[k])), sql`, `)})
      VALUES (${tenantId}, ${taskKey}, ${sql.join(keys.map((k) => value(k, (rest as any)[k])), sql`, `)})
      ON CONFLICT (tenant_id, task_key) DO NOTHING`);
  },
  async get(tenantId, taskKey) {
    const rows = await run(sql`SELECT * FROM task_ledger WHERE tenant_id = ${tenantId} AND task_key = ${taskKey}`);
    return rows[0] ? fromRow(rows[0]) : null;
  },
  async update(tenantId, taskKey, patch) {
    const keys = Object.keys(patch).filter((k) => k in COLUMNS) as (keyof TaskPatch)[];
    if (!keys.length) return;
    await run(sql`UPDATE task_ledger SET ${sql.join(keys.map((k) => sql`${sql.identifier(COLUMNS[k])} = ${value(k, (patch as any)[k])}`), sql`, `)},
      updated_at = now() WHERE tenant_id = ${tenantId} AND task_key = ${taskKey}`);
  },
  async list(tenantId, sinceDays) {
    const rows = await run(sql`SELECT * FROM task_ledger WHERE tenant_id = ${tenantId}
      AND (created_at > now() - make_interval(days => ${sinceDays}) OR kind = 'dependency_gate')
      ORDER BY created_at DESC LIMIT 500`);
    return rows.map(fromRow);
  },
};

export const ledgerEnabled = (tenantId: number) =>
  tenantId === ADMIN_TENANT_ID && process.env.TASK_LEDGER_DISABLED !== "1";

/** Observability only: a ledger outage must not fail the task it describes. */
export async function quietly(work: () => Promise<unknown>): Promise<void> {
  try { await work(); } catch (error) {
    console.error(`[task-ledger] write failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export interface Verification { ok: boolean; fileId: string | null; size: number | null; reason: string }
export type Verifier = (linkOrId: string, expectedFolderId?: string) => Promise<Verification>;

export const driveFileIdFromLink = (link: string): string | null => {
  if (!/^https:\/\/(drive|docs)\.google\.com\//.test(link)) return /^[A-Za-z0-9_-]{20,}$/.test(link) ? link : null;
  return link.match(/\/d\/([A-Za-z0-9_-]{10,})|[?&]id=([A-Za-z0-9_-]{10,})/)?.slice(1).find(Boolean) ?? null;
};

/** The file exists, is not trashed, opens, has bytes and sits where expected. */
export const verifyArtifact: Verifier = async (linkOrId, expectedFolderId) => {
  const fileId = driveFileIdFromLink(linkOrId);
  const no = (reason: string) => ({ ok: false, fileId, size: null, reason });
  if (!fileId) return no("not a Drive file link");
  try {
    const { driveJson, driveRequest } = await import("../google-drive");
    const meta = await driveJson(`/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=id,mimeType,size,trashed,parents`);
    if (!meta?.id || meta.error) return no("file not found");
    if (meta.trashed) return no("file is in the trash");
    if (expectedFolderId && !meta.parents?.includes(expectedFolderId)) return no("wrong destination folder");
    // Google-native documents report no byte size and cannot be downloaded raw.
    if (String(meta.mimeType).startsWith("application/vnd.google-apps.")) return { ok: true, fileId, size: null, reason: "native document" };
    const size = Number(meta.size || 0);
    if (size <= 0) return no("file is empty");
    // Opening the first byte proves readability without downloading a large video.
    const opened = await driveRequest(`/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`, { headers: { Range: "bytes=0-0" } });
    const bytes = opened.ok ? (await opened.arrayBuffer()).byteLength : 0;
    return bytes > 0 ? { ok: true, fileId, size, reason: "verified" } : no(`file did not open (HTTP ${opened.status})`);
  } catch (error) {
    return no(`could not open: ${error instanceof Error ? error.message.slice(0, 120) : "unknown"}`);
  }
};

export interface FilingReceipt { fileId: string; url: string; fileName: string; sha256: string; filedAt: string }
export interface FilingRequest { tenantId: number; fileName: string; content: string; folderId?: string; fallback?: boolean; ownerAgent?: string }
export type Uploader = (request: FilingRequest, durableKey: string) => Promise<{ fileId: string; url: string }>;

const driveUpload: Uploader = async ({ fileName, content, folderId }, durableKey) => {
  const { uploadToDrive } = await import("../google-drive");
  const uploaded = await uploadToDrive({
    fileData: Buffer.from(content, "utf8"), fileName, mimeType: "text/markdown", share: false,
    durableArtifactKey: durableKey,
    ...(folderId ? { parentFolderId: folderId, skipSubfolder: true } : { customerDelivery: true, folderLabel: "Run records" }),
  });
  if (!uploaded.success || !uploaded.fileId) throw new Error(uploaded.error || "Drive upload returned no file");
  return { fileId: uploaded.fileId, url: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.fileId}/view` };
};

const inFlight = new Map<string, Promise<FilingReceipt>>();

/**
 * Idempotent filing: the same name, bytes and destination produce one Drive file
 * and one receipt. A lost receipt is recovered by the durable Drive key.
 */
export async function fileOnce(
  request: FilingRequest,
  deps: { store?: LedgerStore; upload?: Uploader; verify?: Verifier } = {},
): Promise<FilingReceipt> {
  const { store = dbLedgerStore, upload = driveUpload, verify = verifyArtifact } = deps;
  const { tenantId, fileName, content, folderId } = request;
  if (tenantId !== ADMIN_TENANT_ID) throw new Error("Ledger filing is owner-only");
  const sha256 = createHash("sha256").update(content).digest("hex");
  const identity = createHash("sha256").update(JSON.stringify([tenantId, folderId ?? "", fileName, sha256])).digest("hex").slice(0, 40);
  const pending = inFlight.get(identity);
  if (pending) return pending;
  const work = (async () => {
    const taskKey = `filing:${identity}`;
    await store.assign({ tenantId, taskKey, kind: "filing", ownerAgent: request.ownerAgent ?? "orchestrator", status: "assigned", fallbackAssembled: !!request.fallback });
    const existing = await store.get(tenantId, taskKey);
    if (existing?.status === "filed" && existing.receipt && (await verify(existing.receipt.fileId, folderId)).ok) {
      // jsonb reorders keys; callers get the receipt exactly as first issued.
      const { fileId, url, fileName: name, sha256: digest, filedAt } = existing.receipt as FilingReceipt;
      return { fileId, url, fileName: name, sha256: digest, filedAt };
    }
    await store.update(tenantId, taskKey, { status: "running" });
    try {
      const uploaded = await upload(request, `artifact:ledger:${tenantId}:${identity}`);
      const checked = await verify(uploaded.fileId, folderId);
      if (!checked.ok) throw new Error(`filed artifact failed verification: ${checked.reason}`);
      const receipt: FilingReceipt = { fileId: uploaded.fileId, url: uploaded.url, fileName, sha256, filedAt: new Date().toISOString() };
      await store.update(tenantId, taskKey, { status: "filed", verified: true, outputLink: receipt.url, outputFileId: receipt.fileId, receipt, missReason: null });
      return receipt;
    } catch (error) {
      await quietly(() => store.update(tenantId, taskKey, { status: "failed", missReason: (error instanceof Error ? error.message : String(error)).slice(0, 200) }));
      throw error;
    }
  })().finally(() => inFlight.delete(identity));
  inFlight.set(identity, work);
  return work;
}

const MIRROR_FOLDER_ID = "1QTlcAAOZS-tBACxRmv-xz6mV5qNAS6Cb";
export const mirrorFileName = () =>
  `task-ledger__${process.env.REPLIT_DEPLOYMENT === "1" || process.env.NODE_ENV === "production" ? "production" : "development"}.json`;

/** Agents share the folder, so the mirror carries no objectives or task text. */
export function buildMirror(entries: TaskEntry[], now = new Date()) {
  const view = (e: TaskEntry) => ({
    task_id: e.taskKey, kind: e.kind, owner_agent: e.ownerAgent, due_at: e.dueAt?.toISOString() ?? null,
    status: e.status, output_link: e.outputLink, file_id: e.outputFileId, verified: e.verified,
    fallback_assembled: e.fallbackAssembled, retry_count: e.retryCount, miss_reason: e.missReason,
    escalated_at: e.escalatedAt?.toISOString() ?? null, updated_at: e.updatedAt.toISOString(),
  });
  return {
    schema: "visionclaw-task-ledger/1.0", generated_at: now.toISOString(),
    attention_queue: entries.filter((e) => e.escalatedAt && e.status !== "filed").map(view),
    tasks: entries.map(view),
  };
}

let mirrorChain: Promise<void> = Promise.resolve();

/** Rewrites one file in place; serialised so overlapping runs cannot create two. */
export function publishMirror(store: LedgerStore = dbLedgerStore): Promise<void> {
  mirrorChain = mirrorChain.then(() => quietly(async () => {
    const body = JSON.stringify(buildMirror(await store.list(ADMIN_TENANT_ID, 21)), null, 2);
    const { driveJson, driveRequest, uploadToDrive } = await import("../google-drive");
    const name = mirrorFileName();
    const found = await driveJson(`/drive/v3/files?q=${encodeURIComponent(`'${MIRROR_FOLDER_ID}' in parents and name = '${name}' and trashed = false`)}&fields=files(id)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true`);
    if (!Array.isArray(found?.files)) throw new Error("could not list the ledger folder");
    if (found.files[0]?.id) {
      const response = await driveRequest(`https://www.googleapis.com/upload/drive/v3/files/${found.files[0].id}?uploadType=media&supportsAllDrives=true`,
        { method: "PATCH", headers: { "Content-Type": "application/json" }, body });
      if (!response.ok) throw new Error(`mirror update failed with HTTP ${response.status}`);
    } else {
      const created = await uploadToDrive({ fileData: Buffer.from(body), fileName: name, mimeType: "application/json", parentFolderId: MIRROR_FOLDER_ID, skipSubfolder: true, share: false });
      if (!created.success) throw new Error(created.error || "mirror create failed");
    }
  }));
  return mirrorChain;
}

/** Records one delegation: assigned, running, then filed only with a real file. */
export async function trackDelegation<T extends Record<string, any>>(
  request: { tenantId: number; agent: string; scheduled: boolean },
  work: () => Promise<T>,
  deps: { store?: LedgerStore; file?: typeof fileOnce; mirror?: () => Promise<void> } = {},
): Promise<T> {
  const { tenantId, agent, scheduled } = request;
  if (!ledgerEnabled(tenantId)) return work();
  const { store = dbLedgerStore, file = fileOnce, mirror = publishMirror } = deps;
  const taskKey = `delegation:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  const update = (patch: TaskPatch) => quietly(() => store.update(tenantId, taskKey, patch));
  await quietly(() => store.assign({ tenantId, taskKey, kind: "delegation", ownerAgent: agent.slice(0, 60), status: "assigned",
    dueAt: scheduled ? null : new Date(Date.now() + 30 * 60_000) }));
  if (scheduled) return work();
  await update({ status: "running" });
  let result: T;
  try { result = await work(); } catch (error) {
    await update({ status: "failed", missReason: "delegation threw" });
    void mirror();
    throw error;
  }
  if (!result?.success) {
    await update({ status: "failed", missReason: "delegation did not succeed" });
  } else {
    try {
      const text = typeof result.result === "string" ? result.result : JSON.stringify(result.result ?? "");
      if (!text.trim() || text === '""') throw new Error("delegate returned no output");
      const receipt = await file({ tenantId, ownerAgent: agent.slice(0, 60), fileName: `${taskKey.replace(/:/g, "_")}.md`, content: text });
      await update({ status: "filed", verified: true, outputLink: receipt.url, outputFileId: receipt.fileId });
    } catch (error) {
      await update({ status: "failed", missReason: (error instanceof Error ? error.message : "filing failed").slice(0, 200) });
    }
  }
  void mirror();
  return result;
}
