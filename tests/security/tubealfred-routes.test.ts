import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import crypto from "node:crypto";
import ts from "typescript";

function fixture() {
  const routes: { method: string; path: string; handlers: Function[] }[] = [];
  let operations = 0;
  const module = { exports: {} as any };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync("server/routes/tubealfred-oauth.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, {
    module, exports: module.exports, URL, console,
    process: { env: { REPLIT_DOMAINS: "app.example" } },
    require: (name: string) => {
      if (name === "node:crypto") return crypto;
      if (name === "express-rate-limit") return { __esModule: true, default: () => (_req: any, _res: any, next: Function) => next() };
      if (name === "../lib/tubealfred-oauth") return {
        TubeAlfredOAuth: class {
          start() { operations++; return { authorizationUrl: "https://tubealfred.com/oauth/authorize" }; }
          complete() { operations++; return {}; }
          deny() { operations++; }
        },
        tubeCallbackUrl: (base: string) => `${base}/mcp?oauth=tubealfred`,
      };
      if (name === "../lib/tubealfred-http") return { tubeRequest() { throw new Error("No live provider access allowed"); } };
      if (name === "../tubealfred-connection") return {
        tubeStatus: async () => { operations++; return { connected: false }; },
        saveTubeGrant: async () => { operations++; return 7; },
        beginTubeFlow: async () => { operations++; return { serverId: 7, revision: "fixture" }; },
        disconnectTubeAlfred: async () => { operations++; return { success: true, revocationPending: false }; },
      };
      if (name === "../mcp-client") return {
        ensureMcpTables: async () => { operations++; }, clearMcpTools() {},
        discoverMcpTools: async () => [],
      };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  const app = Object.fromEntries(["get", "post", "delete"].map(method => [
    method, (path: string, ...handlers: Function[]) => routes.push({ method, path, handlers }),
  ]));
  module.exports.registerTubeAlfredOAuthRoutes(app, (req: any, res: any) => {
    if (!req.admin) { res.status(403).json({ error: "Platform admin access required" }); return false; }
    return true;
  });
  return {
    routes, operations: () => operations,
    async invoke(method: string, suffix: string, request: any) {
      const route = routes.find(r => r.method === method && r.path.endsWith(suffix))!;
      const response: any = { statusCode: 200, body: null,
        setHeader() {}, cookie() {}, clearCookie() {},
        status(code: number) { this.statusCode = code; return this; },
        json(body: unknown) { this.body = body; return this; } };
      for (const handler of route.handlers) {
        let proceed = false;
        await handler({ headers: {}, ...request }, response, () => { proceed = true; });
        if (!proceed) break;
      }
      return response;
    },
  };
}

test("all TubeAlfred endpoints require platform-admin before storage, consent or network work", async () => {
  const f = fixture();
  assert.equal(f.routes.length, 4);
  for (const route of f.routes) {
    const response = await f.invoke(route.method, route.path, { admin: false });
    assert.equal(response.statusCode, 403);
  }
  assert.equal(f.operations(), 0);
});

test("sign-in refuses hostile origin and missing authenticated session before provider work", async () => {
  const f = fixture();
  for (const headers of [
    { origin: "https://attacker.example", authorization: "Bearer fixture" },
    { origin: "https://app.example" },
  ]) {
    const response = await f.invoke("post", "/start", { admin: true, headers });
    assert.equal(response.statusCode, 400);
  }
  assert.equal(f.operations(), 0);
});

test("malformed or unbound callback cannot exchange codes or store grants", async () => {
  const f = fixture();
  for (const body of [
    { state: "a".repeat(43), code: "code", error: "denied" },
    { state: ["a".repeat(43)], code: "code" },
    { state: "a".repeat(43), code: "code" },
  ]) {
    const response = await f.invoke("post", "/complete", {
      admin: true, headers: { authorization: "Bearer fixture" }, body,
    });
    assert.equal(response.statusCode, 400);
  }
  assert.equal(f.operations(), 0);
});
