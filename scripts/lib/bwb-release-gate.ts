import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildOfflineVerificationEnv } from "./offline-verification";
import { runBoundedReleaseCommand } from "./targeted-release-check";

async function verifyOfflineRecap(): Promise<string> {
  const home = mkdtempSync(join(tmpdir(), "bwb-release-"));
  try {
    const result = await runBoundedReleaseCommand(process.execPath, [
      "--max-old-space-size=768", "--import", "tsx",
      "scripts/project-confirmation.ts", "--profile", "bwb",
    ], {
      env: buildOfflineVerificationEnv(process.env, home),
      logFile: join(home, "verification.log"), timeoutMs: 210_000,
      maxLogBytes: 1024 * 1024,
    });
    const output = readFileSync(join(home, "verification.log"), "utf8");
    return result.passed && !result.outputLimitExceeded &&
      /^\[run-confirmation\] CONFIRMED — /m.test(output) ? "confirmed" : "unverified";
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/** No environment bypass or stale receipt: verify this checkout on every release. */
export async function runBwbReleaseGate(verify = verifyOfflineRecap): Promise<void> {
  if (await verify() !== "confirmed") {
    throw new Error("Built With Bob recap verification did not pass; release blocked. Run npm run verify:bwb for evidence.");
  }
  console.log("[bwb-release] Offline recap checks confirmed (not live service/delivery evidence).");
}

/** Execute the actual freshly built CJS entry, never a source-loader substitute. */
export async function verifyPackagedBwbWorker(bundle = resolve("dist/build-bwb-weekly.cjs")): Promise<void> {
  const home = mkdtempSync(join(tmpdir(), "bwb-packaged-"));
  try {
    const root = resolve("generated-artifacts/bwb-runtime-checks");
    mkdirSync(root, { recursive: true, mode: 0o700 });
    if (realpathSync(root) !== root) throw new Error("Runtime evidence directory must not follow symlinks");
    const evidence = mkdtempSync(join(root, "run-"));
    const receipt = {
      scope: "Local packaged worker authorization and binaries only; no live Drive, model, farm or delivery verification",
      bundleHash: null as string | null, node: process.version, checkedAt: new Date().toISOString(),
      status: "blocked", exit: null as number | null, timedOut: false,
      failure: "bundle-read" as string | null,
    };
    try {
      receipt.bundleHash = createHash("sha256").update(readFileSync(bundle)).digest("hex");
      receipt.failure = "worker-launch-or-log";
      const result = await runBoundedReleaseCommand(process.execPath, [
        "--max-old-space-size=768", "--require",
        resolve("scripts/lib/bwb-offline-network-guard.cjs"), bundle, "--verify-runtime",
      ], {
        env: { ...buildOfflineVerificationEnv(process.env, home), NODE_ENV: "production", BWB_RUN_AS_MAIN: "1" },
        logFile: join(evidence, "worker.log"), timeoutMs: 45_000, maxLogBytes: 1024 * 1024,
      });
      receipt.exit = result.code;
      receipt.timedOut = result.timedOut;
      receipt.failure = result.timedOut ? "worker-timeout" : result.outputLimitExceeded
        ? "output-limit" : !result.passed ? "worker-exit" : "missing-success-marker";
      if (result.passed && !result.outputLimitExceeded &&
        readFileSync(join(evidence, "worker.log"), "utf8").includes("[bwb-runtime] LOCAL_RUNTIME_CONFIRMED")) {
        receipt.status = "confirmed";
        receipt.failure = null;
      }
    } catch {
      // Launch/setup/read failure remains blocked; persist that uncertainty too.
    } finally {
      writeFileSync(join(evidence, "receipt.json"), JSON.stringify(receipt, null, 2),
        { flag: "wx", mode: 0o600 });
    }
    if (receipt.status !== "confirmed") {
      throw new Error(`Built With Bob packaged worker failed its no-cost runtime probe; release blocked. Evidence: ${evidence}`);
    }
    console.log(`[bwb-release] Packaged recap worker runtime confirmed (local fixtures only). Evidence: ${evidence}`);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}
