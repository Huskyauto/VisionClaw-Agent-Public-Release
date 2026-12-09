import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { rm, readFile, mkdir, copyFile, writeFile } from "fs/promises";
import { execSync } from "child_process";
import { stageTypeScriptStandardLibraries } from "./package-typescript-libs";
import { stageLegionBinaries, stageLegionRunbooks } from "./stage-legion-binaries";
import { buildDataPolicy, isPublicMirror } from "./lib/build-data-policy";
import { buildGraph } from "./build-codebase-graph";
import { captureVerifierSource } from "../server/lib/workspace-verifier-source";
import { encodeVerifierSourceArtifact, VERIFIER_SOURCE_ARTIFACT } from "../server/lib/workspace-verifier-source-artifact";
import { stageCapabilities } from "../server/daily-ai-insights/capabilities";
import { runBwbReleaseGate, verifyPackagedBwbWorker } from "./lib/bwb-release-gate";

// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times
const allowlist = [
  "axios",
  "connect-pg-simple",
  "cors",
  "date-fns",
  "drizzle-orm",
  "drizzle-zod",
  "express",
  "express-rate-limit",
  "express-session",
  "jsonwebtoken",
  "memorystore",
  "multer",
  "nanoid",
  "nodemailer",
  "passport",
  "passport-local",
  "pg",
  // Layout intake parses small CSS excerpts on the server. Bundle the build
  // dependency so the published VM does not need development node_modules.
  "postcss",
  "uuid",
  "ws",
  "zod",
  "zod-validation-error",
];

async function buildAll() {
  // Native publishing uses --release-check. Never rely on an agent remembering
  // a separate command, an environment opt-out, or a prior-source receipt.
  if (process.argv.includes("--release-check")) await runBwbReleaseGate();
  // Ship a current, disposable source index. Never build it on a chat/request
  // path or silently publish an old graph when source indexing fails.
  await buildGraph();
  const publicMirror = isPublicMirror();
  const dataPolicy = buildDataPolicy(
    process.argv.includes("--release-check"),
    process.env.REPLIT_DEPLOYMENT === "1" || process.env.SKIP_DEV_DATA_SYNC === "1",
    publicMirror,
  );
  // Skip dev-data sync during deployment builds — it reads from a DB that may
  // be slow/unreachable from the build runner and isn't needed when shipping
  // the production bundle. Only run during local builds where DATABASE_URL
  // points at the dev DB.
  if (!dataPolicy.syncDevData) {
    console.log("[build] skipping dev-data sync (deployment, release check or public mirror)");
  } else {
    console.log("syncing dev data for production...");
    try {
      execSync("npx tsx scripts/sync-dev-to-prod.ts", { stdio: "inherit", timeout: 60_000 });
    } catch (e: any) {
      console.log("dev sync skipped (non-fatal):", e.message);
    }
  }

  const snapshotExists = dataPolicy.preserveDevSnapshot
    ? await readFile("dist/dev-data-snapshot.json", "utf-8").catch(() => null)
    : null;

  await rm("dist", { recursive: true, force: true });
  const verifierSource = captureVerifierSource();
  await mkdir("dist", { recursive: true });
  await stageCapabilities(process.cwd());
  await writeFile(`dist/${VERIFIER_SOURCE_ARTIFACT}`, encodeVerifierSourceArtifact(verifierSource), { mode: 0o600 });

  if (snapshotExists) {
    const { writeFile, mkdir } = await import("fs/promises");
    await mkdir("dist", { recursive: true });
    await writeFile("dist/dev-data-snapshot.json", snapshotExists);
    console.log("preserved dev snapshot through build");
  }

  console.log("building client...");
  await viteBuild();

  console.log("building server...");
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  // Optional runtime-only modules that are dynamically imported but not in
  // package.json. Without explicit external marking, esbuild tries to bundle
  // them and fails the build. At runtime, the import() is wrapped in try/catch
  // so a missing module degrades the feature gracefully instead of crashing.
  const optionalRuntimeExternals = [
    "@coinbase/cdp-sdk",
  ];
  const externals = [
    ...allDeps.filter((dep) => !allowlist.includes(dep)),
    ...optionalRuntimeExternals,
  ];

  await esbuild({
    entryPoints: ["server/index.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/index.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });
  await stageLegionBinaries();
  if (publicMirror) console.log("[build] private Legion runbooks are not part of the public mirror");
  else await stageLegionRunbooks();

  // Proposal verification runs in a memory-capped child process in production.
  // Ship a plain Node bundle; the production caller intentionally fails closed
  // rather than falling back to tsx or in-process verification. TypeScript is
  // a build-time devDependency, so bundle it into this child (production
  // installs may prune devDependencies).
  const childExternals = externals.filter((dep) => dep !== "typescript");
  await esbuild({
    entryPoints: ["scripts/proposal-verifier-worker.ts"],
    platform: "node", bundle: true, format: "cjs",
    outfile: "dist/proposal-verifier-worker.cjs",
    define: { "process.env.NODE_ENV": '"production"' },
    external: externals, logLevel: "info",
  });
  const proposalVerifierChildBuild = await esbuild({
    entryPoints: ["scripts/proposal-verifier-child.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/proposal-verifier-child.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: false,
    external: childExternals,
    metafile: true,
    logLevel: "info",
  });
  const childOutput = Object.values(proposalVerifierChildBuild.metafile.outputs)
    .find((output) => output.entryPoint === "scripts/proposal-verifier-child.ts");
  const hasExternalTypescript = childOutput?.imports.some(
    (entry) => entry.external && /^typescript(?:\/|$)/.test(entry.path),
  ) ?? true;
  const includesBundledTypescript = Object.keys(proposalVerifierChildBuild.metafile.inputs)
    .some((input) => {
      const normalized = input.replace(/\\/g, "/");
      return normalized === "node_modules/typescript/lib/typescript.js"
        || normalized.endsWith("/node_modules/typescript/lib/typescript.js");
    });
  if (hasExternalTypescript || !includesBundledTypescript) {
    throw new Error("[build] proposal verifier child must bundle TypeScript (it is not a production runtime dependency)");
  }
  const stagedLibraries = await stageTypeScriptStandardLibraries("dist");
  console.log(`[build] proposal verifier child bundles TypeScript and ${stagedLibraries} matching standard libraries`);

  // The PDF inspection worker is intentionally a plain CommonJS child
  // process: production runs it with node, never npx/tsx.
  await mkdir("dist", { recursive: true });
  await copyFile("server/workers/pdf-inspect-worker.cjs", "dist/pdf-inspect-worker.cjs");
  await copyFile("server/copilot-chat-worker.mjs", "dist/copilot-chat-worker.mjs");
  console.log("[build] copied PDF inspection worker");

  // BWB weekly-recap chain: in prod these run as child processes, but `npx tsx`
  // is unavailable in the deployed image (tsx + esbuild are build-time-only
  // devDeps and get pruned → `ERR_MODULE_NOT_FOUND` for tsx's nested esbuild).
  // Pre-bundle each to dist/<name>.cjs so prod runs them with plain `node`
  // (see scripts/lib/bwb-script-runner.ts); dev still uses tsx from source.
  // NOT minified — readable stack traces in the deployment logs are exactly
  // where BWB render failures get diagnosed.
  console.log("building BWB weekly-recap chain (node-runnable prod bundles)...");
  const bwbChainEntries = [
    "scripts/bwb-weekly-orchestrator.ts",
    "scripts/bwb-weekly-render-github.ts",
    "scripts/bwb-weekly-render-local.ts",
    "scripts/build-bwb-weekly.ts",
    "scripts/bwb-runtime-check.ts",
    "scripts/bwb-render-github.ts",
    "scripts/bwb-recovery-watch.ts",
    "scripts/bwb-recovery-restore.ts",
    "scripts/build-bwb-video.ts",
    // Heartbeat maintenance crons spawned as children in prod share the same
    // tsx-loader breakage — bundle each bundle-safe (top-level main, no
    // import.meta main-guard) script here; the heartbeat spawn resolver
    // prefers `node dist/<name>.cjs` in prod when the bundle exists.
    // All entries below verified bundle-safe 2026-07-20 (unconditional
    // top-level main()/IIFE, zero import.meta.url refs, no non-literal
    // dynamic imports).
    "scripts/ideabrowser-weekly-scenario.ts",
    "scripts/wedge-lifecycle-update.ts",
    "scripts/golden-path-replay.ts",
    "scripts/loadtest-layer1.ts",
    "scripts/model-tier-refresh.ts",
    "scripts/owner-digest-flush.ts",
    "scripts/offline-eval.ts",
    "scripts/action-ledger-reconcile.ts",
    "scripts/tool-retirement-pass.ts",
    "scripts/tool-forge-pass.ts",
    "scripts/sandbox-retention.ts",
    "scripts/plan-prewarm.ts",
    "scripts/daily-ai-insights.ts",
    // The nightly scheduler uses plain Node in production, not the tsx loader.
    "scripts/nightly-memory-backup.ts",
    // The tenant audit is top-level main() and must not need tsx in production.
    "scripts/tenant-isolation-audit.ts",
  ];
  for (const entry of bwbChainEntries) {
    const base = entry.split("/").pop()!.replace(/\.ts$/, "");
    await esbuild({
      entryPoints: [entry],
      platform: "node",
      bundle: true,
      format: "cjs",
      outfile: `dist/${base}.cjs`,
      define: {
        "process.env.NODE_ENV": '"production"',
      },
      minify: false,
      // The audit's schema parser uses the compiler API at runtime.
      external: entry === "scripts/tenant-isolation-audit.ts" ? childExternals : externals,
      logLevel: "info",
    });
  }
  if (process.argv.includes("--release-check")) await verifyPackagedBwbWorker();
  if (captureVerifierSource().hash !== verifierSource.hash) {
    throw new Error("[build] source changed during bundling; refusing mismatched verifier provenance");
  }
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
