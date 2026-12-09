import test from "node:test";
import assert from "node:assert/strict";
import { TubeAlfredOAuth, tubeCallbackUrl } from "../../server/lib/tubealfred-oauth";

test("OAuth uses PKCE and consumes browser- and session-bound state only once", async () => {
  const sent: { path: string; init?: RequestInit }[] = [];
  const oauth = new TubeAlfredOAuth(async (path, init) => {
    sent.push({ path, init });
    if (path.includes("well-known")) return {
      issuer: "https://tubealfred.com",
      authorization_endpoint: "https://tubealfred.com/oauth/authorize",
      token_endpoint: "https://tubealfred.com/oauth/token",
      registration_endpoint: "https://tubealfred.com/oauth/register",
      code_challenge_methods_supported: ["S256"],
    };
    if (path.endsWith("register")) return { client_id: "fixture-client" };
    return { access_token: "fixture-access", refresh_token: "fixture-refresh",
      token_type: "Bearer", expires_in: 3600, scope: "youtube.read offline_access" };
  });
  const start = await oauth.start("owner-session", "browser", "https://app.example/mcp?oauth=tubealfred");
  const url = new URL(start.authorizationUrl);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("scope"), "youtube.read offline_access");
  const state = url.searchParams.get("state")!;
  await assert.rejects(oauth.complete(state, "code", "other-session", "browser"), /state/i);
  await assert.rejects(oauth.complete(state, "code", "owner-session", "other-browser"), /state/i);
  const grant = await oauth.complete(state, "code", "owner-session", "browser");
  assert.equal(grant.accessToken, "fixture-access");
  assert.equal(grant.clientId, "fixture-client");
  const tokenRequest = sent.find(s => s.path.endsWith("token"))!;
  assert.match(String(tokenRequest.init?.body), /code_verifier=/);
  await assert.rejects(oauth.complete(state, "code", "owner-session", "browser"), /state/i);
  assert.equal(sent.filter(s => s.path.endsWith("token")).length, 1);
});

test("callback URL refuses arbitrary or non-HTTPS hosts", () => {
  assert.equal(tubeCallbackUrl("https://app.example"), "https://app.example/mcp-settings?oauth=tubealfred");
  for (const base of ["http://app.example", "https://user:pass@app.example", "https://app.example/path"]) {
    assert.throws(() => tubeCallbackUrl(base), /origin/i);
  }
});

test("denial and expiry cannot be exchanged; hostile metadata is refused before registration", async () => {
  let now = 1000;
  let exchanges = 0;
  const metadata = {
    issuer: "https://tubealfred.com", authorization_endpoint: "https://tubealfred.com/oauth/authorize",
    token_endpoint: "https://tubealfred.com/oauth/token", registration_endpoint: "https://tubealfred.com/oauth/register",
    code_challenge_methods_supported: ["S256"],
  };
  const oauth = new TubeAlfredOAuth(async path => {
    if (path.includes("well-known")) return metadata;
    if (path.endsWith("register")) return { client_id: "fixture-client" };
    exchanges++;
    throw new Error("exchange should not run");
  }, () => now);
  const stateOf = async () => new URL((await oauth.start("owner", "browser", "https://app.example/mcp?oauth=tubealfred")).authorizationUrl).searchParams.get("state")!;
  const declined = await stateOf();
  oauth.deny(declined, "owner", "browser");
  await assert.rejects(oauth.complete(declined, "code", "owner", "browser"), /state/);
  const expired = await stateOf();
  now += 11 * 60_000;
  await assert.rejects(oauth.complete(expired, "code", "owner", "browser"), /state/);
  metadata.token_endpoint = "https://attacker.example/token";
  await assert.rejects(oauth.start("owner", "browser", "https://app.example/mcp?oauth=tubealfred"), /metadata/);
  assert.equal(exchanges, 0);
});
