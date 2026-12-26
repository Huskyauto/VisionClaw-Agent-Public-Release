// Owner-only spend and shell approval requests. A decision is a human act. It is
// accepted from the owner's signed-in session (the in-app screen) or, under
// /api/v1, from the dedicated OWNER_APPROVAL_KEY. Ordinary vc_ API keys are held by
// agents, so none of them can list or decide, whatever their scopes.
import { createHash, timingSafeEqual } from "node:crypto";
import type { Express, Request, RequestHandler, Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { allowanceState } from "../safety/spend-allowance";
import { needsHumanDecision } from "../safety/spend-tools";
import { decideApproval, getApproval, listToolApprovals, TOOL_GATE_REQUESTER } from "../agentic/approvals";

type Auth = {
  authMiddleware: RequestHandler;
  requirePlatformAdmin(req: Request, res: Response): boolean;
};
const decisionSchema = z.object({ approved: z.boolean() }).strict();

function view(row: Awaited<ReturnType<typeof listToolApprovals>>[number]) {
  const context = (row.context ?? {}) as Record<string, any>;
  const expired = row.status === "pending" && !!row.expiresAt && row.expiresAt.getTime() <= Date.now();
  return {
    id: row.id,
    tenantId: row.tenantId,
    toolName: String(context.toolName ?? ""),
    conversationId: context.conversationId ?? null,
    runId: row.runId,
    args: context.args ?? {},
    status: expired ? "expired" : row.status,
    requestedAt: row.requestedAt,
    expiresAt: row.expiresAt,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt,
    usedAt: context.consumedAt ?? null,
  };
}

const adminTenant = () => Number(process.env.ADMIN_TENANT_ID) || 1;

async function visibleRequests() {
  // Requests for calls that no longer need approval are moot.
  return (await listToolApprovals(adminTenant())).map(view)
    .filter(r => r.status !== "pending" || needsHumanDecision(r.toolName, r.args));
}

/** The one place a request is decided, whichever way the owner signed in. */
async function decide(req: Request, res: Response, decidedBy: string) {
  const body = decisionSchema.safeParse(req.body);
  const id = Number(req.params.id);
  if (!body.success || !Number.isSafeInteger(id) || id <= 0)
    return void res.status(400).json({ error: "Choose approve or reject" });
  try {
    const existing = await getApproval(id, adminTenant());
    if (!existing || existing.requestedBy !== TOOL_GATE_REQUESTER)
      return void res.status(404).json({ error: "Request not found" });
    if (existing.status !== "pending" || !existing.expiresAt || existing.expiresAt.getTime() <= Date.now())
      return void res.status(409).json({ error: "This request is already decided or expired" });
    const row = await decideApproval({
      approvalId: id, tenantId: adminTenant(), approved: body.data.approved, decidedBy,
    });
    if (!row) return void res.status(409).json({ error: "This request is already decided" });
    res.json({ request: view(row) });
  } catch {
    res.status(503).json({ error: "Decision not confirmed. Reload before trying again." });
  }
}

const digest = (value: string) => createHash("sha256").update(value).digest();
const MIN_OWNER_KEY_LENGTH = 32;

const ownerKey: RequestHandler = (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  const secret = (process.env.OWNER_APPROVAL_KEY ?? "").trim();
  if (secret.length < MIN_OWNER_KEY_LENGTH || secret.startsWith("vc_"))
    return void res.status(503).json({ error: "Owner approval key is not configured" });
  const given = /^Bearer\s+(\S+)$/.exec(req.header("authorization") ?? "")?.[1] ?? "";
  if (!timingSafeEqual(digest(given), digest(secret)))
    return void res.status(401).json({ error: "Owner approval key required" });
  next();
};

/** Must be registered ahead of the /api sign-in gate: it authenticates itself. */
export function registerOwnerKeyApprovalRoutes(app: Express) {
  // Counted before the key check, so wrong guesses are throttled too.
  const limiter = rateLimit({ windowMs: 60_000, max: 30, standardHeaders: true, legacyHeaders: false });

  app.get("/api/v1/admin/approvals", limiter, ownerKey, async (_req, res) => {
    try {
      res.json({
        requests: (await visibleRequests()).filter(r => r.status === "pending"),
        standingAllowance: await allowanceState(adminTenant()),
      });
    } catch { res.status(503).json({ error: "Approvals could not be read" }); }
  });

  app.post("/api/v1/admin/approvals/:id/decision", limiter, ownerKey,
    (req, res) => decide(req, res, "owner-approval-key:api-v1"));
}

export function registerToolApprovalRoutes(app: Express, auth: Auth) {
  const owner: RequestHandler = (req, res, next) => {
    if ((req as any).apiKeyId != null || /^Bearer\s+vc_/i.test(req.header("authorization") ?? ""))
      return void res.status(403).json({ error: "Interactive owner session required" });
    if (!auth.requirePlatformAdmin(req, res)) return;
    res.setHeader("Cache-Control", "no-store");
    next();
  };
  const limiter = rateLimit({ windowMs: 60_000, max: 60, standardHeaders: true, legacyHeaders: false });

  app.get("/api/admin/tool-approvals", auth.authMiddleware, owner, limiter, async (_req, res) => {
    try { res.json({ requests: await visibleRequests() }); }
    catch { res.status(503).json({ error: "Approvals could not be read" }); }
  });

  app.post("/api/admin/tool-approvals/:id/decision", auth.authMiddleware, owner, limiter, (req, res) => {
    const user = (req as any).user?.claims;
    return decide(req, res, `owner-session${user?.sub ? `:${user.sub}` : ""}`);
  });
}
