import test from "node:test";
import assert from "node:assert/strict";
import { getMigratedHandler } from "../../server/tools/registry";
import "../../server/tools/domains/agent-hub";

const handler = getMigratedHandler("agent_hub")!;
const felix = { tenantId: 1, personaId: 2 } as any;
const ping = { action: "ping", to: "spark", topic: "t", drive_link: "https://drive.google.com/x", need: "fyi", summary: "s" };

async function withFetch(key: string | undefined, run: (calls: any[]) => Promise<void>, reply = '{"packet_id":"p1","status":"queued"}') {
  const realFetch = globalThis.fetch;
  const realKey = process.env.AGENT_HUB_FELIX_KEY;
  const calls: any[] = [];
  globalThis.fetch = (async (url: any, init: any) => { calls.push({ url: String(url), init }); return new Response(reply); }) as any;
  if (key === undefined) delete process.env.AGENT_HUB_FELIX_KEY; else process.env.AGENT_HUB_FELIX_KEY = key;
  try { await run(calls); } finally {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.AGENT_HUB_FELIX_KEY; else process.env.AGENT_HUB_FELIX_KEY = realKey;
  }
}

test("unset key: every action says hub not configured and makes no request", () => withFetch(undefined, async (calls) => {
  for (const params of [ping, { action: "inbox" }, { action: "ack", packet_id: "p1" }]) {
    assert.deepEqual(await handler(params, felix), { error: "hub not configured" });
  }
  assert.equal(calls.length, 0);
}));

test("only Felix on the owner tenant; invalid arguments never leave", () => withFetch("dummy-not-a-real-key", async (calls) => {
  assert.match((await handler(ping, { ...felix, personaId: 3 }) as any).error, /Felix-only/);
  assert.match((await handler(ping, { ...felix, tenantId: 999 }) as any).error, /owner tenant/);
  for (const bad of [{ ...ping, summary: "x".repeat(201) }, { ...ping, need: "now" }, { ...ping, drive_link: "http://x" }, { action: "ack" }, { action: "fetch", url: "https://example.com" }]) {
    assert.ok((await handler(bad, felix) as any).error);
  }
  assert.equal(calls.length, 0);
}));

// Stubbed fetch and a placeholder value: nothing reaches the hub.
test("three fixed routes carry the key, refuse redirects and never echo it", () => withFetch("dummy-not-a-real-key", async (calls) => {
  const sent = await handler({ ...ping, url: "https://example.com", thread_id: "th" }, felix) as any;
  assert.deepEqual(sent, { success: true, packet_id: "p1", status: "queued" });
  await handler({ action: "inbox" }, felix);
  await handler({ action: "ack", packet_id: "p1" }, felix);
  assert.deepEqual(calls.map(c => `${c.init.method} ${c.url}`), [
    "POST https://agent-hub.huskyauto.workers.dev/ping",
    "GET https://agent-hub.huskyauto.workers.dev/inbox",
    "POST https://agent-hub.huskyauto.workers.dev/ack",
  ]);
  for (const call of calls) {
    assert.equal(call.init.headers["X-Seat-Key"], "dummy-not-a-real-key");
    assert.equal(call.init.redirect, "error");
  }
  assert.deepEqual(Object.keys(JSON.parse(calls[0].init.body)).sort(), ["drive_link", "need", "summary", "thread_id", "to", "topic"]);
}));

test("a key echoed by the hub is redacted", () => withFetch("dummy-not-a-real-key", async () => {
  assert.doesNotMatch(JSON.stringify(await handler({ action: "inbox" }, felix)), /dummy-not-a-real-key/);
}, '{"packets":["dummy-not-a-real-key"]}'));
