/**
 * Multi-Key Browserless PDF Pool (server/lib/browserless-pool.ts)
 *
 * Discovers BROWSERLESS_API_KEY, BROWSERLESS_API_KEY_2..10, and optional
 * comma-separated BROWSERLESS_API_KEYS from process.env. Routes concurrent
 * PDF render requests across healthy keys using least-loaded + LRU selection,
 * and automatically fails over on HTTP 429 / 503 with per-key cooldowns.
 *
 * Security invariant: raw API keys are NEVER logged, returned in status
 * objects, or included in error messages.
 */

export interface BrowserlessPoolSlotState {
  label: string;
  key: string;
  inFlight: number;
  cooldownUntilMs: number;
  lastUsedMs: number;
  totalCalls: number;
  rateLimitHits: number;
}

export interface BrowserlessPoolStatus {
  keyCount: number;
  healthyCount: number;
  slots: Array<{
    label: string;
    inFlight: number;
    coolingDown: boolean;
    cooldownRemainingMs: number;
    totalCalls: number;
    rateLimitHits: number;
  }>;
}

export interface BrowserlessRenderPayload {
  html: string;
  options: Record<string, unknown>;
}

export interface BrowserlessRenderResult {
  ok: boolean;
  buffer?: Buffer;
  status: number;
  slotLabel?: string;
  attempts: number;
  error?: string;
}

export interface BrowserlessPoolOptions {
  endpoint?: string;
  timeoutMs?: number;
  defaultCooldownMs?: number;
  maxAllBusyWaitMs?: number;
  fetchImpl?: typeof fetch;
  nowFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
  env?: Record<string, string | undefined>;
}

const DEFAULT_ENDPOINT = "https://production-sfo.browserless.io/pdf";
const DEFAULT_TIMEOUT_MS = 90_000;
const DEFAULT_COOLDOWN_MS = 35_000;
const DEFAULT_MAX_ALL_BUSY_WAIT_MS = 45_000;

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function discoverBrowserlessKeys(
  env: Record<string, string | undefined> = process.env,
): Array<{ label: string; key: string }> {
  const seen = new Set<string>();
  const out: Array<{ label: string; key: string }> = [];

  const pushKey = (raw: string | undefined, hint?: string) => {
    const trimmed = String(raw || "").trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push({ label: hint || `key#${out.length + 1}`, key: trimmed });
  };

  pushKey(env.BROWSERLESS_API_KEY, "key#1");
  for (let i = 2; i <= 10; i++) {
    pushKey(env[`BROWSERLESS_API_KEY_${i}`], `key#${i}`);
  }
  if (env.BROWSERLESS_API_KEYS) {
    for (const part of env.BROWSERLESS_API_KEYS.split(/[,\n\r]+/)) {
      pushKey(part);
    }
  }
  return out;
}

function parseRetryAfterMs(headerVal: string | null, fallbackMs: number): number {
  if (!headerVal) return fallbackMs;
  const secs = Number(headerVal.trim());
  if (Number.isFinite(secs) && secs > 0) {
    return Math.min(120_000, Math.max(5_000, Math.round(secs * 1000)));
  }
  return fallbackMs;
}

export class BrowserlessPool {
  private slots = new Map<string, BrowserlessPoolSlotState>();
  private readonly env: Record<string, string | undefined>;
  private readonly nowFn: () => number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly fetchImpl: typeof fetch;
  private readonly endpoint: string;
  private readonly timeoutMs: number;
  private readonly defaultCooldownMs: number;
  private readonly maxAllBusyWaitMs: number;

  constructor(opts: BrowserlessPoolOptions = {}) {
    this.env = opts.env ?? process.env;
    this.nowFn = opts.nowFn ?? (() => Date.now());
    this.sleepFn = opts.sleepFn ?? defaultSleep;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.endpoint = opts.endpoint ?? DEFAULT_ENDPOINT;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.defaultCooldownMs = opts.defaultCooldownMs ?? DEFAULT_COOLDOWN_MS;
    this.maxAllBusyWaitMs = opts.maxAllBusyWaitMs ?? DEFAULT_MAX_ALL_BUSY_WAIT_MS;
  }

  private syncSlots(): BrowserlessPoolSlotState[] {
    const discovered = discoverBrowserlessKeys(this.env);
    const activeKeys = new Set(discovered.map((d) => d.key));
    for (const k of [...this.slots.keys()]) {
      if (!activeKeys.has(k)) this.slots.delete(k);
    }
    const ordered: BrowserlessPoolSlotState[] = [];
    for (const d of discovered) {
      let state = this.slots.get(d.key);
      if (!state) {
        state = {
          label: d.label,
          key: d.key,
          inFlight: 0,
          cooldownUntilMs: 0,
          lastUsedMs: 0,
          totalCalls: 0,
          rateLimitHits: 0,
        };
        this.slots.set(d.key, state);
      } else {
        state.label = d.label;
      }
      ordered.push(state);
    }
    return ordered;
  }

  size(): number {
    return this.syncSlots().length;
  }

  getStatus(): BrowserlessPoolStatus {
    const now = this.nowFn();
    const list = this.syncSlots();
    let healthyCount = 0;
    const slots = list.map((s) => {
      const remaining = Math.max(0, s.cooldownUntilMs - now);
      const coolingDown = remaining > 0;
      if (!coolingDown) healthyCount++;
      return {
        label: s.label,
        inFlight: s.inFlight,
        coolingDown,
        cooldownRemainingMs: remaining,
        totalCalls: s.totalCalls,
        rateLimitHits: s.rateLimitHits,
      };
    });
    return { keyCount: list.length, healthyCount, slots };
  }

  private pickSlot(
    list: BrowserlessPoolSlotState[],
    excludeKeys: Set<string>,
  ): { slot: BrowserlessPoolSlotState | null; earliestCooldownMs: number } {
    const now = this.nowFn();
    const healthy = list.filter((s) => !excludeKeys.has(s.key) && s.cooldownUntilMs <= now);
    if (healthy.length > 0) {
      healthy.sort((a, b) => {
        if (a.inFlight !== b.inFlight) return a.inFlight - b.inFlight;
        return a.lastUsedMs - b.lastUsedMs;
      });
      return { slot: healthy[0], earliestCooldownMs: 0 };
    }
    const remaining = list
      .filter((s) => s.cooldownUntilMs > now)
      .map((s) => s.cooldownUntilMs - now);
    const earliest = remaining.length > 0 ? Math.min(...remaining) : 0;
    return { slot: null, earliestCooldownMs: earliest };
  }

  async renderPdf(
    payload: BrowserlessRenderPayload,
    overrideTimeoutMs?: number,
  ): Promise<BrowserlessRenderResult> {
    const list = this.syncSlots();
    if (list.length === 0) {
      return {
        ok: false,
        status: 0,
        attempts: 0,
        error: "BROWSERLESS_API_KEY not configured",
      };
    }

    const triedKeys = new Set<string>();
    let attempts = 0;
    let lastStatus = 0;
    let lastError = "Browserless PDF render failed";
    let waitedForCooldown = false;
    const maxAttempts = list.length + 1;
    const timeoutMs = overrideTimeoutMs ?? this.timeoutMs;

    while (attempts < maxAttempts) {
      let { slot, earliestCooldownMs } = this.pickSlot(list, triedKeys);
      if (!slot) {
        if (!waitedForCooldown && earliestCooldownMs > 0 && earliestCooldownMs <= this.maxAllBusyWaitMs) {
          waitedForCooldown = true;
          console.warn(
            `[browserless-pool] all ${list.length} key(s) cooling down — waiting ${Math.ceil(earliestCooldownMs / 1000)}s for next healthy lane`,
          );
          await this.sleepFn(earliestCooldownMs + 50);
          triedKeys.clear();
          ({ slot } = this.pickSlot(list, triedKeys));
        }
        if (!slot) break;
      }

      triedKeys.add(slot.key);
      attempts++;
      slot.inFlight++;
      slot.totalCalls++;
      slot.lastUsedMs = this.nowFn();

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const resp = await this.fetchImpl(`${this.endpoint}?token=${encodeURIComponent(slot.key)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: ctrl.signal as any,
          body: JSON.stringify(payload),
        });

        if (resp.ok) {
          const buffer = Buffer.from(await resp.arrayBuffer());
          return { ok: true, buffer, status: resp.status, slotLabel: slot.label, attempts };
        }

        lastStatus = resp.status;
        const errSnippet = (await resp.text().catch(() => "")).slice(0, 200);
        // Strip any accidental token echo from upstream error text
        const safeErr = errSnippet.replaceAll(slot.key, "[REDACTED]");
        lastError = `Browserless ${slot.label} returned HTTP ${resp.status}${safeErr ? `: ${safeErr}` : ""}`;

        if (resp.status === 429 || resp.status === 503) {
          slot.rateLimitHits++;
          const retryHeader = typeof resp.headers?.get === "function" ? resp.headers.get("retry-after") : null;
          const cdMs = parseRetryAfterMs(retryHeader, this.defaultCooldownMs);
          slot.cooldownUntilMs = this.nowFn() + cdMs;
          console.warn(
            `[browserless-pool] ${slot.label} hit HTTP ${resp.status} — cooling down ${Math.round(cdMs / 1000)}s and failing over`,
          );
          continue;
        }

        // Non-rate-limit HTTP error (e.g. 400 bad HTML, 401 invalid key):
        // On 401/403 with other keys available, fail over so one bad key cannot break the pool.
        if ((resp.status === 401 || resp.status === 403) && list.length > triedKeys.size) {
          slot.cooldownUntilMs = this.nowFn() + 120_000;
          console.warn(`[browserless-pool] ${slot.label} auth error HTTP ${resp.status} — failing over to another key`);
          continue;
        }

        return { ok: false, status: resp.status, slotLabel: slot.label, attempts, error: lastError };
      } catch (err: any) {
        const msg = String(err?.message || err || "network error").replaceAll(slot.key, "[REDACTED]");
        lastStatus = 0;
        lastError = `Browserless ${slot.label} request error: ${msg}`;
        slot.cooldownUntilMs = this.nowFn() + 10_000;
        if (list.length > triedKeys.size) {
          console.warn(`[browserless-pool] ${slot.label} transport error (${msg.slice(0, 80)}) — failing over`);
          continue;
        }
      } finally {
        clearTimeout(timer);
        slot.inFlight = Math.max(0, slot.inFlight - 1);
      }
    }

    return { ok: false, status: lastStatus, attempts, error: lastError };
  }
}

export const defaultBrowserlessPool = new BrowserlessPool();

export function getBrowserlessPoolSize(): number {
  return defaultBrowserlessPool.size();
}

export function getBrowserlessPoolStatus(): BrowserlessPoolStatus {
  return defaultBrowserlessPool.getStatus();
}

export async function renderPdfViaBrowserlessPool(
  payload: BrowserlessRenderPayload,
  timeoutMs?: number,
): Promise<BrowserlessRenderResult> {
  return defaultBrowserlessPool.renderPdf(payload, timeoutMs);
}
