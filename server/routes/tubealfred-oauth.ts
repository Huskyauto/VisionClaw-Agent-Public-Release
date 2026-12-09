import type { Express, Request, Response } from "express";
import { randomBytes, createHash } from "node:crypto";
import rateLimit from "express-rate-limit";
import { TubeAlfredOAuth, tubeCallbackUrl } from "../lib/tubealfred-oauth";
import { tubeRequest } from "../lib/tubealfred-http";
import { saveTubeGrant, beginTubeFlow, tubeStatus, disconnectTubeAlfred, revokeTubeGrant } from "../tubealfred-connection";
import { clearMcpTools, discoverMcpTools, ensureMcpTables } from "../mcp-client";

const oauth = new TubeAlfredOAuth(tubeRequest);
const COOKIE = "__Secure-vc_tubealfred_flow";
const COOKIE_PATH = "/api/mcp/tubealfred/oauth";

function browserBinding(req: Request): string {
  const values = String(req.headers.cookie || "").split(";").map(v => v.trim())
    .filter(v => v.startsWith(`${COOKIE}=`)).map(v => v.slice(COOKIE.length + 1));
  return values.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(values[0]) ? values[0] : "";
}

function principalBinding(req: Request): string {
  const identity = req.headers.authorization || (req as Request & { sessionID?: string }).sessionID;
  if (!identity) throw new Error("Sign in to VisionClaw before connecting TubeAlfred");
  return createHash("sha256").update(identity).digest("hex");
}

function callback(req: Request): string {
  // Never accept an arbitrary Host or forwarded header as a redirect target.
  const origins = [
    process.env.OAUTH_PUBLIC_BASE_URL,
    ...(process.env.REPLIT_DOMAINS || "").split(",").filter(Boolean).map(host => `https://${host.trim()}`),
    process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : undefined,
  ].filter((v): v is string => !!v).map(value => new URL(value).origin);
  const origin = req.headers.origin || `https://${req.headers.host}`;
  if (!origins.includes(origin)) throw new Error("Application OAuth origin is not configured");
  return tubeCallbackUrl(origin);
}

export function registerTubeAlfredOAuthRoutes(app: Express, requireAdmin: (req: Request, res: Response) => boolean) {
  const limit = rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: true, legacyHeaders: false });
  const admin = (req: Request, res: Response, next: () => void) => {
    res.setHeader("Cache-Control", "no-store");
    if (requireAdmin(req, res)) next();
  };

  app.get(`${COOKIE_PATH}/status`, admin, async (_req, res) => {
    try {
      await ensureMcpTables();
      res.json(await tubeStatus());
    } catch {
      res.status(503).json({ error: "TubeAlfred connection status is unavailable" });
    }
  });

  app.post(`${COOKIE_PATH}/start`, admin, limit, async (req, res) => {
    try {
      const principal = principalBinding(req);
      const redirectUri = callback(req);
      const browser = browserBinding(req) || randomBytes(32).toString("base64url");
      await ensureMcpTables();
      const fence = await beginTubeFlow();
      const result = await oauth.start(principal, browser, redirectUri, fence);
      res.cookie(COOKIE, browser, {
        httpOnly: true, secure: true, sameSite: "lax", path: COOKIE_PATH, maxAge: 10 * 60_000,
      });
      res.json(result);
    } catch {
      res.status(400).json({ error: "Could not start TubeAlfred sign-in. Check your VisionClaw session and configured HTTPS origin, then retry." });
    }
  });

  app.post(`${COOKIE_PATH}/complete`, admin, limit, async (req, res) => {
    const { code, state, error } = req.body || {};
    if (typeof state !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(state)
        || (code !== undefined && (typeof code !== "string" || !code || code.length > 8192))
        || (error !== undefined && typeof error !== "string")
        || (!!code === (error !== undefined))) {
      res.status(400).json({ error: "Invalid TubeAlfred sign-in response" });
      return;
    }
    try {
      const principal = principalBinding(req);
      const browser = browserBinding(req);
      if (!browser) throw new Error("Missing browser binding");
      if (error !== undefined) {
        oauth.deny(state, principal, browser);
        res.status(400).json({ error: "TubeAlfred sign-in was declined. You can try again." });
        return;
      }
      const grant = await oauth.complete(state, code, principal, browser);
      await ensureMcpTables();
      const previous = await tubeStatus();
      let serverId: number;
      try { serverId = await saveTubeGrant(grant); } catch {
        try { await revokeTubeGrant(grant); } catch {
          console.warn("[tubealfred] Unstored OAuth grant revocation could not be confirmed");
        }
        throw new Error("TubeAlfred grant could not be activated");
      }
      if (previous.serverId) clearMcpTools(previous.serverId);
      // Non-billable discovery failure must not undo a successfully stored grant.
      // The UI reports this explicitly and later transcript retrieval can proceed.
      let discoveryPending = false;
      try { await discoverMcpTools(serverId); } catch {
        discoveryPending = true;
        console.warn("[tubealfred] OAuth stored; tool discovery needs retry");
      }
      res.json({ success: true, serverId, discoveryPending });
    } catch {
      res.status(400).json({ error: "TubeAlfred sign-in could not be completed. The request may have expired or the connection failed. Start sign-in again." });
    } finally {
      res.clearCookie(COOKIE, { httpOnly: true, secure: true, sameSite: "lax", path: COOKIE_PATH });
    }
  });

  app.delete(`${COOKIE_PATH}/connection`, admin, limit, async (_req, res) => {
    try {
      await ensureMcpTables();
      const previous = await tubeStatus();
      if (previous.serverId) clearMcpTools(previous.serverId);
      const result = await disconnectTubeAlfred();
      if (previous.serverId) clearMcpTools(previous.serverId);
      res.json(result);
    } catch {
      res.status(503).json({ error: "TubeAlfred disconnect could not be confirmed; retry" });
    }
  });
}
