import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { build } from "esbuild";
import { buildOfflineVerificationEnv } from "../../scripts/lib/offline-verification";
import { verifyPackagedBwbWorker } from "../../scripts/lib/bwb-release-gate";

test("production-style recap bundle runs the real owner/media probe without providers", { timeout: 60_000 }, async () => {
  fs.mkdirSync("generated-artifacts", { recursive: true });
  const root = fs.mkdtempSync(path.resolve("generated-artifacts/bwb-worker-"));
  try {
    const bundle = path.join(root, "build-bwb-weekly.cjs");
    await build({
      entryPoints: ["scripts/build-bwb-weekly.ts"], outfile: bundle,
      bundle: true, platform: "node", format: "cjs", packages: "external",
      define: { "process.env.NODE_ENV": '"production"' }, logLevel: "silent",
    });
    await verifyPackagedBwbWorker(bundle);
    const home = path.join(root, "home");
    fs.mkdirSync(home);
    const noMain = spawnSync(process.execPath, [
      "--require", path.resolve("scripts/lib/bwb-offline-network-guard.cjs"),
      bundle, "--verify-runtime",
    ], {
      encoding: "utf8", timeout: 10_000,
      env: buildOfflineVerificationEnv(process.env, home),
    });
    assert.doesNotMatch(noMain.stdout ?? "", /LOCAL_RUNTIME_CONFIRMED/,
      "plain import/no entry sentinel cannot certify owner scope");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("offline packaged probe refuses network access", () => {
  const result = spawnSync(process.execPath, [
    "--require", path.resolve("scripts/lib/bwb-offline-network-guard.cjs"),
    "-e", "require('node:net').connect(443,'example.com')",
  ], { encoding: "utf8", timeout: 5_000, env: { PATH: process.env.PATH } });
  assert.equal(result.status, 86);
  assert.match(result.stderr, /BWB_OFFLINE_NETWORK_DENIED/);
});

test("missing bundles and false success output retain blocked evidence", async () => {
  fs.mkdirSync("generated-artifacts", { recursive: true });
  const dir = fs.mkdtempSync(path.resolve("generated-artifacts/bwb-failure-"));
  try {
    const fake = path.join(dir, "fake.cjs");
    fs.writeFileSync(fake, 'console.log("[bwb-runtime] LOCAL_RUNTIME_CONFIRMED"); process.exit(1);');
    for (const bundle of [path.join(dir, "missing.cjs"), fake]) {
      let evidence = "";
      await assert.rejects(verifyPackagedBwbWorker(bundle), (error: Error) => {
        evidence = error.message.split("Evidence: ")[1];
        return !!evidence;
      });
      const receipt = JSON.parse(fs.readFileSync(path.join(evidence, "receipt.json"), "utf8"));
      assert.equal(receipt.status, "blocked");
      assert.notEqual(receipt.exit, 0);
      assert.equal(receipt.failure, bundle === fake ? "worker-exit" : "bundle-read");
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
