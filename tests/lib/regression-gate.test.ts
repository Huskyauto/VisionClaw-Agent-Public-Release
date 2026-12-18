import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_BASELINES_PATH,
  checkApiV1Health,
  checkBwbRecapIntegrity,
  checkFelixSendEmailGate,
  checkJuryIntegrity,
  checkPipelineSuites,
  checkRouteCensus,
  computeOverallVerdict,
  defaultCommandRunner,
  formatReportMarkdown,
  formatReportTimestamp,
  loadBaselines,
  runRegressionGate,
  sha256,
  type CommandRunner,
  type GateCheckResult,
} from "../../scripts/lib/regression-gate";

const REPO_ROOT = process.cwd();

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function copyIntoScratch(scratchRoot: string, relPaths: readonly string[]): void {
  for (const rel of relPaths) {
    const src = path.join(REPO_ROOT, rel);
    const dst = path.join(scratchRoot, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

test("verdict logic passes on PASS + BASELINE only and fails with exact count on any FAIL", () => {
  const greenWithBaseline: GateCheckResult[] = [
    { id: 1, name: "Typecheck", status: "PASS", evidence: "ok", durationMs: 10 },
    { id: 6, name: "Route census", status: "BASELINE", evidence: "851 vs 850", durationMs: 10 },
  ];
  const passSummary = computeOverallVerdict(greenWithBaseline);
  assert.equal(passSummary.passed, true);
  assert.equal(passSummary.failCount, 0);
  assert.equal(passSummary.baselineCount, 1);
  assert.equal(passSummary.verdict, "GATE: PASS");

  const withFailures: GateCheckResult[] = [
    ...greenWithBaseline,
    { id: 4, name: "Jury panel integrity", status: "FAIL", evidence: "drift", durationMs: 5 },
    { id: 5, name: "BWB weekly-recap integrity", status: "FAIL", evidence: "drift", durationMs: 5 },
  ];
  const failSummary = computeOverallVerdict(withFailures);
  assert.equal(failSummary.passed, false);
  assert.equal(failSummary.failCount, 2);
  assert.equal(failSummary.verdict, "GATE: FAIL — 2 items");
});

test("report timestamp, markdown formatting, and artifact generation match contract without mutating baselines", async () => {
  const tmp = makeTempDir("reg-gate-report-");
  try {
    const baselinesBefore = fs.readFileSync(path.join(REPO_ROOT, DEFAULT_BASELINES_PATH), "utf8");
    const fixedDate = new Date("2026-12-17T15:04:00.000Z");
    assert.equal(formatReportTimestamp(fixedDate), "2026-12-17-1504");

    // Create a minimal scratch repo with real files needed for static/hash checks + stubbed command runner
    copyIntoScratch(tmp, [
      DEFAULT_BASELINES_PATH,
      "server/moa.ts",
      "server/lib/subscription-jury-recovery.ts",
      "server/lib/business-report-paid-jury.ts",
      ".agents/skills/bwb-weekly-recap/SKILL.md",
      ".agents/skills/bwb-weekly-recap/pipeline-reference.md",
      "scripts/build-bwb-weekly.ts",
      "server/safety/destructive-tool-policy.ts",
      "server/tool-mutation.ts",
      "server/chat-engine.ts",
      "server/guarded-tool-executor.ts",
      "server/tools.ts",
      "server/routes/api-v1.ts",
      "server/index.ts",
    ]);
    fs.mkdirSync(path.join(tmp, "dist"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "dist/index.cjs"), "// stub bundle\n", "utf8");

    const stubRunner: CommandRunner = (cmd, args) => {
      if (cmd === "node" && args.includes("tests/security/route-census.test.ts")) {
        return {
          exitCode: 1,
          stdout: [
            "not ok 4 - in-scope endpoint count is conserved (pure moves must not change the total)",
            "  AssertionError: in-scope endpoint count is 851, fixture says 850",
          ].join("\n"),
          stderr: "",
        };
      }
      return { exitCode: 0, stdout: "ok", stderr: "" };
    };

    const result = await runRegressionGate({
      rootDir: tmp,
      reportsDir: path.join(tmp, "reports"),
      targetedSuites: ["tests/stub-suite.test.ts"],
      now: fixedDate,
      runCommand: stubRunner,
    });

    assert.equal(result.passed, true);
    assert.equal(result.verdict, "GATE: PASS");
    assert.equal(result.items.length, 8);
    assert.deepEqual(
      result.items.map((i) => i.id),
      [1, 2, 3, 4, 5, 6, 7, 8],
    );
    assert.equal(result.items[5].status, "BASELINE");
    assert.ok(result.reportPath?.endsWith("regression-gate-2026-12-17-1504.md"));
    assert.equal(fs.readFileSync(result.reportPath!, "utf8"), result.reportMarkdown);
    assert.match(result.reportMarkdown, /GATE: PASS/);

    const baselinesAfter = fs.readFileSync(path.join(tmp, DEFAULT_BASELINES_PATH), "utf8");
    assert.equal(baselinesAfter, baselinesBefore, "gate runner must never auto-update baselines");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("negative test (Item 4): perturbing a jury seat fails Item 4 and overall verdict", () => {
  const tmp = makeTempDir("reg-gate-neg-jury-");
  try {
    copyIntoScratch(tmp, [
      DEFAULT_BASELINES_PATH,
      "server/moa.ts",
      "server/lib/subscription-jury-recovery.ts",
      "server/lib/business-report-paid-jury.ts",
    ]);
    const baselines = loadBaselines(tmp);

    // Control: unmodified scratch copy passes
    const control = checkJuryIntegrity(tmp, baselines);
    assert.equal(control.status, "PASS");

    // Perturb a jury seat in server/moa.ts
    const moaPath = path.join(tmp, "server/moa.ts");
    const orig = fs.readFileSync(moaPath, "utf8");
    assert.ok(orig.includes("claude-sonnet-5-5"));
    fs.writeFileSync(moaPath, orig.replace("claude-sonnet-5-5", "claude-sonnet-5-perturbed"), "utf8");

    const perturbed = checkJuryIntegrity(tmp, baselines);
    assert.equal(perturbed.id, 4);
    assert.equal(perturbed.status, "FAIL");
    assert.match(perturbed.evidence, /moa-frontier-and-pools/);

    const verdict = computeOverallVerdict([perturbed]);
    assert.equal(verdict.passed, false);
    assert.equal(verdict.verdict, "GATE: FAIL — 1 items");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("negative test (Item 5): perturbing a BWB weekly-recap surface file fails Item 5 and overall verdict", () => {
  const tmp = makeTempDir("reg-gate-neg-bwb-");
  try {
    copyIntoScratch(tmp, [
      DEFAULT_BASELINES_PATH,
      ".agents/skills/bwb-weekly-recap/SKILL.md",
      ".agents/skills/bwb-weekly-recap/pipeline-reference.md",
      "scripts/build-bwb-weekly.ts",
    ]);
    const baselines = loadBaselines(tmp);

    // Control: unmodified scratch copy passes
    const control = checkBwbRecapIntegrity(tmp, baselines);
    assert.equal(control.status, "PASS");

    // Perturb SKILL.md
    const skillPath = path.join(tmp, ".agents/skills/bwb-weekly-recap/SKILL.md");
    fs.appendFileSync(skillPath, "\n<!-- unapproved drift -->\n", "utf8");

    const perturbed = checkBwbRecapIntegrity(tmp, baselines);
    assert.equal(perturbed.id, 5);
    assert.equal(perturbed.status, "FAIL");
    assert.match(perturbed.evidence, /SKILL\.md/);

    const verdict = computeOverallVerdict([perturbed]);
    assert.equal(verdict.passed, false);
    assert.equal(verdict.verdict, "GATE: FAIL — 1 items");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("negative test (Item 3): a deliberately failing fixture test suite fails Item 3 and overall verdict", () => {
  const tmp = makeTempDir("reg-gate-neg-suite-");
  try {
    const baselines = loadBaselines(REPO_ROOT);
    const failingFixture = path.join(tmp, "deliberately-failing.test.ts");
    fs.writeFileSync(
      failingFixture,
      [
        'import assert from "node:assert/strict";',
        'import test from "node:test";',
        'test("deliberate regression fixture", () => {',
        '  assert.equal(1, 2, "intentional failure for negative gate test");',
        "});",
      ].join("\n"),
      "utf8",
    );

    const res = checkPipelineSuites(REPO_ROOT, baselines, defaultCommandRunner, {
      full: false,
      targetedSuites: [failingFixture],
    });
    assert.equal(res.id, 3);
    assert.equal(res.status, "FAIL");
    assert.match(res.evidence, /1\/1 failed/);
    assert.match(res.evidence, /deliberately-failing\.test\.ts/);

    const verdict = computeOverallVerdict([res]);
    assert.equal(verdict.passed, false);
    assert.equal(verdict.verdict, "GATE: FAIL — 1 items");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("--full mode classifies exact 3-suite / 4-test baseline as BASELINE and fails on any extra failure", () => {
  const baselines = loadBaselines(REPO_ROOT);

  const exactBaselineRunner: CommandRunner = () => ({
    exitCode: 1,
    stdout: [
      "=== tests/unit/profundo-background-fallback.test.ts ===",
      "not ok 5 - a Profundo-selected model cannot become a metered fallback from the global switch alone",
      "not ok 6 - later routing honors Profundo's health window and resumes normally after recovery",
      "FAIL: tests/unit/profundo-background-fallback.test.ts",
      "=== tests/safety/no-silent-catch.test.ts ===",
      "not ok 1 - no empty catch blocks in server/ (silent error swallowing)",
      "FAIL: tests/safety/no-silent-catch.test.ts",
      "=== tests/security/route-census.test.ts ===",
      "not ok 4 - in-scope endpoint count is conserved (pure moves must not change the total)",
      "FAIL: tests/security/route-census.test.ts",
      "  Node suites passed: 352",
      "  Node suites failed: 3",
    ].join("\n"),
    stderr: "",
  });

  const baselineRes = checkPipelineSuites(REPO_ROOT, baselines, exactBaselineRunner, { full: true });
  assert.equal(baselineRes.status, "BASELINE");
  assert.match(baselineRes.evidence, /3 suite\(s\) \/ 4 test\(s\)/);

  const extraFailureRunner: CommandRunner = () => ({
    exitCode: 1,
    stdout: [
      "=== tests/readiness-build-fixes.test.ts ===",
      "not ok 1 - new regression",
      "FAIL: tests/readiness-build-fixes.test.ts",
      "  Node suites passed: 351",
      "  Node suites failed: 1",
    ].join("\n"),
    stderr: "",
  });

  const failRes = checkPipelineSuites(REPO_ROOT, baselines, extraFailureRunner, { full: true });
  assert.equal(failRes.status, "FAIL");
  assert.match(failRes.evidence, /readiness-build-fixes\.test\.ts/);
});

test("route-census check classifies known 851 vs 850 as BASELINE and fails if count drifts to 852", () => {
  const baselines = loadBaselines(REPO_ROOT);

  const driftRunner: CommandRunner = () => ({
    exitCode: 1,
    stdout: [
      "not ok 4 - in-scope endpoint count is conserved (pure moves must not change the total)",
      "  AssertionError: in-scope endpoint count is 852, fixture says 850",
    ].join("\n"),
    stderr: "",
  });
  const driftRes = checkRouteCensus(REPO_ROOT, baselines, driftRunner);
  assert.equal(driftRes.status, "FAIL");
  assert.match(driftRes.evidence, /852 vs fixture 850/);
});

test("Item 7 (Felix send_email approval gate) passes on main and fails if requiresApproval is removed", () => {
  const passRes = checkFelixSendEmailGate(REPO_ROOT);
  assert.equal(passRes.status, "PASS");

  const tmp = makeTempDir("reg-gate-neg-email-");
  try {
    copyIntoScratch(tmp, [
      "server/safety/destructive-tool-policy.ts",
      "server/tool-mutation.ts",
      "server/chat-engine.ts",
      "server/guarded-tool-executor.ts",
      "server/tools.ts",
    ]);
    const policyPath = path.join(tmp, "server/safety/destructive-tool-policy.ts");
    const src = fs.readFileSync(policyPath, "utf8");
    fs.writeFileSync(
      policyPath,
      src.replace(/send_email:.*requiresApproval:\s*true/, 'send_email: { name: "send_email", risk: "safe"'),
      "utf8",
    );
    const failRes = checkFelixSendEmailGate(tmp);
    assert.equal(failRes.status, "FAIL");
    assert.match(failRes.evidence, /requiresApproval/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Item 8 (/api/v1/health) passes offline without network and validates ready-shape in --production mode", async () => {
  let called = false;
  const offlineRes = await checkApiV1Health(REPO_ROOT, {
    production: false,
    fetchImpl: async () => {
      called = true;
      throw new Error("must not call fetch in default offline mode");
    },
  });
  assert.equal(offlineRes.status, "PASS");
  assert.equal(called, false);

  const prodOk = await checkApiV1Health(REPO_ROOT, {
    production: true,
    productionUrl: "https://example.test",
    productionApiKey: "test-key",
    fetchImpl: async (url, init) => {
      assert.equal(url, "https://example.test/api/v1/health");
      assert.equal(init?.method, "GET");
      assert.equal(init?.headers?.Authorization, "Bearer test-key");
      return {
        status: 200,
        ok: true,
        text: async () =>
          JSON.stringify({
            status: "ready",
            ready: true,
            routesMounted: true,
            seeded: true,
            uptimeSeconds: 123,
            timestamp: "2026-12-17T00:00:00.000Z",
          }),
      };
    },
  });
  assert.equal(prodOk.status, "PASS");

  const prodBadShape = await checkApiV1Health(REPO_ROOT, {
    production: true,
    productionUrl: "https://example.test",
    productionApiKey: "test-key",
    fetchImpl: async () => ({
      status: 200,
      ok: true,
      text: async () => JSON.stringify({ status: "booting", ready: false }),
    }),
  });
  assert.equal(prodBadShape.status, "FAIL");
  assert.match(prodBadShape.evidence, /ready-shape/);

  // Ensure helper exports remain deterministic
  assert.equal(sha256("abc").length, 64);
  const md = formatReportMarkdown({
    now: new Date("2026-12-17T00:00:00.000Z"),
    full: false,
    production: false,
    items: [offlineRes],
    verdict: "GATE: PASS",
  });
  assert.match(md, /# VisionClaw Pre-Republish Regression Gate/);
});
