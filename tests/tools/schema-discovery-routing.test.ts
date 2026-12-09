import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { transformSync } from "esbuild";
import * as cap from "../../server/lib/tool-cap";
import * as routing from "../../server/lib/tool-routing-context";
import { requestWithModelToolRoster, isToolAllowedInModelRound } from "../../server/lib/model-tool-authorization";

function loadRouter(deprecateInspection: boolean, withExports = false) {
  const mod = { exports: {} as any };
  vm.runInNewContext(transformSync(readFileSync("server/tool-router.ts", "utf8"), {
    loader: "ts", format: "cjs",
  }).code, {
    module: mod, exports: mod.exports, process: { env: {} }, console: { log() {}, warn() {} },
    require: (name: string) => {
      if (name === "./tool-registry") return { buildCategoryMap: () => ({
        business: ["opportunity_bank_file", "owner_business_overview", "a", "b", "c", "d", "e"],
      }) };
      if (name === "./scaffolding") return { classifyRequest: () => ({ confidence: 0 }) };
      if (name === "./tool-curator") return {
        matchHintsToMessage: () => [], buildContrastiveNote: () => "",
        filterDeprecated: (tools: any[]) => tools.filter(t => !deprecateInspection || t.function.name !== "introspect_tools"),
        rankByPerformance: async (_tenant: number, names: string[]) => names,
        semanticRank: async () => [],
      };
      if (name === "./lib/tool-cap") return cap;
      if (name === "./agentic/autonomous-budget") return { ownerTenantId: () => 1 };
      if (name === "./lib/instinct-read-draft") return { isInstinctReadDraft: () => false };
      if (name === "./lib/business-pilot-routing") return { isInteractivePilotRequest: () => false };
      if (name === "./lib/tool-routing-context") return routing;
      throw new Error(`Unexpected router dependency: ${name}`);
    },
  });
  return withExports ? mod.exports : mod.exports.routeTools;
}

test("all 18 current persona roles retain schema discovery in capped owner and customer menus", async () => {
  // Current development role fixtures, not additional grants. The roster below
  // deliberately contains only tools assumed already authorized by the caller.
  const roles = [
    "Personal Assistant", "Media Producer", "Vision Analyst", "Metrics Analyst",
    "Customer Voice", "Strategist", "Knowledge Lead", "Brand Voice", "Intelligence",
    "Deep Research", "Project Lead", "Energy Coach", "Designer", "Legal", "Operations",
    "Wellness Coach ([Your Product])", "Growth Hacker — Acquisition & Experiments",
    "UX Researcher — Voice of the User",
  ];
  const router = loadRouter(true, true);
  const tools = [
    "introspect_tools", "recall_context", "read_file", "delegate_task", "project",
    "spark_send_message", "grok_send_message", "instinct_send_message",
    ...Array.from({ length: 60 }, (_, i) => `filler_${i}`),
  ].map(name => ({
    type: "function", function: { name, description: name, parameters: { type: "object", properties: {} } },
  }));
  for (const [index, role] of roles.entries()) {
    for (const tenantId of [1, 7]) {
      const personaId = index + 1;
      const routed = await router.routeTools(tools, [{ role: "user", content:
        "Find the existing tool and inspect its exact schema before proceeding." }], {
        tenantId, personaId, personaRole: role, maxTools: 40, forceCategories: ["business"],
      });
      const blocked = router.getPersonaBlockedTools(role);
      const menu = routed.tools.filter((tool: any) => !blocked.has(tool.function.name));
      let roster: string[] = [];
      requestWithModelToolRoster({ tools: menu }, names => { roster = names; }, () => undefined);
      assert.ok(roster.includes("introspect_tools"), `${personaId}/${role}/tenant ${tenantId}`);
      assert.ok(roster.includes("read_file"), `${personaId}: runbook-reading path remains available`);
      assert.ok(!roster.includes("exec"), "discovery must not invent owner shell access");
      assert.ok(!roster.includes("test_api_keys"), "ordinary discovery must not invent diagnostic authority");
    }
  }
});

test("Felix can inspect schemas in the actual capped filing roster even if curator deprecates inspection", async () => {
  const tools = ["introspect_tools", "opportunity_bank_file", "owner_business_overview",
    "spark_send_message", "a", "b", "c", "d", "e"].map(name => ({
    type: "function", function: { name, description: name, parameters: { type: "object", properties: {} } },
  }));
  for (const deprecate of [false, true]) {
    const routeTools = loadRouter(deprecate);
    const result = await routeTools(tools, [{ role: "user", content: "File six opportunities as unvalidated Ideas" }], {
      tenantId: 1, personaId: 2, maxTools: 1, forceCategories: ["business"],
    });
    let roster: string[] = [];
    requestWithModelToolRoster({ tools: result.tools }, names => { roster = names; }, () => undefined);
    assert.equal(isToolAllowedInModelRound("opportunity_bank_file", roster), true);
    assert.equal(isToolAllowedInModelRound("introspect_tools", roster), true, `curator deprecated=${deprecate}`);
    assert.equal(isToolAllowedInModelRound("exec", roster), false);
  }
});

test("filtered chat menus keep schema inspection before the normal blocked-tool filter", () => {
  const source = readFileSync("server/chat-engine.ts", "utf8");
  const array = source.match(/const LEAN_ALWAYS_INCLUDE = (\[[\s\S]*?\]);/);
  assert.ok(array);
  const names = vm.runInNewContext(array[1]) as string[];
  assert.ok(names.includes("introspect_tools"));
});

test("owner Felix's actual capped API roster retains the Legion diagnostic without dropping handoff slots", async () => {
  const routeTools = loadRouter(false);
  const tools = ["test_api_keys", "cash_flow_summary", "spark_send_message",
    "grok_send_message", "instinct_send_message", "a", "b", "c", "d", "e"].map(name => ({
    type: "function", function: { name, description: name, parameters: { type: "object", properties: {} } },
  }));
  const result = await routeTools(tools, [{ role: "user", content:
    "Check legion-local / Mellum 2.1 using the fixed 17 + 25 acceptance test." }], {
    tenantId: 1, personaId: 2, maxTools: 1, forceCategories: ["business"],
  });
  let roster: string[] = [];
  requestWithModelToolRoster({ tools: result.tools }, names => { roster = names; }, () => undefined);
  for (const name of ["test_api_keys", "spark_send_message", "grok_send_message", "instinct_send_message"])
    assert.equal(isToolAllowedInModelRound(name, roster), true, name);
  assert.match(result.contrastiveNote ?? "", /local_check/);
});
