import path from "node:path";
import { ADMIN_TENANT_ID } from "../tools/lib/tenant-constants";

export type DriveAccessMetadata = {
  id: string;
  name?: string;
  mimeType?: string;
  parents?: string[];
  trashed?: boolean;
  error?: unknown;
};
// Include historical system-backup names from before admin markers were added.
export const ADMIN_DRIVE_ARTIFACT_RE = /^(?:__(?:admin[-_]|VisionClaw-Admin[-_])|(?:visionclaw-backup|memory-snapshot)-\d{4}-\d{2}-\d{2}.*\.json$|VisionClaw Backups$|Memory Snapshots$)/i;
const DRIVE_ID_RE = /^[A-Za-z0-9_-]{1,180}$/;

/** Existing owner collaboration sources. These are READ grants, never write/share grants. */
export function ownerSharedDriveReadRoots(tenantId: number): readonly string[] {
  return tenantId === ADMIN_TENANT_ID ? [
    "1mQC-fBhmQ-6fDHVjgMy82TM6k7bxHN2w", // No Hype Website
    "1DIoxMTB5BY-QAVBKELwO3k9s0L8K5cKA", // Daily AI Insights
    "1QTlcAAOZS-tBACxRmv-xz6mV5qNAS6Cb", // Storefront Build Insights
  ] : [];
}

export function assertDriveTenant(tenantId: unknown): asserts tenantId is number {
  if (!Number.isSafeInteger(tenantId) || Number(tenantId) <= 0) throw new Error("Drive requires a valid trusted tenant");
}

export function driveParentQuery(roots: readonly string[]): string {
  if (!roots.length || roots.length > 256 || roots.some(id => !DRIVE_ID_RE.test(id))) {
    throw new Error("Drive tenant folders are unavailable");
  }
  return `(${roots.map(id => `'${id}' in parents`).join(" or ")})`;
}

/** Membership must come from server-managed tenant/project records, never tool arguments. */
export async function authorizeTenantDriveFile(
  tenantId: unknown,
  fileId: unknown,
  deps: {
    getRoots?: (tenantId: number) => Promise<string[]>;
    /** Indexed membership avoids loading an unbounded folder registry into a provider query. */
    isRoot?: (tenantId: number, id: string) => Promise<boolean>;
    readMetadata: (id: string) => Promise<DriveAccessMetadata>;
  },
): Promise<DriveAccessMetadata> {
  assertDriveTenant(tenantId);
  if (typeof fileId !== "string" || !DRIVE_ID_RE.test(fileId)) throw new Error("Invalid Drive file ID");
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = async () => {
    const roots = deps.isRoot ? [] : await deps.getRoots!(tenantId);
    if (!deps.isRoot) driveParentQuery(roots);
    const owned = new Set(roots);
    const seen = new Set<string>();
    const queue = [{ id: fileId, depth: 0 }];
    let subject: DriveAccessMetadata | undefined;
    while (queue.length) {
      if (expired) throw new Error("Drive ownership verification timed out");
      const node = queue.shift()!;
      if (seen.has(node.id)) continue;
      if (seen.size >= 16 || node.depth > 8) throw new Error("Drive ownership could not be verified within limits");
      seen.add(node.id);
      const meta = await deps.readMetadata(node.id);
      if (expired) throw new Error("Drive ownership verification timed out");
      if ((meta?.error as any)?.code === 404) throw new Error("Drive file not found");
      if (meta?.id !== node.id || typeof meta.name !== "string" || !meta.name.trim() || meta.error || meta.trashed ||
          ADMIN_DRIVE_ARTIFACT_RE.test(meta.name) || meta.mimeType === "application/vnd.google-apps.shortcut") {
        throw new Error("Drive file metadata is unavailable or restricted");
      }
      subject ||= meta;
      const isOwned = deps.isRoot ? await deps.isRoot(tenantId, node.id) : owned.has(node.id);
      if (expired) throw new Error("Drive ownership verification timed out");
      if (isOwned) return subject;
      if (!Array.isArray(meta.parents) || meta.parents.some(id => !DRIVE_ID_RE.test(id))) {
        throw new Error("Drive file ownership is unavailable");
      }
      for (const parent of meta.parents) queue.push({ id: parent, depth: node.depth + 1 });
    }
    throw new Error("Drive file is not authorized for this tenant");
  };
  try {
    return await Promise.race([
      check(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { expired = true; reject(new Error("Drive ownership verification timed out")); }, 8_000);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Each tenant has a private destination namespace; file writes must use exclusive-create. */
export function tenantDriveDownloadPath(uploadsRoot: string, tenantId: unknown, fileName: string, requested?: string): string {
  assertDriveTenant(tenantId);
  const base = path.resolve(uploadsRoot, "tenant-drive", String(tenantId));
  const defaultName = path.basename(fileName).replace(/[^A-Za-z0-9._-]/g, "_");
  const value = requested || defaultName;
  if (!value || value === "." || value === ".." || value.includes("\0")) throw new Error("Invalid Drive download filename");
  const prefix = `uploads/tenant-drive/${tenantId}/`;
  const relative = value.startsWith(prefix) ? value.slice(prefix.length) : value;
  if (relative.startsWith(".") || relative.includes("/") || relative.includes("\\") || path.isAbsolute(relative)) {
    throw new Error(`Drive downloads must use a filename within ${prefix}`);
  }
  const result = path.resolve(base, relative);
  if (path.dirname(result) !== base) throw new Error("Unsafe Drive download destination");
  return result;
}