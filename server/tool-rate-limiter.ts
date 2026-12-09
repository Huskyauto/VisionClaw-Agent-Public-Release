import { db } from "./db";
import { sql } from "drizzle-orm";
import { ADMIN_TENANT_ID } from "./auth";

interface RateLimitConfig {
  maxPerMinute: number;
  maxPerHour: number;
  maxPerDay: number;
}

const EXPENSIVE_TOOLS: Record<string, RateLimitConfig> = {
  deep_research:        { maxPerMinute: 1, maxPerHour: 5,  maxPerDay: 15 },
  // R125+129 follow-up — evidence-docket assembly fans out to many tenant-scoped
  // DB queries + markdown/HTML render and is registered very_slow; throttle to
  // match deep_research so it can't be hammered from any persona surface.
  generate_evidence_docket: { maxPerMinute: 1, maxPerHour: 5, maxPerDay: 20 },
  // Simulation Sandbox (S4) — sandbox_run's model-swap corpora spend real LLM
  // budget ($5/run cap) and a run can take minutes; throttle hard so it can't
  // be hammered even by a trusted persona in a loop.
  sandbox_run: { maxPerMinute: 1, maxPerHour: 4, maxPerDay: 12 },
  // Verified Revenue Missions (S5a) — draft_experiment fans out a Gmail harvest
  // + an LLM ICP-filter/drafting pass. Owner-only + trusted-only already, but
  // throttle so a looping agent can't hammer the Gmail API or pile up
  // awaiting_approval packets faster than a human could ever review them.
  revenue_mission_draft_experiment: { maxPerMinute: 1, maxPerHour: 4, maxPerDay: 10 },
  // R125+45 — generate_design_doc fans out to external fetches + a synthesis LLM
  // pass under a 90s deadline and is ALWAYS_INCLUDE (reachable from every persona,
  // incl. low-trust/public surfaces). Without an explicit cap it fell to the
  // default 10/min — a cost/abuse gap. Throttle to match deep_research.
  generate_design_doc:  { maxPerMinute: 1, maxPerHour: 5,  maxPerDay: 20 },
  // R109 — Monid is paid-per-call against an org-level API key shared across all tenants.
  // Without an explicit ceiling a runaway agent could burn org credit fast; throttle hard.
  // discover/inspect are catalog reads (cheap, but still external HTTP); run is the spender.
  monid_run:            { maxPerMinute: 2, maxPerHour: 10, maxPerDay: 50 },
  monid_discover:       { maxPerMinute: 5, maxPerHour: 30, maxPerDay: 150 },
  monid_inspect:        { maxPerMinute: 8, maxPerHour: 40, maxPerDay: 200 },
  ensemble_query:       { maxPerMinute: 2, maxPerHour: 10, maxPerDay: 30 },
  // R74.13z-bis: each recursive_synthesize run can fan out to 50 sub-calls and
  // hold the modelfarm semaphore for ~30-90s. Free-tier today, but throttle
  // matches deep_research to keep the platform responsive if many personas
  // reach for it at once.
  recursive_synthesize: { maxPerMinute: 1, maxPerHour: 5,  maxPerDay: 15 },
  produce_video:        { maxPerMinute: 1, maxPerHour: 3,  maxPerDay: 10 },
  // R110.6 — bumped from 2/10/30 (set when ElevenLabs was primary and expensive).
  // Fish Audio s2-pro is now primary (R110.3) at ~$0.001/scene with ~10 req/s
  // headroom. Old limits made `mpeg_produce_parallel` impossible: a 6-scene video
  // fired 6 parallel TTS calls, only 2 won the per-minute slot, the other 4
  // failed instantly with "Rate limit: generate_audio called 2/2 times" (Bob's
  // 2026-05-10 BWB build hit this — Fish was working perfectly, our own quota
  // killed it). New limits support 4-worker parallel chapters * ~10 scenes
  // each in a single video. Aggregate hourly/daily budget keeps a runaway
  // agent from burning Fish credit unsupervised.
  generate_audio:       { maxPerMinute: 60, maxPerHour: 600, maxPerDay: 2000 },
  // R110.9 — bumped from 1/5/15 (set when each render took 5+ min on the OLD
  // single-threaded encoder). Now ~30-90s per slideshow, and Felix legitimately
  // needs 2-3 retries when the first attempt hits a missing-image or a
  // transient ffmpeg burp. Old 1/min meant ANY retry forced a 49s wait, which
  // the agent surfaced to Bob as "RATE LIMITED — wait 49s" (2026-05-10
  // YouTube intro build hit this — first attempt failed on missing slide
  // image, agent couldn't even retry to recover). New limits give breathing
  // room for retries + parallel chapter assembly without enabling abuse.
  create_slideshow_video: { maxPerMinute: 10, maxPerHour: 60, maxPerDay: 200 },
  browser:              { maxPerMinute: 3, maxPerHour: 20, maxPerDay: 60 },
  firecrawl_crawl:      { maxPerMinute: 2, maxPerHour: 10, maxPerDay: 40 },
  firecrawl_scrape:     { maxPerMinute: 5, maxPerHour: 30, maxPerDay: 100 },
  scrapling_scrape:     { maxPerMinute: 5, maxPerHour: 30, maxPerDay: 100 },
  multi_source_collect: { maxPerMinute: 2, maxPerHour: 15, maxPerDay: 50 },
  orchestrate:          { maxPerMinute: 1, maxPerHour: 5,  maxPerDay: 20 },
  plan_and_execute:     { maxPerMinute: 1, maxPerHour: 5,  maxPerDay: 20 },
  debate:               { maxPerMinute: 1, maxPerHour: 5,  maxPerDay: 15 },
  tree_of_thought:      { maxPerMinute: 1, maxPerHour: 5,  maxPerDay: 15 },
  analyze_pdf:          { maxPerMinute: 3, maxPerHour: 15, maxPerDay: 50 },
  web_search:           { maxPerMinute: 8, maxPerHour: 40, maxPerDay: 150 },
  web_fetch:            { maxPerMinute: 8, maxPerHour: 40, maxPerDay: 150 },
  // CMMC prospecting makes a bounded SAM.gov batch plus CAGE verifications;
  // rate-limit runs so a caller cannot multiply that fixed external budget.
  discover_cmmc_prospects: { maxPerMinute: 1, maxPerHour: 5, maxPerDay: 20 },
  lookup_sam_company_cage: { maxPerMinute: 1, maxPerHour: 10, maxPerDay: 40 },
  lookup_sam_exact_company: { maxPerMinute: 1, maxPerHour: 10, maxPerDay: 40 },
  finance_news:         { maxPerMinute: 3, maxPerHour: 15, maxPerDay: 60 },
  finance_stock_price:  { maxPerMinute: 5, maxPerHour: 30, maxPerDay: 100 },
  finance_stock_search: { maxPerMinute: 5, maxPerHour: 20, maxPerDay: 80 },
  finance_market_overview: { maxPerMinute: 3, maxPerHour: 12, maxPerDay: 40 },
  forecast_ticker:      { maxPerMinute: 4, maxPerHour: 20, maxPerDay: 60 },
  // R74.13y: surfaced by tool-registry audit after fixing the require()-in-ESM
  // bug that had silently disabled the very_slow coverage check. Both are
  // very_slow tools (cross_critique runs an N-way LLM ensemble; video_transcribe_words
  // runs Whisper word-level transcription) — without explicit limits they were
  // falling through to DEFAULT_LIMIT (10/min) which is way too generous.
  cross_critique:       { maxPerMinute: 1, maxPerHour: 5,  maxPerDay: 15 },
  video_transcribe_words: { maxPerMinute: 1, maxPerHour: 3, maxPerDay: 10 },
  analyze_portfolio:    { maxPerMinute: 3, maxPerHour: 15, maxPerDay: 40 },
  // R110.7 — bumped from 2/10/30 (architect-flagged HIGH). mpeg-engine fans out
  // 4 parallel image bakes (MAX_PARALLEL_IMAGES=4) plus best-of-N hero candidates
  // (default 3) per scene. Old limit silently forced fallback-image quality
  // collapse on any video with >2 scenes. New limits sized for ~20-scene video.
  generate_social_image: { maxPerMinute: 30, maxPerHour: 300, maxPerDay: 1000 },
  // Round 23 architect-flagged: very_slow tools that lacked explicit limits
  mpeg_produce:                 { maxPerMinute: 1, maxPerHour: 3,  maxPerDay: 10 },
  mpeg_produce_parallel:        { maxPerMinute: 1, maxPerHour: 3,  maxPerDay: 10 },
  // R110.7 — architect-flagged: heavy orchestration endpoints had no explicit
  // limits (fell through to DEFAULT_LIMIT 10/min — way too generous for tools
  // that spawn long background workers).
  start_video_job:              { maxPerMinute: 1, maxPerHour: 3,  maxPerDay: 10 },
  finalize_video:               { maxPerMinute: 2, maxPerHour: 8,  maxPerDay: 20 },
  build_presentation_distributed: { maxPerMinute: 1, maxPerHour: 4, maxPerDay: 12 },
  create_slides:                { maxPerMinute: 2, maxPerHour: 8,  maxPerDay: 25 },
  run_supervisor:               { maxPerMinute: 2, maxPerHour: 10, maxPerDay: 30 },
  delegate_task:                { maxPerMinute: 5, maxPerHour: 30, maxPerDay: 100 },
  google_workspace:             { maxPerMinute: 3, maxPerHour: 15, maxPerDay: 50 },
  // R98.27.5 — deliver_product reclassified normal→very_slow (architect HIGH).
  // Wraps deliverDigitalProduct(): Drive upload + retry + email; legitimately
  // 30-90s per call. Throttle matches generate_audio (downstream of most
  // deliveries) so a runaway agent can't queue 100 deliveries in a minute.
  deliver_product:              { maxPerMinute: 2, maxPerHour: 15, maxPerDay: 50 },
  // R98.25 — surfaced by startup tool-registry audit. run_ab_eval fans out
  // configs.length × runs_per_config LLM calls plus N grade_deliverable runs.
  // Default 4 configs × 3 runs = 24 LLM calls per invocation; throttle hard.
  run_ab_eval:                  { maxPerMinute: 1, maxPerHour: 3,  maxPerDay: 10 },
  // R98.25.1+sec — Architect HIGH (whole-app review pass 2): propose_skill is
  // writable by any authenticated/agent caller and inserts a row into
  // proposed_skills with no per-tenant ceiling. Repeated invocation could fill
  // the review queue / DB. Each row is length-capped at insert (server/tools.ts
  // ~L15701-L15723) but row-count was unbounded. Cap to 5 proposals/min, 20/hr,
  // 60/day per tenant. Genuine skill emission is rare; this is plenty.
  propose_skill:                { maxPerMinute: 5, maxPerHour: 20, maxPerDay: 60 },
  // R125+14+sec4 — surfaced by the startup tool-registry very_slow audit (both
  // were falling through to DEFAULT_LIMIT 10/min, far too generous).
  // jury_triage runs a 3-frontier-model vote (~5x the cost of a normal call per
  // replit.md); bwb_weekly_build kicks off a full weekly Built-With-Bob video
  // render. Both are heavy + rare — throttle hard.
  jury_triage:                  { maxPerMinute: 1, maxPerHour: 5,  maxPerDay: 15 },
  bwb_weekly_build:             { maxPerMinute: 1, maxPerHour: 2,  maxPerDay: 5  },
  // R125+52.41 — surfaced by the startup tool-registry very_slow audit (was
  // falling through to DEFAULT_LIMIT 10/min). second_opinion calls OpenRouter
  // Fusion (managed panel→judge→synthesize): metered (~$0.5/call), very_slow
  // (up to 90s on-demand / 45s auto), and owner-only under a HARD $25/day cap.
  // The atomic budget reserve already prevents overspend, but a per-minute cap
  // keeps a runaway on-demand caller from saturating the OpenRouter lane.
  second_opinion:               { maxPerMinute: 1, maxPerHour: 5,  maxPerDay: 20 },
  // venture_discovery is an owner-only, slow, networked 9-stage HITL business-
  // discovery loop whose live (dryRun:false) path spends against a HARD daily cap
  // (server/venture-discovery/budget.ts). The cap already prevents overspend, but
  // it's heavy + rare like jury_triage/bwb_weekly_build — throttle hard so a
  // runaway caller can't saturate the ideation/persona LLM lanes.
  venture_discovery:            { maxPerMinute: 1, maxPerHour: 5,  maxPerDay: 20 },
};

const HIGHER_LIMIT_TOOLS: Record<string, RateLimitConfig> = {
  project:   { maxPerMinute: 20, maxPerHour: 120, maxPerDay: 400 },
  exec:      { maxPerMinute: 15, maxPerHour: 80,  maxPerDay: 300 },
  read_file: { maxPerMinute: 20, maxPerHour: 120, maxPerDay: 400 },
};

// The owner tenant runs several specialist agents concurrently. The standard
// 40/hour web bucket was shared across every conversation, so one research run
// could starve unrelated report work. Keep the per-minute pacing guard, while
// sizing the aggregate owner ceiling for multiple bounded turns.
const OWNER_RESEARCH_LIMITS: Record<string, RateLimitConfig> = {
  web_fetch:  { maxPerMinute: 8, maxPerHour: 160, maxPerDay: 600 },
  web_search: { maxPerMinute: 8, maxPerHour: 120, maxPerDay: 500 },
};

const DEFAULT_LIMIT: RateLimitConfig = { maxPerMinute: 10, maxPerHour: 60, maxPerDay: 200 };

function resolveRateLimitConfig(tenantId: number, toolName: string): RateLimitConfig {
  if (tenantId === ADMIN_TENANT_ID && OWNER_RESEARCH_LIMITS[toolName]) {
    return OWNER_RESEARCH_LIMITS[toolName];
  }
  return EXPENSIVE_TOOLS[toolName] || HIGHER_LIMIT_TOOLS[toolName] || DEFAULT_LIMIT;
}

interface UsageEntry {
  timestamp: number;
}

const usageCache = new Map<string, UsageEntry[]>();

const CLEANUP_INTERVAL_MS = 300_000;
let lastCleanup = Date.now();

function cleanupStaleEntries(): void {
  const now = Date.now();
  if (now - lastCleanup < CLEANUP_INTERVAL_MS) return;
  lastCleanup = now;

  const dayAgo = now - 86_400_000;
  for (const [key, entries] of usageCache) {
    const filtered = entries.filter(e => e.timestamp > dayAgo);
    if (filtered.length === 0) {
      usageCache.delete(key);
    } else {
      usageCache.set(key, filtered);
    }
  }
}

function getCacheKey(tenantId: number, toolName: string): string {
  return `${tenantId}:${toolName}`;
}

function countInWindow(entries: UsageEntry[], windowMs: number): number {
  const cutoff = Date.now() - windowMs;
  return entries.filter(e => e.timestamp > cutoff).length;
}

export type RateLimitWindow = "minute" | "hour" | "day";

export function checkToolRateLimit(
  tenantId: number,
  toolName: string
): { allowed: boolean; reason?: string; retryAfterMs?: number; window?: RateLimitWindow } {
  cleanupStaleEntries();

  const config = resolveRateLimitConfig(tenantId, toolName);
  const key = getCacheKey(tenantId, toolName);
  const entries = usageCache.get(key) || [];

  const lastMinute = countInWindow(entries, 60_000);
  if (lastMinute >= config.maxPerMinute) {
    const oldestInWindow = entries
      .filter(e => e.timestamp > Date.now() - 60_000)
      .sort((a, b) => a.timestamp - b.timestamp)[0];
    const retryAfterMs = oldestInWindow
      ? (oldestInWindow.timestamp + 60_000) - Date.now()
      : 60_000;
    return {
      allowed: false,
      reason: `Rate limit: "${toolName}" called ${lastMinute}/${config.maxPerMinute} times in the last minute. Wait ${Math.ceil(retryAfterMs / 1000)}s.`,
      retryAfterMs,
      window: "minute",
    };
  }

  const lastHour = countInWindow(entries, 3_600_000);
  if (lastHour >= config.maxPerHour) {
    return {
      allowed: false,
      reason: `Rate limit: "${toolName}" called ${lastHour}/${config.maxPerHour} times in the last hour. Try a different approach or wait.`,
      retryAfterMs: 300_000,
      window: "hour",
    };
  }

  const lastDay = countInWindow(entries, 86_400_000);
  if (lastDay >= config.maxPerDay) {
    return {
      allowed: false,
      reason: `Daily limit: "${toolName}" called ${lastDay}/${config.maxPerDay} times today. Use a different tool or wait until tomorrow.`,
      retryAfterMs: 3_600_000,
      window: "day",
    };
  }

  return { allowed: true };
}

// R125+138 — named alternate avenues per rate-limited tool. Each tool has its
// OWN per-tenant bucket AND a genuinely different external backend (Perplexity
// vs direct HTTP vs Firecrawl vs Rayobrowse vs Camofox), so spreading a big
// research batch across them is real parallel capacity, not limit evasion on
// one upstream. Front-loaded into the RATE LIMITED error so the agent learns
// the substitution at exactly the moment it needs it (buried doctrine loses to
// truncation — tool-description-routing lesson).
const RATE_LIMIT_ALTERNATES: Record<string, string> = {
  web_fetch: "firecrawl_scrape (separate limit, managed proxy), web_search (separate limit, Perplexity-backed), or stealth_browse/stealth_browse_camofox for hard pages",
  web_search: "web_fetch a known-good source directly, firecrawl_search, or deep_research for a big batched question",
  firecrawl_scrape: "web_fetch (separate limit, direct HTTP), or stealth_browse/stealth_browse_camofox",
  scrapling_scrape: "web_fetch or firecrawl_scrape when only the minute window is full; honor any domain Retry-After cooldown",
  multi_source_collect: "run fewer URLs and use the partial evidence already returned",
  firecrawl_crawl: "firecrawl_scrape individual key pages, or web_fetch them directly",
  browser: "web_fetch for static content, stealth_browse, or stealth_browse_camofox",
};
export function rateLimitAlternatesHint(toolName: string, window?: RateLimitWindow): string {
  // Hour/day are real SPEND CEILINGS — never steer the agent to sibling tools
  // to evade them (architect finding, 2026-08-08). Consolidate instead.
  if (window === "hour" || window === "day") {
    return " This is a hard usage ceiling — do NOT switch to sibling web tools just to keep the same lookup pattern going. Consolidate now: if this is CMMC prospecting, use discover_cmmc_prospects (the bounded official SAM.gov path). Otherwise stop research and finish, save, register, and deliver the best truthful report from evidence already collected; label any coverage gap instead of abandoning the deliverable.";
  }
  const alt = RATE_LIMIT_ALTERNATES[toolName];
  return alt
    ? ` Alternate avenues with SEPARATE limits: ${alt}. Spread the remaining lookups across them instead of waiting.`
    : " Use a different tool or approach instead.";
}

// PACE instead of KILL (Bob 2026-08-03, extended 2026-08-08 — Felix's research
// runs kept dying on web_fetch 8/8-per-minute via the GUARDED path, which
// lacked the pacing the dispatcher middleware already had). When only the
// per-MINUTE window is full (retryAfterMs small), wait once until a slot
// frees, then re-check and return that verdict. Hour/day caps still hard-deny
// — those are real spend ceilings, and a 5min-1hr sleep inside a tool call
// would wedge the executor. Bounded: single wait, ≤70s. Shared by BOTH
// enforcement points (guarded-tool-executor + tools middleware) so the
// behavior can't drift again.
export const PACE_MAX_WAIT_MS = 70_000;
/**
 * Drive workers share a tenant bucket. Reserve synchronously with the check:
 * check -> await -> record lets parallel readers all claim the same last slot.
 * This is pre-dispatch admission, never a retry of a physical Drive operation.
 * Process-local like usageCache; it makes no distributed admission claim.
 */
export async function reserveDriveToolUsage(
  tenantId: number,
  signal?: AbortSignal,
): Promise<ReturnType<typeof checkToolRateLimit> & { pacedMs?: number }> {
  const started = performance.now();
  let pacedMs = 0;
  while (true) {
    if (signal?.aborted) return { allowed: false, reason: "Execution cancelled" };
    if (pacedMs && performance.now() - started >= PACE_MAX_WAIT_MS) {
      return { allowed: false, window: "minute", reason: "Drive admission pacing deadline exceeded; retain partial work.",
        pacedMs: performance.now() - started };
    }
    // Check long windows first even when the minute window is also full.
    const entries = usageCache.get(getCacheKey(tenantId, "google_drive")) || [];
    const config = resolveRateLimitConfig(tenantId, "google_drive");
    for (const [window, ms, limit] of [
      ["day", 86_400_000, config.maxPerDay],
      ["hour", 3_600_000, config.maxPerHour],
    ] as const) {
      if (countInWindow(entries, ms) >= limit) {
        return { allowed: false, window, reason: `Drive ${window} usage ceiling reached; retain partial work.`, ...(pacedMs ? { pacedMs } : {}) };
      }
    }
    const verdict = checkToolRateLimit(tenantId, "google_drive");
    if (verdict.allowed) {
      // No await between this check and reservation, including after a wakeup.
      recordToolUsage(tenantId, "google_drive");
      return { allowed: true, ...(pacedMs ? { pacedMs } : {}) };
    }
    const waitMs = (verdict.retryAfterMs ?? Infinity) + 25;
    if (verdict.window !== "minute" || !Number.isFinite(waitMs) || waitMs <= 0 ||
        performance.now() - started + waitMs > PACE_MAX_WAIT_MS) {
      return { ...verdict, ...(pacedMs ? { pacedMs } : {}) };
    }
    await new Promise<void>(resolve => {
      const done = () => { clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); };
      const timer = setTimeout(done, waitMs);
      signal?.addEventListener("abort", done, { once: true });
      if (signal?.aborted) done();
    });
    pacedMs = performance.now() - started;
  }
}

export async function checkToolRateLimitPaced(
  tenantId: number,
  toolName: string,
  signal?: AbortSignal
): Promise<{ allowed: boolean; reason?: string; retryAfterMs?: number; window?: RateLimitWindow; pacedMs?: number }> {
  if (signal?.aborted) return { allowed: false, reason: "Execution cancelled" };
  let rl = checkToolRateLimit(tenantId, toolName);
  if (!rl.allowed && typeof rl.retryAfterMs === "number" && rl.retryAfterMs > 0 && rl.retryAfterMs <= PACE_MAX_WAIT_MS) {
    const waitMs = Math.min(rl.retryAfterMs + 250 + Math.floor(Math.random() * 500), PACE_MAX_WAIT_MS);
    console.warn(`[rate-limiter] PACING tool=${toolName} tenant=${tenantId} — minute window full, waiting ${waitMs}ms instead of failing (${rl.reason})`);
    if (signal?.aborted) return { allowed: false, reason: "Execution cancelled" };
    await new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); };
      const timer = setTimeout(done, waitMs);
      signal?.addEventListener("abort", done, { once: true });
      if (signal?.aborted) done();
    });
    if (signal?.aborted) return { allowed: false, reason: "Execution cancelled" };
    rl = checkToolRateLimit(tenantId, toolName);
    return { ...rl, pacedMs: waitMs };
  }
  return rl;
}

export function recordToolUsage(tenantId: number, toolName: string): void {
  const key = getCacheKey(tenantId, toolName);
  const entries = usageCache.get(key) || [];
  entries.push({ timestamp: Date.now() });
  usageCache.set(key, entries);
}

// R98.5+rl — Refund the most-recent usage entry. Use when a tool rejected
// the call at a pre-work validator (no TTS spend, no FFmpeg, no image gen)
// so the rate-limit slot doesn't get burned by quick fixable mistakes.
// Felix kept burning all 3 produce_video/hour slots on R98.5 validator
// rejections and had nothing left for the actual successful build.
export function refundToolUsage(tenantId: number, toolName: string): void {
  const key = getCacheKey(tenantId, toolName);
  const entries = usageCache.get(key) || [];
  if (entries.length === 0) return;
  // Remove the most recent entry (the one just recorded by the dispatcher).
  entries.sort((a, b) => a.timestamp - b.timestamp);
  entries.pop();
  if (entries.length === 0) usageCache.delete(key);
  else usageCache.set(key, entries);
}

export function getToolUsageStats(tenantId: number, toolName?: string): Record<string, { lastMinute: number; lastHour: number; lastDay: number; limit: RateLimitConfig }> {
  const stats: Record<string, { lastMinute: number; lastHour: number; lastDay: number; limit: RateLimitConfig }> = {};

  for (const [key, entries] of usageCache) {
    if (!key.startsWith(`${tenantId}:`)) continue;
    const tool = key.split(":")[1];
    if (toolName && tool !== toolName) continue;

    stats[tool] = {
      lastMinute: countInWindow(entries, 60_000),
      lastHour: countInWindow(entries, 3_600_000),
      lastDay: countInWindow(entries, 86_400_000),
      limit: resolveRateLimitConfig(tenantId, tool),
    };
  }

  return stats;
}

export function getRateLimitConfig(toolName: string, tenantId?: number): RateLimitConfig {
  return tenantId === undefined
    ? EXPENSIVE_TOOLS[toolName] || HIGHER_LIMIT_TOOLS[toolName] || DEFAULT_LIMIT
    : resolveRateLimitConfig(tenantId, toolName);
}

export function isExpensiveTool(toolName: string): boolean {
  return toolName in EXPENSIVE_TOOLS;
}

// R110.11 — exported snapshot of expensive tool names. Used by executeTool's
// fail-CLOSED backstop in server/tools.ts so the rate-limit posture survives
// limiter-module classifier failure (when isExpensiveTool itself can't run).
// Frozen array; mutate EXPENSIVE_TOOLS above and this re-derives on next load.
export const EXPENSIVE_TOOL_NAMES: readonly string[] = Object.freeze(Object.keys(EXPENSIVE_TOOLS));
