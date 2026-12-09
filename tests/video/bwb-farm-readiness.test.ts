import test from "node:test";
import assert from "node:assert/strict";
import { checkBwbFarmReadiness } from "../../scripts/lib/bwb-farm-readiness";

test("farm preflight performs only a fixed-host read and rejects unavailable workflows", async () => {
  const calls: string[] = [];
  const request = async (url: string, options: RequestInit) => {
    calls.push(url);
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    return new Response(JSON.stringify({ state: "active" }), { status: 200 });
  };
  await checkBwbFarmReadiness("synthetic-fixture", "owner/repo", request);
  assert.deepEqual(calls, ["https://api.github.com/repos/owner/repo/actions/workflows/bwb-render.yml"]);
  await assert.rejects(checkBwbFarmReadiness("fixture", "owner/repo", async () =>
    new Response("denied", { status: 403 })), /HTTP 403/);
  await assert.rejects(checkBwbFarmReadiness("fixture", "owner/repo", async () =>
    new Response('{"state":"disabled_manually"}')), /not active/);
  await assert.rejects(checkBwbFarmReadiness("fixture", "../bad", request), /repository/);
  await assert.rejects(checkBwbFarmReadiness("", "owner/repo", request), /credential/);
  assert.equal(calls.length, 1, "bad configuration must fail before a request");
});

test("farm readiness fails closed when response parsing or transport fails", async () => {
  await assert.rejects(checkBwbFarmReadiness("fixture", "owner/repo", async () =>
    new Response("not json")), /readiness/);
  await assert.rejects(checkBwbFarmReadiness("fixture", "owner/repo", async () => {
    throw Error("synthetic secret must not be echoed");
  }), (error: Error) => error.message.includes("readiness") && !error.message.includes("synthetic secret"));
});

test("one deadline bounds even a transport that ignores abort", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = checkBwbFarmReadiness("fixture", "owner/repo", () => new Promise(() => {}));
  t.mock.timers.tick(8_001);
  await assert.rejects(pending, /timed out/);
});
