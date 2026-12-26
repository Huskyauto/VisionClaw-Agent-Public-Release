/**
 * Public API v1 — the external-developer surface for VisionClaw.
 *
 * Designed for AI coding agents (Claude Code, Cursor, Gemini CLI, Codex)
 * to delegate work to the hosted 16-agent corporation via a stable contract.
 *
 * Auth: Bearer `vc_*` API key issued at /settings/api-keys (admin-only issuance).
 * Scopes: `chat` for dispatch, `read` for listing/polling. `chat` keys may also
 * read their own conversations (so a chat-only key can poll its own dispatches).
 *
 * Discovery (`GET /api/v1`) is intentionally public — agents need to crawl the
 * contract before they have a key (same model as Stripe/OpenAI public docs).
 *
 * Contract documented in `claude-skill/visionclaw/SKILL.md` — keep them in sync.
 *
 * R63.4 (Apr 21, 2026) — Hyperframes Nugget 1 ship: distribution surface
 * for the Claude Code skill ecosystem.
 * R63.4.1 — hardening pass: vc_-only enforcement, zod validation, sanitized
 * errors, clean timer cleanup. (Per architect review.)
 */
import type { Express, Request, Response, NextFunction } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { z } from "zod";
import crypto from "node:crypto";
import { db } from "../db";
import { sql } from "drizzle-orm";
import { storage } from "../storage";
import { DEFAULT_CHAT_MODEL_ID } from "../chat-model-default";
import { processMessage } from "../chat-engine";
import { dispatchApiV1Task } from "../api-v1-dispatch";
import { getFelixExpertFailureReason } from "../felix-expert-route";
import { formatSparkLinePollOutcome } from "../spark-line-poll";
import {
  assertMuseDryRunExecution,
  buildMuseDryRunPrompt,
  computeMuseSubmissionIdentity,
  museAuthoritativeStatusCode,
  normalizeMuseMissionPayload,
} from "../lib/muse-revenue-orchestrator";
import wellnessTemplates from "../templates/wellness-video-templates.json";
import { registerBusinessReportConnector } from "./business-report-connector";
import { registerSparkRelayApi } from "./spark-legion-relay";
import { registerPlaybookInspectionApi } from "./playbook-inspection";

const apiV1ConversationRuns = () => import("../spark-line");
const apiV1GrokLine = () => import("../grok-line");
const apiV1InstinctLine = () => import("../instinct-line");

// Rate limiter for the public Agent Card discovery endpoint. The route
// is unauthenticated and hits the DB (active personas SELECT), so we cap
// at 60/min/IP to prevent unauth DB hammering. Architect-recommended
// hardening (R78). Aligned with the public-chat config-fetch limiter.
const agentCardLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  keyGenerator: (req) => ipKeyGenerator(req.ip || "unknown"),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Rate limit exceeded for /.well-known/agent.json — try again in a minute." },
});

// RFC 9116 security.txt limiter — same posture as the agent card (public,
// metadata-only, cheap to crawl). Keeps the disclosure surface bounded.
const securityTxtLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  keyGenerator: (req) => ipKeyGenerator(req.ip || "unknown"),
  standardHeaders: true,
  legacyHeaders: false,
  message: "Rate limit exceeded for /.well-known/security.txt — try again in a minute.",
});

// Trusted-host allowlist for baseUrl construction in the Agent Card.
// X-Forwarded-Host is honored only if it matches one of these. Defense
// against cache-poisoning the Agent Card with attacker-controlled URLs.
function isAllowedHost(host: string): boolean {
  if (!host) return false;
  const h = host.toLowerCase().trim();
  // Always allow localhost for dev.
  if (h === "localhost:5000" || h === "localhost" || h.startsWith("127.0.0.1") || h.startsWith("0.0.0.0")) return true;
  const envDomains = (process.env.REPLIT_DOMAINS || process.env.REPLIT_DEV_DOMAIN || "")
    .split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  if (envDomains.includes(h)) return true;
  // Replit hosts: strict single-label subdomain of the Replit zones.
  // Tightened (post code-review): the prior `/\.(replit\.app|...)$/` form
  // also accepted `evil.middle.replit.app` and any multi-level subdomain
  // (theoretical cache-poisoning fan-out). Now requires exactly one
  // single-label subdomain like `visionclaw.replit.app`.
  if (/^[a-z0-9][a-z0-9-]{0,62}\.(replit\.app|replit\.dev|repl\.co)$/.test(h)) return true;
  return false;
}

type ApiV1Helpers = {
  authMiddleware: any;
  getTenantFromRequest: (req: Request) => number | null;
};

const ROUTING_HINTS: Record<string, string> = {
  felix: "Multi-step decomposition, plan-of-record, executive synthesis",
  minerva: "Decision-theory analysis, plan drafting for Felix approval",
  forge: "Engineering — code review, infra, security analysis",
  neptune: "Deep research — overnight autonomous research, multimedia deep dives",
  radar: "Intelligence — market/competitor analysis, OSINT, trend tracking",
  cassandra: "CFO — budgets, forecasting, P&L modeling, financial analysis",
  luna: "Legal — contract review, compliance, regulatory risk",
  atlas: "Metrics — analytics, dashboards, KPI tracking",
  apollo: "Sales — outreach, lead qualification, pipeline ops",
  scribe: "Long-form writing — SEO content, documentation, blog posts",
  proof: "QA — proofreading, fact-checking, accuracy scoring",
  teagan: "Marketing — social calendars, brand voice, ad copy",
  "agent blueprint": "Capability expansion — new skill creation, tool learning",
  "chief of staff": "Operations director — system health, daily routing",
  robert: "[Your Product] wellness-coaching coach (CBT/DBT/ACT/IPT framing)",
  visionclaw: "Default conversational agent for general tasks",
};

// Hard caps — protect cost & DB row size
const MAX_TASK_LEN = 16_000;        // ~4k tokens — plenty for one prompt
const MAX_TITLE_LEN = 200;
const MAX_MODEL_LEN = 100;
const MAX_AGENT_LEN = 100;
const MIN_TIMEOUT_MS = 5_000;
const MAX_TIMEOUT_MS = 180_000;
const DEFAULT_TIMEOUT_MS = 60_000;

// Video caps — video generation has real $ cost (TTS + image gen + render).
// External callers must stay inside these to keep the bill predictable.
const MAX_VIDEO_SCENES = 8;
const MAX_NARRATION_CHARS = 600; // ~30s at 150wpm per scene
const MAX_IMAGE_PROMPT_CHARS = 500;
const ALLOWED_VIDEO_RESOLUTIONS = ["720p", "1080p"] as const; // 4k blocked on public API
const ALLOWED_VOICE_PROVIDERS = ["openai", "elevenlabs"] as const;

// Cost model (rough — for pre-flight estimate, not billing). Update if pricing shifts.
// Per-scene cost = TTS narration + image gen + render compute (negligible).
function estimateVideoCostUsd(scenes: { narration?: string; imagePrompt?: string; imagePath?: string }[], voiceProvider: string): number {
  let total = 0;
  for (const s of scenes) {
    // TTS: ElevenLabs ~$0.18/1k chars, OpenAI ~$0.015/1k chars
    const chars = (s.narration || "").length;
    const ttsRate = voiceProvider === "elevenlabs" ? 0.00018 : 0.000015;
    total += chars * ttsRate;
    // Image: Gemini free tier preferred; if it falls back to DALL-E count $0.04
    if (s.imagePrompt && !s.imagePath) total += 0.04;
  }
  // Render compute (FFmpeg in-process) — call it $0.005/scene flat
  total += scenes.length * 0.005;
  return Math.round(total * 1000) / 1000; // round to 3dp
}

const aguiRunSchema = z.object({
  threadId: z.string().trim().max(64).optional(),
  runId: z.string().trim().max(64).regex(/^[a-zA-Z0-9_.:-]*$/, "invalid runId").optional(),
  messages: z
    .array(z.object({ role: z.string().trim().max(32), content: z.string().max(MAX_TASK_LEN) }).passthrough())
    .max(50)
    .optional(),
  task: z.string().trim().max(MAX_TASK_LEN).optional(),
  agent: z.string().trim().max(MAX_AGENT_LEN).optional(),
  personaId: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]).optional(),
  model: z.string().trim().max(MAX_MODEL_LEN).regex(/^[a-zA-Z0-9_./-]+$/, "invalid model identifier").optional(),
  timeoutMs: z.number().int().min(MIN_TIMEOUT_MS).max(MAX_TIMEOUT_MS).optional(),
});

const dispatchSchema = z.object({
  task: z.string().trim().min(1, "task must be non-empty").max(MAX_TASK_LEN, `task exceeds ${MAX_TASK_LEN} chars`),
  agent: z.string().trim().max(MAX_AGENT_LEN).optional(),
  personaId: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]).optional(),
  async: z.boolean().optional(),
  title: z.string().trim().max(MAX_TITLE_LEN).optional(),
  model: z.string().trim().max(MAX_MODEL_LEN).regex(/^[a-zA-Z0-9_./-]+$/, "invalid model identifier").optional(),
  timeoutMs: z.number().int().min(MIN_TIMEOUT_MS).max(MAX_TIMEOUT_MS).optional(),
});

const revenueOrchestratorRunSchema = z.object({
  externalRequestId: z.string().trim().min(8).max(128).regex(/^[a-zA-Z0-9_.:-]+$/),
  objective: z.string().trim().min(10).max(MAX_TASK_LEN),
  objectiveRevision: z.string().trim().min(1).max(32).regex(/^[a-zA-Z0-9_.:-]+$/).default("1"),
  opportunity: z.object({
    title: z.string().trim().min(1).max(200),
    buyer: z.string().trim().min(1).max(500).optional(),
    problem: z.string().trim().min(1).max(2000).optional(),
    proposedOffer: z.string().trim().min(1).max(2000).optional(),
    evidence: z.array(z.string().trim().min(1).max(2000)).max(20).optional(),
  }).strict().optional(),
}).strict();

const revenueOrchestratorMissionSchema = z.object({
  sourceRunId: z.number().int().positive(),
  submissionNote: z.string().trim().max(2000).optional(),
  mission: z.record(z.string(), z.any()),
  caps: z.record(z.string(), z.any()).optional(),
});

/**
 * Hard requirement: /api/v1/* must be authenticated by `vc_*` API key only,
 * never by session cookie or Replit-Auth header. This stops a logged-in
 * dashboard user from accidentally being interpreted as an external API call
 * (and vice versa) and ensures every public-API request has explicit scopes.
 */
function requireApiKeyOnly(req: Request, res: Response, next: NextFunction) {
  const scopes: string[] | undefined = (req as any).apiKeyScopes;
  if (!Array.isArray(scopes) || scopes.length === 0) {
    return res.status(401).json({
      error: "Public API requires a `vc_*` Bearer token. Obtain one at /settings/api-keys.",
    });
  }
  return next();
}

/** Generic public-error helper — never leaks internal messages. */
function publicError(res: Response, status: number, code: string, requestId: string) {
  return res.status(status).json({ error: code, requestId });
}

const S2_MAPPING_UNIQUE_CONSTRAINT = "revenue_orchestrator_links_tenant_key_run_unique";
export function hasS2MappingUniqueConstraint(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: any = error;
  let hasUniqueCode = false;
  while (current && !seen.has(current)) {
    seen.add(current);
    if (current.code === "23505") hasUniqueCode = true;
    if (hasUniqueCode && current.constraint === S2_MAPPING_UNIQUE_CONSTRAINT) return true;
    current = current.cause || current.originalError || current.original;
  }
  return false;
}

function newRequestId() {
  return `req_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function registerApiV1Routes(app: Express, helpers: ApiV1Helpers) {
  const { authMiddleware, getTenantFromRequest } = helpers;

  // ─────────────────────────────────────────────────────────────────────
  // Discovery — PUBLIC by design. Agents need to crawl this before having
  // a key (same model as Stripe/OpenAI public docs). No tenant data here.
  // ─────────────────────────────────────────────────────────────────────
  app.get("/api/v1", async (_req: Request, res: Response) => {
    res.json({
      name: "VisionClaw Public API v1",
      version: "1.0.0",
      docs: "https://github.com/Huskyauto/VisionClaw-Agent-Public-Release/blob/main/claude-skill/visionclaw/SKILL.md",
      auth: {
        scheme: "Bearer",
        keyPrefix: "vc_",
        obtainAt: "/settings/api-keys",
        note: "Discovery is public; all other endpoints require a vc_* key.",
      },
      endpoints: {
        "GET /api/v1": "This discovery document (public)",
        "GET /api/v1/agents": "List available agents/personas (scope: read or chat)",
        "POST /api/v1/agents/dispatch": "Dispatch a task to an agent (scope: chat)",
        "POST /api/v1/agui/run": "Run an agent turn as an AG-UI protocol SSE stream for third-party frontends (scope: chat)",
        "GET /api/v1/conversations/:id": "Poll a conversation for the latest reply (scope: read or chat)",
        "GET /api/v1/playbooks/:bookId/exports/:exportId/inspection": "Owner credential plus exact per-recipient seven-day grant; limited package hashes/counts/launch blockers only (read or chat). No run/approval/install.",
        "GET /api/v1/admin/opportunity-bank/export": "Owner key only: every Opportunity Bank record with counts by evidence state (read-only)",
        "GET /api/v1/admin/approvals": "Owner approval key only: pending spend and full-shell requests",
        "POST /api/v1/admin/approvals/:id/decision": "Owner approval key only: body {\"approved\": true|false}",
        "GET /api/v1/spark/reports": "Owner-only Muse inbox for pending evidence-backed business-report compilations (scope: read or chat)",
        "GET /api/v1/spark/reports/:id": "Retrieve a tenant/revision-bound report handoff, excluding contact/payment/credential fields (scope: read or chat)",
        "POST /api/v1/spark/reports/:id/reply": "Submit an exact-request/digest structured compilation for further jury review, never customer delivery approval (scope: chat)",
        "GET /api/v1/video/templates": "List wellness / [Your Product] video templates (scope: read or chat)",
        "POST /api/v1/agents/produce-video": "Render a video from a template or custom scenes (scope: chat)",
        "POST /api/v1/a2a": "A2A protocol JSON-RPC endpoint — message/send + tasks/get (scope: chat)",
        "POST /api/v1/revenue-orchestrator/runs": "Create an idempotent Muse-to-Felix revenue dry run (scope: chat)",
        "GET /api/v1/revenue-orchestrator/runs/:id": "Poll a Muse revenue dry run created by this API key (scope: read or chat)",
        "POST /api/v1/revenue-orchestrator/missions": "Convert an eligible completed S1 dry run into one hypothesis-stage mission (scope: chat)",
        "GET /api/v1/revenue-orchestrator/missions/:id": "Poll a converted revenue mission (scope: read or chat)",
      },
      limits: {
        maxTaskLength: MAX_TASK_LEN,
        maxTimeoutMs: MAX_TIMEOUT_MS,
        defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
        video: {
          maxScenes: MAX_VIDEO_SCENES,
          maxResolution: "1080p",
          maxNarrationCharsPerScene: MAX_NARRATION_CHARS,
          defaultVoice: "openai/onyx (cheap); set voiceProvider:'elevenlabs' for premium",
        },
      },
      scopes: {
        chat: "Send messages and dispatch tasks; may also read own conversations",
        read: "List agents and poll conversations",
        tools: "Invoke tools directly (browser, research, etc.)",
        admin: "Full access including key management",
      },
    });
  });

  // ─────────────────────────────────────────────────────────────────────
  // GET /.well-known/agent.json — A2A v0.3 Agent Card (Linux Foundation
  // Agent2Agent protocol). PUBLIC by design. Standard discovery surface
  // any A2A-compliant peer crawls before initiating contact. Translates
  // our /api/v1 contract into the Agent Card shape so we are auto-
  // discoverable without a bespoke integration. No tenant data here.
  // R78 — shipped after analysis of "Agentic RAG vs CUA vs A2A"
  // (Paolo Perrone, May 2026). Existing vc_* bearer auth is preserved
  // on every dispatch route — this endpoint is metadata only.
  //
  // Personas-as-skills note (R79.3b architect review): the persona roster
  // emitted here is the canonical platform-global set (personas table has
  // NO tenant_id column — see shared/schema.ts:51). Same 16 personas for
  // every tenant by schema. Per-tenant display-name overrides live in
  // tenant_persona_names and are intentionally NOT applied here — public
  // discovery shows canonical names so external A2A peers reference one
  // stable identifier set. Authenticated tenant-scoped views (/api/v1/agents,
  // GET /api/personas) DO apply the tenant displayName override.
  // ─────────────────────────────────────────────────────────────────────
  // GET /.well-known/security.txt — RFC 9116 vulnerability-disclosure surface.
  // PUBLIC by design. Expires is computed dynamically (~1y out) so it never
  // goes stale and trip security.txt validators. Points at the public SECURITY.md.
  app.get("/.well-known/security.txt", securityTxtLimiter, (_req: Request, res: Response) => {
    const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
    // R125+137.27: contact is env-driven (SECURITY_CONTACT_EMAIL > SITE_CONTACT_EMAIL);
    // forks without either fall back to the public SECURITY.md URL (RFC 9116 allows https contacts).
    const contactEmail = String(
      process.env.SECURITY_CONTACT_EMAIL || process.env.SITE_CONTACT_EMAIL || "",
    ).trim();
    const contact = contactEmail
      ? `mailto:${contactEmail}`
      : "https://github.com/Huskyauto/VisionClaw-Agent-Public-Release/blob/main/SECURITY.md";
    const body = [
      `Contact: ${contact}`,
      `Expires: ${expires}`,
      "Preferred-Languages: en",
      "Policy: https://github.com/Huskyauto/VisionClaw-Agent-Public-Release/blob/main/SECURITY.md",
      "Canonical: https://agenticcorporation.net/.well-known/security.txt",
      "",
    ].join("\n");
    res.type("text/plain").send(body);
  });

  app.get("/.well-known/agent.json", agentCardLimiter, async (req: Request, res: Response) => {
    const requestId = newRequestId();
    try {
      const xfProto = (req.headers["x-forwarded-proto"] as string)?.split(",")[0]?.trim();
      const xfHost = (req.headers["x-forwarded-host"] as string)?.split(",")[0]?.trim();
      const rawHost = (xfHost || req.get("host") || "").toLowerCase();
      // Defense-in-depth: only trust the host if it's in our allowlist.
      // Otherwise fall back to relative URLs so an attacker can't poison the
      // Agent Card response (which is cached for 5min) with a hostile URL.
      const host = isAllowedHost(rawHost) ? rawHost : "";
      const proto = xfProto || req.protocol || "https";
      const baseUrl = host ? `${proto}://${host}` : "";

      // Pull active personas → A2A skills. Fail-soft: empty array if DB hiccups.
      let skills: any[] = [];
      try {
        const result: any = await db.execute(sql`
          SELECT id, name, role, catchphrase
          FROM personas
          WHERE is_active = true
          ORDER BY id ASC
        `);
        const rows = (result.rows || result) as any[];
        skills = rows.map((p) => {
          const slug = String(p.name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || `persona-${p.id}`;
          return {
            id: slug,
            name: p.name,
            description: p.role || p.catchphrase || `${p.name} persona`,
            tags: ["persona", slug],
            inputModes: ["text/plain", "application/json"],
            outputModes: ["text/plain", "application/json"],
          };
        });
      } catch (err: any) {
        console.warn(`[api-v1] [${requestId}] agent.json: failed to enumerate personas:`, err?.message || err);
      }

      // Top-level capability skills (transport-of-work entry points)
      const platformSkills = [
        {
          id: "agent-dispatch",
          name: "Agent Dispatch",
          description: "Route a task to a named persona (or auto-route by content) and receive the synthesized result. Supports sync (default) and async polling modes.",
          tags: ["dispatch", "orchestration", "multi-agent"],
          inputModes: ["text/plain", "application/json"],
          outputModes: ["text/plain", "application/json"],
        },
        {
          id: "video-production",
          name: "Video Production",
          description: "Render branded videos from JSON scene templates (TTS narration via OpenAI/ElevenLabs + image gen + FFmpeg compositing). Cost pre-flight returned before render.",
          tags: ["video", "render", "tts"],
          inputModes: ["application/json"],
          outputModes: ["video/mp4", "application/json"],
        },
      ];

      res.set("Cache-Control", "public, max-age=300");
      res.json({
        // A2A v0.3 Agent Card spec — https://a2aproject.github.io/A2A/v0.3.0/specification/
        protocolVersion: "0.3.0",
        name: "VisionClaw Agent",
        description: "Multi-tenant agentic AI platform — 16 specialist personas (Felix/Minerva/Forge/Cassandra/Atlas/Luna/Apollo/Scribe/Proof/Teagan/Neptune/Radar/Robert/Agent Blueprint/Chief of Staff/VisionClaw), 407 tools, 143 skills across three registries, full GraphRAG memory, supervisor verification rail with deliverable contracts, and HITL trust-tier policy engine.",
        url: baseUrl ? `${baseUrl}/api/v1` : "/api/v1",
        provider: {
          organization: "[Your Company]",
          url: "https://github.com/Huskyauto/VisionClaw-Agent-Public-Release",
        },
        version: "1.0.0",
        documentationUrl: "https://github.com/Huskyauto/VisionClaw-Agent-Public-Release/blob/main/claude-skill/visionclaw/SKILL.md",
        defaultInputModes: ["text/plain", "application/json"],
        defaultOutputModes: ["text/plain", "application/json"],
        capabilities: {
          streaming: true,             // SSE supported on conversation poll
          pushNotifications: false,    // No async webhook callbacks yet
          stateTransitionHistory: true,
        },
        securitySchemes: {
          bearer: {
            type: "http",
            scheme: "bearer",
            description: "VisionClaw API key (vc_*) issued at /settings/api-keys. Required scopes: `chat` for dispatch, `read` for listing/polling.",
          },
        },
        security: [{ bearer: ["chat", "read"] }],
        skills: [...platformSkills, ...skills],
        // VisionClaw-specific extension — non-spec but useful for callers that
        // already speak our /api/v1 dialect. Honors A2A's opacity principle:
        // we expose what we do, not how we do it (no internal tool list, no
        // memory shape, no model routing).
        "x-visionclaw": {
          discoveryDoc: baseUrl ? `${baseUrl}/api/v1` : "/api/v1",
          agentsList: baseUrl ? `${baseUrl}/api/v1/agents` : "/api/v1/agents",
          dispatchEndpoint: baseUrl ? `${baseUrl}/api/v1/agents/dispatch` : "/api/v1/agents/dispatch",
          a2aEndpoint: baseUrl ? `${baseUrl}/api/v1/a2a` : "/api/v1/a2a",
          skillManifest: "https://github.com/Huskyauto/VisionClaw-Agent-Public-Release/blob/main/claude-skill/visionclaw/SKILL.md",
          // The supported external MCP transport is the scoped, per-tenant
          // Streamable HTTP server. The legacy SSE endpoint is opt-in only.
          mcpServer: baseUrl ? `${baseUrl}/mcp` : "/mcp",
        },
      });
    } catch (err: any) {
      console.error(`[api-v1] [${requestId}] agent.json error:`, err?.message || err);
      publicError(res, 500, "Failed to build Agent Card", requestId);
    }
  });

  // ─────────────────────────────────────────────────────────────────────
  // GET /api/v1/agents — agent discovery for external routing
  // ─────────────────────────────────────────────────────────────────────
  app.get("/api/v1/agents", authMiddleware, requireApiKeyOnly, async (req: Request, res: Response) => {
    const requestId = newRequestId();
    const tenantId = getTenantFromRequest(req);
    if (!tenantId) return publicError(res, 401, "Authentication required", requestId);
    try {
      // Personas are platform-global by schema (no tenant_id column on
      // personas), but each tenant can rebrand any persona via
      // tenant_persona_names.displayName (e.g., one tenant calls Felix "CEO Bot",
      // another keeps "Felix"). Honor that override here so external API
      // consumers see the same name they see in the UI. Architect-prompted
      // R79.3b fix — previously returned canonical names regardless of tenant.
      const result: any = await db.execute(sql`
        SELECT p.id, p.name, p.role, p.catchphrase, p.emoji,
               tpn.display_name AS tenant_display_name
        FROM personas p
        LEFT JOIN tenant_persona_names tpn
          ON tpn.persona_id = p.id AND tpn.tenant_id = ${tenantId}
        WHERE p.is_active = true
        ORDER BY p.id ASC
      `);
      const rows = (result.rows || result) as any[];
      const agents = rows.map((p) => {
        const displayName = p.tenant_display_name || p.name;
        return {
          id: p.id,
          name: displayName,
          canonicalName: p.name,
          role: p.role,
          emoji: p.emoji || null,
          catchphrase: p.catchphrase || null,
          // Routing hint keyed off canonical name so dispatch still resolves
          // even when a tenant has rebranded the persona.
          routingHint: ROUTING_HINTS[String(p.name).toLowerCase()] || null,
        };
      });
      res.json({ agents, count: agents.length });
    } catch (err: any) {
      console.error(`[api-v1] [${requestId}] agents list error:`, err?.message || err);
      publicError(res, 500, "Failed to list agents", requestId);
    }
  });

  // ─────────────────────────────────────────────────────────────────────
  // POST /api/v1/agents/dispatch — one-shot task submission
  //
  // Body: { task: string (≤16k), agent?: string, personaId?: number,
  //         async?: boolean, title?: string, model?: string, timeoutMs?: number }
  //
  // - `agent` is a fuzzy name match (e.g. "Felix", "felix", "Neptune")
  // - `personaId` overrides `agent` if provided
  // - `async=true` (default) returns 202 immediately with statusUrl for polling
  // - `async=false` blocks up to `timeoutMs` (default 60000, max 180000)
  //   and returns the assistant reply inline if it completes in time
  // ─────────────────────────────────────────────────────────────────────
  app.post(
    "/api/v1/agents/dispatch",
    authMiddleware,
    requireApiKeyOnly,
    async (req: Request, res: Response) => {
      const requestId = newRequestId();
      const tenantId = getTenantFromRequest(req);
      if (!tenantId) return publicError(res, 401, "Authentication required", requestId);

      const parsed = dispatchSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid request body",
          requestId,
          issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        });
      }
      const { task, agent, personaId, async: isAsync = true, title, model, timeoutMs } = parsed.data;

      try {
        // dispatchApiV1Task preserves the guarded order:
        // registerApiV1Conversation -> claimApiV1Turn -> processMessage(conv.id, task, ...).
        const dispatch = await dispatchApiV1Task(tenantId, {
          task, agent, personaId: personaId === undefined ? undefined : Number(personaId), title, model, async: isAsync,
        }, { requestId });
        const { conversationId, statusUrl, model: finalModel, turn } = dispatch;
        const baseResponse = {
          conversationId, agentName: dispatch.agentName, personaId: dispatch.personaId,
          statusUrl, createdAt: dispatch.createdAt, requestId,
        };

        if (isAsync) {
          // Work runs directly in this process (there is no durable worker
          // queue). The persisted run state is the authoritative poll status.
          turn.catch((err) => {
            console.error(`[api-v1] [${requestId}] dispatch async error conv ${conversationId}:`, err?.code || "processing-error");
          });
          return res.status(202).json({ ...baseResponse, status: "running" });
        }

        // Synchronous: race processMessage against caller-specified timeout.
        // Critical: clear the timer on early completion to prevent leak under load.
        const timeout = Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, timeoutMs || DEFAULT_TIMEOUT_MS));
        let timeoutHandle: NodeJS.Timeout | null = null;
        const result = await Promise.race([
          turn
            .then((r) => ({ ok: true as const, r }))
            .catch((err) => {
              console.error(`[api-v1] [${requestId}] dispatch sync error conv ${conversationId}:`, err?.message || err);
              return { ok: true as const, r: null as any, error: true as const };
            }),
          new Promise<{ ok: false }>((resolve) => {
            timeoutHandle = setTimeout(() => resolve({ ok: false }), timeout);
          }),
        ]).finally(() => {
          if (timeoutHandle) clearTimeout(timeoutHandle);
        });

        if ((result as any).ok && !(result as any).error) {
          const r = (result as any).r;
          return res.json({
            ...baseResponse,
            status: "complete",
            reply: r?.response || null,
            model: r?.model || finalModel,
            toolsUsed: r?.toolsUsed?.map((t: any) => t.name) || [],
            citations: r?.citations || [],
          });
        }

        if ((result as any).error) {
          return res.status(202).json({
            ...baseResponse,
            status: "failed",
            message: `Task failed during execution. Poll ${statusUrl} for any partial state.`,
          });
        }

        return res.status(202).json({
          ...baseResponse,
          status: "still_running",
          message: `Task did not complete within ${timeout}ms. Poll ${statusUrl} for the result.`,
        });
      } catch (err: any) {
        if (err?.status === 404) {
          if (personaId !== undefined) return publicError(res, 404, `Persona ${Number(personaId)} not found`, requestId);
          if (agent) return res.status(404).json({
            error: `No agent named "${agent}" found. GET /api/v1/agents to list available agents.`,
            requestId,
          });
        }
        if (err?.status === 409) return publicError(res, 409, "Conversation already has an active turn", requestId);
        console.error(`[api-v1] [${requestId}] dispatch error:`, err?.message || err, err?.stack);
        publicError(res, 500, "Dispatch failed", requestId);
      }
    },
  );

  registerBusinessReportConnector(app, authMiddleware, requireApiKeyOnly, getTenantFromRequest);
  registerSparkRelayApi(app, authMiddleware, requireApiKeyOnly, getTenantFromRequest);
  registerPlaybookInspectionApi(app, authMiddleware, requireApiKeyOnly, getTenantFromRequest);

  // GET /api/v1/health — authenticated API readiness endpoint.
  // While the server is still booting/seeding, server/index.ts intercepts
  // /api/* with HTTP 503 + Retry-After: 5. Once routes are mounted and
  // seedDatabase() has completed (appReady = true), this returns 200 ready.
  app.get(
    "/api/v1/health",
    authMiddleware,
    requireApiKeyOnly,
    (_req: Request, res: Response) => {
      return res.status(200).json({
        status: "ready",
        ready: true,
        routesMounted: true,
        seeded: true,
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    },
  );

  // Owner-only, SELECT-only dump of the whole Opportunity Bank (no catalog
  // bootstrap, promotion or status change).
  app.get(
    "/api/v1/admin/opportunity-bank/export",
    authMiddleware,
    requireApiKeyOnly,
    async (req: Request, res: Response) => {
      const requestId = newRequestId();
      const { ADMIN_TENANT_ID } = await import("../auth");
      const tenantId = getTenantFromRequest(req);
      if (tenantId !== ADMIN_TENANT_ID) return publicError(res, 403, "Owner access required", requestId);
      try {
        const { exportIncomeOpportunities } = await import("../lib/income-opportunities");
        res.setHeader("Cache-Control", "no-store");
        return res.json({ ...await exportIncomeOpportunities(tenantId), requestId });
      } catch (err: any) {
        console.error(`[api-v1] [${requestId}] opportunity export error:`, err?.message || err);
        return publicError(res, 500, "Failed to export the opportunity bank", requestId);
      }
    },
  );

  // GET /api/v1/spark/outbox?since=<integer-cursor>
  app.get(
    "/api/v1/spark/outbox",
    authMiddleware,
    requireApiKeyOnly,
    async (req: Request, res: Response) => {
      const requestId = newRequestId();
      const tenantId = getTenantFromRequest(req);
      if (!tenantId) return publicError(res, 401, "Authentication required", requestId);
      const rawSince = req.query.since;
      let since = 0;
      if (rawSince !== undefined) {
        if (typeof rawSince !== "string" || !/^(0|[1-9]\d*)$/.test(rawSince)) {
          return publicError(res, 400, "Invalid since cursor: expected a non-negative integer", requestId);
        }
        since = Number(rawSince);
        if (!Number.isSafeInteger(since)) {
          return publicError(res, 400, "Invalid since cursor: expected a non-negative integer", requestId);
        }
      }
      try {
        const { listSparkMessages } = await apiV1ConversationRuns();
        const { messages, latestId } = await listSparkMessages(tenantId, since);
        return res.json({ messages, latestId, requestId });
      } catch (err: any) {
        console.error(`[api-v1] [${requestId}] Spark outbox error:`, err?.message || err);
        return publicError(res, 500, "Failed to fetch Spark outbox", requestId);
      }
    },
  );

  // GET /api/v1/grok/outbox?since=<integer-cursor>
  app.get(
    "/api/v1/grok/outbox",
    authMiddleware,
    requireApiKeyOnly,
    async (req: Request, res: Response) => {
      const requestId = newRequestId();
      const tenantId = getTenantFromRequest(req);
      if (!tenantId) return publicError(res, 401, "Authentication required", requestId);
      if (process.env.GROK_LINE_ENABLED === "0") {
        return publicError(res, 503, "Grok line is disabled", requestId);
      }
      const rawSince = req.query.since;
      let since = 0;
      if (rawSince !== undefined) {
        if (typeof rawSince !== "string" || !/^(0|[1-9]\d*)$/.test(rawSince)) {
          return publicError(res, 400, "Invalid since cursor: expected a non-negative integer", requestId);
        }
        since = Number(rawSince);
        if (!Number.isSafeInteger(since)) {
          return publicError(res, 400, "Invalid since cursor: expected a non-negative integer", requestId);
        }
      }
      try {
        const { listGrokMessages } = await apiV1GrokLine();
        const { messages, latestId } = await listGrokMessages(tenantId, since);
        return res.json({ messages, latestId, requestId });
      } catch (err: any) {
        console.error(`[api-v1] [${requestId}] Grok outbox error:`, err?.message || err);
        return publicError(res, 500, "Failed to fetch Grok outbox", requestId);
      }
    },
  );

  // GET /api/v1/instinct/outbox?since=<integer-cursor>
  // Instinct polls the authenticated owner's tenant-wide Instinct outbox.
  app.get(
    "/api/v1/instinct/outbox",
    authMiddleware,
    requireApiKeyOnly,
    async (req: Request, res: Response) => {
      const requestId = newRequestId();
      const tenantId = getTenantFromRequest(req);
      if (!tenantId) return publicError(res, 401, "Authentication required", requestId);
      if (process.env.INSTINCT_LINE_ENABLED === "0") {
        return publicError(res, 503, "Instinct line is disabled", requestId);
      }
      const rawSince = req.query.since;
      let since = 0;
      if (rawSince !== undefined) {
        if (typeof rawSince !== "string" || !/^(0|[1-9]\d*)$/.test(rawSince)) {
          return publicError(res, 400, "Invalid since cursor: expected a non-negative integer", requestId);
        }
        since = Number(rawSince);
        if (!Number.isSafeInteger(since)) {
          return publicError(res, 400, "Invalid since cursor: expected a non-negative integer", requestId);
        }
      }
      try {
        const { ownerTenantId } = await import("../agentic/autonomous-budget");
        if (tenantId !== ownerTenantId()) return publicError(res, 403, "Owner tenant required", requestId);
        const { listInstinctMessages } = await apiV1InstinctLine();
        const { messages, latestId } = await listInstinctMessages(tenantId, since);
        return res.json({ messages, latestId, requestId });
      } catch (err: any) {
        console.error(`[api-v1] [${requestId}] Instinct outbox error:`, err?.message || err);
        return publicError(res, 500, "Failed to fetch Instinct outbox", requestId);
      }
    },
  );

  app.post(
    "/api/v1/revenue-orchestrator/missions",
    authMiddleware,
    requireApiKeyOnly,
    async (req: Request, res: Response) => {
      const requestId = newRequestId();
      const tenantId = getTenantFromRequest(req);
      const apiKeyId = Number((req as any).apiKeyId);
      if (!tenantId || !Number.isInteger(apiKeyId) || apiKeyId <= 0) return publicError(res, 401, "Authentication required", requestId);
      if (process.env.MUSE_REVENUE_ORCHESTRATOR_ENABLED !== "1") return publicError(res, 503, "Muse revenue orchestrator is disabled", requestId);
      const parsed = revenueOrchestratorMissionSchema.safeParse(req.body || {});
      if (!parsed.success) return res.status(400).json({ error: "Invalid request body", requestId, issues: parsed.error.issues });
      const body = parsed.data;
      let normalized: ReturnType<typeof normalizeMuseMissionPayload>;
      try { normalized = normalizeMuseMissionPayload(body); }
      catch (err: any) { return res.status(422).json({ error: err?.message || "Invalid mission payload", requestId }); }
      try {
        const source: any = await db.execute(sql`
          SELECT id, status, state FROM agent_runs
          WHERE id = ${body.sourceRunId} AND tenant_id = ${tenantId}
            AND run_type = 'muse_revenue_dry_run'
            AND state->>'apiKeyId' = ${String(apiKeyId)}
          LIMIT 1
        `);
        const run = ((source.rows || source) as any[])[0];
        if (!run) return publicError(res, 404, "Source run not found", requestId);
        if (run.status !== "completed" || run.state?.dryRun !== true) return publicError(res, 422, "Source run is not an eligible completed dry run", requestId);
        const created: any = await db.transaction(async (tx: any) => {
          const priorResult: any = await tx.execute(sql`
            SELECT mission_id, input_hash FROM revenue_orchestrator_mission_links
            WHERE tenant_id = ${tenantId} AND api_key_id = ${apiKeyId} AND source_run_id = ${body.sourceRunId}
            LIMIT 1
          `);
          const prior = ((priorResult.rows || priorResult) as any[])[0];
          if (prior) return { prior, reused: true };
          const m = normalized.payload.mission as any;
          const caps = normalized.payload.caps as any;
          const missionResult: any = await tx.execute(sql`
            INSERT INTO revenue_missions
              (tenant_id, name, hypothesis, ideal_customer, pain_statement, offer, price_usd,
               acquisition_channel, stage, autonomy_level, max_cash_at_risk_usd, max_prospects,
               max_contacts_per_prospect, success_criteria, kill_criteria, notes)
            VALUES (${tenantId}, ${m.name}, ${m.hypothesis}, ${m.idealCustomer}, ${m.painStatement},
                    ${m.offer}, ${m.priceUsd}, ${m.acquisitionChannel}, 'hypothesis', 0,
                    ${caps.maxCashAtRiskUsd}, ${caps.maxProspects}, ${caps.maxContactsPerProspect},
                    ${m.successCriteria}, ${m.killCriteria},
                    ${`[s2-adapter run:${body.sourceRunId}]${body.submissionNote ? ` ${body.submissionNote}` : ""}`})
            RETURNING id
          `);
          const missionId = Number(((missionResult.rows || missionResult) as any[])[0].id);
          await tx.execute(sql`
            INSERT INTO revenue_orchestrator_mission_links
              (tenant_id, api_key_id, source_run_id, mission_id, input_hash)
            VALUES (${tenantId}, ${apiKeyId}, ${body.sourceRunId}, ${missionId}, ${normalized.inputHash})
          `);
          return { missionId, reused: false };
        });
        if (created.prior) {
          if (created.prior.input_hash !== normalized.inputHash) return publicError(res, 409, "Source run already converted with a different payload", requestId);
          return res.status(200).json({ missionId: Number(created.prior.mission_id), stage: "hypothesis", reused: true, statusUrl: `/api/v1/revenue-orchestrator/missions/${created.prior.mission_id}`, requestId });
        }
        return res.status(201).json({ missionId: created.missionId, stage: "hypothesis", reused: false, statusUrl: `/api/v1/revenue-orchestrator/missions/${created.missionId}`, requestId });
      } catch (err: unknown) {
        if (hasS2MappingUniqueConstraint(err)) {
          try {
            const prior: any = await db.execute(sql`SELECT mission_id, input_hash FROM revenue_orchestrator_mission_links WHERE tenant_id = ${tenantId} AND api_key_id = ${apiKeyId} AND source_run_id = ${body.sourceRunId} LIMIT 1`);
            const row = ((prior.rows || prior) as any[])[0];
            if (row && row.input_hash === normalized.inputHash) return res.status(200).json({ missionId: Number(row.mission_id), stage: "hypothesis", reused: true, statusUrl: `/api/v1/revenue-orchestrator/missions/${row.mission_id}`, requestId });
            if (row) return publicError(res, 409, "Source run already converted with a different payload", requestId);
            console.error(`[api-v1] [${requestId}] S2 unique-race recovery found no mapping`, err);
          } catch (recoveryError: unknown) {
            console.error(`[api-v1] [${requestId}] S2 unique-race recovery failed`, err, recoveryError);
            return publicError(res, 500, "Failed to recover revenue mission creation", requestId);
          }
        }
        console.error(`[api-v1] [${requestId}] S2 mission create error`, err);
        return publicError(res, 500, "Failed to create revenue mission", requestId);
      }
    },
  );

  app.get(
    "/api/v1/revenue-orchestrator/missions/:id",
    authMiddleware,
    requireApiKeyOnly,
    async (req: Request, res: Response) => {
      const requestId = newRequestId();
      const tenantId = getTenantFromRequest(req);
      const apiKeyId = Number((req as any).apiKeyId);
      if (!tenantId || !Number.isInteger(apiKeyId) || apiKeyId <= 0) {
        return publicError(res, 401, "Authentication required", requestId);
      }
      const missionId = Number(req.params.id);
      if (!Number.isInteger(missionId) || missionId <= 0) {
        return publicError(res, 404, "Mission not found", requestId);
      }
      if (process.env.MUSE_REVENUE_ORCHESTRATOR_ENABLED !== "1") return publicError(res, 503, "Muse revenue orchestrator is disabled", requestId);
      const result: any = await db.execute(sql`
        SELECT m.* FROM revenue_missions m
        INNER JOIN revenue_orchestrator_mission_links l
          ON l.tenant_id = m.tenant_id AND l.mission_id = m.id
        WHERE m.tenant_id = ${tenantId} AND m.id = ${missionId} AND l.api_key_id = ${apiKeyId}
        LIMIT 1
      `);
      const mission = ((result.rows || result) as any[])[0];
      if (!mission) return publicError(res, 404, "Mission not found", requestId);
      return res.json({ ...mission, missionId: mission.id, caps: { maxCashAtRiskUsd: mission.max_cash_at_risk_usd, maxProspects: mission.max_prospects, maxContactsPerProspect: mission.max_contacts_per_prospect }, requestId });
    },
  );

  // POST /api/v1/conversations/:id/messages — continue an API-origin thread.
  app.post(
    "/api/v1/conversations/:id/messages",
    authMiddleware,
    requireApiKeyOnly,
    async (req: Request, res: Response) => {
      const requestId = newRequestId();
      const tenantId = getTenantFromRequest(req);
      if (!tenantId) return publicError(res, 401, "Authentication required", requestId);
      const idText = String(req.params.id);
      if (!/^[1-9]\d*$/.test(idText) || !Number.isSafeInteger(Number(idText))) {
        return publicError(res, 400, "Invalid conversation id", requestId);
      }
      const conversationId = Number(idText);
      const parsed = z.object({
        message: z.string().min(1).max(MAX_TASK_LEN),
        async: z.boolean().default(true),
      }).safeParse(req.body || {});
      const rawClientKey = req.headers["idempotency-key"];
      if (rawClientKey !== undefined &&
          (typeof rawClientKey !== "string" || !/^[\x21-\x7e]{1,128}$/.test(rawClientKey))) {
        return publicError(res, 400, "Invalid Idempotency-Key", requestId);
      }
      if (!parsed.success || !parsed.data.message.trim()) {
        return res.status(400).json({
          error: "Invalid request body",
          requestId,
          ...(parsed.success ? {} : {
            issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
          }),
        });
      }
      try {
        const conv = await storage.getConversation(conversationId, tenantId);
        if (!conv || conv.tenantId !== tenantId) {
          return publicError(res, 404, "Conversation not found", requestId);
        }
        const sparkLine = await apiV1ConversationRuns();
        if (!(await sparkLine.isApiV1Conversation(tenantId, conversationId))) {
          return publicError(res, 404, "Conversation not found", requestId);
        }
        if (rawClientKey) {
          const claim = await sparkLine.claimApiV1FollowUp(
            tenantId, conversationId, rawClientKey, parsed.data.message, requestId,
          );
          if (claim.outcome === "duplicate") {
            return res.status(202).json({ conversationId, status: "running", requestId: claim.requestId });
          }
          if (claim.outcome === "mismatch") {
            return publicError(res, 409, "Idempotency-Key already belongs to a different message", requestId);
          }
          if (claim.outcome !== "claimed") {
            return publicError(res, 409, "Conversation already has an active or timed-out turn", requestId);
          }
        } else if (!(await sparkLine.claimApiV1Turn(tenantId, conversationId))) {
          return publicError(res, 409, "Conversation already has an active or timed-out turn", requestId);
        }

        const turn = processMessage(conversationId, parsed.data.message, { tenantId, source: "api-v1" })
          .then(async (result) => {
            if (!(await sparkLine.finishApiV1Turn(tenantId, conversationId, "complete", undefined, result))) {
              throw new Error("API turn did not complete with a persisted reply");
            }
            return result;
          })
          .catch(async (err) => {
            await sparkLine.finishApiV1Turn(tenantId, conversationId, "failed",
              getFelixExpertFailureReason(err));
            throw err;
          });

        if (parsed.data.async) {
          turn.catch((err) => {
            console.error(`[api-v1] [${requestId}] follow-up async error conv ${conversationId}:`, err?.message || err);
          });
          return res.status(202).json({ conversationId, status: "running", requestId });
        }
        const result = await turn;
        return res.json({
          conversationId,
          status: "complete",
          reply: result?.response || null,
          model: result?.model || conv.model,
          toolsUsed: result?.toolsUsed?.map((t: any) => t.name) || [],
          citations: result?.citations || [],
          requestId,
        });
      } catch (err: any) {
        console.error(`[api-v1] [${requestId}] conversation message error:`, err?.message || err);
        return publicError(res, 500, "Failed to process conversation message", requestId);
      }
    },
  );

  app.post(
    "/api/v1/revenue-orchestrator/runs",
    authMiddleware,
    requireApiKeyOnly,
    async (req: Request, res: Response) => {
      const requestId = newRequestId();
      const tenantId = getTenantFromRequest(req);
      const apiKeyId = Number((req as any).apiKeyId);
      if (!tenantId || !Number.isInteger(apiKeyId) || apiKeyId <= 0) {
        return publicError(res, 401, "Authentication required", requestId);
      }
      if (process.env.MUSE_REVENUE_ORCHESTRATOR_ENABLED !== "1") {
        return publicError(res, 503, "Muse revenue orchestrator is disabled", requestId);
      }
      const parsed = revenueOrchestratorRunSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid request body",
          requestId,
          issues: parsed.error.issues.map(i => ({ path: i.path.join("."), message: i.message })),
        });
      }
      const body = parsed.data;
      const identity = computeMuseSubmissionIdentity(body, apiKeyId);
      const inputHash = crypto.createHash("sha256").update(identity.canonicalInput).digest("hex");
      const idempotencyKey = identity.idempotencyKey;
      try {
        const settings = await storage.getSettings();
        const finalModel = settings?.defaultModel || DEFAULT_CHAT_MODEL_ID;
        const personaResult: any = await db.execute(sql`
          SELECT id, name FROM personas WHERE is_active = true AND LOWER(name) = 'felix' LIMIT 1
        `);
        const felix = ((personaResult.rows || personaResult) as any[])[0];
        if (!felix) return publicError(res, 503, "Felix is unavailable", requestId);

        const created = await db.transaction(async tx => {
          const claimResult: any = await tx.execute(sql`
            INSERT INTO agent_recovery_manifests
              (tenant_id, schema_version, event_type, event_index, state_hash,
               payload, next_cursor, idempotency_key)
            VALUES
              (${tenantId}, 1, 'muse.submission', 0, ${inputHash},
               ${JSON.stringify({ apiKeyId, externalRequestId: body.externalRequestId, objectiveRevision: body.objectiveRevision })}::jsonb,
               '{}'::jsonb, ${idempotencyKey})
            ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
            RETURNING id
          `);
          const claim = ((claimResult.rows || claimResult) as any[])[0];
          if (!claim) {
            const existing: any = await tx.execute(sql`
              SELECT m.state_hash, r.id, r.status, r.state, r.result, r.created_at
              FROM agent_recovery_manifests m
              LEFT JOIN agent_runs r
                ON r.id = m.run_id AND r.tenant_id = m.tenant_id
              WHERE m.tenant_id = ${tenantId} AND m.idempotency_key = ${idempotencyKey}
              LIMIT 1
            `);
            const prior = ((existing.rows || existing) as any[])[0];
            if (!prior || !prior.id) throw new Error("Incomplete idempotency claim");
            if (prior.state_hash !== inputHash) return { mismatch: true as const };
            return { run: prior, reused: true as const };
          }

          const convResult: any = await tx.execute(sql`
            INSERT INTO conversations (title, model, thinking, thinking_level, persona_id, tenant_id)
            VALUES (${`Muse revenue dry run: ${body.opportunity?.title || body.objective.slice(0, 80)}`},
                    ${finalModel}, true, 'auto', ${felix.id}, ${tenantId})
            RETURNING id
          `);
          const conversationId = ((convResult.rows || convResult) as any[])[0].id;
          const state = {
            schemaVersion: 1,
            idempotencyKey,
            externalRequestId: body.externalRequestId,
            objectiveRevision: body.objectiveRevision,
            apiKeyId,
            conversationId,
            dryRun: true,
            dailyBudgetUsd: 25,
            stage: "queued",
            inputHash,
          };
          const runResult: any = await tx.execute(sql`
            INSERT INTO agent_runs (tenant_id, run_type, goal, status, state, steps)
            VALUES (${tenantId}, 'muse_revenue_dry_run', ${body.objective}, 'running',
                    ${JSON.stringify(state)}::jsonb, '[]'::jsonb)
            RETURNING id, status, state, created_at
          `);
          const run = ((runResult.rows || runResult) as any[])[0];
          await tx.execute(sql`
            UPDATE agent_recovery_manifests
            SET run_id = ${run.id},
                payload = payload || ${JSON.stringify({ conversationId })}::jsonb
            WHERE id = ${claim.id} AND tenant_id = ${tenantId}
          `);
          return { run, reused: false as const };
        });

        if ("mismatch" in created) {
          return publicError(res, 409, "Idempotency key reused with different input", requestId);
        }
        const runId = Number(created.run.id);
        const state = created.run.state || {};
        const conversationId = Number(state.conversationId);
        const statusUrl = `/api/v1/revenue-orchestrator/runs/${runId}`;
        if (created.reused) {
          return res.status(created.run.status === "running" ? 202 : 200).json({
            runId, status: created.run.status, dryRun: true, reused: true,
            dailyBudgetUsd: 25, statusUrl,
            retryPolicy: created.run.status === "running"
              ? "Never duplicates an in-flight run. If a process restart strands it, submit a new objectiveRevision."
              : "Terminal result is idempotently reused.",
            requestId,
          });
        }
        const prompt = buildMuseDryRunPrompt(body);
        try {
          const execution = await processMessage(conversationId, prompt, {
            tenantId,
            source: "api-v1:muse-revenue-dry-run",
            enableTools: false,
            blockedTools: new Set(["*"]),
          });
          const publicResult = assertMuseDryRunExecution(execution);
          const completedResult: any = await db.execute(sql`
            UPDATE agent_runs
            SET status = 'completed',
                state = state || ${JSON.stringify({ stage: "completed" })}::jsonb,
                result = ${JSON.stringify(publicResult)}::jsonb,
                completed_at = NOW(), updated_at = NOW()
            WHERE id = ${runId} AND tenant_id = ${tenantId} AND status = 'running'
            RETURNING status, result
          `);
          const completed = ((completedResult.rows || completedResult) as any[])[0];
          if (!completed) {
            const authoritative: any = await db.execute(sql`
              SELECT status, result FROM agent_runs WHERE id = ${runId} AND tenant_id = ${tenantId} LIMIT 1
            `);
            const row = ((authoritative.rows || authoritative) as any[])[0];
            return res.status(museAuthoritativeStatusCode(row?.status)).json({
              runId, status: row?.status || "unknown", dryRun: true, reused: true,
              dailyBudgetUsd: 25, statusUrl, result: row?.result || null, requestId,
            });
          }
          return res.status(200).json({
            runId, status: "completed", dryRun: true, reused: false,
            dailyBudgetUsd: 25, statusUrl, result: publicResult, requestId,
          });
        } catch (err: any) {
          console.error(`[api-v1] [${requestId}] Muse dry run ${runId} failed:`, err?.message || err);
          const failedResult: any = await db.execute(sql`
            UPDATE agent_runs
            SET status = 'failed', error = 'Dry run execution failed',
                state = state || ${JSON.stringify({ stage: "failed", stopReason: "execution_failed" })}::jsonb,
                completed_at = NOW(), updated_at = NOW()
            WHERE id = ${runId} AND tenant_id = ${tenantId} AND status = 'running'
            RETURNING status
          `);
          const failed = ((failedResult.rows || failedResult) as any[])[0];
          if (!failed) {
            const authoritative: any = await db.execute(sql`
              SELECT status, result FROM agent_runs WHERE id = ${runId} AND tenant_id = ${tenantId} LIMIT 1
            `);
            const row = ((authoritative.rows || authoritative) as any[])[0];
            return res.status(museAuthoritativeStatusCode(row?.status)).json({
              runId, status: row?.status || "unknown", dryRun: true, reused: true,
              dailyBudgetUsd: 25, statusUrl, result: row?.result || null, requestId,
            });
          }
          return publicError(res, 500, "Muse revenue dry run failed", requestId);
        }
      } catch (err: any) {
        console.error(`[api-v1] [${requestId}] Muse run create error:`, err?.message || err);
        return publicError(res, 500, "Failed to create Muse revenue run", requestId);
      }
    },
  );

  app.get(
    "/api/v1/revenue-orchestrator/runs/:id",
    authMiddleware,
    requireApiKeyOnly,
    async (req: Request, res: Response) => {
      const requestId = newRequestId();
      const tenantId = getTenantFromRequest(req);
      const apiKeyId = Number((req as any).apiKeyId);
      const runId = Number(req.params.id);
      if (!tenantId || !Number.isInteger(apiKeyId) || apiKeyId <= 0) {
        return publicError(res, 401, "Authentication required", requestId);
      }
      if (!Number.isInteger(runId) || runId <= 0) return publicError(res, 400, "Invalid run id", requestId);
      try {
        const result: any = await db.execute(sql`
          SELECT id, status, state, steps, result, error, created_at, updated_at, completed_at
          FROM agent_runs
          WHERE id = ${runId}
            AND tenant_id = ${tenantId}
            AND run_type = 'muse_revenue_dry_run'
            AND state->>'apiKeyId' = ${String(apiKeyId)}
          LIMIT 1
        `);
        const run = ((result.rows || result) as any[])[0];
        if (!run) return publicError(res, 404, "Run not found", requestId);
        return res.json({
          runId: run.id,
          status: run.status,
          dryRun: run.state?.dryRun === true,
          stage: run.state?.stage || run.status,
          dailyBudgetUsd: run.state?.dailyBudgetUsd || 25,
          steps: run.steps || [],
          result: run.result || null,
          stopReason: run.state?.stopReason || null,
          error: run.error ? "Dry run failed" : null,
          createdAt: run.created_at,
          updatedAt: run.updated_at,
          completedAt: run.completed_at,
          requestId,
        });
      } catch (err: any) {
        console.error(`[api-v1] [${requestId}] Muse run poll error:`, err?.message || err);
        return publicError(res, 500, "Failed to fetch Muse revenue run", requestId);
      }
    },
  );

  // ─────────────────────────────────────────────────────────────────────
  // POST /api/v1/agui/run — AG-UI protocol adapter (agent-to-UI wire format
  // adopted by LangChain / Mastra / PydanticAI / AWS / Microsoft).
  //
  // Lets a third-party frontend embed a VisionClaw persona speaking the
  // standard AG-UI event stream instead of our internal SSE shape.
  // Coarse-grained by design: the turn runs to completion via processMessage
  // (same execution path + guards as /agents/dispatch), then the events are
  // replayed in protocol order. Streaming granularity is optional in AG-UI.
  //
  // Body (RunAgentInput subset):
  //   { threadId?: "vc-conv-<id>", runId?: string,
  //     messages?: [{role, content}]  (last user message = the task)
  //     task?: string                 (shortcut, wins over messages)
  //     agent?, personaId?, model?, timeoutMs? — same semantics as dispatch }
  //
  // Emits SSE: RUN_STARTED → TOOL_CALL_* / TOOL_CALL_RESULT per tool →
  // TEXT_MESSAGE_START/CONTENT/END → RUN_FINISHED (or RUN_ERROR).
  // ─────────────────────────────────────────────────────────────────────
  app.post(
    "/api/v1/agui/run",
    authMiddleware,
    requireApiKeyOnly,
    async (req: Request, res: Response) => {
      const requestId = newRequestId();
      const tenantId = getTenantFromRequest(req);
      if (!tenantId) return publicError(res, 401, "Authentication required", requestId);

      const parsed = aguiRunSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid request body",
          requestId,
          issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        });
      }
      const body = parsed.data;

      // Resolve task text: explicit `task` wins, else last user message.
      let task = body.task?.trim() || "";
      if (!task && Array.isArray(body.messages)) {
        for (let i = body.messages.length - 1; i >= 0; i--) {
          const m = body.messages[i];
          if (m.role === "user" && m.content?.trim()) {
            task = m.content.trim();
            break;
          }
        }
      }
      if (!task) return publicError(res, 400, "No user message or task provided", requestId);
      if (task.length > MAX_TASK_LEN) return publicError(res, 400, `Task exceeds ${MAX_TASK_LEN} chars`, requestId);

      // Per-tenant rate limit — same fail-closed posture as the chat ingress.
      try {
        const { checkTenantRate } = await import("../lib/tenant-rate-limit");
        const decision = checkTenantRate(tenantId);
        if (!decision.allowed) {
          res.setHeader("Retry-After", String(decision.retryAfterSeconds));
          return res.status(429).json({ error: "Rate limit exceeded", requestId, retryAfterSeconds: decision.retryAfterSeconds });
        }
      } catch (rateErr: any) {
        console.error(`[agui] [${requestId}] rate-limit gate error → fail-closed 503:`, rateErr?.message || String(rateErr));
        res.setHeader("Retry-After", "30");
        return res.status(503).json({ error: "Rate-limit gate temporarily unavailable", requestId });
      }

      const { buildTurnEvents, encodeAguiSse, parseAguiThreadId, makeAguiThreadId } = await import("../lib/agui-events");

      try {
        // Resolve conversation: continue an owned thread, else create one.
        let convId: number | null = null;
        const requestedConvId = parseAguiThreadId(body.threadId);
        if (requestedConvId !== null) {
          const existing = await storage.getConversation(requestedConvId, tenantId);
          // Tenant-scoped fetch — a threadId pointing at another tenant's
          // conversation resolves to null and falls through to create-new.
          if (existing && existing.tenantId === tenantId) convId = existing.id;
        }
        if (convId === null) {
          let resolvedPersonaId: number | null = null;
          if (body.personaId !== undefined && body.personaId !== null) {
            const p = await storage.getPersona(Number(body.personaId));
            if (!p) return publicError(res, 404, "Persona not found", requestId);
            resolvedPersonaId = p.id;
          } else if (body.agent) {
            const result: any = await db.execute(sql`
              SELECT id FROM personas WHERE is_active = true AND LOWER(name) = LOWER(${body.agent}) LIMIT 1
            `);
            const rows = (result.rows || result) as any[];
            if (rows.length === 0) return publicError(res, 404, "Agent not found", requestId);
            resolvedPersonaId = rows[0].id;
          } else {
            const active = await storage.getActivePersona();
            resolvedPersonaId = active?.id ?? null;
          }
          const settings = await storage.getSettings();
          const conv = await storage.createConversation({
            title: `AG-UI: ${task.slice(0, 60)}${task.length > 60 ? "…" : ""}`,
            model: body.model || settings?.defaultModel || DEFAULT_CHAT_MODEL_ID,
            thinking: true,
            thinkingLevel: "auto",
            personaId: resolvedPersonaId,
            tenantId,
          });
          convId = conv.id;
        }

        const threadId = makeAguiThreadId(convId);
        const runId = body.runId?.trim() || `run-${requestId}`;
        const messageId = `msg-${requestId}`;

        // Open the SSE stream. Keepalive comments while the turn runs so
        // proxies don't kill the idle connection.
        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.flushHeaders?.();
        // Client-disconnect tracking: the turn is allowed to finish (result
        // persists to the conversation for the poll endpoint), but we stop
        // keepalives and skip the event replay once the socket is gone.
        let clientGone = false;
        req.on("close", () => { clientGone = true; });
        const keepalive = setInterval(() => {
          if (clientGone) { clearInterval(keepalive); return; }
          try { res.write(`: keepalive\n\n`); } catch (e) { console.warn("[silent-catch] api-v1 agui keepalive:", (e as any)?.message ?? e); }
        }, 15_000);

        const timeout = Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, body.timeoutMs || DEFAULT_TIMEOUT_MS));
        let timeoutHandle: NodeJS.Timeout | null = null;
        const raced = await Promise.race([
          processMessage(convId, task, { tenantId, source: "api-v1" })
            .then((r) => ({ ok: true as const, r }))
            .catch((err) => {
              console.error(`[agui] [${requestId}] run error conv ${convId}:`, err?.message || err);
              return { ok: true as const, r: null, error: true as const };
            }),
          new Promise<{ ok: false }>((resolve) => {
            timeoutHandle = setTimeout(() => resolve({ ok: false }), timeout);
          }),
        ]).finally(() => {
          clearInterval(keepalive);
          if (timeoutHandle) clearTimeout(timeoutHandle);
        });

        const writeEvent = (e: any) => {
          if (clientGone) return;
          try { res.write(encodeAguiSse(e)); } catch (e) { console.warn("[silent-catch] api-v1 agui write:", (e as any)?.message ?? e); }
        };

        if (!(raced as any).ok) {
          writeEvent({ type: "RUN_STARTED", threadId, runId });
          writeEvent({ type: "RUN_ERROR", message: `Run did not complete within ${timeout}ms. Poll /api/v1/conversations/${convId} for the result.`, code: "TIMEOUT" });
          return res.end();
        }
        if ((raced as any).error || !(raced as any).r) {
          writeEvent({ type: "RUN_STARTED", threadId, runId });
          writeEvent({ type: "RUN_ERROR", message: "Run failed during execution.", code: "RUN_FAILED" });
          return res.end();
        }

        const r = (raced as any).r;
        for (const e of buildTurnEvents({ threadId, runId, messageId, response: r.response || "", toolsUsed: r.toolsUsed })) {
          writeEvent(e);
        }
        return res.end();
      } catch (err: any) {
        console.error(`[agui] [${requestId}] error:`, err?.message || err);
        if (res.headersSent) {
          try { res.write(`data: ${JSON.stringify({ type: "RUN_ERROR", message: "Internal error", code: "INTERNAL" })}\n\n`); } catch (e) { console.warn("[silent-catch] api-v1 agui error-write:", (e as any)?.message ?? e); }
          return res.end();
        }
        return publicError(res, 500, "AG-UI run failed", requestId);
      }
    },
  );

  // ─────────────────────────────────────────────────────────────────────
  // GET /api/v1/conversations/:id — poll for the latest assistant reply
  //
  // Returns:
  //   { conversationId, status, lastUserMessage, lastAssistantMessage,
  //     messageCount, updatedAt }
  // Marked API-origin runs report durable registered/active/complete/failed
  // state. Unmarked legacy conversations retain the assistant-message heuristic.
  //   - marked API conversations use their durable API-turn state (including "failed")
  //   - unmarked legacy conversations retain the assistant-message heuristic below
  // ─────────────────────────────────────────────────────────────────────
  app.get(
    "/api/v1/conversations/:id",
    authMiddleware,
    requireApiKeyOnly,
    async (req: Request, res: Response) => {
      const requestId = newRequestId();
      const tenantId = getTenantFromRequest(req);
      if (!tenantId) return publicError(res, 401, "Authentication required", requestId);
      const conversationId = parseInt(req.params.id as string);
      if (!Number.isFinite(conversationId) || conversationId <= 0) {
        return publicError(res, 400, "Invalid conversation id", requestId);
      }

      try {
        const conv = await storage.getConversation(conversationId, tenantId);
        if (!conv) return publicError(res, 404, "Conversation not found", requestId);
        if (conv.tenantId !== tenantId) {
          // Identical message to 404 to avoid existence-leak via timing/error diff
          return publicError(res, 404, "Conversation not found", requestId);
        }

        const result: any = await db.execute(sql`
          SELECT m.id, m.role, m.content, m.created_at
          FROM messages m
          JOIN conversations c ON c.id = m.conversation_id
          WHERE m.conversation_id = ${conversationId}
            AND c.tenant_id = ${tenantId}
            AND m.tenant_id = ${tenantId}
          ORDER BY m.id DESC
          LIMIT 50
        `);
        const rows = ((result.rows || result) as any[]).reverse();

        const lastUser = [...rows].reverse().find((m) => m.role === "user") || null;
        const lastAssistant = [...rows].reverse().find((m) => m.role === "assistant") || null;

        let status: "pending" | "running" | "complete" | "failed" = "pending";
        const sparkLine = await apiV1ConversationRuns();
        const isMarkedApiConversation = await sparkLine.isApiV1Conversation(tenantId, conversationId);
        let failureReason: string | null = null;
        let failedAt: Date | null = null;
        let completedReply: string | null = null;
        let servedModel: string | null = null;
        let resolvedModel: string | null = null;
        if (isMarkedApiConversation) {
          const runStatus = await sparkLine.getApiV1TurnStatus(tenantId, conversationId);
          if (runStatus?.status === "complete") {
            servedModel = runStatus.observedModel;
            resolvedModel = runStatus.resolvedModel;
          }
          if (runStatus?.status === "idle") status = "pending";
          else if (runStatus?.status === "running") status = "running";
          else if (runStatus?.status === "complete") status = "complete";
          else if (runStatus?.status === "failed") status = "failed";
          else return publicError(res, 500, "Conversation run status unavailable", requestId);
          failureReason = runStatus.reason;
          failedAt = runStatus.failedAt;
          completedReply = runStatus.completedReply;
        } else if (lastAssistant) {
          // Heuristic: assistant message > 1s old AND non-empty = complete.
          // Streaming partials get updated rapidly; if it hasn't changed in 1s it's done.
          const ageMs = Date.now() - new Date(lastAssistant.created_at).getTime();
          const hasContent = lastAssistant.content && lastAssistant.content.trim().length > 0;
          status = hasContent && ageMs > 1000 ? "complete" : "running";
        }

        const outcome = formatSparkLinePollOutcome(status, {
          completedReply, reason: failureReason, failedAt,
        }, lastAssistant, isMarkedApiConversation);
        res.json({
          conversationId,
          status,
          title: conv.title,
          personaId: conv.personaId,
          model: servedModel || resolvedModel || conv.model,
          modelPreference: conv.model,
          observedModel: servedModel,
          resolvedModel,
          modelEvidence: servedModel ? "provider_reported" : resolvedModel ? "route_resolved" : "saved_preference_only",
          modelMetadataNote: "Only provider_reported identifies a model from an inference response. Historical saved preferences and route selection are not served-model proof.",
          lastUserMessage: lastUser
            ? { id: lastUser.id, content: lastUser.content, createdAt: lastUser.created_at }
            : null,
          ...outcome,
          messageCount: rows.length,
          requestId,
        });
      } catch (err: any) {
        console.error(`[api-v1] [${requestId}] conversation poll error:`, err?.message || err);
        publicError(res, 500, "Failed to fetch conversation", requestId);
      }
    },
  );

  // ─────────────────────────────────────────────────────────────────────
  // POST /api/v1/a2a — inbound A2A (Agent2Agent) task acceptance (Kimi K3 #4).
  //
  // The Agent Card at /.well-known/agent.json advertised the platform to
  // A2A-compliant peers, but there was no protocol-native way for a peer to
  // actually SUBMIT work — external agents had to learn our bespoke
  // /api/v1/agents/dispatch dialect. This endpoint closes that loop with a
  // minimal JSON-RPC 2.0 A2A surface:
  //   - method "message/send"  → creates a conversation, fire-and-forget
  //     processMessage, returns an A2A Task object (state: "submitted")
  //   - method "tasks/get"     → maps our conversation poll onto the A2A
  //     Task shape ("working" | "completed")
  //
  // Auth: same vc_* Bearer key as the rest of /api/v1 (chat scope). The
  // taskId IS the conversation id — tenant-scoped on every lookup, so a
  // foreign taskId 404s exactly like the poll endpoint (no existence leak).
  // ─────────────────────────────────────────────────────────────────────
  const A2A_JSONRPC_VERSION = "2.0";
  const a2aRpcSchema = z.object({
    jsonrpc: z.literal("2.0"),
    id: z.union([z.string().max(200), z.number()]).nullable().optional(),
    method: z.enum(["message/send", "tasks/get"]),
    params: z.record(z.string(), z.any()).optional(),
  });

  function a2aError(res: Response, rpcId: string | number | null, code: number, message: string) {
    // JSON-RPC errors ride a 200 per spec; auth/transport failures use HTTP codes upstream.
    return res.json({ jsonrpc: A2A_JSONRPC_VERSION, id: rpcId ?? null, error: { code, message } });
  }

  app.post(
    "/api/v1/a2a",
    authMiddleware,
    requireApiKeyOnly,
    async (req: Request, res: Response) => {
      const requestId = newRequestId();
      const tenantId = getTenantFromRequest(req);
      if (!tenantId) return publicError(res, 401, "Authentication required", requestId);

      const parsed = a2aRpcSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return a2aError(res, (req.body as any)?.id ?? null, -32600, "Invalid Request: expected JSON-RPC 2.0 with method 'message/send' or 'tasks/get'");
      }
      const { id: rpcId = null, method, params = {} } = parsed.data;

      try {
        if (method === "message/send") {
          // A2A Message: { message: { role, parts: [{ kind: "text", text }] } }
          const message = (params as any).message;
          const parts: any[] = Array.isArray(message?.parts) ? message.parts : [];
          const text = parts
            .filter((p) => p && (p.kind === "text" || p.type === "text") && typeof p.text === "string")
            .map((p) => p.text)
            .join("\n")
            .trim();
          if (!text) return a2aError(res, rpcId, -32602, "Invalid params: message.parts must contain at least one non-empty text part");
          if (text.length > MAX_TASK_LEN) return a2aError(res, rpcId, -32602, `Invalid params: message text exceeds ${MAX_TASK_LEN} chars`);

          // Optional skill routing: metadata.skillId matching a persona slug
          // from the Agent Card (e.g. "felix", "chief-of-staff").
          // DESIGN: persona lookup is intentionally platform-GLOBAL (no tenant
          // filter) — personas are a shared platform surface advertised on the
          // public Agent Card; tenant isolation applies to the conversation/
          // message rows created below, not to persona identity resolution.
          let resolvedPersonaId: number | null = null;
          const skillId = String((params as any).metadata?.skillId || message?.metadata?.skillId || "").trim();
          if (skillId) {
            const result: any = await db.execute(sql`
              SELECT id FROM personas
              WHERE is_active = true
                AND LOWER(REGEXP_REPLACE(name, '[^a-zA-Z0-9]+', '-', 'g')) = LOWER(${skillId})
              LIMIT 1
            `);
            const rows = (result.rows || result) as any[];
            if (rows.length > 0) resolvedPersonaId = rows[0].id;
          }
          if (resolvedPersonaId === null) {
            const active = await storage.getActivePersona();
            resolvedPersonaId = active?.id ?? null;
          }

          const settings = await storage.getSettings();
          const conv = await storage.createConversation({
            title: `A2A: ${text.slice(0, 60)}${text.length > 60 ? "…" : ""}`,
            model: settings?.defaultModel || DEFAULT_CHAT_MODEL_ID,
            thinking: true,
            thinkingLevel: "auto",
            personaId: resolvedPersonaId,
            tenantId,
          });

          const sparkLine = await apiV1ConversationRuns();
          await sparkLine.registerA2ATask(tenantId, conv.id);
          processMessage(conv.id, text, { tenantId, source: "a2a" }).then(async () => {
            await sparkLine.finishA2ATask(tenantId, conv.id, "a2a_complete");
          }).catch(async (err) => {
            console.error(`[api-v1] [${requestId}] a2a message/send error conv ${conv.id}:`, err?.message || err);
            await sparkLine.finishA2ATask(tenantId, conv.id, "a2a_failed",
              getFelixExpertFailureReason(err) ?? "processing_error").catch((persistErr) => {
                console.error(`[api-v1] [${requestId}] a2a failure persistence error conv ${conv.id}:`, persistErr);
              });
          });

          return res.json({
            jsonrpc: A2A_JSONRPC_VERSION,
            id: rpcId,
            result: {
              id: String(conv.id),
              contextId: String(conv.id),
              status: { state: "submitted", timestamp: new Date().toISOString() },
              kind: "task",
              metadata: { pollMethod: "tasks/get", requestId },
            },
          });
        }

        // tasks/get — { id: "<taskId>" }
        const taskIdRaw = String((params as any).id ?? "").trim();
        const conversationId = parseInt(taskIdRaw, 10);
        if (!Number.isFinite(conversationId) || conversationId <= 0) {
          return a2aError(res, rpcId, -32602, "Invalid params: id must be a task id returned by message/send");
        }
        const conv = await storage.getConversation(conversationId, tenantId);
        if (!conv || conv.tenantId !== tenantId) {
          return a2aError(res, rpcId, -32001, "Task not found");
        }
        const sparkLine = await apiV1ConversationRuns();
        const a2aRun = await sparkLine.getA2ATaskStatus(tenantId, conversationId);
        if (!a2aRun) return a2aError(res, rpcId, -32001, "Task not found");
        const result: any = await db.execute(sql`
          SELECT m.role, m.content, m.created_at
          FROM messages m
          JOIN conversations c ON c.id = m.conversation_id
          WHERE m.conversation_id = ${conversationId}
            AND c.tenant_id = ${tenantId}
            AND m.tenant_id = ${tenantId}
            AND m.role = 'assistant'
          ORDER BY m.id DESC
          LIMIT 1
        `);
        const lastAssistant = ((result.rows || result) as any[])[0] || null;
        const state: "working" | "completed" | "failed" = a2aRun.status === "a2a_failed"
          ? "failed" : a2aRun.status === "a2a_complete" ? "completed" : "working";
        return res.json({
          jsonrpc: A2A_JSONRPC_VERSION,
          id: rpcId,
          result: {
            id: String(conversationId),
            contextId: String(conversationId),
            status: { state, timestamp: new Date().toISOString(),
              ...(state === "failed" ? { message: { role: "agent", parts: [{ kind: "text", text: a2aRun.reason || "processing_error" }] } } : {}),
            },
            kind: "task",
            artifacts: state === "completed" && lastAssistant
              ? [{
                  artifactId: `msg-${conversationId}`,
                  parts: [{ kind: "text", text: String(lastAssistant.content) }],
                }]
              : [],
          },
        });
      } catch (err: any) {
        console.error(`[api-v1] [${requestId}] a2a error:`, err?.message || err);
        return a2aError(res, rpcId, -32603, "Internal error");
      }
    },
  );

  // ─────────────────────────────────────────────────────────────────────
  // GET /api/v1/video/templates — list wellness / [Your Product] video templates
  // Public to any authenticated key (read or chat scope).
  // ─────────────────────────────────────────────────────────────────────
  app.get(
    "/api/v1/video/templates",
    authMiddleware,
    requireApiKeyOnly,
    async (_req: Request, res: Response) => {
      const requestId = newRequestId();
      try {
        const meta = (wellnessTemplates as any)._meta;
        const templates = Object.entries(wellnessTemplates as any)
          .filter(([k]) => !k.startsWith("_"))
          .map(([id, t]: [string, any]) => ({
            id,
            name: t.name,
            description: t.description,
            estimatedSeconds: t.estimatedSeconds,
            sceneCount: t.scenes?.length || 0,
            resolution: t.resolution,
            fillVariables: t.fillVariables || {},
          }));
        res.json({ meta, templates, requestId });
      } catch (err: any) {
        console.error(`[api-v1] [${requestId}] templates error:`, err?.message || err);
        publicError(res, 500, "Failed to load templates", requestId);
      }
    },
  );

  // ─────────────────────────────────────────────────────────────────────
  // POST /api/v1/agents/produce-video — render a video from a template
  // OR fully-custom scenes. Hard-capped to keep per-call cost predictable.
  //
  // Body shapes (one of):
  //   { template: "coaching_tip_60s", variables: { topic, hook, why, ... },
  //     voiceProvider?, voice?, emailTo?, dryRun? }
  //   { customScenes: [{ title, narration, imagePrompt }, ...],
  //     title: "...", voiceProvider?, voice?, resolution?, emailTo?, dryRun? }
  //
  // dryRun=true returns the cost estimate WITHOUT rendering — recommended
  // for external agents to check before committing.
  // ─────────────────────────────────────────────────────────────────────
  const produceVideoSchema = z
    .object({
      template: z.string().trim().max(80).optional(),
      variables: z.record(z.string(), z.string().max(MAX_NARRATION_CHARS)).optional(),
      customScenes: z
        .array(
          z.object({
            title: z.string().trim().max(MAX_TITLE_LEN).optional(),
            narration: z.string().trim().max(MAX_NARRATION_CHARS).optional(),
            imagePrompt: z.string().trim().max(MAX_IMAGE_PROMPT_CHARS).optional(),
            durationOverride: z.number().min(1).max(30).optional(),
          }),
        )
        .max(MAX_VIDEO_SCENES)
        .optional(),
      title: z.string().trim().max(MAX_TITLE_LEN).optional(),
      voiceProvider: z.enum(ALLOWED_VOICE_PROVIDERS).optional(),
      voice: z.string().trim().max(80).optional(),
      resolution: z.enum(ALLOWED_VIDEO_RESOLUTIONS).optional(),
      emailTo: z.string().trim().email().max(200).optional(),
      dryRun: z.boolean().optional(),
    })
    .refine((d) => d.template || (d.customScenes && d.customScenes.length > 0), {
      message: "Provide either 'template' or non-empty 'customScenes'",
    });

  app.post(
    "/api/v1/agents/produce-video",
    authMiddleware,
    requireApiKeyOnly,
    async (req: Request, res: Response) => {
      const requestId = newRequestId();
      const tenantId = getTenantFromRequest(req);
      if (!tenantId) {
        publicError(res, 401, "Authentication required", requestId);
        return;
      }

      const parsed = produceVideoSchema.safeParse(req.body || {});
      if (!parsed.success) {
        publicError(res, 400, parsed.error.issues[0]?.message || "Invalid request", requestId);
        return;
      }
      const body = parsed.data;

      // Resolve scenes — either from template + variable substitution, or from customScenes
      let scenes: Array<{ title?: string; narration?: string; imagePrompt?: string; durationOverride?: number }> = [];
      let title = body.title || "Untitled Video";
      let resolution: "720p" | "1080p" = body.resolution || "1080p";
      let kenBurns = true;
      let kenBurnsIntensity = 1.12;
      let crossfadeMs = 400;
      let introText: string | undefined;
      let outroText: string | undefined;

      if (body.template) {
        const tpl: any = (wellnessTemplates as any)[body.template];
        if (!tpl || body.template.startsWith("_")) {
          publicError(res, 400, `Unknown template '${body.template}'. Call GET /api/v1/video/templates to list options.`, requestId);
          return;
        }
        const vars = body.variables || {};
        const fill = (s: string | undefined): string | undefined => {
          if (!s) return s;
          return s.replace(/\{\{(\w+)\}\}/g, (_m, k) => (vars[k] !== undefined ? String(vars[k]) : `{{${k}}}`));
        };
        scenes = (tpl.scenes || []).map((s: any) => ({
          title: fill(s.title),
          narration: fill(s.narration),
          imagePrompt: fill(s.imagePrompt),
          durationOverride: s.durationOverride,
        }));
        title = body.title || fill(tpl.introText) || tpl.name || "Untitled Video";
        resolution = (body.resolution || tpl.resolution || "1080p") as "720p" | "1080p";
        kenBurns = tpl.kenBurns ?? true;
        kenBurnsIntensity = tpl.kenBurnsIntensity ?? 1.12;
        crossfadeMs = tpl.crossfadeMs ?? 400;
        introText = fill(tpl.introText);
        outroText = fill(tpl.outroText);
      } else if (body.customScenes) {
        scenes = body.customScenes;
      }

      if (scenes.length === 0) {
        publicError(res, 400, "No scenes resolved from request", requestId);
        return;
      }
      if (scenes.length > MAX_VIDEO_SCENES) {
        publicError(res, 400, `Scene count ${scenes.length} exceeds cap ${MAX_VIDEO_SCENES}`, requestId);
        return;
      }

      // Validate any unfilled placeholders left in narration (catches caller bugs early)
      const unfilled = scenes
        .map((s, i) => ({ i, m: s.narration?.match(/\{\{\w+\}\}/g) }))
        .filter((x) => x.m && x.m.length > 0);
      if (unfilled.length > 0) {
        publicError(
          res,
          400,
          `Unfilled template variables in scene ${unfilled[0].i + 1}: ${unfilled[0].m!.join(", ")}. Provide them in 'variables'.`,
          requestId,
        );
        return;
      }

      const voiceProvider = body.voiceProvider || (wellnessTemplates as any)._meta?.voiceDefault?.voiceProvider || "openai";
      const voice = body.voice || (wellnessTemplates as any)._meta?.voiceDefault?.voice || "onyx";

      const estimatedCostUsd = estimateVideoCostUsd(scenes, voiceProvider);
      const estimatedSeconds = scenes.reduce((acc, s) => {
        if (s.durationOverride) return acc + s.durationOverride;
        const words = (s.narration || "").split(/\s+/).filter(Boolean).length;
        return acc + Math.max(3, words / 2.5);
      }, 0);

      // Dry-run: return estimate without rendering
      if (body.dryRun) {
        res.json({
          ok: true,
          dryRun: true,
          estimate: {
            scenes: scenes.length,
            estimatedSeconds: Math.round(estimatedSeconds),
            estimatedCostUsd,
            resolution,
            voiceProvider,
            voice,
          },
          requestId,
        });
        return;
      }

      console.log(`[api-v1] [${requestId}] produce-video tenant=${tenantId} template=${body.template || "custom"} scenes=${scenes.length} est=$${estimatedCostUsd}`);

      try {
        const { produceVideo } = await import("../mpeg-engine");
        const result = await produceVideo({
          title,
          scenes,
          voice,
          voiceProvider: voiceProvider as "openai" | "elevenlabs",
          resolution,
          kenBurns,
          kenBurnsIntensity,
          transition: "fade",
          crossfadeMs,
          introText,
          outroText,
          tenantId,
          emailTo: body.emailTo,
          uploadToDrive: true,
        });

        if (!result.success) {
          publicError(res, 500, `Video render failed: ${result.error || "unknown"}`, requestId);
          return;
        }

        res.json({
          ok: true,
          requestId,
          template: body.template || null,
          title,
          driveUrl: result.driveUrl || null,
          filePath: result.filePath || null,
          durationSeconds: result.durationSeconds,
          sizeBytes: result.sizeBytes,
          scenesProcessed: result.scenesProcessed,
          estimatedCostUsd,
          steps: result.steps,
        });
      } catch (err: any) {
        console.error(`[api-v1] [${requestId}] produce-video error:`, err?.message || err);
        publicError(res, 500, "Video render failed", requestId);
      }
    },
  );
}
