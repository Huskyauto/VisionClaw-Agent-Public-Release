import type { Express } from "express";
import { db } from "../db";
import { sql } from "drizzle-orm";
import { paidRequestsPaused, setPaidRequestsPaused, projectApprovalSnapshot, renewProjectApproval } from "../lib/project-recovery-control";
import { PROTECTED_ATTEMPT_PATTERN, PROTECTED_LEDGER_PATTERN, PROTECTED_WORKFLOWS } from "../lib/protected-workflow-quota";

interface Deps {
  authMiddleware: any;
  requirePlatformAdmin: (req: any, res: any) => boolean;
}

const COST_PER_MIN_USD: Record<string, number> = {
  powerful: 0.030,
  balanced: 0.010,
  fast: 0.005,
};

export function registerPersonaCostRoutes(app: Express, deps: Deps) {
  app.get("/api/admin/project-recovery", deps.authMiddleware, async (req: any, res) => {
    if (!deps.requirePlatformAdmin(req, res)) return;
    if ((req.tenantId ?? req.user?.tenantId) !== 1) return res.status(403).json({ error: "Owner access required" });
    try {
      const day = new Date().toISOString().slice(0, 10);
      const paused = await paidRequestsPaused(db);
      const totals: any = await db.execute(sql`SELECT
        CASE WHEN tenant_id=1 AND attempt_key ~ ${PROTECTED_ATTEMPT_PATTERN}
          THEN split_part(attempt_key, ':', 2) ELSE 'ordinary' END AS bucket,
        COALESCE(SUM(CASE WHEN state='reserved' THEN reserved_cents ELSE 0 END),0)::int AS held,
        COALESCE(SUM(CASE WHEN state='settled' THEN actual_cents ELSE 0 END),0)::int AS settled
        FROM aggregate_ai_spend_reservations WHERE utc_day=${day}::date GROUP BY 1`);
      const jobs: any = await db.execute(sql`SELECT id,kind,status,next_run_at AS "nextRunAt",
        payload, payload->'projectRecovery' AS recovery FROM agent_jobs
         WHERE tenant_id=1 AND (payload ? 'projectRecovery' OR
           (kind IN ('company_report_package','business_report_review') AND status IN ('failed','failed_terminal')))
         ORDER BY CASE WHEN status IN ('failed','failed_terminal') OR payload->'projectRecovery'->>'attentionRequired'='true'
           THEN 0 WHEN status='pending' THEN 1 ELSE 2 END, id DESC LIMIT 20`);
      const buckets: any[] = totals.rows ?? totals;
      const { held, settled } = buckets.find(row => !row.bucket || row.bucket === "ordinary") ?? { held: 0, settled: 0 };
      // Optional route telemetry must not make the stop control unavailable.
      // The late query is read-only, tenant-scoped and its rejection is consumed.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const unavailable = { recentRoutes: [] as any[], routeStatus: "unavailable",
        protectedCosts: [] as any[], protectedCostStatus: "unavailable" };
      let routes = unavailable;
      try {
        routes = await Promise.race([
          Promise.all([db.execute(sql`SELECT id,LEFT(tool_name,100) AS provider,LEFT(model,100) AS model,
            created_at AS "recordedAt" FROM agent_cost_ledger WHERE tenant_id=1
            AND model IS NOT NULL AND created_at>NOW()-INTERVAL '7 days'
            AND (tool_name LIKE 'llm.%' OR tool_name='replit-openai')
            ORDER BY id DESC LIMIT 8`).then((value: any) =>
              ({ recentRoutes: value.rows ?? value, routeStatus: "recorded" }))
              .catch(() => ({ recentRoutes: [], routeStatus: "unavailable" })),
            db.execute(sql`SELECT split_part(split_part(operation,'|',1),'/',2) AS workflow,
              COALESCE(SUM(cost_usd::numeric),0)::float AS "recordedUsd"
              FROM agent_cost_ledger WHERE tenant_id=1 AND operation ~ ${PROTECTED_LEDGER_PATTERN}
              AND created_at >= (${day}::date::timestamp AT TIME ZONE 'UTC')
              AND created_at < ((${day}::date + 1)::timestamp AT TIME ZONE 'UTC')
              GROUP BY 1`).then((value: any) => ({ protectedCosts: value.rows ?? value, protectedCostStatus: "recorded" }))
              .catch(() => ({ protectedCosts: [], protectedCostStatus: "unavailable" })),
          ]).then(([routeData, costData]) => ({ ...routeData, ...costData })),
          new Promise<typeof unavailable>(resolve => { timer = setTimeout(() => resolve(unavailable), 400); }),
        ]);
      } finally { clearTimeout(timer); }
      return res.json({
        day, resetTimezone: "UTC", capCents: 3000, heldCents: held, settledCents: settled,
        remainingCents: Math.max(0, 3000 - held - settled), paused,
        ...routes,
        protectedWorkflows: PROTECTED_WORKFLOWS.map(workflow => {
          const row = buckets.find(item => item.bucket === workflow);
          const cost = routes.protectedCosts.find(item => item.workflow === workflow);
          return { workflow, heldCents: row?.held ?? 0, settledCents: row?.settled ?? 0,
            recordedUsd: routes.protectedCostStatus === "recorded" ? cost?.recordedUsd ?? 0 : null };
        }),
         jobsLimit: 20,
        jobs: (jobs.rows ?? jobs).map(({ payload, ...job }: any) => ({ ...job,
          recovery: ["failed", "failed_terminal"].includes(job.status)
            ? { reason: "reconciliation_required", attentionRequired: true }
            : job.recovery ?? { reason: "reconciliation_required", attentionRequired: true },
          renewSnapshot: job.status === "pending" && job.recovery?.reason === "approval_expired" ? projectApprovalSnapshot(payload) : null })),
         scope: `The $30 allowance covers ordinary work. Authenticated owner-directed work is ${(process.env.OWNER_DIRECTED_BUDGET_MODE ?? "separate") === "separate" ? "outside that daily cap" : "currently capped by operator policy"}; its recorded bucket is shown separately. The owner's weekly Built With Bob recap, daily Storefront Build Insights contributions and reviews, and Daily AI Insights retain their separate exclusions. Provider permissions, request/project limits and paid-request pause still apply. Covered text-model and dedicated aggregate-budget requests only. Native speech, Fish/ElevenLabs, generic images and Perplexity are not capped or stopped here. Fixed subscriptions/platform bills are excluded.`,
      });
    } catch { return res.status(503).json({ error: "Recovery status unavailable; no budget bypass permitted" }); }
  });
  app.post("/api/admin/project-recovery/:id/renew", deps.authMiddleware, async (req: any, res) => {
    if (!deps.requirePlatformAdmin(req, res)) return;
    if ((req.tenantId ?? req.user?.tenantId) !== 1) return res.status(403).json({ error: "Owner access required" });
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0 || typeof req.body?.snapshot !== "string" ||
        !/^[a-f0-9]{64}$/.test(req.body.snapshot)) return res.status(400).json({ error: "Refresh and select the retained project" });
    try {
      await renewProjectApproval(id, req.body.snapshot);
      return res.json({ renewed: true, id });
    } catch { return res.status(409).json({ error: "Renewal not confirmed; refresh the project before trying again" }); }
  });
  app.post("/api/admin/project-recovery/pause", deps.authMiddleware, async (req: any, res) => {
    if (!deps.requirePlatformAdmin(req, res)) return;
    if ((req.tenantId ?? req.user?.tenantId) !== 1) return res.status(403).json({ error: "Owner access required" });
    if (typeof req.body?.paused !== "boolean") return res.status(400).json({ error: "Choose pause or resume" });
    try {
      await setPaidRequestsPaused(req.body.paused);
      return res.json({ paused: req.body.paused, inFlight: "Already dispatched requests are not cancelled" });
    } catch { return res.status(503).json({ error: "Pause change was not confirmed" }); }
  });
  app.get("/api/admin/persona-cost", deps.authMiddleware, async (req: any, res) => {
    if (!deps.requirePlatformAdmin(req, res)) return;
    const tenantId = req.tenantId || req.user?.tenantId;
    const windowDays = Math.max(1, Math.min(90, Number(req.query.windowDays) || 30));
    try {
      const personasResult: any = await db.execute(sql`
        SELECT id, name, role, emoji, cost_tier, is_active
        FROM personas
        ORDER BY id ASC
      `);
      const personas: any[] = (personasResult as any).rows || personasResult;

      const activityResult: any = await db.execute(sql`
        SELECT
          persona_id,
          persona_name,
          COUNT(*)::int AS activity_count,
          COUNT(DISTINCT conversation_id)::int AS conversation_count,
          COUNT(*) FILTER (WHERE status IN ('completed','done','idle'))::int AS completed_count,
          COUNT(*) FILTER (WHERE status IN ('failed','error'))::int AS failed_count,
          COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(completed_at, NOW()) - started_at))), 0)::float AS total_duration_seconds,
          MAX(started_at) AS last_active_at
        FROM agent_activity
        WHERE tenant_id = ${tenantId}
          AND started_at > NOW() - (${windowDays} || ' days')::interval
        GROUP BY persona_id, persona_name
      `);
      const activities: any[] = (activityResult as any).rows || activityResult;
      const byPersonaId = new Map<number, any>();
      for (const a of activities) {
        if (a.persona_id != null) byPersonaId.set(Number(a.persona_id), a);
      }

      const perPersona = personas.map((p: any) => {
        const a = byPersonaId.get(p.id) || {};
        const minutes = Number(a.total_duration_seconds || 0) / 60;
        const ratePerMin = COST_PER_MIN_USD[p.cost_tier as string] ?? COST_PER_MIN_USD.balanced;
        const estCostUsd = +(minutes * ratePerMin).toFixed(4);
        const total = Number(a.activity_count || 0);
        const completed = Number(a.completed_count || 0);
        const failed = Number(a.failed_count || 0);
        const successRate = total > 0 ? +((completed / total) * 100).toFixed(1) : null;
        return {
          id: p.id,
          name: p.name,
          role: p.role,
          emoji: p.emoji || '🤖',
          costTier: p.cost_tier,
          isActive: p.is_active,
          activityCount: total,
          conversationCount: Number(a.conversation_count || 0),
          completedCount: completed,
          failedCount: failed,
          successRate,
          totalMinutes: +minutes.toFixed(2),
          estCostUsd,
          ratePerMinUsd: ratePerMin,
          lastActiveAt: a.last_active_at || null,
        };
      });

      const totals = perPersona.reduce((acc, p) => {
        acc.activities += p.activityCount;
        acc.conversations += p.conversationCount;
        acc.minutes += p.totalMinutes;
        acc.estCostUsd += p.estCostUsd;
        return acc;
      }, { activities: 0, conversations: 0, minutes: 0, estCostUsd: 0 });
      totals.minutes = +totals.minutes.toFixed(2);
      totals.estCostUsd = +totals.estCostUsd.toFixed(4);

      res.json({
        tenantId,
        windowDays,
        computedAt: new Date().toISOString(),
        rateCard: COST_PER_MIN_USD,
        totals,
        personas: perPersona,
      });
    } catch (e: any) {
      console.error('[persona-cost] error', e);
      res.status(500).json({ error: e.message });
    }
  });
}
