import type { Express, Request, RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import { inspectPackage } from "../playbooks/inspection";
import { PlaybookError } from "../playbooks/core";
import type { Repository } from "../playbooks/store";

/** Reuses normal live/revocable vc_* authentication; never accepts a session,
 * MCP master key, caller-selected tenant, channel or recipient identity. */
export function registerPlaybookInspectionApi(app: Express, auth: RequestHandler, apiOnly: RequestHandler,
  tenantFor: (req: Request) => number | null, repo?: Repository) {
  const limiter = rateLimit({ windowMs: 60_000, max: 30, standardHeaders: true, legacyHeaders: false });
  app.get("/api/v1/playbooks/:bookId/exports/:exportId/inspection", auth, apiOnly, limiter, async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const key = (req as any).apiKeyId, scopes = (req as any).apiKeyScopes;
    if (tenantFor(req) !== 1 || !Number.isSafeInteger(key) || key < 1 ||
      !Array.isArray(scopes) || !scopes.some(s => ["read", "chat", "admin"].includes(s)))
      return res.status(403).json({ error: "Authorized owner API credential required" });
    try {
      const result = await inspectPackage(1, { channel: "api_key", apiKeyId: key },
        { bookId: req.params.bookId, exportId: req.params.exportId,
          sha256: req.query.sha256, grantId: req.query.grantId }, repo);
      return res.json(result);
    } catch (error) {
      return res.status(error instanceof PlaybookError ? error.status : 503)
        .json({ error: error instanceof PlaybookError ? error.message : "Inspection unavailable; no package was certified" });
    }
  });
}
