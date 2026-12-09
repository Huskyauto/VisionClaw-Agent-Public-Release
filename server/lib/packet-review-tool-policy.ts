import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import type { ToolDefinition } from "../tools/types";
import { DAILY_REVIEW_ROOT } from "./packet-review-evidence";

// Restriction only: never an owner, tenant, project, or spend authorization.
type FilingReceipt = { artifactId?: number; fileId?: string };
type PacketReviewToolScope = { filings: Map<string, FilingReceipt>; sourceIds?: Set<string> };
const reviewScope = new AsyncLocalStorage<PacketReviewToolScope>();
const commands = new Set(["upload", "search", "list", "download", "info", "status"]);
/** Restriction only. IDs here still pass the ordinary tenant/project checks. */
export function createPacketReviewToolScope(objective: string): PacketReviewToolScope {
  return { filings: new Map(), sourceIds: new Set(objective.match(/\b[a-zA-Z0-9_-]{20,128}\b/g) || []) };
}
export function runWithPacketReviewTools<T>(fn: () => T, scope?: PacketReviewToolScope): T {
  return reviewScope.run(scope || { filings: new Map() }, fn);
}
export function assertNoNestedPacketReviewPlan(): void {
  if (reviewScope.getStore()) throw new Error("Packet-review worker cannot launch another owning plan. Complete only the assigned step; retain the existing parent/child identities.");
}
/** Consume only native authorized, unfiltered source-folder list results. */
export function notePacketReviewDriveInventory(params: Record<string, unknown>, result: any): void {
  const scope = reviewScope.getStore();
  if (!scope?.sourceIds || params.command !== "list" || !params.folderId ||
      params.folderId === DAILY_REVIEW_ROOT || params.query || result?.error ||
      result?.success === false || result?.incompleteSearch === true || !Array.isArray(result?.files)) return;
  for (const file of result.files) {
    if (typeof file?.id !== "string" || !/^[a-zA-Z0-9_-]{10,128}$/.test(file.id)) continue;
    if (scope.sourceIds.size >= 4096 && !scope.sourceIds.has(file.id)) {
      throw new Error("Packet-review source inventory exceeds its bound; retain evidence and split the batch explicitly.");
    }
    scope.sourceIds.add(file.id);
  }
}
function filingKey(fileName: string, folderId: string, bytes: Buffer): string {
  return createHash("sha256").update(JSON.stringify([folderId, fileName])).update(bytes).digest("hex");
}
/** Native side-effect receipts only; not accepted from tool/model arguments. */
export function notePacketReviewFilingReceipt(input: {
  fileName: string; parentFolderId?: string; bytes: Buffer; artifactId?: number; fileId?: string;
}): void {
  const store = reviewScope.getStore();
  if (!store || input.parentFolderId !== DAILY_REVIEW_ROOT) return;
  const key = filingKey(input.fileName, input.parentFolderId, input.bytes);
  store.filings.set(key, { ...store.filings.get(key), ...(input.artifactId ? { artifactId: input.artifactId } : {}),
    ...(input.fileId ? { fileId: input.fileId } : {}) });
  if (input.fileId) store.sourceIds?.add(input.fileId);
}
export function packetReviewUploadFailure(name: string, params: Record<string, unknown>, error: unknown) {
  const store = reviewScope.getStore();
  if (!store || name !== "google_drive" || params.command !== "upload") return undefined;
  let receipt: FilingReceipt | undefined;
  const data = params.fileData;
  if (typeof params.fileName === "string" && typeof params.folderId === "string" &&
      (Buffer.isBuffer(data) || typeof data === "string" && data.length <= 3 * 1024 * 1024)) {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data as string, params.fileEncoding === "utf8" ? "utf8" : "base64");
    receipt = store.filings.get(filingKey(params.fileName, params.folderId, bytes));
  }
  return { success: false, error: error instanceof Error ? error.message : "Private review upload failed",
    requiresReconciliation: true, outcomeUnknown: true, ...receipt };
}
export function assertPacketReviewDriveCommand(params: Record<string, unknown>): void {
  const scope = reviewScope.getStore();
  if (!scope) return;
  if ((params.command === "download" || params.command === "info" && params.fileId) &&
      scope.sourceIds && (typeof params.fileId !== "string" || !scope.sourceIds.has(params.fileId))) {
    throw new Error("Packet-review source ID was not supplied in the objective or returned by a native source-folder inventory. Use the exact returned file ID; do not guess, substitute, or weaken tenant ownership checks.");
  }
  if (params.command === "list" && params.folderId === DAILY_REVIEW_ROOT &&
      (typeof params.query !== "string" || params.query.length > 255 ||
       !/^[^/\\*?\r\n]+\.md$/i.test(params.query))) {
    throw new Error("Packet-review destination check requires query set to the complete Markdown filename. Follow only that filtered listing's pages and compare names exactly; do not scan the whole Daily AI Insights root. Packet source folders still require full unfiltered enumeration.");
  }
  if (!commands.has(String(params.command)) ||
      params.command === "upload" && (params.folderId !== DAILY_REVIEW_ROOT || params.share !== false)) {
    throw new Error("Packet-review Drive policy: only source reads and explicit private Daily AI Insights filings are allowed; delete/public share/default delivery are forbidden.");
  }
}
export function restrictPacketReviewToolDefinitions(tools: ToolDefinition[]): ToolDefinition[] {
  return tools.map(tool => tool.function.name !== "google_drive" ? tool : ({
    ...tool, function: { ...tool.function, parameters: {
      ...tool.function.parameters, properties: {
        ...tool.function.parameters.properties, command: {
          ...tool.function.parameters.properties?.command,
          enum: [...commands], description: "Review-only source reads and exact private filing; no delete or public sharing.",
        },
      },
    } },
  }));
}
