import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { runWithTenant } from "../../server/lib/tenant-context";

const compile = (text: string) => ts.transpileModule(text, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

// No application imports: even import-time model clients, DB access and repair
// hooks are excluded. Unmapped dynamic imports fail rather than reaching live code.
function evaluate(text: string, scope: Record<string, unknown> = {}) {
  const module = { exports: {} as any };
  vm.runInNewContext(compile(text), { module, exports: module.exports, ...scope });
  return module.exports;
}

export function sourceFunctions(file: string, names: string[], scope = {}) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const functions = source.statements.filter(n =>
    ts.isFunctionDeclaration(n) && names.includes(n.name?.text ?? ""));
  assert.equal(functions.length, names.length, `Missing source function in ${file}`);
  return evaluate(functions.map(n => n.getText(source)).join("\n"), scope);
}

export function offlineLaunch(executeTool: (...args: any[]) => Promise<any>) {
  const brief = sourceFunctions("server/build-video-from-brief.ts", [
    "isBwbWeeklyRecapBrief", "extractBwbWeekWindow", "extractBwbWeightFacts",
  ]);
  const executor = evaluate(fs.readFileSync("server/lib/bwb-web-chat-tool-executor.ts", "utf8"), {
    require: (name: string) => {
      if (name === "../tools") return { executeTool };
      if (name === "../tenant-constants") return { ADMIN_TENANT_ID: 1 };
      throw new Error(`Offline executor import refused: ${name}`);
    },
  });
  const launch = evaluate(fs.readFileSync("server/lib/bwb-web-chat-launch.ts", "utf8"), {
    require: (name: string) => {
      if (name === "../build-video-from-brief") return brief;
      if (name === "./bwb-web-chat-intent") {
        return evaluate(fs.readFileSync("server/lib/bwb-web-chat-intent.ts", "utf8"));
      }
      // Fixed fixture window only; date/fact extraction itself stays real.
      if (name === "../../scripts/lib/drive-discover") {
        return { autoPinWindowYmd: () => ({ start: "2026-11-29", end: "2026-12-05" }) };
      }
      throw new Error(`Offline launch import refused: ${name}`);
    },
  });
  return { ...launch, ...executor };
}

export function actualChatPreflight(options: {
  executeTool: (...args: any[]) => Promise<any>;
  policy?: string;
  scan?: (content: string) => { safe: boolean; warnings: string[]; content: string };
  usageAllowed?: boolean;
  rateAllowed?: boolean;
  felixId?: number;
}) {
  const { launchBwbWeeklyRecapFromOwnerWebChat, executeBwbWeeklyBuildFromOwnerWebChat } = offlineLaunch(options.executeTool);
  const auth = sourceFunctions("server/auth.ts",
    ["getTenantFromRequest", "isAdminRequest", "isPlatformAdmin", "authMiddleware"], {
      ADMIN_TENANT_ID: 1, getReplitAuthUser: () => undefined, tenantCacheByReplitUser: new Map(),
      // This fixture only mounts the protected messages route.
      isPublicPath: () => false,
      storage: { getSettings: async () => ({ accessPin: "synthetic-configured-pin-hash" }) },
      getSession: async (token: string) => {
        if (token === "offline-owner-session") return { tenantId: 1, isAdmin: true };
        if (token === "offline-customer-session") return { tenantId: 42, isAdmin: false };
        return null;
      },
      validateApiKey: async (token: string, req: any) => {
        if (token !== "vc_offline_owner_key") return false;
        req.tenantId = 1;
        return true;
      },
      checkApiKeyScopes: () => null,
      require: (name: string) => {
        assert.equal(name, "./lib/tenant-context", "Unexpected authentication import");
        return { runWithTenant };
      },
    });
  const text = fs.readFileSync("server/routes.ts", "utf8");
  const source = ts.createSourceFile("routes.ts", text, ts.ScriptTarget.Latest, true);
  let handler: ts.ArrowFunction | undefined;
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "post" && ts.isStringLiteral(node.arguments[0]) &&
      node.arguments[0].text === "/api/conversations/:id/messages") {
      assert.ok(ts.isArrowFunction(node.arguments[1]));
      handler = node.arguments[1] as ts.ArrowFunction;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(handler, "Real HTTP message handler missing");
  const handlerText = handler.getText(source);
  const boundary = handlerText.indexOf('sendStatus("loading_context");');
  assert.ok(boundary > 0, "Model preparation boundary missing");
  // Execute the unmodified production ingress through the whole launch block.
  // Replace ONLY the later model continuation; close its original try/finally.
  const prefix = handlerText.slice(0, boundary) +
    'if (globalKeepalive) clearInterval(globalKeepalive); return res.end("offline-model-continuation"); } finally { releaseQueue?.(); } }';
  const persisted: any[] = [];
  const conv = { id: 967, tenantId: 1, personaId: 2 };
  const noop = () => {};
  const modules: Record<string, any> = {
    "./lib/tenant-rate-limit": { checkTenantRate: () => ({ allowed: options.rateAllowed !== false, retryAfterSeconds: 1 }) },
    "./usage-metering": {
      checkMessageLimit: async () => ({ allowed: options.usageAllowed !== false, current: 0, limit: 100 }),
      trackMessage: async () => {},
    },
    "./lib/action-first-mode": { detectActionFirstModeCommand: () => null },
    "./sentiment-detector": { detectSentiment: () => ({ triggers: [] }), logSentimentEvent: async () => {} },
    "./auto-consolidation": { trackConversationActivity: noop },
    "./safety/third-party-identity-guard": { thirdPartyIdentityGuardEnabled: () => false },
    "./lib/bwb-web-chat-launch": { launchBwbWeeklyRecapFromOwnerWebChat },
    "./lib/bwb-web-chat-tool-executor": { executeBwbWeeklyBuildFromOwnerWebChat },
    "./safety/destructive-tool-policy": { enforceToolPolicy: () => ({ action: options.policy ?? "allow" }) },
  };
  const result = evaluate(`module.exports = ${prefix}`, {
    ...auth, ADMIN_TENANT_ID: 1, console: { log: noop, warn: noop, error: noop },
    require: (name: string) => {
      assert.ok(modules[name], `Offline HTTP import refused: ${name}`);
      return modules[name];
    },
    notifyHeartbeatActivity: noop,
    storage: {
      getConversation: async () => conv,
      getPersona: async (id: number) => ({ id: id === 2 ? (options.felixId ?? 2) : id, name: "Felix" }),
      getActivePersona: async () => ({ id: 2, name: "Felix" }),
      createMessage: async (row: any) => { const saved = { ...row, id: persisted.length + 1 }; persisted.push(saved); return saved; },
      getMessages: async () => persisted, getSettings: async () => ({}),
    },
    getConversationForPlatformAdmin: async () => conv,
    acquireConversationLock: async () => noop,
    scanInboundMessage: () => ({ containsSecret: false }),
    scanAndAnnotate: options.scan ?? ((content: string) => ({ safe: true, warnings: [], content })),
    broadcastToConversation: noop, emitHookEvent: async () => {},
    watchRequestDisconnect: noop, setInterval, clearInterval, AbortController,
  });
  return { handler: result, authMiddleware: auth.authMiddleware, persisted };
}
