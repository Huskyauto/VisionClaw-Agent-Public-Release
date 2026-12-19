/**
 * Strictly scoped Drive folder resolution for Storefront Build Insights (SBI)
 * and persona/orchestrator Drive search/list calls.
 *
 * Never issues an unscoped Drive search or list. Every Drive API query carries
 * an explicit authorized folderId so tenant >256-roots scope guards remain
 * intact and fail-closed.
 */

export const STOREFRONT_BUILD_INSIGHTS_ROOT_ID = "1QTlcAAOZS-tBACxRmv-xz6mV5qNAS6Cb";
export const DAILY_AI_INSIGHTS_ROOT_ID = "1DIoxMTB5BY-QAVBKELwO3k9s0L8K5cKA";
export const NO_HYPE_WEBSITE_ROOT_ID = "1mQC-fBhmQ-6fDHVjgMy82TM6k7bxHN2w";

const DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder";
const DRIVE_ID_RE = /^[A-Za-z0-9_-]{15,120}$/;
const ISO_DATE_RE = /^(\d{4}-\d{2})-\d{2}$/;

export interface ScopedDriveEntry {
  id?: string;
  name?: string;
  mimeType?: string;
  size?: string | number;
}

export interface ScopedDriveListResult {
  success: boolean;
  complete?: boolean;
  files?: ScopedDriveEntry[];
  error?: string;
}

export interface StorefrontDayFolderResolution {
  ok: boolean;
  rootFolderId: string;
  chicagoDate: string;
  monthFolderName?: string;
  monthFolderId?: string;
  dayFolderName?: string;
  dayFolderId?: string;
  createdMonth?: boolean;
  createdDay?: boolean;
  error?: string;
}

export interface ResolveStorefrontDayFolderDeps {
  listFiles?: (params: {
    tenantId?: number;
    folderId: string;
    query?: string;
    pageSize?: number;
  }) => Promise<ScopedDriveListResult>;
  createFolder?: (params: {
    name: string;
    parentFolderId: string;
  }) => Promise<{ id: string; webViewLink?: string }>;
}

/**
 * Resolve Storefront Build Insights / YYYY-MM / YYYY-MM-DD using ONLY
 * explicitly scoped folder listings (parentFolderId required on every call).
 */
export async function resolveStorefrontDayFolder(params: {
  chicagoDate: string;
  rootFolderId?: string;
  tenantId?: number;
  createIfMissing?: boolean;
  deps?: ResolveStorefrontDayFolderDeps;
}): Promise<StorefrontDayFolderResolution> {
  const rootFolderId = (params.rootFolderId || STOREFRONT_BUILD_INSIGHTS_ROOT_ID).trim();
  const chicagoDate = String(params.chicagoDate || "").trim();
  const dateMatch = ISO_DATE_RE.exec(chicagoDate);
  if (!dateMatch) {
    return { ok: false, rootFolderId, chicagoDate, error: `Invalid chicagoDate '${chicagoDate}' (expected YYYY-MM-DD)` };
  }
  if (!DRIVE_ID_RE.test(rootFolderId)) {
    return { ok: false, rootFolderId, chicagoDate, error: "Invalid Storefront Build Insights rootFolderId" };
  }
  const monthFolderName = dateMatch[1];
  const dayFolderName = chicagoDate;

  const listFiles: NonNullable<ResolveStorefrontDayFolderDeps["listFiles"]> =
    params.deps?.listFiles ??
    (async ({ tenantId, folderId, query, pageSize }) => {
      const { listDriveFiles } = await import("../google-drive");
      return listDriveFiles({ tenantId, folderId, query, pageSize: pageSize ?? 100 });
    });

  const createFolder: NonNullable<ResolveStorefrontDayFolderDeps["createFolder"]> =
    params.deps?.createFolder ??
    (async ({ name, parentFolderId }) => {
      const { driveJson } = await import("../google-drive");
      const created = await driveJson("/drive/v3/files?supportsAllDrives=true&fields=id,webViewLink", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          mimeType: DRIVE_FOLDER_MIME,
          parents: [parentFolderId],
        }),
      });
      if (!created?.id) throw new Error(`Failed to create Drive folder '${name}' under ${parentFolderId}`);
      return { id: String(created.id), webViewLink: created.webViewLink };
    });

  const rootListing = await listFiles({
    tenantId: params.tenantId,
    folderId: rootFolderId,
    query: monthFolderName,
    pageSize: 100,
  });
  if (!rootListing.success || !Array.isArray(rootListing.files)) {
    return {
      ok: false,
      rootFolderId,
      chicagoDate,
      monthFolderName,
      dayFolderName,
      error: `Failed to list SBI root folder ${rootFolderId}: ${rootListing.error || "unknown error"}`,
    };
  }

  let monthFolder = rootListing.files.find(
    (f) => f.id && String(f.name || "").trim() === monthFolderName && (!f.mimeType || f.mimeType === DRIVE_FOLDER_MIME),
  );
  let createdMonth = false;
  if (!monthFolder?.id) {
    if (!params.createIfMissing) {
      return {
        ok: false,
        rootFolderId,
        chicagoDate,
        monthFolderName,
        dayFolderName,
        error: `Month folder ${monthFolderName} not found under SBI root ${rootFolderId}`,
      };
    }
    const created = await createFolder({ name: monthFolderName, parentFolderId: rootFolderId });
    monthFolder = { id: created.id, name: monthFolderName, mimeType: DRIVE_FOLDER_MIME };
    createdMonth = true;
  }

  const monthListing = await listFiles({
    tenantId: params.tenantId,
    folderId: monthFolder.id!,
    query: dayFolderName,
    pageSize: 100,
  });
  if (!monthListing.success || !Array.isArray(monthListing.files)) {
    return {
      ok: false,
      rootFolderId,
      chicagoDate,
      monthFolderName,
      monthFolderId: monthFolder.id,
      dayFolderName,
      createdMonth,
      error: `Failed to list SBI month folder ${monthFolder.id}: ${monthListing.error || "unknown error"}`,
    };
  }

  let dayFolder = monthListing.files.find(
    (f) => f.id && String(f.name || "").trim() === dayFolderName && (!f.mimeType || f.mimeType === DRIVE_FOLDER_MIME),
  );
  let createdDay = false;
  if (!dayFolder?.id) {
    if (!params.createIfMissing) {
      return {
        ok: false,
        rootFolderId,
        chicagoDate,
        monthFolderName,
        monthFolderId: monthFolder.id,
        dayFolderName,
        createdMonth,
        error: `Day folder ${dayFolderName} not found under month folder ${monthFolder.id}`,
      };
    }
    const created = await createFolder({ name: dayFolderName, parentFolderId: monthFolder.id! });
    dayFolder = { id: created.id, name: dayFolderName, mimeType: DRIVE_FOLDER_MIME };
    createdDay = true;
  }

  return {
    ok: true,
    rootFolderId,
    chicagoDate,
    monthFolderName,
    monthFolderId: monthFolder.id!,
    dayFolderName,
    dayFolderId: dayFolder.id!,
    createdMonth,
    createdDay,
  };
}

/**
 * Runtime-only prompt addendum for scheduled SBI jobs (never mutates stored
 * prompt text or its SHA-256 schedule binding).
 */
export function buildScopedStorefrontPromptContext(resolved: StorefrontDayFolderResolution): string {
  const lines = [
    "",
    "---",
    "SCOPED GOOGLE DRIVE CONTEXT (pre-resolved for this run — zero unscoped Drive calls allowed):",
    `- Storefront Build Insights root folderId: ${resolved.rootFolderId}`,
  ];
  if (resolved.ok && resolved.monthFolderId && resolved.dayFolderId) {
    lines.push(`- Current month folder (${resolved.monthFolderName}) folderId: ${resolved.monthFolderId}`);
    lines.push(`- Today's day folder (${resolved.dayFolderName}) folderId: ${resolved.dayFolderId}`);
    lines.push(
      `- MANDATORY: Pass explicit folderId on EVERY google_drive list, search, or upload call (use folderId "${resolved.dayFolderId}" for today's files, "${resolved.monthFolderId}" for prior days this month, or "${resolved.rootFolderId}" for the SBI root). NEVER call google_drive list or search without an explicit folderId or projectId.`,
    );
  } else {
    lines.push(
      `- Day-folder pre-resolution note: ${resolved.error || "unavailable"} — resolve ${resolved.chicagoDate} by calling google_drive list with explicit folderId "${resolved.rootFolderId}" first, then list the matching YYYY-MM child folderId. NEVER call google_drive list or search without an explicit folderId or projectId.`,
    );
  }
  return lines.join("\n");
}

/**
 * Extract explicit authorized Drive folder IDs referenced in an objective or prompt
 * so orchestrated steps always receive concrete folderId values for scoped Drive calls.
 */
export function extractExplicitDriveFolderIds(text: string): string[] {
  const found = new Set<string>();
  const source = String(text || "");

  const patterns = [
    /drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]{15,120})/gi,
    /(?:folderId|folder_id|folder\s+ID|root(?:\s+folder)?(?:\s+ID)?)\s*[:= ]\s*["'`]?([A-Za-z0-9_-]{15,120})["'`]?/gi,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) {
      if (DRIVE_ID_RE.test(m[1])) found.add(m[1]);
    }
  }

  if (/storefront\s+build\s+insights/i.test(source)) found.add(STOREFRONT_BUILD_INSIGHTS_ROOT_ID);
  if (/daily\s+ai\s+insights/i.test(source)) found.add(DAILY_AI_INSIGHTS_ROOT_ID);
  if (/no\s+hype\s+website/i.test(source)) found.add(NO_HYPE_WEBSITE_ROOT_ID);

  return [...found];
}

export function buildOrchestratorScopedDriveGuidance(params: {
  objective: string;
  stepDescription: string;
  toolChain?: string[];
  projectId?: number | null;
}): string {
  const combined = `${params.objective}\n${params.stepDescription}`;
  const explicitIds = extractExplicitDriveFolderIds(combined);
  const touchesDrive =
    explicitIds.length > 0 ||
    (params.toolChain || []).includes("google_drive") ||
    /\b(?:google[ _]drive|drive\s+(?:folder|search|list|file)|storefront\s+build\s+insights|daily\s+ai\s+insights)\b/i.test(combined);
  if (!touchesDrive) return "";

  const lines = [
    "SCOPED DRIVE ACCESS RULE (MANDATORY):",
    "- Every google_drive list or search call MUST include an explicit folderId or projectId. Unscoped Drive searches are blocked when a tenant has >256 Drive roots.",
  ];
  if (explicitIds.length > 0) {
    lines.push(`- Explicit Drive folderId(s) available for this plan: ${explicitIds.join(", ")}.`);
  }
  if (typeof params.projectId === "number" && params.projectId > 0) {
    lines.push(`- Bound projectId available for this plan: ${params.projectId}.`);
  }
  lines.push("- To navigate nested date folders (e.g., YYYY-MM / YYYY-MM-DD), list children of the explicit root folderId first, then list children of the returned subfolder ID. Never issue an unscoped search.");
  return `\n${lines.join("\n")}\n`;
}
