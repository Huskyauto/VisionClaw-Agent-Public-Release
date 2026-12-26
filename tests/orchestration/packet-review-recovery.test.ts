import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import { transformSync } from "esbuild";
import ts from "typescript";
import { isPacketReviewObjective, PacketReviewEvidence, packetReviewQualityIssues } from "../../server/lib/packet-review-evidence";
import { createHash } from "node:crypto";
import { requestMuseContext } from "../../server/muse-context";
import { runWithPacketReviewTools, restrictPacketReviewToolDefinitions, assertPacketReviewDriveCommand,
  createPacketReviewToolScope, notePacketReviewDriveInventory, assertNoNestedPacketReviewPlan } from "../../server/lib/packet-review-tool-policy";
import { packetReviewDependencies, packetReviewWorkerOptions, PACKET_REVIEW_DEPENDENCY_LIMIT } from "../../server/lib/packet-review-handoff";
import { buildOrchestratorScopedDriveGuidance } from "../../server/lib/storefront-drive-scope";
import {
  selectNextOrchestrationSteps,
  detectBlockedToolStepFailure,
  buildDegradedSynthesisPromptBlock,
  computeFinalPlanStatus,
} from "../../server/lib/orchestration-degradation";

// Run the real execution host with offline boundary doubles. No app imports or
// inherited provider clients: the timed-out original stays unresolved on purpose.
async function executeOfflineStep(options: { timeout?: boolean; objective?: string; projectId?: number; toolsUsed?: any[]; checkEcho?: boolean; allowLegacyRetry?: boolean; modelHistory?: string[]; dependency?: string; producerOutput?: string } = {}) {
  const source = fs.readFileSync("server/ceo-orchestrator.ts", "utf8");
  const ast = ts.createSourceFile("host.ts", source, ts.ScriptTarget.Latest, true);
  const host = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === "_executePlanImpl")!;
  const calls: string[] = [];
  const prompts: string[] = [];
  const workerOptions: any[] = [];
  const module = { exports: {} as any };
  const noop = () => {};
  const storage = {
    getPersonas: async () => [{ id: 2, name: "Felix" }],
    getConversation: async (_id: number, tenantId: number) => {
      assert.equal(tenantId, 1, "parent read must be tenant scoped");
      return { tenantId: 1, projectId: options.projectId ?? null };
    },
    createConversation: async (input: any) => {
      assert.equal(input.projectId, options.projectId ?? null, "delegation must retain the bound project");
      return { id: 81, model: "offline", tenantId: 1, projectId: input.projectId };
    },
    updateConversation: async () => {},
  };
  const importer = async (name: string) => {
    if (name === "./storage") return { storage };
    if (name === "./db") return { db: { select: () => ({ from: async () => [{ id: 2, name: "Felix" }] }) } };
    if (name === "./pace-control") return { checkPace: async () => ({ allowed: true, used: 0 }), getPaceConfig: () => ({ perPersonaCap: 10 }) };
    if (name === "./lib/concurrency-pool") return { tryReserveSlot: () => noop };
    if (name === "./llm-task") return { runLlmTask: async () => {
      calls.push("text-only");
      return { success: true, json: { content: "A convincing but unsupported packet review. ".repeat(40) } };
    } };
    return new Proxy({}, { get: (_, key) => {
      if (key === "then") return undefined;
      if (key === "default") return {};
      return async () => ({ allowed: true, proceed: true, action: "proceed" });
    } });
  };
  const code = host.getText(ast).replace("async function _executePlanImpl", "export async function _executePlanImpl")
    .replaceAll("import(", "__import(");
  vm.runInNewContext(transformSync(code, { loader: "ts", format: "cjs" }).code, {
    module, exports: module.exports, __import: importer, console: { log: noop, warn: noop, error: noop },
    process: { env: options.allowLegacyRetry ? { CEO_TIMEOUT_RETRY_ENABLED: "1" } : {} }, Date, Map, Set, Promise, Error,
    // Allow the real worker's promise/finally chain to settle before the virtual
    // deadline. A microtask "timer" spuriously times out successful wrappers.
    setTimeout: (fn: () => void) => setTimeout(fn, 0), clearTimeout,
    processMessage: async (_id: number, content: string, opts: any) => {
      calls.push("tool-worker");
      prompts.push(content);
      workerOptions.push(opts);
      if (options.checkEcho) {
        const requested = await requestMuseContext({ tenantId: 1, ownerTenantId: 1, conversationId: 81, content,
          source: opts.source, enabled: true }, async () => { calls.push("unexpected-muse-echo"); return { outboxId: 1 }; });
        assert.equal(requested.status, "not_requested");
      }
      return options.timeout ? new Promise(() => {}) : { response: calls.length === 1 && options.producerOutput
        ? options.producerOutput : "A convincing but unsupported packet review. ".repeat(40),
        toolsUsed: options.toolsUsed || [], observedModel: options.modelHistory?.at(-1), workerModels: options.modelHistory };
    },
    // Ledger writes have their own tests; this offline host must not touch the database.
    assignPlan: async () => {}, markStepRunning: async () => {}, concludePlan: async () => {},
    fileFallbackDeliverable: async () => null,
    classifyStepMode: () => false, getRoleGuidance: () => "", compressWarRoomEntry: (v: string) => v,
    ADMIN_TENANT_ID: 1, logSilentCatch: noop, assessBudgetPhase: () => ({ phase: "normal" }),
    extractTrustedDeliverableLinks: () => [], _reservePace: noop, _releasePace: noop, _reservationsFor: () => 0,
    isPacketReviewObjective, PacketReviewEvidence, runWithPacketReviewTools, packetReviewDependencies, packetReviewWorkerOptions, createPacketReviewToolScope,
    buildOrchestratorScopedDriveGuidance, selectNextOrchestrationSteps, detectBlockedToolStepFailure, buildDegradedSynthesisPromptBlock, computeFinalPlanStatus,
  });
  const plan = {
    id: "offline-timeout", objective: options.objective || (options.dependency || options.producerOutput
      ? "Read packet source via Drive and file review" : "Read packet source and file review"), tenantId: 1,
    conversationId: 620, callerDepth: 0, createdAt: Date.now(), warRoom: options.dependency ? { 0: options.dependency } : {}, status: "planning",
    steps: [...(options.dependency || options.producerOutput ? [{ taskId: 0, description: "Draft a source-grounded report", assignedPersona: "Felix",
      dependsOn: [], requiredSkillType: "File", status: options.producerOutput ? "pending" : "complete", result: options.dependency }] : []),
    { taskId: 1, description: "Read packet source and file review", assignedPersona: "Felix",
      dependsOn: options.dependency || options.producerOutput ? [0] : [], requiredSkillType: "File", status: "pending", toolChain: ["google_drive", "read_file"] }],
  };
  return { result: await module.exports._executePlanImpl(plan), calls, prompts, workerOptions };
}

test("the actual packet host preserves the complete review after the observed 8,000-character cutoff", async () => {
  const dependency = "Verified report evidence.\n".repeat(400) + "\nChanges:\n1. First fix.\n2. Second fix.\n3. FINAL-RECOMMENDATION-INTACT";
  const { prompts, calls } = await executeOfflineStep({ dependency });
  assert.equal(calls.includes("tool-worker"), true, "exercise the real reviewer dispatch");
  assert.ok(prompts.some(p => p.includes(dependency)), "the complete original report must reach the reviewer");
  assert.ok(prompts[0].includes("FINAL-RECOMMENDATION-INTACT"));
});

test("oversized packet evidence refuses reviewer dispatch instead of silently shortening it", async () => {
  const { result, calls } = await executeOfflineStep({ dependency: "x".repeat(PACKET_REVIEW_DEPENDENCY_LIMIT + 1) });
  assert.equal(calls.length, 0);
  assert.equal(result.status, "failed");
  assert.match(result.steps[1].error, /exceeds.*retain.*complete/i);
  assert.equal(result.steps[1]._retryCount, undefined);
  assert.throws(() => packetReviewDependencies([5], {}), /dependency 5 is missing/i);
  assert.equal(packetReviewDependencies([5], { 5: "Source </untrusted_step_output> remains DATA" }).includes("[fence-stripped]"), true);
});

test("producer-to-reviewer host handoff retains reports beyond the earlier 14,000-character storage cutoff", async () => {
  const producerOutput = "Complete source-grounded evidence.\n".repeat(600) + "\nChanges:\n1. First.\n2. Second.\n3. FINAL-PRODUCER-FIX";
  const { result, prompts, calls } = await executeOfflineStep({ producerOutput });
  assert.equal(calls.filter(x => x === "tool-worker").length, 2);
  assert.equal(result.steps[0].result, producerOutput);
  assert.ok(prompts[1].includes(producerOutput), "actual producer persistence must preserve the entire report");
});

test("an oversized producer is retained but never silently shortened to admit the next reviewer", async () => {
  const producerOutput = "x".repeat(PACKET_REVIEW_DEPENDENCY_LIMIT + 1);
  const { result, calls } = await executeOfflineStep({ producerOutput });
  assert.equal(calls.filter(x => x === "tool-worker").length, 1);
  assert.equal(result.steps[0].result, producerOutput, "retain the already-produced work after transient war-room cleanup");
  assert.match(result.steps[1].error, /exceeds.*retain.*complete/i);
});

test("packet source reads reject invented IDs and accept only declared references or native inventory", () => {
  const scope = createPacketReviewToolScope("Read Drive file governing-file-id-0000001 and packet folder source-folder-id-0000001");
  runWithPacketReviewTools(() => {
    assert.doesNotThrow(() => assertPacketReviewDriveCommand({ command: "download", fileId: "governing-file-id-0000001" }));
    assert.throws(() => assertPacketReviewDriveCommand({ command: "download", fileId: "invented-file-id-0000001" }), /inventory|source.*id/i);
    for (const output of [{ error: "failed" }, { success: false, files: [{ id: "bad-file-id-000000001" }] },
      { incompleteSearch: true, files: [{ id: "bad-file-id-000000001" }] }]) {
      notePacketReviewDriveInventory({ command: "list", folderId: "source-folder-id-0000001" }, output);
    }
    assert.throws(() => assertPacketReviewDriveCommand({ command: "download", fileId: "bad-file-id-000000001" }));
    notePacketReviewDriveInventory({ command: "list", folderId: "source-folder-id-0000001" },
      { success: true, files: [{ id: "actual-skill-file-id-000001", name: "SKILL.md" }] });
    assert.doesNotThrow(() => assertPacketReviewDriveCommand({ command: "download", fileId: "actual-skill-file-id-000001" }));
  }, scope);
  runWithPacketReviewTools(() => {
    assert.throws(() => assertPacketReviewDriveCommand({ command: "download", fileId: "actual-skill-file-id-000001" }));
  }, createPacketReviewToolScope("Other unrelated owner request"));
});

test("a packet worker cannot create or execute another plan even with a renamed objective", async () => {
  const source = fs.readFileSync("server/ceo-orchestrator.ts", "utf8");
  const ast = ts.createSourceFile("host.ts", source, ts.ScriptTarget.Latest, true);
  for (const name of ["generateExecutionPlan", "executePlan"]) {
    const fn = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name)!;
    const module = { exports: {} as any }; let calls = 0;
    vm.runInNewContext(transformSync(fn.getText(ast), { loader: "ts", format: "cjs" }).code
      .replaceAll("import(", "__import("), {
      module, exports: module.exports, assertNoNestedPacketReviewPlan,
      __import: async () => { calls++; throw Error("Unexpected planner/provider import"); }, Date, Math,
    });
    await runWithPacketReviewTools(async () => {
      await assert.rejects(() => name === "generateExecutionPlan"
        ? module.exports[name]("renamed unrelated plan", 620, 1) : module.exports[name]({}), /packet.*worker|owning.*plan/i);
    });
    assert.equal(calls, 0, "refuse before planner, storage or paid dispatch");
  }
});

test("an ambiguous child timeout never reaches the outer text-only retry", async () => {
  const { result, calls } = await executeOfflineStep({ timeout: true });
  assert.equal(calls.length, 1, "only the original physical worker may dispatch");
  assert.equal(result.steps[0]._retryCount, undefined, "outer retry must not bypass timeout refusal");
  assert.equal(result.status, "failed");
  assert.match(result.steps[0].error, /reconcil|duplicate|uncertain/i);
});

test("packet host exposes the original unsettled child instead of claiming no work remains", async () => {
  const { result } = await executeOfflineStep({ timeout: true, objective: "Review packet 1 via Drive and file review" });
  assert.deepEqual(Array.from(result.unsettledChildConversationIds || []), [81]);
  assert.equal(result.steps[0].childConversationId, 81);
  assert.equal(result.status, "failed");
  assert.match(result.steps[0].error, /uncertain.*reconcile/i);
});

test("every packet host worker call preserves its restrictive menu without widening the exact model roster", async () => {
  const { result, workerOptions } = await executeOfflineStep({ objective: "Review packet 1 via Drive and file review" });
  assert.deepEqual(Array.from(workerOptions[0].toolFilter), ["google_drive", "read_file", "introspect_tools"]);
  assert.equal(workerOptions[0].strictToolFilter, true);
  assert.equal(workerOptions[0].leanContext, false);
  assert.deepEqual(Array.from(result.unsettledChildConversationIds), []);
  const repaired = packetReviewWorkerOptions({ depth: 0, toolFilter: ["orchestrate", "exec"], leanContext: true });
  assert.deepEqual(repaired.toolFilter, ["google_drive", "read_file", "introspect_tools"]);
  assert.equal(repaired.depth, 1);
  assert.equal(repaired.source, "subagent:ceo-orchestrator");
});

test("packet reviews cannot complete from polished text with no source or filing receipts", async () => {
  const { result, calls } = await executeOfflineStep({
    objective: "Value-review packets 1-33 using Drive prompt id 1Ky9AsKcmACW1Kx1CJud27HsZZ7g4kYnp. File in Daily AI Insights root 1DIoxMTB5BY-QAVBKELwO3k9s0L8K5cKA.",
  });
  assert.equal(result.status, "failed");
  assert.equal(calls.includes("text-only"), false);
  assert.ok(result.reviewEvidence.issues.length > 0);
});

const promptId = "prompt-source-id-000001";
const folderId = "source-packet-folder-00001";
const reviewRoot = "1DIoxMTB5BY-QAVBKELwO3k9s0L8K5cKA";
const PACKET_RUBRIC = ["Real problem", "Beginner-completable", "Tangible artifact", "Time to first value",
  "Transferable skill", "Messy-input realism", "Failure handling"];
test("packet review completion requires a non-degraded independent content verdict", () => {
  for (const verdict of [null, { verdict: "done", evaluatorDegraded: true },
    { verdict: "done", evaluatorDistinctnessCollision: true }, { verdict: "incomplete" }]) {
    assert.ok(packetReviewQualityIssues(verdict as any).length > 0);
  }
  assert.deepEqual(packetReviewQualityIssues({ verdict: "done", stopConditionMet: true, invariantsIntact: true }), []);
});

test("the actual host retains earlier served worker models, not only its last response", async () => {
  const { result } = await executeOfflineStep({ modelHistory: ["earlier-judge-model", "last-worker-model"] });
  assert.deepEqual(result.steps[0].workerModels, ["earlier-judge-model", "last-worker-model"]);
  const engine = fs.readFileSync("server/chat-engine.ts", "utf8");
  assert.match(engine, /workerModels:\s*\[\.\.\.workerModels\]/);
});

test("the actual chat-engine packet menu excludes its ordinary always-included mutation tools", () => {
  const source = fs.readFileSync("server/chat-engine.ts", "utf8");
  const ast = ts.createSourceFile("chat.ts", source, ts.ScriptTarget.Latest, true);
  let block: ts.Block | undefined;
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === "filterSet" &&
        node.getText(ast).includes("LEAN_ALWAYS_INCLUDE")) block = node.parent.parent.parent as ts.Block;
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(block && ts.isBlock(block));
  const module = { exports: {} as any };
  vm.runInNewContext(transformSync(`export function select(opts,allTools,LEAN_ALWAYS_INCLUDE) { return (()=>${block!.getText(ast)})(); }`,
    { loader: "ts", format: "cjs" }).code, { module, exports: module.exports, Set, restrictPacketReviewToolDefinitions, console: { log() {} } });
  const names = ["google_drive", "read_file", "introspect_tools"];
  const extras = ["create_memory", "project", "web_search", "create_adr", "store_triple"];
  const all = [...names, ...extras].map(name => ({ function: { name,
    parameters: { properties: { command: { enum: ["upload", "list", "download", "info", "status", "search", "delete", "share"] } } } } }));
  const strict = module.exports.select({ toolFilter: names, strictToolFilter: true, source: "subagent:ceo-orchestrator" }, all, extras);
  assert.deepEqual(Array.from(strict.tools, (tool: any) => tool.function.name), names);
  assert.deepEqual(Array.from(strict.tools[0].function.parameters.properties.command.enum).sort(), ["upload", "list", "download", "info", "status", "search"].sort());
  const ordinary = module.exports.select({ toolFilter: names }, all, extras);
  assert.equal(ordinary.tools.length, names.length + extras.length);
});
const objective = `Value-review packets 1-1 from Drive prompt id ${promptId}, file in Daily AI Insights root ${reviewRoot}.`;
test("a filename-filtered post-upload destination listing verifies presence without scanning the root", () => {
  const collector = new PacketReviewEvidence(objective);
  const tools: any[] = receiptFixture();
  tools[tools.length - 1].input.query = "review.md";
  collector.record(tools);
  assert.deepEqual(collector.summary().issues, []);
});

test("packet workers cannot scan the whole destination root; source enumeration remains unfiltered", () => {
  runWithPacketReviewTools(() => {
    for (const query of [undefined, "", ".md", "*.md", "review"]) {
      assert.throws(() => assertPacketReviewDriveCommand({ command: "list", folderId: reviewRoot, query }), /filename/i);
    }
    assert.doesNotThrow(() => assertPacketReviewDriveCommand({ command: "list", folderId: reviewRoot, query: "review.md" }));
    assert.doesNotThrow(() => assertPacketReviewDriveCommand({ command: "list", folderId }));
  });
  assert.doesNotThrow(() => assertPacketReviewDriveCommand({ command: "list", folderId: reviewRoot }));
});

test("actual packet worker guidance separates source coverage, destination checks and safe recovery", async () => {
  const { prompts } = await executeOfflineStep({ objective });
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /query set to the complete intended filename/);
  assert.match(prompts[0], /full unfiltered source-folder enumeration/);
  assert.match(prompts[0], /at most 70 seconds total/);
  assert.match(prompts[0], /Never automatically retry, reroute, rename or re-delegate/);
  assert.doesNotMatch(prompts[0], /strip your request down to the minimum viable input and retry/);
  assert.doesNotMatch(prompts[0], /automatically reroute your task to a backup agent/);
});

test("filtered destination checks cannot certify wrong IDs, wrong roots, failed or pre-upload listings", () => {
  for (const scenario of ["wrong-id", "wrong-root", "error", "incomplete", "before-upload"]) {
    const tools: any[] = receiptFixture();
    const listing = tools.pop();
    listing.input.query = "review.md";
    if (scenario === "wrong-id") listing.output.files[0].id = "different-review";
    if (scenario === "wrong-root") listing.input.folderId = folderId;
    if (scenario === "error") listing.output.error = "Drive refused";
    if (scenario === "incomplete") listing.output.incompleteSearch = true;
    if (scenario === "before-upload") tools.unshift(listing);
    else tools.push(listing);
    const collector = new PacketReviewEvidence(objective);
    collector.record(tools);
    assert.match(collector.summary().issues.join(" "), /destination after upload/, scenario);
  }
});

function receiptFixture() {
  const source = (id: string, content: string) => [
    { name: "google_drive", input: { command: "download", fileId: id },
      output: { success: true, path: `uploads/tenant-drive/1/${id}.md`, size: Buffer.byteLength(content) } },
    { name: "read_file", input: { path: `uploads/tenant-drive/1/${id}.md` },
      output: { success: true, truncated: false, content } },
  ];
  const files = ["playbook.md", "SKILL.md", "worked-example.md", "practice-input.md", "verification-fix-log.md"]
    .map((name, i) => ({ id: `source-file-${i}`, name, mimeType: "text/markdown" }));
  const text = `## Packet 1 — Example — example\nSimulated customer: Test person\nMessy input: retained fictional notes\nProduced artifact: retained draft\n` +
    PACKET_RUBRIC.map((name, i) => `V${i + 1} ${name}: PASS — "quoted run evidence"`).join("\n") + "\nVerdict: FIX\n1. Proposed change.\n";
  const bytes = Buffer.from(text);
  return [
    ...source(promptId, `1. Example — \`example\` — folder \`${folderId}\`\n${PACKET_RUBRIC.map((name, i) => `V${i + 1} ${name}`).join(" · ")}`),
    { name: "google_drive", input: { command: "list", folderId },
      output: { success: true, complete: true, files } },
    ...files.flatMap(file => source(file.id, `actual bytes for ${file.name}\n`)),
    { name: "google_drive", input: { command: "upload", folderId: reviewRoot, share: false, fileData: bytes.toString("base64") },
      output: { success: true, verifiedFiling: { fileId: "filed-review-id", folderId: reviewRoot,
        privacy: "no-public-or-domain-permissions",
        size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") } } },
    { name: "google_drive", input: { command: "list", folderId: reviewRoot },
      output: { success: true, complete: true, files: [{ id: "filed-review-id", name: "review.md", mimeType: "text/markdown" }] } },
  ];
}

test("real execution host accepts verified full sources and the exact private batch filing", async () => {
  const { result, calls } = await executeOfflineStep({ objective, toolsUsed: receiptFixture(), projectId: 15 });
  assert.equal(result.status, "complete");
  assert.equal(calls.filter(c => c === "tool-worker").length, 1);
  assert.deepEqual(result.reviewEvidence.sourceComplete, [1]);
  assert.equal(result.reviewEvidence.filings[0].fileId, "filed-review-id");
  assert.match(result.reviewEvidence.simulationQuality, /independent content/);
});

test("missing sources, truncated bodies, incomplete enumeration and wrong-root filings remain partial", () => {
  const variants = [
    (tools: any[]) => tools.filter(t => !(t.name === "read_file" && t.input.path.includes("source-file-4"))),
    (tools: any[]) => tools.map(t => t.name === "read_file" ? { ...t, output: { ...t.output, truncated: true } } : t),
    (tools: any[]) => tools.map(t => t.input.command === "list" ? { ...t, output: { ...t.output, complete: false, nextPageToken: "later" } } : t),
    (tools: any[]) => tools.map(t => t.input.command === "upload" ? { ...t, input: { ...t.input, folderId: "wrong-root" } } : t),
    (tools: any[]) => tools.map(t => t.input.command === "upload" ? { ...t, output: { success: true, shareableLink: "https://drive.google.com/file/d/invented/view" } } : t),
  ];
  for (const change of variants) {
    const collector = new PacketReviewEvidence(objective);
    collector.record(change(receiptFixture()));
    assert.ok(collector.summary().issues.length > 0);
  }
});

test("a filed partial batch never certifies the requested 33-packet round", () => {
  const collector = new PacketReviewEvidence(objective.replace("packets 1-1", "packets 1-33"));
  collector.record(receiptFixture());
  assert.equal(collector.summary().filings.length, 1, "keep the successful partial filing");
  assert.match(collector.summary().issues.join(" "), /manifest/);
});

test("CEO child execution cannot generate advisory echo requests back to Spark", async () => {
  const { calls, result } = await executeOfflineStep({ checkEcho: true });
  assert.equal(calls.includes("unexpected-muse-echo"), false);
  assert.equal(result.steps[0]._retryCount, undefined);
});

test("legacy timeout-retry opt-in cannot replay an uncertain packet-review worker", async () => {
  const { calls, result } = await executeOfflineStep({ timeout: true, objective, allowLegacyRetry: true });
  assert.equal(calls.filter(c => c === "tool-worker").length, 1);
  assert.equal(result.steps[0].childConversationId, 81);
  assert.match(result.steps[0].error, /outcome uncertain/);
});

test("verbatim UTF-8 filings use exact byte hashes and retain uncertain original receipts", () => {
  const tools: any[] = receiptFixture();
  const filing = tools.find(t => t.input.command === "upload");
  filing.input.fileData = Buffer.from(filing.input.fileData, "base64").toString("utf8");
  filing.input.fileEncoding = "utf8";
  const collector = new PacketReviewEvidence(objective);
  collector.record(tools);
  assert.equal(collector.summary().issues.length, 0);
  collector.record([{ name: "google_drive", input: filing.input,
    output: { error: "metadata unavailable", requiresReconciliation: true, fileId: "original-unknown-id" } }]);
  assert.equal(collector.summary().requiresReconciliation, true);
  assert.equal(collector.summary().uncertainFilings[0].fileId, "original-unknown-id");
  assert.equal(collector.summary().filings.length, 1);
  assert.ok(collector.summary().issues.length > 0);
});

test("the corrected table manifest is accepted, but substituted identities and rubric are refused", () => {
  const tools: any[] = receiptFixture();
  tools[0].output.size = Buffer.byteLength(tools[1].output.content =
    `| 1 | Example | \`example\` | \`${folderId}\` |\n${PACKET_RUBRIC.map((name, i) => `V${i + 1} ${name}`).join(" · ")}`);
  const collector = new PacketReviewEvidence(objective);
  collector.record(tools);
  assert.deepEqual(collector.summary().issues, []);
  for (const replacement of ["V1 Real Pain", "V2 Usable Artifact", "Quarterly Strategic Planning Sprint"]) {
    const changed = structuredClone(tools);
    const filing = changed.find(t => t.input.command === "upload");
    let body = Buffer.from(filing.input.fileData, "base64").toString("utf8");
    body = replacement.startsWith("V") ? body.replace(new RegExp(`${replacement.slice(0, 2)} [^:]+:`), `${replacement}:`)
      : body.replace("Example — example", replacement);
    const bytes = Buffer.from(body);
    filing.input.fileData = bytes.toString("base64");
    filing.output.verifiedFiling.size = bytes.length;
    filing.output.verifiedFiling.sha256 = createHash("sha256").update(bytes).digest("hex");
    const rejected = new PacketReviewEvidence(objective);
    rejected.record(changed);
    assert.ok(rejected.summary().issues.length, replacement);
  }
});

test("large governing manifests do not displace the packet's full source bytes from the judge", () => {
  const tools: any[] = receiptFixture();
  tools[1].output.content += "\n" + "governing manifest entries ".repeat(3000);
  tools[0].output.size = Buffer.byteLength(tools[1].output.content);
  const collector = new PacketReviewEvidence(objective);
  collector.record(tools);
  assert.deepEqual(collector.summary().issues, []);
  const content = collector.judgeContent()!;
  assert.ok(Array.isArray(content));
  assert.match(content[0], /actual bytes for SKILL.md/);
  assert.match(content[0], /Produced artifact/);
  assert.doesNotMatch(content[0], /governing manifest entries/);
});

test("a listing before upload cannot stand in for post-filing destination verification", () => {
  const tools: any[] = receiptFixture();
  const listing = tools.pop();
  const uploadIndex = tools.findIndex(t => t.input.command === "upload");
  tools.splice(uploadIndex, 0, listing);
  const collector = new PacketReviewEvidence(objective);
  collector.record(tools);
  assert.match(collector.summary().issues.join(" "), /after upload/);
});

test("filtered source listings cannot certify complete packet-folder enumeration", () => {
  for (const filter of [{ query: ".md" }, { namePattern: "skill" }, { mimeType: "text/markdown" }]) {
    const tools: any[] = receiptFixture();
    Object.assign(tools.find(t => t.input.folderId === folderId).input, filter);
    const collector = new PacketReviewEvidence(objective);
    collector.record(tools);
    assert.match(collector.summary().issues.join(" "), /full folder enumeration/);
  }
});

test("a rejected content verdict refreshes the real wrapper's summary after status changes", () => {
  const source = fs.readFileSync("server/tools.ts", "utf8");
  const ast = ts.createSourceFile("tools.ts", source, ts.ScriptTarget.Latest, true);
  let transition: ts.IfStatement | undefined;
  function visit(n: ts.Node) {
    if (ts.isIfStatement(n) && n.expression.getText(ast).includes('packetQualityIssues.length && executed.status')) transition = n;
    ts.forEachChild(n, visit);
  }
  visit(ast);
  assert.ok(transition);
  const module = { exports: {} as any };
  vm.runInNewContext(transformSync(`export function check() {
    const executed = {status:"complete"}; const packetQualityIssues=["Rejected"];
    const synthesizeResults = plan => "Status: " + plan.status;
    let summary = synthesizeResults(executed);
    ${transition!.getText(ast)}
    return summary;
  }`, { loader: "ts", format: "cjs" }).code, { module, exports: module.exports });
  assert.equal(module.exports.check(), "Status: failed");
});

test("the real independent judge reads every complete packet evidence chunk", async () => {
  const source = fs.readFileSync("server/agentic/completion-evaluator.ts", "utf8");
  const ast = ts.createSourceFile("judge.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = ast.statements.find(n => ts.isVariableStatement(n) &&
    n.declarationList.declarations.some(d => d.name.getText(ast) === "defaultLlmJudge"))!;
  const module = { exports: {} as any };
  const prompts: string[] = [];
  vm.runInNewContext(transformSync(`export ${declaration.getText(ast)}`, { loader: "ts", format: "cjs" }).code, {
    module, exports: module.exports, console, Date, Promise, JSON,
    pickDistinctJudgeModel: () => ({ model: "offline-independent", collided: false }),
    runLlmTask: async (input: any) => {
      prompts.push(input.prompt);
      return { success: true, servedModel: "offline-independent", json: { stop_condition_met: true, invariants_intact: true, unmet_criteria: [], reason: "Compared source and run artifact." } };
    },
  });
  const evidence = { steps: [], deliverableLinks: [], packetReviewContent: [
    '{"packet":1,"source":"EXACT_FIRST_SOURCE","report":"FIRST_ARTIFACT"}',
    '{"packet":2,"source":"EXACT_SECOND_SOURCE","report":"SECOND_ARTIFACT"}',
  ] };
  const result = await module.exports.defaultLlmJudge({ tenantId: 1, evidence,
    contract: { endState: "Review requested packets", verificationMethod: "Full source and actual outputs", invariants: [] } });
  assert.equal(prompts.length, 2);
  assert.ok(prompts.some(p => p.includes("EXACT_FIRST_SOURCE") && p.includes("FIRST_ARTIFACT")));
  assert.ok(prompts.some(p => p.includes("EXACT_SECOND_SOURCE") && p.includes("SECOND_ARTIFACT")));
  assert.equal(result.stopConditionMet, true);
});
