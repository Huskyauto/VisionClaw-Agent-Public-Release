import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { readTubeGrant } from "../../server/lib/tubealfred-oauth";

function fixture(options: { apiKey?: boolean } = {}) {
  const queries: string[] = [];
  const network: string[] = [];
  const dialect = new PgDialect();
  let row: any = options.apiKey
    ? { id: 7, enabled: true, auth_type: "bearer", auth_token: "enc:v1:fixture-api-key", revision: "0" }
    : undefined;
  let revision = 0;
  let failRevoke = false;
  let failClear = false;
  const execute = async (query: any) => {
    const { sql: text, params } = dialect.sqlToQuery(query);
    queries.push(text);
    if (/pg_advisory/.test(text)) return { rows: [] };
    if (/SELECT id FROM/.test(text)) return { rows: row ? [{ id: row.id }] : [] };
    if (/INSERT INTO/.test(text)) {
      row = { id: 7, enabled: false, auth_type: "oauth", auth_token: null, revision: String(++revision) };
      return { rows: [{ id: row.id, revision: row.revision }] };
    }
    if (/RETURNING id, last_connected::text AS revision/.test(text)) {
      row.revision = String(++revision);
      return { rows: [{ id: row.id, revision: row.revision }] };
    }
    if (/last_connected::text =/.test(text)) {
      if (!row || row.id !== params[1] || row.revision !== params[3]) return { rows: [] };
      row.auth_token = params[0]; row.enabled = true; row.revision = String(++revision);
      return { rows: [{ id: row.id }] };
    }
    if (/SELECT auth_token/.test(text)) return { rows: row?.enabled ? [{ auth_token: row.auth_token, auth_type: row.auth_type }] : [] };
    if (/SET auth_token = \$1/.test(text)) {
      row.auth_token = params[0]; return { rows: [] };
    }
    if (/SET enabled = false/.test(text)) {
      if (!row) return { rows: [] };
      row.enabled = false; row.revision = String(++revision);
      return { rows: [{ id: row.id, auth_token: row.auth_token, auth_type: row.auth_type }] };
    }
    if (/SET auth_token = NULL/.test(text)) {
      if (failClear) throw new Error("synthetic local cleanup failure");
      if (!row.enabled && row.auth_token === params[1]) row.auth_token = null;
      return { rows: [] };
    }
    if (/SELECT id, enabled/.test(text)) {
      return { rows: row?.auth_token ? [{ id: row.id, enabled: row.enabled, auth_type: row.auth_type }] : [] };
    }
    throw new Error(`Unexpected fixture query: ${text}`);
  };
  const module = { exports: {} as any };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync("server/tubealfred-connection.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    module, exports: module.exports, console, Date, URLSearchParams, URL,
    require: (name: string) => {
      if (name === "drizzle-orm") return { sql };
      if (name === "./db") return { db: { execute, transaction: (fn: Function) => fn({ execute }) } };
      if (name === "./crypto") return {
        encryptApiKey: (value: string) => `enc:v1:${value}`,
        decryptApiKey: (value: string) => value.slice(7),
        isEncrypted: (value: string) => value.startsWith("enc:v1:"),
      };
      if (name === "./lib/tubealfred-oauth") return { TUBEALFRED_MCP: "https://mcp.tubealfred.com/", readTubeGrant };
      if (name === "./lib/tubealfred-http") return { tubeRequest: async (url: string) => {
        network.push(url);
        if (url.endsWith("revoke") && failRevoke) throw new Error("synthetic remote failure");
        return url.endsWith("token")
          ? { access_token: "rotated-access", refresh_token: "rotated-refresh", token_type: "Bearer", expires_in: 3600 }
          : {};
      } };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  return { api: module.exports, queries, network,
    grant: (fence: any) => ({ clientId: "fixture", accessToken: "fixture-access", refreshToken: "fixture-refresh",
      expiresAt: Date.now() + 3600_000, activationFence: fence }),
    expire() {
      const stored = JSON.parse(row.auth_token.slice(7)); stored.expiresAt = 0;
      row.auth_token = `enc:v1:${JSON.stringify(stored)}`;
    },
    failRevocation() { failRevoke = true; },
    failLocalClear() { failClear = true; },
  };
}

test("disconnect invalidates first-time and existing in-flight consent across storage", async () => {
  const f = fixture();
  const fence = await f.api.beginTubeFlow();
  await f.api.disconnectTubeAlfred();
  await assert.rejects(f.api.saveTubeGrant(f.grant(fence)), /superseded or disconnected/);
  const current = await f.api.beginTubeFlow();
  await f.api.saveTubeGrant(f.grant(current));
  assert.equal((await f.api.tubeStatus()).usageAllowed, true);
  const staleReconnect = await f.api.beginTubeFlow();
  await f.api.disconnectTubeAlfred();
  await assert.rejects(f.api.saveTubeGrant(f.grant(staleReconnect)), /superseded or disconnected/);
  assert.equal((await f.api.tubeStatus()).connected, false);
});

test("refresh rotates the encrypted grant under row lock without returning credentials in status", async () => {
  const f = fixture();
  await f.api.saveTubeGrant(f.grant(await f.api.beginTubeFlow()));
  f.expire();
  assert.equal(await f.api.tubeAccessToken(7), "rotated-access");
  assert.equal(await f.api.tubeAccessToken(7), "rotated-access");
  assert.equal(f.network.filter(url => url.endsWith("token")).length, 1);
  assert.ok(f.queries.some(query => /FOR UPDATE/.test(query)));
  assert.ok(!JSON.stringify(await f.api.tubeStatus()).includes("access"));
});

test("failed provider revocation leaves the connection disabled, visibly pending and unusable", async () => {
  const f = fixture();
  await f.api.saveTubeGrant(f.grant(await f.api.beginTubeFlow()));
  f.failRevocation();
  assert.equal((await f.api.disconnectTubeAlfred()).revocationPending, true);
  const status = await f.api.tubeStatus();
  assert.equal(status.usageAllowed, false);
  assert.equal(status.revocationPending, true);
  await assert.rejects(f.api.tubeAccessToken(7), /disconnected or disabled/);
});

test("API-key connection is usable without OAuth and disconnect never revokes the shared provider key", async () => {
  const f = fixture({ apiKey: true });
  assert.equal((await f.api.tubeStatus()).connectionMethod, "api_key");
  assert.equal(await f.api.tubeAccessToken(7), "fixture-api-key");
  assert.equal((await f.api.disconnectTubeAlfred()).revocationPending, false);
  assert.equal((await f.api.tubeStatus()).connected, false);
  assert.equal(f.network.length, 0);
  await assert.rejects(f.api.tubeAccessToken(7), /disconnected or disabled/);
});

test("API-key local cleanup failure rejects rather than claiming remote revocation is pending", async () => {
  const f = fixture({ apiKey: true });
  f.failLocalClear();
  await assert.rejects(f.api.disconnectTubeAlfred(), /local cleanup failure/);
  const status = await f.api.tubeStatus();
  assert.equal(status.usageAllowed, false);
  assert.equal(status.connected, true);
  assert.equal(status.revocationPending, false);
  assert.equal(f.network.length, 0);
});
