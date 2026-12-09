import type { Express, Request, RequestHandler, Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { LegionRecoveryRefused, type RecoveryRequest } from "../legion/recovery";

type Auth = {
  authMiddleware: RequestHandler;
  requirePlatformAdmin(req: Request, res: Response): boolean;
};
interface Control {
  inspect(): Promise<unknown>;
  execute(request: RecoveryRequest): Promise<unknown>;
}
const bodySchema = z.object({
  expectedSnapshot: z.string().regex(/^[a-f0-9]{64}$/),
  confirmedPreviousServerStopped: z.literal(true),
  confirmedLenovoStopped: z.literal(true),
}).strict();

export function registerLegionRecoveryRoutes(app: Express, auth: Auth, control: Control) {
  const owner: RequestHandler = (req, res, next) => {
    if (!auth.requirePlatformAdmin(req, res)) return;
    if ((req as any).apiKeyId != null || /^Bearer\s+vc_/i.test(req.header("authorization") ?? ""))
      return void res.status(403).json({ error: "Interactive owner session required" });
    next();
  };
  const limiter = rateLimit({ windowMs: 60_000, max: 6, standardHeaders: true, legacyHeaders: false });
  app.get("/api/admin/local-maintenance/recovery", auth.authMiddleware, owner, limiter, async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try { res.json(await control.inspect()); }
    catch (error) {
      res.status(error instanceof LegionRecoveryRefused ? 409 : 503).json({
        error: error instanceof LegionRecoveryRefused ? error.message : "Recovery inspection unavailable",
      });
    }
  });
  app.post("/api/admin/local-maintenance/recovery", auth.authMiddleware, owner, limiter, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = bodySchema.safeParse(req.body);
    if (!body.success) return void res.status(400).json({ error: "Inspect first and confirm both shutdown checks" });
    try { res.json(await control.execute(body.data)); }
    catch (error) {
      res.status(error instanceof LegionRecoveryRefused ? 409 : 503).json({
        error: error instanceof LegionRecoveryRefused ? error.message :
          "Recovery outcome unconfirmed. Read current state and last recovery receipt before another action.",
      });
    }
  });
}
