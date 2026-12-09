import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runBwbReleaseGate } from "../../scripts/lib/bwb-release-gate";
import { assertNativePublishingConfig } from "../../scripts/lib/prepublish-remote-gate";

test("release gate blocks failures, timeouts and incomplete confirmations", async () => {
  for (const status of ["failed", "unverified"]) {
    await assert.rejects(runBwbReleaseGate(async () => status), /recap verification/);
  }
  await assert.rejects(runBwbReleaseGate(async () => { throw Error("deadline"); }), /deadline/);
  await runBwbReleaseGate(async () => "confirmed");
});

test("every release-mode build requires recap verification before compilation", () => {
  const source = readFileSync("scripts/build.ts", "utf8");
  const main = source.slice(source.indexOf("async function buildAll()"));
  assert.ok(main.indexOf("await runBwbReleaseGate()") >= 0);
  assert.ok(main.indexOf("await runBwbReleaseGate()") < main.indexOf("await buildGraph()"));
  assert.match(main, /await verifyPackagedBwbWorker\(/);
  assert.match(source, /"scripts\/bwb-runtime-check\.ts"/);
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  assert.match(pkg.scripts["build:publish"], /npm run build -- --release-check/);
  // .replit is private/ignored, so GitHub verifies the same fail-closed
  // validator that prepublish executes against the real file locally.
  assert.doesNotThrow(() => assertNativePublishingConfig(`[deployment]
deploymentTarget = "vm"
run = ["npm", "run", "start"]
build = ["env", "VISIONCLAW_PUBLISH_SNAPSHOT=1", "NODE_ENV=production", "npm", "run", "build:publish"]
`));
  assert.match(readFileSync("scripts/prepublish.ts", "utf8"),
    /assertNativePublishingConfig\(readFileSync\([^;]*\.replit[^;]*\)\)/);
});
