/**
 * Credential-free child harness. Execute the real entrypoints and deterministic
 * modules; replace only provider, persistence, notification and media-process
 * boundaries. Unknown project dependencies fail rather than falling through.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import ts from "typescript";

const sourceRoot = process.env.FIXTURE_SOURCE!;
const remoteRoot = process.env.FIXTURE_REMOTE!;
const nodeRequire = createRequire(path.join(sourceRoot, "package.json"));
const hash = (v: Buffer | string) => createHash("sha256").update(v).digest("hex");
const read = (name: string, fallback: any = {}) => {
  const file = path.join(remoteRoot, name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback;
};
const write = (name: string, value: unknown) => fs.writeFileSync(path.join(remoteRoot, name), JSON.stringify(value));
function count(name: string) {
  const counts = read("counts.json");
  counts[name] = (counts[name] ?? 0) + 1;
  write("counts.json", counts);
}
const check = (condition: unknown, message: string) => { if (!condition) throw new Error(`Fixture contract: ${message}`); };
const files = Array.from({ length: 4 }, (_, i) => ({
  id: `fixture_daily_clip_${i}`, name: `2026-11-${22 + Math.floor(i / 2)} ${i % 2 ? "Evening" : "Morning"}.mp4`,
  mimeType: "video/mp4", modifiedTime: "2026-11-29T00:00:00Z",
  videoMediaMetadata: { durationMillis: i === 3 ? "1800000" : "30000" },
}));
const words = files.map((f, i) => `I shared update ${i} from ${f.name}. I weigh 279 pounds, have lost 225 pounds, and started at 504 pounds.`);
const cache = new Map<string, any>();
const real = (file: string) => load(path.resolve(sourceRoot, file));
const mediaProcess = {
  spawnSync(_command: string, args: string[]) {
    if (args.includes("format=duration")) return { status: 0, stdout: "12\n" };
    if (args.includes("stream=width,height")) return { status: 0, stdout: "1920\n1080\n" };
    if (args.at(-1)?.endsWith(".m4a")) { fs.writeFileSync(args.at(-1)!, "synthetic audio"); return { status: 0 }; }
    throw new Error(`Unexpected media process ${args.join(" ")}`);
  },
};
const drive = {
  async driveJson() { return { files }; },
  async uploadToDrive(o: any) {
    check(o.share === false && o.customerDelivery === true, "all recovery uploads must remain private");
    real("server/lib/drive-artifact-property.ts").driveArtifactPropertyValue(o.durableArtifactKey);
    const id = `fixture_${hash(o.durableArtifactKey)}`;
    const folder = o.parentFolderId ?? `folder_${hash(o.folderLabel)}`;
    const records = read("drive.json");
    const bytes = Buffer.from(o.fileData);
    records[id] = { fileId: id, folderId: folder, name: o.fileName, key: o.durableArtifactKey, bytes: bytes.toString("base64") };
    write("drive.json", records);
    // Exercise the real transport's uncertain POST lookup for a narration sidecar.
    if (o.fileName.endsWith(".voice")) return { success: false, completionUncertain: true, error: "response could not be read" };
    return { success: true, fileId: id, customerFolderId: folder };
  },
  async driveRequest(url: string) {
    const records = Object.values(read("drive.json")) as any[];
    if (url.includes("alt=media")) return new Response(Buffer.from("synthetic selected clip"));
    if (url.startsWith("/drive/v3/files?")) {
      const q = new URLSearchParams(url.split("?")[1]).get("q") ?? "";
      const found = records.filter(r => q.includes(`'${r.folderId}'`) &&
        (q.includes(r.key) || q.includes(`name='${r.name}'`)));
      return Response.json({ files: found.map(r => ({ id: r.fileId })), incompleteSearch: false });
    }
    const id = /\/files\/([^?]+)/.exec(url)?.[1];
    const record = records.find(r => r.fileId === id);
    check(record, `known Drive identity ${url}`);
    return Response.json({ size: String(Buffer.from(record.bytes, "base64").length),
      parents: [record.folderId], ownedByMe: true, permissions: [{ type: "user", role: "owner" }] });
  },
  async readDriveFileBytes(id: string) {
    const record = read("drive.json")[id];
    check(record, "known download identity");
    return Buffer.from(record.bytes, "base64");
  },
};
const stubs: Record<string, any> = {
  "scripts/lib/youtube-discover.ts": { discoverWeeklyShorts() { throw new Error("Unexpected YouTube source"); } },
  "scripts/lib/youtube-transcript.ts": { extractWeeklyTranscripts() { throw new Error("Unexpected YouTube transcription"); } },
  "scripts/lib/bwb-photo-fetch.ts": { parseExtraPhotosEnv: () => [], async fetchBwbPhotos() { return []; } },
  "server/google-drive.ts": drive,
  "server/video-editor.ts": { async transcribeWords(file: string) {
    const i = files.findIndex(f => file.includes(f.id));
    check(i >= 0, "selected clip only");
    count("transcription");
    return { success: true, text: words[i], words: [], durationSeconds: 30 };
  } },
  "server/llm-task.ts": { async runLlmTask(o: any) {
    check(words.every(w => o.input.clips.includes(w)), "planning must include every selected transcript");
    check(o.prompt.includes("279") && o.prompt.includes("225") && o.prompt.includes("504"), "exact weight facts");
    count("planning");
    return { success: true, json: { title: "My week of showing up", youtubeDescription: "My week", youtubeTags: [],
      scenes: [{ narration: "replaced opener" }, ...words.map((narration, i) => ({ narration, imagePrompt: `photoreal forest path ${i}` }))] } };
  } },
  "server/replit_integrations/image/client.ts": { async generateImage() {
    count("images"); return `data:image/png;base64,${Buffer.from("synthetic PNG").toString("base64")}`;
  } },
  "server/tools.ts": { async executeTool(name: string, o: any, authority: any) {
    check(name === "generate_audio" && o.provider === "fish" && o.strictVoice === true &&
      o.voice === real("server/lib/fish-voice-ids.ts").FISH_VOICE_BOB_DIRECT && authority.tenantId === 1, "strict owner Fish narration");
    count("audio");
    const file = path.resolve("project-assets", `${o.filename}.mp3`);
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `synthetic Fish: ${o.text}`);
    return { audioPath: file };
  } },
  "scripts/lib/bwb-recap-preflight.ts": { preflightWeeklyRecap: () => ({ ok: true, checks: [], blocking: [], summary: "offline prerequisites" }) },
  "scripts/lib/bwb-farm-readiness.ts": { async checkBwbFarmReadiness() {} },
  "scripts/lib/production-priority.ts": { acquireProductionPriority() {} },
  "server/agentic/autonomous-budget.ts": { async claimAutonomousBudget() { return { ok: true }; } },
  "server/lib/bwb-job-progress.ts": { async setBwbPhase() {}, async updateBwbChapters() {}, async bumpBwbHeartbeat() {},
    async failBwbJob() {}, async completeBwbJob() { count("completed"); } },
  "server/lib/silent-catch.ts": { logSilentCatch() {} },
  "server/lib/bwb-oversight-shadow.ts": { async recordBwbOversightShadow() {} },
  "server/lib/runtime-env.ts": { isProductionRuntime: () => true },
  "server/safety/spawn-env-guard.ts": { sanitizeSpawnEnv: (env: unknown) => env },
  "scripts/lib/bwb-script-runner.ts": {
    isBwbScriptEntrypoint: () => false,
    bwbScriptCommand: (file: string) => ({ cmd: process.execPath, args: [process.env.FIXTURE_CHILD, file] }),
  },
  "scripts/lib/video-output-validation.ts": {
    createStableVideoSnapshot: (file: string) => ({ filePath: file, cleanup() {} }),
    async validateRenderedVideo(file: string) {
      check(fs.readFileSync(file, "utf8") === "synthetic final MP4", "exact farm output");
      return { ok: true, reason: "fixture media process", report: { ok: true, identity: { sha256: hash(fs.readFileSync(file)) } } };
    },
  },
  "server/delivery-pipeline.ts": {
    async deliverDigitalProduct(o: any) {
      check(o.tenantId === 1 && o.sendEmail === false, "private owner delivery without publication or duplicate email");
      check(o.metadata.outputVerification.identity.sha256 === hash(fs.readFileSync(o.filePath)), "verified delivery bytes");
      count("delivery");
      write("delivery.json", { sha256: hash(fs.readFileSync(o.filePath)), sendEmail: o.sendEmail });
      return { success: true, deliveryId: 123, driveFileId: "fixture_delivered_file",
        shareableLink: "https://example.invalid/private-owner-file" };
    },
    async verifyCompletedArtifactReceipt(o: any) {
      check(o.tenantId === 1 && o.deliveryId === 123 && o.driveFileId === "fixture_delivered_file", "durable delivery receipt");
      count("deliveryVerification"); return { ok: true };
    },
  },
  "server/email.ts": { async sendEmailDirect(o: any) {
    if (o.subject.startsWith("Approve")) count("approvalEmail"); else count("failureEmail");
    return { success: true };
  } },
  "server/agentic/approvals.ts": { async createApproval(o: any) {
    check(o.tenantId === 1, "owner approval"); count("approval"); return { id: 456 };
  } },
  "server/bwb-weekly-publish.ts": {
    bwbCid: () => "fixture-approval",
    publishWeeklyVideo: () => { count("publication"); throw new Error("Publication forbidden"); },
  },
  "server/bwb-publish-preflight.ts": {
    async checkWeeklyPublishReadiness() { return { allReady: false, youtube: { ready: false }, facebook: { ready: false } }; },
    readinessLines: () => "Offline fixture never publishes",
  },
  "server/hitl-tokens.ts": { signHitlToken: () => "synthetic", resolveBaseUrl: () => "https://example.invalid" },
};

// GitHub GET/POST transport only; the real farm still prepares, fingerprints,
// bundles, dispatches, polls, backs up archives and extracts the final ZIP.
const farmFetch = async (url: string, o: any) => {
  if (o.method === "DELETE") return new Response(null, { status: 204 });
  if (o.method === "POST" && url.endsWith("/releases")) return Response.json({ id: 11, upload_url: "https://uploads.invalid/bundle{?name}" });
  if (o.method === "POST" && url.startsWith("https://uploads.invalid")) return Response.json({ id: 12 });
  if (o.method === "POST" && url.endsWith("/dispatches")) {
    count("farm");
    const inputs = JSON.parse(o.body).inputs;
    write("farm.json", { jobId: inputs.job_id, chapters: Number(inputs.num_chapters) });
    return new Response(null, { status: 204 });
  }
  const farm = read("farm.json");
  if (url.includes("/runs?")) return Response.json({ workflow_runs: [{
    id: 900, name: `bwb-render-${farm.jobId}`, created_at: new Date().toISOString(), status: "in_progress",
  }] });
  if (url.endsWith("/runs/900/artifacts") && process.env.FIXTURE_MODE === "crash") {
    count("crash"); process.exit(73); // abrupt death, no cleanup/finally
  }
  if (url.endsWith("/runs/900")) return Response.json({ status: "completed", conclusion: "success" });
  if (url.includes("/jobs?")) return Response.json({ jobs: [] });
  if (url.includes("/runs/900/artifacts")) return Response.json({ artifacts: [
    ...Array.from({ length: farm.chapters }, (_, i) => ({ id: i + 1, name: `chapter-${i + 1}`, size_in_bytes: 50, expired: false })),
    { id: 99, name: "final-video" },
  ] });
  if (url.includes("/actions/artifacts/")) {
    const AdmZip = nodeRequire("adm-zip");
    const zip = new AdmZip();
    zip.addFile("final.mp4", Buffer.from("synthetic final MP4"));
    return new Response(zip.toBuffer());
  }
  throw new Error(`Unexpected GitHub transport ${o.method} ${url}`);
};

function load(file: string): any {
  const relative = path.relative(sourceRoot, file).split(path.sep).join("/");
  if (stubs[relative]) return stubs[relative];
  if (cache.has(file)) return cache.get(file).exports;
  const module = { exports: {} as any };
  cache.set(file, module);
  let source = fs.readFileSync(file, "utf8").replaceAll("import.meta.url", JSON.stringify(`file://${file}`));
  // Inject only the documented checkpoint persistence boundary; retain real
  // runStage, verification and manifest semantics across separate processes.
  if (relative === "server/agentic/pipeline-checkpoint.ts") source = source.replace(
    "opts.store ?? dbCheckpointStore()", "opts.store ?? globalThis.__fixtureStore");
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
    esModuleInterop: true } }).outputText;
  const context = {
    module, exports: module.exports, process, console, Buffer, URL, URLSearchParams, Response, AbortController, AbortSignal,
    TextDecoder, TextEncoder, performance, structuredClone,
    setTimeout: relative.endsWith("github-render-farm.ts") ? (fn: any, ms: number) => setTimeout(fn, Math.min(ms, 5)) : setTimeout,
    clearTimeout, setInterval, clearInterval, fetch: farmFetch,
    __fixtureStore: {
      async load(tenantId: number, jobKey: string) {
        return Object.values(read("checkpoints.json")).filter((r: any) => r.tenantId === tenantId && r.jobKey === jobKey);
      },
      async upsert(row: any) {
        const records = read("checkpoints.json");
        records[JSON.stringify([row.tenantId, row.jobKey, row.stage, row.unitKey])] = row;
        write("checkpoints.json", records);
      },
    },
    require(id: string) {
      if (id === "node:child_process" && /github-render-farm|drive-discover/.test(relative)) return mediaProcess;
      if (id.startsWith("node:")) return nodeRequire(id);
      if (!id.startsWith(".")) return nodeRequire(id);
      let resolved = path.resolve(path.dirname(file), id);
      if (!path.extname(resolved)) resolved += ".ts";
      check(resolved.startsWith(sourceRoot + "/"), "source-only module boundary");
      try { return load(resolved); } catch (error) {
        throw new Error(`${relative} -> ${id}: ${String(error)}`);
      }
    },
  };
  vm.runInNewContext(js, context, { filename: file });
  return module.exports;
}

const role = process.argv[2];
if (role === "restore") {
  (async () => {
    const records = Object.values(read("drive.json")) as any[];
    const folders = [...new Set(records.filter(r => r.name.endsWith("-RECOVERY-INVENTORY.json")).map(r => r.folderId))];
    for (const folder of folders) {
      const inventories = records.filter(r => r.folderId === folder && r.name.endsWith("-RECOVERY-INVENTORY.json"));
      const recovery = real("scripts/lib/bwb-drive-recovery.ts");
      const inventory = recovery.mergeRecoveryInventories(inventories.map(r => JSON.parse(Buffer.from(r.bytes, "base64").toString())));
      await recovery.restoreBwbRecovery(inventory, async (receipt: any) => {
        check(receipt.folderId === folder, "folder isolation");
        const record = read("drive.json")[receipt.fileId];
        real("scripts/lib/bwb-drive-recovery-transport.ts").assertPrivateRecoveryMetadata({
          ownedByMe: true, size: String(Buffer.from(record.bytes, "base64").length), parents: [record.folderId],
          permissions: [{ type: "user", role: "owner" }],
        }, folder, receipt.size);
        return Buffer.from(record.bytes, "base64");
      });
    }
  })().catch(e => { console.error(e); process.exitCode = 1; });
} else {
  real(role);
}
