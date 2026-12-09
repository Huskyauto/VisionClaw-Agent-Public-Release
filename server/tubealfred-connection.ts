import { sql } from "drizzle-orm";
import { db } from "./db";
import { encryptApiKey, decryptApiKey, isEncrypted } from "./crypto";
import { TUBEALFRED_MCP, type TubeGrant, readTubeGrant } from "./lib/tubealfred-oauth";
import { tubeRequest } from "./lib/tubealfred-http";

export function isTubeAlfredUrl(raw: string): boolean {
  try { return new URL(raw).origin === new URL(TUBEALFRED_MCP).origin; } catch { return false; }
}

function encryptedGrant(grant: TubeGrant): string {
  const value = encryptApiKey(JSON.stringify(grant));
  if (!isEncrypted(value)) throw new Error("TubeAlfred credential encryption requires SESSION_SECRET");
  return value;
}

function decodeGrant(value: string): TubeGrant {
  if (!isEncrypted(value)) throw new Error("TubeAlfred credential storage is not encrypted");
  const grant = JSON.parse(decryptApiKey(value)) as TubeGrant;
  if (!grant || typeof grant.clientId !== "string" || !grant.clientId
      || typeof grant.accessToken !== "string" || !grant.accessToken
      || !Number.isFinite(grant.expiresAt)
      || (grant.refreshToken !== undefined && typeof grant.refreshToken !== "string")) {
    throw new Error("TubeAlfred credentials are invalid; reconnect");
  }
  return grant;
}

// This row is platform-global control-plane configuration, never customer-owned.
// Every HTTP ingress uses requirePlatformAdmin; no tenant tool may read the grant.
export async function saveTubeGrant(grant: TubeGrant): Promise<number> {
  const fence = grant.activationFence;
  if (!fence) throw new Error("TubeAlfred sign-in has no activation fence");
  const { activationFence: _fence, ...credential } = grant;
  const encrypted = encryptedGrant(credential);
  return db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(824231740)`);
    const activated = await tx.execute(sql`UPDATE mcp_servers
      SET auth_token = ${encrypted}, enabled = true, tool_count = 0, last_connected = NOW()
      WHERE id = ${fence.serverId} AND auth_type = 'oauth' AND server_url = ${TUBEALFRED_MCP}
        AND last_connected::text = ${fence.revision} RETURNING id`);
    if (!activated.rows[0]) throw new Error("TubeAlfred sign-in was superseded or disconnected; start again");
    return Number(activated.rows[0].id);
  });
}

/** Reuse the existing connection timestamp as an exact opaque activation fence.
 * Keep the disabled tombstone so disconnect invalidates even first-time consent. */
export async function beginTubeFlow(): Promise<NonNullable<TubeGrant["activationFence"]>> {
  return db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(824231740)`);
    const existing = await tx.execute(sql`SELECT id FROM mcp_servers
      WHERE auth_type = 'oauth' AND server_url = ${TUBEALFRED_MCP} ORDER BY id DESC LIMIT 1 FOR UPDATE`);
    const row = existing.rows[0];
    const result = row
      ? await tx.execute(sql`UPDATE mcp_servers SET last_connected = clock_timestamp()
          WHERE id = ${row.id} RETURNING id, last_connected::text AS revision`)
      : await tx.execute(sql`INSERT INTO mcp_servers
          (name, description, server_url, auth_type, enabled, last_connected)
          VALUES ('TubeAlfred', 'YouTube transcripts via OAuth; existing credits only, no purchases',
            ${TUBEALFRED_MCP}, 'oauth', false, clock_timestamp())
          RETURNING id, last_connected::text AS revision`);
    return { serverId: Number(result.rows[0].id), revision: String(result.rows[0].revision) };
  });
}

export async function tubeStatus() {
  const result = await db.execute(sql`SELECT id, enabled, auth_type FROM mcp_servers
    WHERE auth_type IN ('oauth', 'bearer', 'api_key') AND server_url = ${TUBEALFRED_MCP} AND auth_token IS NOT NULL
    ORDER BY id DESC LIMIT 1`);
  const row = result.rows[0] as { id: number; enabled: boolean; auth_type: string } | undefined;
  return {
    connected: !!row, serverId: row?.id ?? null, enabled: !!row?.enabled,
    connectionMethod: row ? (row.auth_type === "oauth" ? "oauth" : "api_key") : null,
    revocationPending: !!row && row.auth_type === "oauth" && !row.enabled,
    usageAllowed: !!row?.enabled,
    usageReason: row
      ? "Uses existing free or paid credits. No subscriptions or credit purchases are made by VisionClaw."
      : "Sign in to TubeAlfred to activate YouTube transcripts using existing credits.",
  };
}

export async function tubeAccessToken(serverId: number): Promise<string> {
  // Serialize refresh against disconnect and concurrent workers; never rotate a
  // refresh token twice or resurrect a deleted row from a stale in-memory object.
  return db.transaction(async tx => {
    const result = await tx.execute(sql`SELECT auth_token, auth_type FROM mcp_servers
      WHERE id = ${serverId} AND auth_type IN ('oauth', 'bearer', 'api_key') AND server_url = ${TUBEALFRED_MCP}
      AND enabled = true FOR UPDATE`);
    if (!result.rows[0]) throw new Error("TubeAlfred is disconnected or disabled");
    if (["bearer", "api_key"].includes(String(result.rows[0].auth_type))) {
      const stored = String(result.rows[0].auth_token);
      if (!isEncrypted(stored)) throw new Error("TubeAlfred credential storage is not encrypted");
      return decryptApiKey(stored);
    }
    const grant = decodeGrant(String(result.rows[0].auth_token));
    if (grant.expiresAt > Date.now() + 60_000) return grant.accessToken;
    if (!grant.refreshToken) throw new Error("TubeAlfred authorization expired; sign in again");
    const response = await tubeRequest("https://tubealfred.com/oauth/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token", client_id: grant.clientId, refresh_token: grant.refreshToken,
        resource: TUBEALFRED_MCP,
      }).toString(),
    });
    const refreshed = readTubeGrant(response, grant.clientId, grant.refreshToken);
    await tx.execute(sql`UPDATE mcp_servers SET auth_token = ${encryptedGrant(refreshed)}
      WHERE id = ${serverId}`);
    return refreshed.accessToken;
  });
}

export async function revokeTubeGrant(grant: TubeGrant): Promise<void> {
  await tubeRequest("https://tubealfred.com/oauth/revoke", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: grant.clientId,
      token: grant.refreshToken || grant.accessToken }).toString(),
  });
}

export async function disconnectTubeAlfred() {
  // First disable in a transaction. A failed remote revoke still stops all local
  // calls; retain only the encrypted refresh grant for an explicit retry.
  const result = await db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(824231740)`);
    const rows = await tx.execute(sql`UPDATE mcp_servers SET enabled = false, tool_count = 0,
      last_connected = clock_timestamp()
      WHERE auth_type IN ('oauth', 'bearer', 'api_key') AND server_url = ${TUBEALFRED_MCP} RETURNING id, auth_token, auth_type`);
    return rows.rows;
  });
  let revocationPending = false;
  for (const row of result) {
    if (!row.auth_token) continue;
    // Team API keys may also serve another client. Disconnect locally only;
    // never revoke the user's shared key or interfere with Grok Bot.
    if (row.auth_type === "oauth") {
      try {
        const grant = decodeGrant(String(row.auth_token));
        await revokeTubeGrant(grant);
      } catch {
        revocationPending = true;
        console.warn("[tubealfred] Local connection disabled; remote revocation requires retry");
        continue;
      }
    }
    // A local DB failure is NOT a remote revocation failure. Let the route report
    // disconnect as unconfirmed; the disabled encrypted row remains retryable.
    await db.execute(sql`UPDATE mcp_servers SET auth_token = NULL WHERE id = ${row.id} AND enabled = false
      AND auth_token = ${row.auth_token}`);
  }
  return { success: true, revocationPending };
}
