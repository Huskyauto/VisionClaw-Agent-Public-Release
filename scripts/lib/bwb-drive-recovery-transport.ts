import { createHash } from "node:crypto";
import path from "node:path";
import type { RecoveryTransport } from "./bwb-drive-recovery";
import type { TenantContext } from "../../server/lib/tenant-context";
import { ADMIN_TENANT_ID } from "../../server/tenant-constants";
import { driveArtifactPropertyValue } from "../../server/lib/drive-artifact-property";
import { runWithPreparationDeadline } from "../../server/lib/preparation-deadline";

const ownerRecoveryContext: TenantContext = { tenantId: ADMIN_TENANT_ID, source: "explicit" };

export function recoveryArtifactKey(identity: string): string {
  return `artifact:${createHash("sha256").update(identity).digest("hex")}`;
}

/** Internal BWB owner service only. Never use platform Drive for customer tenants. */
export async function createOwnerRecoveryTransport(videoId: string): Promise<RecoveryTransport> {
  const { uploadToDrive, driveRequest, readDriveFileBytes } = await import("../../server/google-drive");
  const { withTenantContext } = await import("../../server/lib/tenant-context");
  const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
  async function verify(remote: { fileId: string; folderId: string }, bytes: Buffer, assertActive = () => {}, signal?: AbortSignal) {
    assertActive();
    if (!/^[a-zA-Z0-9_-]{10,}$/.test(remote.fileId)) throw new Error("Invalid recovery Drive identity");
    const response = await driveRequest(
      `/drive/v3/files/${encodeURIComponent(remote.fileId)}?fields=id,size,trashed,ownedByMe,parents,permissions(type,role,deleted)`,
      { timeoutMs: 30_000, redirect: "error", signal },
    );
    assertActive();
    if (!response.ok) throw new Error(`Recovery metadata verification failed: HTTP ${response.status}`);
    const metadata = await response.json();
    assertActive();
    assertPrivateRecoveryMetadata(metadata, remote.folderId, bytes.length);
    const downloaded = await readDriveFileBytes(remote.fileId, { signal });
    assertActive();
    if (downloaded.length !== bytes.length || digest(downloaded) !== digest(bytes)) {
      throw new Error("Drive recovery content verification failed");
    }
  }
  let folder: Promise<string> | undefined;
  async function getFolder() {
    if (!folder) {
      folder = withTenantContext(ownerRecoveryContext, async () => {
        const bytes = Buffer.from(JSON.stringify({ version: 1, videoId, purpose: "Private BWB recovery" }));
        const seed = await uploadToDrive({
          fileData: bytes, fileName: "RECOVERY-START.json", mimeType: "application/json",
          folderLabel: `BWB Recovery ${videoId}`, share: false, customerDelivery: true,
          durableArtifactKey: recoveryArtifactKey(`bwb-recovery-folder-v1:${videoId}`),
        });
        if (!seed.success || !seed.fileId || !seed.customerFolderId) {
          throw new Error(`Could not establish private BWB recovery folder: ${seed.error?.slice(0, 200) || "missing upload identity"}`);
        }
        await verify({ fileId: seed.fileId, folderId: seed.customerFolderId }, bytes);
        return seed.customerFolderId;
      }).catch(error => { folder = undefined; throw error; });
    }
    return folder;
  }
  return {
    async put(name, bytes, key) {
      return withTenantContext(ownerRecoveryContext, async () => {
        const folderId = await getFolder();
        const result = await uploadToDrive({
          fileData: bytes,
          fileName: `${createHash("sha256").update(name).digest("hex").slice(0, 12)}-${path.posix.basename(name)}`,
          mimeType: "application/octet-stream", share: false, customerDelivery: true,
          parentFolderId: folderId, skipSubfolder: true, durableArtifactKey: recoveryArtifactKey(key),
          description: `BWB recovery: ${name}`,
        });
        if (!result.success || !result.fileId || result.customerFolderId !== folderId) {
          // A lost response is not proof that Drive failed to save the bytes.
          // Reconcile once with reads only; never issue another upload here.
          let reconciliation = "not-attempted";
          if (result.completionUncertain === true) {
            try {
              return await runWithPreparationDeadline(async signal => {
                const until = performance.now() + 30_000;
                const assertActive = () => {
                  signal.throwIfAborted();
                  if (performance.now() >= until) throw new Error("Recovery reconciliation deadline exceeded");
                };
                reconciliation = "unresolved:lookup-request";
                if (!/^[a-zA-Z0-9_-]{10,}$/.test(folderId)) throw new Error("Invalid recovery folder");
                const property = driveArtifactPropertyValue(recoveryArtifactKey(key));
                const response = await driveRequest(`/drive/v3/files?${new URLSearchParams({
                  q: `appProperties has { key='visionclawArtifactKey' and value='${property}' } and '${folderId}' in parents and trashed = false`,
                  pageSize: "2", fields: "files(id),nextPageToken,incompleteSearch",
                })}`, { timeoutMs: 30_000, redirect: "error", signal });
                if (signal.aborted || performance.now() >= until) {
                  void response.body?.cancel().catch(() => undefined);
                  assertActive();
                }
                if (!response.ok) {
                  reconciliation = `unresolved:lookup-http-${response.status}`;
                  throw new Error("Recovery receipt lookup failed");
                }
                reconciliation = "unresolved:lookup-body";
                const reader = response.body?.getReader();
                if (!reader) throw new Error("Missing recovery lookup body");
                const cancelBody = () => { void reader.cancel().catch(() => undefined); };
                signal.addEventListener("abort", cancelBody, { once: true });
                let text = "";
                try {
                  const chunks: Buffer[] = [];
                  let length = 0;
                  while (true) {
                    const chunk = await reader.read();
                    assertActive();
                    if (chunk.done) break;
                    length += chunk.value.byteLength;
                    if (length > 64 * 1024) throw new Error("Recovery lookup body exceeds limit");
                    chunks.push(Buffer.from(chunk.value));
                  }
                  text = Buffer.concat(chunks).toString("utf8");
                } finally {
                  signal.removeEventListener("abort", cancelBody);
                  cancelBody();
                }
                reconciliation = "unresolved:lookup-malformed";
                const found = JSON.parse(text);
                if ((found?.incompleteSearch !== undefined && found.incompleteSearch !== false) ||
                    (found?.nextPageToken !== undefined && found.nextPageToken !== "") ||
                    !Array.isArray(found?.files) || found.files.length !== 1 ||
                    typeof found.files[0]?.id !== "string") {
                  throw new Error("Recovery receipt missing or ambiguous");
                }
                const receipt = { fileId: found.files[0].id, folderId };
                assertActive();
                reconciliation = "unresolved:private-metadata-or-bytes";
                await verify(receipt, bytes, assertActive, signal);
                assertActive();
                return receipt;
              }, { timeoutMs: 30_000, label: "BWB recovery reconciliation" });
            } catch (error) {
              if (typeof error === "object" && error !== null && "name" in error &&
                  error.name === "PreparationDeadlineExceededError") {
                reconciliation = "unresolved:deadline";
              } else {
                const detail = typeof error === "object" && error !== null && "message" in error &&
                  typeof error.message === "string" ? error.message : undefined;
                const category = recoveryUploadFailureReason(detail);
                if (category !== "missing-receipt" && category !== "provider-or-receipt-failure") {
                  reconciliation += `:${category}`;
                }
              }
            }
          }
          const reason = recoveryUploadFailureReason(result.error);
          const destination = result.success && result.customerFolderId !== folderId ? "destination-mismatch" : reason;
          throw new Error(`BWB recovery upload unconfirmed; artifact=${JSON.stringify(name)}; folder=${folderId}; reason=${destination}; ` +
            `outcome=${result.completionUncertain === true ? "uncertain" : "unconfirmed"}; reconciliation=${reconciliation}; ` +
            "local work retained, next stage paused");
        }
        return { fileId: result.fileId, folderId };
      });
    },
    verify: (receipt, bytes) => withTenantContext(ownerRecoveryContext, () => verify(receipt, bytes)),
  };
}

/** Closed categories only: provider errors can contain credentials or source bytes. */
export function recoveryUploadFailureReason(error?: string): string {
  if (typeof error !== "string") return "missing-receipt";
  if (/quota|rate.?limit|too many requests|HTTP 429/i.test(error)) return "provider-quota-or-rate-limit";
  if (/token|unauth|authentication|credential|HTTP 401/i.test(error)) return "authentication";
  if (/permission|forbidden|HTTP 403/i.test(error)) return "permissions";
  if (/timeout|timed out|abort|network|fetch failed/i.test(error)) return "transport";
  if (/response.*(?:read|valid file ID)|error payload/i.test(error)) return "invalid-or-missing-response";
  return "provider-or-receipt-failure";
}

export function assertPrivateRecoveryMetadata(metadata: {
  ownedByMe?: boolean; trashed?: boolean; size?: string;
  parents?: string[]; permissions?: { type?: string; role?: string; deleted?: boolean }[];
}, folderId: string, size: number) {
  if (metadata.trashed || metadata.ownedByMe !== true || Number(metadata.size) !== size ||
      !metadata.parents?.includes(folderId) || !Array.isArray(metadata.permissions) ||
      !metadata.permissions.length || metadata.permissions.some(p => !p.deleted && (p.type !== "user" || p.role !== "owner"))) {
    throw new Error("BWB recovery file is missing, incomplete or not owner-private");
  }
}
