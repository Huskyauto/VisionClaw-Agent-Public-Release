import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const TUBEALFRED_MCP = "https://mcp.tubealfred.com/";
const ISSUER = "https://tubealfred.com";
export type TubeRequest = (path: string, init?: RequestInit) => Promise<Record<string, unknown>>;
export interface TubeGrant {
  clientId: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  activationFence?: { serverId: number; revision: string };
}
type Pending = {
  principal: string; browser: string; verifier: string; clientId: string;
  redirectUri: string; expiresAt: number;
  activationFence?: TubeGrant["activationFence"];
};
const digest = (s: string) => createHash("sha256").update(s).digest("base64url");
const equal = (a: string, b: string) => timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)));

export function tubeCallbackUrl(base: string): string {
  const url = new URL(base);
  if (url.protocol !== "https:" || url.username || url.password
      || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("TubeAlfred requires a configured HTTPS application origin");
  }
  return `${url.origin}/mcp-settings?oauth=tubealfred`;
}

function stringField(data: Record<string, unknown>, field: string): string {
  const value = data[field];
  if (typeof value !== "string" || !value || value.length > 16384 || /[\r\n]/.test(value)) {
    throw new Error("TubeAlfred returned an invalid OAuth response");
  }
  return value;
}

export function readTubeGrant(data: Record<string, unknown>, clientId: string, previousRefresh?: string): TubeGrant {
  if (String(data.token_type).toLowerCase() !== "bearer"
      || typeof data.expires_in !== "number" || !Number.isFinite(data.expires_in)
      || data.expires_in <= 0 || data.expires_in > 86400
      || (data.scope !== undefined && (typeof data.scope !== "string"
        || !data.scope.split(" ").includes("youtube.read")))) {
    throw new Error("TubeAlfred returned an invalid OAuth token");
  }
  return {
    clientId, accessToken: stringField(data, "access_token"),
    refreshToken: data.refresh_token === undefined ? previousRefresh : stringField(data, "refresh_token"),
    expiresAt: Date.now() + data.expires_in * 1000,
  };
}

/** Transient consent only: process restart cancels pending flows, never stored grants. */
export class TubeAlfredOAuth {
  private readonly pending = new Map<string, Pending>();
  constructor(private readonly request: TubeRequest, private readonly now = Date.now) {}

  async start(principal: string, browser: string, redirectUri: string, activationFence?: TubeGrant["activationFence"]) {
    if (!principal || !browser) throw new Error("Authenticated browser session required");
    for (const [state, flow] of this.pending) if (flow.expiresAt <= this.now()) this.pending.delete(state);
    if (this.pending.size >= 32) throw new Error("Too many pending TubeAlfred sign-ins; try again shortly");
    const metadata = await this.request(`${ISSUER}/.well-known/oauth-authorization-server`);
    for (const [field, path] of Object.entries({
      issuer: "", authorization_endpoint: "/oauth/authorize",
      token_endpoint: "/oauth/token", registration_endpoint: "/oauth/register",
    })) {
      if (metadata[field] !== `${ISSUER}${path}`) throw new Error("TubeAlfred OAuth metadata changed; connection refused");
    }
    if (!Array.isArray(metadata.code_challenge_methods_supported)
        || !metadata.code_challenge_methods_supported.includes("S256")) {
      throw new Error("TubeAlfred must support PKCE S256");
    }
    const registration = await this.request(`${ISSUER}/oauth/register`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "VisionClaw", redirect_uris: [redirectUri], token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
        scope: "youtube.read offline_access",
      }),
    });
    const clientId = stringField(registration, "client_id");
    const state = randomBytes(32).toString("base64url");
    const verifier = randomBytes(48).toString("base64url");
    // Re-check after awaits so concurrent registrations cannot exceed the bound.
    if (this.pending.size >= 32) throw new Error("Too many pending TubeAlfred sign-ins");
    this.pending.set(state, {
      principal: digest(principal), browser: digest(browser), clientId, verifier,
      redirectUri, activationFence, expiresAt: this.now() + 10 * 60_000,
    });
    const url = new URL(`${ISSUER}/oauth/authorize`);
    url.search = new URLSearchParams({
      response_type: "code", client_id: clientId, redirect_uri: redirectUri,
      scope: "youtube.read offline_access", state, code_challenge: digest(verifier),
      code_challenge_method: "S256", resource: TUBEALFRED_MCP,
    }).toString();
    return { authorizationUrl: url.toString() };
  }

  private consume(state: string, principal: string, browser: string): Pending {
    const flow = this.pending.get(state);
    if (!flow || flow.expiresAt <= this.now() || !equal(flow.principal, digest(principal))
        || !equal(flow.browser, digest(browser))) throw new Error("TubeAlfred sign-in state expired or does not match this session");
    this.pending.delete(state); // synchronous, before exchange; no replay after uncertain outcomes
    return flow;
  }

  deny(state: string, principal: string, browser: string): void {
    this.consume(state, principal, browser);
  }

  async complete(state: string, code: string, principal: string, browser: string): Promise<TubeGrant> {
    const flow = this.consume(state, principal, browser);
    if (!code || code.length > 8192) throw new Error("Invalid TubeAlfred authorization code");
    const response = await this.request(`${ISSUER}/oauth/token`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code", client_id: flow.clientId, code,
        redirect_uri: flow.redirectUri, code_verifier: flow.verifier, resource: TUBEALFRED_MCP,
      }).toString(),
    });
    return { ...readTubeGrant(response, flow.clientId), activationFence: flow.activationFence };
  }
}
