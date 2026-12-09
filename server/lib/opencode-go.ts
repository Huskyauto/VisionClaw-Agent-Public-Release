import crypto from "node:crypto";

export const OPENCODE_GO_BASE_URL = "https://opencode.ai/inference/go/v1";
export const OPENCODE_GO_USAGE_URL = "https://opencode.ai/inference/go/v1/usage";
export const OPENCODE_GO_MODELS_URL = "https://opencode.ai/inference/go/v1/models";
export const OPENCODE_GO_USER_AGENT = "VisionClaw-Agent/1.0";

// 0-day data-retention OpenCode Go models + promotional free-tier execution model.
// Keys are VisionClaw registry IDs; values are upstream OpenCode Go model IDs.
export const OPENCODE_GO_MODEL_MAP: Record<string, string> = {
  "opencode-go/glm-5.4": "glm-5.4",
  "opencode-go/kimi-k3.1-pro": "kimi-k3.1-pro",
  "opencode-go/kimi-k3": "kimi-k3",
  "opencode-go/glm-5.3-flash": "glm-5.3-flash",
  "opencode-go/mimo-v2.6-pro": "mimo-v2.6-pro",
  "opencode-go/muse-ember-1.1-free": "muse-ember-1.1-free",
};

export interface OpenCodeGoWindowUsage {
  status: string;
  percent: number;
  resetsAt: string;
}

export interface OpenCodeGoQuotaSnapshot {
  checkedAt: number;
  available: boolean;
  reason?: string;
  rolling?: OpenCodeGoWindowUsage;
  weekly?: OpenCodeGoWindowUsage;
  monthly?: OpenCodeGoWindowUsage;
}

const QUOTA_CACHE_TTL_MS = 2 * 60 * 1000;
const QUOTA_PERCENT_PAUSE_THRESHOLD = 98;

let cachedQuota: OpenCodeGoQuotaSnapshot | null = null;
let inflightQuotaCheck: Promise<OpenCodeGoQuotaSnapshot> | null = null;

export function getOpenCodeGoKey(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.OPENCODE_GO_ENABLED === "0") return null;
  const raw = env.OPENCODE_API_KEY;
  if (!raw) return null;
  const trimmed = raw.replace(/\s+/g, "");
  return trimmed.length >= 16 ? trimmed : null;
}

export function hasOpenCodeGoKey(env: NodeJS.ProcessEnv = process.env): boolean {
  return getOpenCodeGoKey(env) !== null;
}

export function buildOpenCodeGoHeaders(sessionId?: string): Record<string, string> {
  const safeSession = (sessionId && sessionId.trim())
    ? sessionId.trim().slice(0, 120)
    : `visionclaw-session-${crypto.createHash("sha256").update(String(process.pid)).digest("hex").slice(0, 12)}`;
  return {
    "User-Agent": OPENCODE_GO_USER_AGENT,
    "x-opencode-session": safeSession,
  };
}

export function evaluateOpenCodeGoQuota(payload: any, now = Date.now()): OpenCodeGoQuotaSnapshot {
  const usage = payload?.usage;
  if (!usage || typeof usage !== "object") {
    return { checkedAt: now, available: true, reason: "usage_payload_unrecognized_fail_open" };
  }
  const windows: Array<["rolling" | "weekly" | "monthly", OpenCodeGoWindowUsage | undefined]> = [
    ["rolling", usage.rolling],
    ["weekly", usage.weekly],
    ["monthly", usage.monthly],
  ];
  for (const [name, w] of windows) {
    if (!w || typeof w !== "object") continue;
    if (w.status && w.status !== "ok") {
      return {
        checkedAt: now,
        available: false,
        reason: `${name}_window_${w.status}`,
        rolling: usage.rolling,
        weekly: usage.weekly,
        monthly: usage.monthly,
      };
    }
    if (typeof w.percent === "number" && w.percent >= QUOTA_PERCENT_PAUSE_THRESHOLD) {
      return {
        checkedAt: now,
        available: false,
        reason: `${name}_window_at_${w.percent}pct`,
        rolling: usage.rolling,
        weekly: usage.weekly,
        monthly: usage.monthly,
      };
    }
  }
  return {
    checkedAt: now,
    available: true,
    rolling: usage.rolling,
    weekly: usage.weekly,
    monthly: usage.monthly,
  };
}

export async function checkOpenCodeGoQuota(
  fetchImpl: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env,
  forceRefresh = false,
): Promise<OpenCodeGoQuotaSnapshot> {
  const now = Date.now();
  if (!forceRefresh && cachedQuota && (now - cachedQuota.checkedAt) < QUOTA_CACHE_TTL_MS) {
    return cachedQuota;
  }
  const key = getOpenCodeGoKey(env);
  if (!key) {
    return { checkedAt: now, available: false, reason: "no_opencode_api_key" };
  }
  if (!forceRefresh && inflightQuotaCheck) return inflightQuotaCheck;

  inflightQuotaCheck = (async () => {
    try {
      const resp = await fetchImpl(OPENCODE_GO_USAGE_URL, {
        headers: {
          Authorization: `Bearer ${key}`,
          ...buildOpenCodeGoHeaders("visionclaw-quota-check"),
        },
      });
      if (resp.status === 401 || resp.status === 403) {
        const snap: OpenCodeGoQuotaSnapshot = {
          checkedAt: Date.now(),
          available: false,
          reason: `http_${resp.status}`,
        };
        cachedQuota = snap;
        return snap;
      }
      if (!resp.ok) {
        const snap: OpenCodeGoQuotaSnapshot = {
          checkedAt: Date.now(),
          available: true,
          reason: `http_${resp.status}_fail_open`,
        };
        cachedQuota = snap;
        return snap;
      }
      const data = await resp.json().catch(() => null);
      const snap = evaluateOpenCodeGoQuota(data, Date.now());
      cachedQuota = snap;
      return snap;
    } catch (err: any) {
      const snap: OpenCodeGoQuotaSnapshot = {
        checkedAt: Date.now(),
        available: true,
        reason: `network_error_fail_open:${String(err?.message || err).slice(0, 80)}`,
      };
      cachedQuota = snap;
      return snap;
    } finally {
      inflightQuotaCheck = null;
    }
  })();

  return inflightQuotaCheck;
}

/**
 * Fast synchronous check for hot-path routing. Uses the latest cached quota
 * snapshot and kicks off an async background refresh when stale.
 */
export function isOpenCodeGoQuotaAvailableSync(): boolean {
  if (!hasOpenCodeGoKey()) return false;
  const now = Date.now();
  if (!cachedQuota || (now - cachedQuota.checkedAt) >= QUOTA_CACHE_TTL_MS) {
    void checkOpenCodeGoQuota().catch(() => undefined);
  }
  return cachedQuota ? cachedQuota.available : true;
}

export function resetOpenCodeGoQuotaCacheForTest(snapshot: OpenCodeGoQuotaSnapshot | null = null): void {
  cachedQuota = snapshot;
  inflightQuotaCheck = null;
}

/**
 * Mandatory-reasoning models on OpenCode Go (such as muse-ember-1.1-free) default
 * to max reasoning effort and hit finish_reason=length on short calls if we do
 * not set minimal reasoning effort when the caller did not specify one.
 */
export function adaptOpenCodeGoParams<T extends Record<string, any>>(upstreamModelId: string, params: T): T {
  if (!/muse-ember/i.test(upstreamModelId)) return params;
  const next: Record<string, any> = { ...params };
  if (next.reasoning_effort === undefined && next.reasoning === undefined) {
    next.reasoning_effort = "minimal";
  }
  if (typeof next.max_tokens === "number" && next.max_tokens > 0 && next.max_tokens < 200) {
    next.max_tokens = 200;
  }
  if (typeof next.max_completion_tokens === "number" && next.max_completion_tokens > 0 && next.max_completion_tokens < 200) {
    next.max_completion_tokens = 200;
  }
  return next as T;
}
