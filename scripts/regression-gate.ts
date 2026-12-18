#!/usr/bin/env tsx
import path from "node:path";
import {
  DEFAULT_PRODUCTION_URL,
  formatItemLine,
  runRegressionGate,
} from "./lib/regression-gate";

function parseCliArgs(argv: string[]) {
  let full = false;
  let production = false;
  let productionUrl: string | undefined;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--full") {
      full = true;
    } else if (arg === "--production") {
      production = true;
    } else if (arg === "--production-url") {
      const next = argv[++i];
      if (!next) {
        throw new Error("--production-url requires a URL argument");
      }
      productionUrl = next;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }

  return { full, production, productionUrl, help };
}

function printHelp() {
  console.log(
    [
      "Usage: npm run gate [-- --full] [-- --production] [-- --production-url <url>]",
      "",
      "Runs all 8 VisionClaw pre-republish regression checks in order,",
      "writes reports/regression-gate-<YYYY-MM-DD-HHmm>.md, and exits 0 only on GATE: PASS.",
      "",
      "Flags:",
      "  --full                    Run full tests/run.sh (RUN_E2E=0) against the 3-suite / 4-test baseline",
      `  --production              Perform optional read-only GET <url>/api/v1/health (default ${DEFAULT_PRODUCTION_URL})`,
      "  --production-url <url>    Override production base URL for --production",
      "  -h, --help                Show this help text",
    ].join("\n"),
  );
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exit(0);
  }

  const rootDir = process.cwd();
  const result = await runRegressionGate({
    rootDir,
    full: args.full,
    production: args.production,
    productionUrl: args.productionUrl,
    writeReport: true,
  });

  for (const item of result.items) {
    console.log(formatItemLine(item));
  }
  console.log(result.verdict);
  if (result.reportPath) {
    console.log(`Report: ${path.relative(rootDir, result.reportPath)}`);
  }

  process.exit(result.passed ? 0 : 1);
}

main().catch((err) => {
  console.error(`[regression-gate] fatal error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
