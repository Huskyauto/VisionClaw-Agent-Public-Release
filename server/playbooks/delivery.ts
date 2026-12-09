import { repository, type Repository } from "./store";
import { bookFor } from "./actions";
import { owner, shaBytes, PlaybookError } from "./core";
import { verifyBundle } from "./exports";
import { withTenantContext } from "../lib/tenant-context";

/** Explicit owner action, unshared existing private Drive facility, exact-byte
 * readback and effective file+ancestor access checks. Never uploadAndShare. */
type DriveAdapter = Pick<typeof import("../google-drive"), "uploadToDrive" | "verifyConfidentialBackupAccess" | "readDriveFileBytes">;
export async function copyExportToDrive(tenant: number, bookId: string, exportId: string, repo: Repository = repository,
  load: () => Promise<DriveAdapter> = () => import("../google-drive")) {
  owner(tenant);
  const artifact = await repo.artifact(tenant, bookId, exportId);
  verifyBundle(artifact.data);
  await repo.update(tenant, s => {
    const e = bookFor(s, bookId).exports.find(e => e.id === exportId);
    if (!e || e.sha256 !== artifact.sha256) throw new PlaybookError("Export record mismatch");
    if (e.drive || e.driveAttempt) throw new PlaybookError("This export already has a Drive attempt. Inspect its retained receipt; do not blindly resend.");
    e.driveAttempt = { state: "uploading" };
  });
  let receivedId: string | undefined;
  try {
    await withTenantContext({ tenantId: tenant, source: "explicit" }, async () => {
      const drive = await load();
      const upload = await drive.uploadToDrive({
        fileData: artifact.data, fileName: `playbook-${exportId}.zip`, mimeType: "application/zip",
        share: false, confidentialBackup: true,
      });
      const id = upload.fileId && /^[\w-]{10,}$/.test(upload.fileId) ? upload.fileId : null;
      if (id) receivedId = id;
      if (id) await repo.update(tenant, s => {
        bookFor(s, bookId).exports.find(e => e.id === exportId)!.driveAttempt = {
          state: upload.success ? "verifying" : "uncertain", fileId: id,
        };
      });
      if (!upload.success || !id)
        throw new PlaybookError("Drive upload is not confirmed; retained attempt prevents duplicate sends.");
      await drive.verifyConfidentialBackupAccess(id);
      const bytes = await drive.readDriveFileBytes(id);
      if (shaBytes(bytes) !== artifact.sha256) throw new PlaybookError("Drive read-back hash mismatch");
      verifyBundle(bytes);
      await repo.update(tenant, s => {
        const e = bookFor(s, bookId).exports.find(e => e.id === exportId)!;
        e.driveAttempt = { state: "verified", fileId: id };
        e.drive = { id, viewUrl: `https://drive.google.com/file/d/${id}/view` };
      });
    });
  } catch {
    await repo.update(tenant, s => {
      const e = bookFor(s, bookId).exports.find(e => e.id === exportId)!;
      e.driveAttempt = { ...e.driveAttempt, state: "uncertain", ...(receivedId ? { fileId: receivedId } : {}) };
    });
    throw new PlaybookError("Private Drive delivery or access/read-back verification is unconfirmed. The original private download remains available; this attempt will not be automatically repeated.");
  }
}
