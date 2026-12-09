import type { Express, Request, Response } from "express";
import { z } from "zod";
import { repository, type Repository } from "../playbooks/store";
import { parseAction, applyAction, view, bookFor, expected } from "../playbooks/actions";
import { PlaybookError, uid, now, owner, verifiedRun } from "../playbooks/core";
import { makeBundle, verifyBundle } from "../playbooks/exports";
import { startPlaybookWorker } from "../playbooks/worker";
import { copyExportToDrive } from "../playbooks/delivery";

type Helpers = {
  authMiddleware: any; getTenantFromRequest(req: Request): number | null;
  isAdminRequest(req: Request): boolean; ADMIN_TENANT_ID: number;
};
export function registerPlaybookRoutes(app: Express, h: Helpers,
  deps: { repo?: Repository; startWorker?: () => void } = {}) {
  const repo = deps.repo ?? repository;
  const authorize = (req: Request, res: Response) => {
    const tenant = h.getTenantFromRequest(req);
    if (tenant !== h.ADMIN_TENANT_ID || tenant !== 1 || !h.isAdminRequest(req)) {
      res.status(403).json({ error: "Platform owner access required" }); return null;
    }
    owner(tenant); return tenant;
  };
  const fail = (res: Response, error: unknown) => {
    if (error instanceof z.ZodError) res.status(400).json({ error: "Invalid playbook data",
      issues: error.issues.map(i => `${i.path.join(".")}: ${i.message}`).slice(0, 10) });
    else res.status(error instanceof PlaybookError ? error.status : 503)
      .json({ error: error instanceof PlaybookError ? error.message : "Playbook storage/operation unavailable. No success was certified." });
  };
  const recent: number[] = [];
  app.get("/api/admin/playbooks", h.authMiddleware, async (req, res) => {
    const tenant = authorize(req, res); if (tenant === null) return;
    res.setHeader("Cache-Control", "no-store");
    try { res.json(await repo.update(tenant, s => view(s))); } catch (e) { fail(res, e); }
  });
  app.post("/api/admin/playbooks/action", h.authMiddleware, async (req, res) => {
    const tenant = authorize(req, res); if (tenant === null) return;
    res.setHeader("Cache-Control", "no-store");
    try {
      while (recent.length && recent[0] < Date.now() - 600000) recent.shift();
      if (recent.length >= 60) throw new PlaybookError("Too many edits or launches. Wait before retrying.", 429);
      recent.push(Date.now());
      const a = parseAction(req.body);
      if (Buffer.byteLength(JSON.stringify(req.body)) > 196608) throw new PlaybookError("Import/request too large", 413);
      if (a.action === "export") {
        const snapshot = await repo.update(tenant, state => {
          const b = bookFor(state, a.bookId); expected(b, a, true);
          if (verifiedRun(b)?.id !== a.data.runId || verifiedRun(b)?.identity !== a.data.identity)
            throw new PlaybookError("Approve the exact current tested revision/suite.");
          return b;
        });
        const bundle = makeBundle(snapshot, String(a.data.runId));
        const id = uid();
        await repo.update(tenant, state => {
          const b = bookFor(state, a.bookId); expected(b, a, true);
          if (verifiedRun(b)?.identity !== bundle.manifest.identity || b.exports.length >= 25)
            throw new PlaybookError("Export is stale or the retained export limit was reached");
          b.exports.push({ id, identity: bundle.manifest.identity, runId: String(a.data.runId),
            sha256: bundle.sha256, bytes: bundle.bytes.length, createdAt: now() });
        }, { id, bookId: snapshot.id, sha256: bundle.sha256, data: bundle.bytes });
      } else if (a.action === "drive") {
        await copyExportToDrive(tenant, z.string().uuid().parse(a.bookId), z.string().uuid().parse(a.data.exportId), repo);
      } else await repo.update(tenant, state => applyAction(tenant, state, a));
      res.json(await repo.update(tenant, s => view(s)));
    } catch (e) { fail(res, e); }
  });
  app.get("/api/admin/playbooks/:bookId/exports/:exportId", h.authMiddleware, async (req, res) => {
    const tenant = authorize(req, res); if (tenant === null) return;
    try {
      const bookId = z.string().uuid().parse(req.params.bookId), id = z.string().uuid().parse(req.params.exportId);
      const record = await repo.update(tenant, s => bookFor(s, bookId).exports.find(e => e.id === id));
      if (!record) throw new PlaybookError("Export not found", 404);
      const artifact = await repo.artifact(tenant, bookId, id);
      const manifest = verifyBundle(artifact.data);
      if (artifact.sha256 !== record.sha256 || manifest.identity !== record.identity)
        throw new PlaybookError("Download identity mismatch", 500);
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Disposition", `attachment; filename="playbook-${id}.zip"`);
      res.setHeader("X-Content-SHA256", record.sha256);
      res.send(artifact.data);
    } catch (e) { fail(res, e); }
  });
  (deps.startWorker ?? startPlaybookWorker)();
}
