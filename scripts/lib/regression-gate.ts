import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export type GateStatus = "PASS" | "FAIL" | "BASELINE";

export interface GateCheckResult {
  id: number;
  name: string;
  status: GateStatus;
  evidence: string;
  durationMs: number;
}

export interface JurySectionBaseline {
  id: string;
  file: string;
  startMarker: string;
  endBeforeMarker: string;
  sha256: string;
  bytes: number;
}

export interface FileHashBaseline {
  file: string;
  sha256: string;
  bytes: number;
}

export interface RouteCensusBaseline {
  suite: string;
  failingTest: string;
  expectedActualCount: number;
  expectedFixtureCount: number;
}

export interface KnownFullSuiteFailuresBaseline {
  totalSuites: number;
  totalTests: number;
  suites: Record<string, string[]>;
}

export interface RegressionGateBaselines {
  schemaVersion: number;
  policy: string;
  capturedAt: string;
  jury: {
    combinedSha256: string;
    sections: JurySectionBaseline[];
  };
  bwbWeeklyRecap: {
    combinedSha256: string;
    files: FileHashBaseline[];
  };
  routeCensusBaseline: RouteCensusBaseline;
  knownFullSuiteFailures: KnownFullSuiteFailuresBaseline;
}

export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
}

export type CommandRunner = (
  command: string,
  args: string[],
  opts: { cwd: string; timeoutMs: number; env?: NodeJS.ProcessEnv },
) => CommandResult;

export type FetchImpl = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{
  status: number;
  ok: boolean;
  text: () => Promise<string>;
}>;

export interface RegressionGateOptions {
  rootDir?: string;
  baselinesPath?: string;
  reportsDir?: string;
  full?: boolean;
  production?: boolean;
  productionUrl?: string;
  productionApiKey?: string;
  targetedSuites?: readonly string[];
  now?: Date;
  writeReport?: boolean;
  runCommand?: CommandRunner;
  fetchImpl?: FetchImpl;
}

export interface RegressionGateRunResult {
  passed: boolean;
  failCount: number;
  baselineCount: number;
  passCount: number;
  verdict: string;
  items: GateCheckResult[];
  reportMarkdown: string;
  reportPath?: string;
}

export const DEFAULT_BASELINES_PATH = "tests/fixtures/regression-gate-baselines.json";
export const DEFAULT_REPORTS_DIR = "reports";
export const DEFAULT_PRODUCTION_URL = "https://agenticcorporation.net";

export const TARGETED_PIPELINE_SUITES: readonly string[] = [
  "tests/readiness-build-fixes.test.ts",
  "tests/daily-ai-insights.test.ts",
  "tests/daily-ai-insights-recovery.test.ts",
  "tests/unit/research-digest-nightly-dedupe.test.ts",
  "tests/agentic/completion-evaluator.test.ts",
  "tests/providers/luna-migration-and-checkpoints.test.ts",
  "tests/providers/felix-gpt-6-3-grant.test.ts",
  "tests/providers/gpt-6-luna.test.ts",
  "tests/providers/gpt-6-3.test.ts",
  "tests/email/delivery-owner-transport-wiring.test.ts",
  "tests/email/gmail-send-preflight.test.ts",
  "tests/email/ideabrowser-weekly-delivery-wiring.test.ts",
  "tests/email/outbound-email-preflight.test.ts",
  "tests/email/owner-delivery-email.test.ts",
  "tests/security/email-reply-outbound-gate.test.ts",
  "tests/security/tool-policy-enforcement.test.ts",
];

export function sha256(input: Buffer | string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function defaultCommandRunner(
  command: string,
  args: string[],
  opts: { cwd: string; timeoutMs: number; env?: NodeJS.ProcessEnv },
): CommandResult {
  const childEnv: NodeJS.ProcessEnv = opts.env ? { ...process.env, ...opts.env } : { ...process.env };
  // Prevent nested `node --test` invocations from inheriting the parent test runner context.
  delete childEnv.NODE_TEST_CONTEXT;
  const res = spawnSync(command, args, {
    cwd: opts.cwd,
    env: childEnv,
    encoding: "utf8",
    timeout: opts.timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
  });
  const timedOut = Boolean((res.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT");
  const stderr = res.stderr || (res.error ? String(res.error.message || res.error) : "");
  return {
    exitCode: typeof res.status === "number" ? res.status : 1,
    stdout: res.stdout || "",
    stderr,
    timedOut,
  };
}

export function loadBaselines(rootDir: string, baselinesPath = DEFAULT_BASELINES_PATH): RegressionGateBaselines {
  const fullPath = path.isAbsolute(baselinesPath) ? baselinesPath : path.join(rootDir, baselinesPath);
  const raw = fs.readFileSync(fullPath, "utf8");
  const parsed = JSON.parse(raw) as RegressionGateBaselines;
  if (!parsed || parsed.schemaVersion !== 1) {
    throw new Error(`Unsupported or malformed regression-gate baselines at ${fullPath}`);
  }
  return parsed;
}

export function extractAnchoredSection(
  fileText: string,
  startMarker: string,
  endBeforeMarker: string,
): { ok: true; slice: string; sha256: string; bytes: number } | { ok: false; error: string } {
  const startIdx = fileText.indexOf(startMarker);
  if (startIdx === -1) {
    return { ok: false, error: `missing start marker "${startMarker}"` };
  }
  const endIdx = fileText.indexOf(endBeforeMarker, startIdx);
  if (endIdx === -1) {
    return { ok: false, error: `missing end marker "${endBeforeMarker}"` };
  }
  const slice = fileText.slice(startIdx, endIdx).trimEnd();
  return {
    ok: true,
    slice,
    sha256: sha256(slice),
    bytes: Buffer.byteLength(slice, "utf8"),
  };
}

export function parseNodeTestFailures(output: string): {
  failingTests: string[];
  passCount: number | null;
  failCount: number | null;
} {
  const failingTests: string[] = [];
  const seen = new Set<string>();

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    // TAP format (non-TTY node --test): "not ok 5 - <name>"
    const tapMatch = /^not ok\s+\d+\s+-\s+(.+)$/.exec(line);
    if (tapMatch) {
      const name = tapMatch[1].trim();
      if (name && !seen.has(name)) {
        seen.add(name);
        failingTests.push(name);
      }
      continue;
    }
    // Spec reporter format (TTY node --test): "✖ <name> (1.23ms)"
    const specMatch = /^✖\s+(.+?)(?:\s+\([\d.]+m?s\))?$/.exec(line);
    if (specMatch) {
      const name = specMatch[1].trim();
      if (name && name !== "failing tests:" && !seen.has(name)) {
        seen.add(name);
        failingTests.push(name);
      }
    }
  }

  let passCount: number | null = null;
  let failCount: number | null = null;
  const tapPass = /#\s+pass\s+(\d+)/.exec(output) || /ℹ\s+pass\s+(\d+)/.exec(output);
  const tapFail = /#\s+fail\s+(\d+)/.exec(output) || /ℹ\s+fail\s+(\d+)/.exec(output);
  if (tapPass) passCount = Number(tapPass[1]);
  if (tapFail) failCount = Number(tapFail[1]);

  return { failingTests, passCount, failCount };
}

export function parseFullRunShOutput(output: string): {
  passedSuites: number | null;
  failedSuites: string[];
  failuresBySuite: Record<string, string[]>;
} {
  const failuresBySuite: Record<string, string[]> = {};
  const failedSuites: string[] = [];
  const failedSuiteSet = new Set<string>();

  let currentSuite: string | null = null;
  let currentBuffer: string[] = [];

  const flushCurrent = () => {
    if (!currentSuite) return;
    const joined = currentBuffer.join("\n");
    const { failingTests } = parseNodeTestFailures(joined);
    if (failingTests.length > 0) {
      failuresBySuite[currentSuite] = failingTests;
    }
  };

  for (const rawLine of output.split(/\r?\n/)) {
    const suiteHeader = /^===\s+(.+?)\s+===$/.exec(rawLine.trim());
    if (suiteHeader) {
      flushCurrent();
      const rawName = suiteHeader[1].trim();
      // Normalize headers like "tests/integration/mission-golden-path.test.ts (E2E, force-exit)"
      currentSuite = rawName.split(/\s+/)[0];
      currentBuffer = [];
      continue;
    }
    const failLine = /^FAIL:\s+(.+)$/.exec(rawLine.trim());
    if (failLine) {
      const suiteName = failLine[1].trim();
      if (!failedSuiteSet.has(suiteName)) {
        failedSuiteSet.add(suiteName);
        failedSuites.push(suiteName);
      }
    }
    if (currentSuite) {
      currentBuffer.push(rawLine);
    }
  }
  flushCurrent();

  const passedMatch = /Node suites passed:\s+(\d+)/.exec(output);
  const passedSuites = passedMatch ? Number(passedMatch[1]) : null;

  return { passedSuites, failedSuites, failuresBySuite };
}

export function checkTypecheck(rootDir: string, runCommand: CommandRunner): GateCheckResult {
  const started = Date.now();
  const res = runCommand("npm", ["run", "check"], { cwd: rootDir, timeoutMs: 240_000 });
  const durationMs = Date.now() - started;
  const combined = `${res.stdout}\n${res.stderr}`;
  const errorLines = combined
    .split(/\r?\n/)
    .filter((l) => /error TS\d+:/.test(l));

  if (res.exitCode === 0 && errorLines.length === 0) {
    return {
      id: 1,
      name: "Typecheck",
      status: "PASS",
      evidence: `tsc exited 0 (0 errors, ${(durationMs / 1000).toFixed(1)}s)`,
      durationMs,
    };
  }
  const firstErr = errorLines[0]?.trim() || combined.trim().split(/\r?\n/).slice(-1)[0] || `exit ${res.exitCode}`;
  return {
    id: 1,
    name: "Typecheck",
    status: "FAIL",
    evidence: `${errorLines.length || 1} error(s), exit ${res.exitCode}: ${firstErr.slice(0, 140)}`,
    durationMs,
  };
}

export function checkBuildAndPortableInstall(rootDir: string, runCommand: CommandRunner): GateCheckResult {
  const started = Date.now();
  const portable = runCommand("npm", ["run", "check:portable-install"], { cwd: rootDir, timeoutMs: 60_000 });
  if (portable.exitCode !== 0) {
    const durationMs = Date.now() - started;
    const msg = `${portable.stdout}\n${portable.stderr}`.trim().split(/\r?\n/).slice(-2).join(" | ");
    return {
      id: 2,
      name: "Build & portable-install",
      status: "FAIL",
      evidence: `check:portable-install failed (exit ${portable.exitCode}): ${msg.slice(0, 140)}`,
      durationMs,
    };
  }

  const build = runCommand("npx", ["tsx", "scripts/build.ts"], { cwd: rootDir, timeoutMs: 240_000 });
  const durationMs = Date.now() - started;
  const bundlePath = path.join(rootDir, "dist/index.cjs");
  const bundleExists = fs.existsSync(bundlePath);

  if (build.exitCode === 0 && bundleExists) {
    const sizeKb = Math.round(fs.statSync(bundlePath).size / 1024);
    return {
      id: 2,
      name: "Build & portable-install",
      status: "PASS",
      evidence: `portable-install PASS + dist/index.cjs built (${sizeKb} KB, ${(durationMs / 1000).toFixed(1)}s)`,
      durationMs,
    };
  }

  const msg = `${build.stdout}\n${build.stderr}`.trim().split(/\r?\n/).slice(-2).join(" | ");
  return {
    id: 2,
    name: "Build & portable-install",
    status: "FAIL",
    evidence: build.exitCode !== 0
      ? `build failed (exit ${build.exitCode}): ${msg.slice(0, 140)}`
      : "build exited 0 but dist/index.cjs is missing",
    durationMs,
  };
}

export function checkPipelineSuites(
  rootDir: string,
  baselines: RegressionGateBaselines,
  runCommand: CommandRunner,
  opts: { full?: boolean; targetedSuites?: readonly string[] } = {},
): GateCheckResult {
  const started = Date.now();

  if (opts.full) {
    const res = runCommand("bash", ["tests/run.sh"], {
      cwd: rootDir,
      timeoutMs: 900_000,
      env: { RUN_E2E: "0" },
    });
    const durationMs = Date.now() - started;
    const combined = `${res.stdout}\n${res.stderr}`;
    const parsed = parseFullRunShOutput(combined);

    if (res.timedOut) {
      return {
        id: 3,
        name: "Full test suite (--full)",
        status: "FAIL",
        evidence: `tests/run.sh timed out after ${(durationMs / 1000).toFixed(1)}s`,
        durationMs,
      };
    }

    if (res.exitCode === 0 && parsed.failedSuites.length === 0) {
      return {
        id: 3,
        name: "Full test suite (--full)",
        status: "PASS",
        evidence: `${parsed.passedSuites ?? "all"} suites passed, 0 failed (${(durationMs / 1000).toFixed(1)}s)`,
        durationMs,
      };
    }

    const baselineSuites = baselines.knownFullSuiteFailures.suites;
    const unexpectedSuites: string[] = [];
    const unexpectedTests: string[] = [];
    let observedBaselineTests = 0;

    for (const suite of parsed.failedSuites) {
      const allowedTests = baselineSuites[suite];
      if (!allowedTests) {
        unexpectedSuites.push(suite);
        continue;
      }
      const actualTests = parsed.failuresBySuite[suite] || [];
      if (actualTests.length === 0) {
        // Suite exited non-zero without parseable test names — fail closed rather than masking a crash.
        unexpectedTests.push(`${suite} (unparseable/crash failure)`);
        continue;
      }
      for (const t of actualTests) {
        if (!allowedTests.includes(t)) {
          unexpectedTests.push(`${suite} :: ${t}`);
        } else {
          observedBaselineTests++;
        }
      }
    }

    if (unexpectedSuites.length === 0 && unexpectedTests.length === 0 && parsed.failedSuites.length > 0) {
      return {
        id: 3,
        name: "Full test suite (--full)",
        status: "BASELINE",
        evidence: `${parsed.passedSuites ?? "?"} passed; ${parsed.failedSuites.length} suite(s) / ${observedBaselineTests} test(s) match documented ${baselines.knownFullSuiteFailures.totalSuites}-suite / ${baselines.knownFullSuiteFailures.totalTests}-test baseline (${(durationMs / 1000).toFixed(1)}s)`,
        durationMs,
      };
    }

    const details = [
      unexpectedSuites.length ? `new failing suites: ${unexpectedSuites.join(", ")}` : "",
      unexpectedTests.length ? `new failing tests: ${unexpectedTests.slice(0, 4).join("; ")}` : "",
      !unexpectedSuites.length && !unexpectedTests.length ? `exit ${res.exitCode} with no parsed suites` : "",
    ].filter(Boolean).join(" | ");

    return {
      id: 3,
      name: "Full test suite (--full)",
      status: "FAIL",
      evidence: `regression beyond baseline (${details})`,
      durationMs,
    };
  }

  const suites = opts.targetedSuites ?? TARGETED_PIPELINE_SUITES;
  let passed = 0;
  const failed: string[] = [];

  for (const suite of suites) {
    const res = runCommand("node", ["--import", "tsx", "--test", suite], {
      cwd: rootDir,
      timeoutMs: 60_000,
    });
    if (res.exitCode === 0) {
      passed++;
    } else {
      failed.push(suite);
    }
  }

  const durationMs = Date.now() - started;
  if (failed.length === 0) {
    return {
      id: 3,
      name: "Targeted pipeline suites",
      status: "PASS",
      evidence: `${passed}/${suites.length} suites passed (${(durationMs / 1000).toFixed(1)}s)`,
      durationMs,
    };
  }

  return {
    id: 3,
    name: "Targeted pipeline suites",
    status: "FAIL",
    evidence: `${failed.length}/${suites.length} failed: ${failed.join(", ")}`,
    durationMs,
  };
}

export function checkJuryIntegrity(
  rootDir: string,
  baselines: RegressionGateBaselines,
): GateCheckResult {
  const started = Date.now();
  const mismatches: string[] = [];
  const computedParts: string[] = [];

  for (const section of baselines.jury.sections) {
    const fullPath = path.join(rootDir, section.file);
    if (!fs.existsSync(fullPath)) {
      mismatches.push(`${section.id} (${section.file} missing)`);
      continue;
    }
    const text = fs.readFileSync(fullPath, "utf8");
    const extracted = extractAnchoredSection(text, section.startMarker, section.endBeforeMarker);
    if (!extracted.ok) {
      mismatches.push(`${section.id} (${extracted.error})`);
      continue;
    }
    computedParts.push(`${section.id}:${extracted.sha256}`);
    if (extracted.sha256 !== section.sha256) {
      mismatches.push(
        `${section.id} (${section.file}: expected ${section.sha256.slice(0, 12)}, got ${extracted.sha256.slice(0, 12)})`,
      );
    }
  }

  const combined = sha256(computedParts.join("\n"));
  if (mismatches.length === 0 && combined !== baselines.jury.combinedSha256) {
    mismatches.push(
      `combined digest mismatch (expected ${baselines.jury.combinedSha256.slice(0, 12)}, got ${combined.slice(0, 12)})`,
    );
  }

  const durationMs = Date.now() - started;
  if (mismatches.length === 0) {
    return {
      id: 4,
      name: "Jury panel integrity",
      status: "PASS",
      evidence: `${baselines.jury.sections.length}/3 sections match baseline (sha256 ${combined.slice(0, 12)})`,
      durationMs,
    };
  }

  return {
    id: 4,
    name: "Jury panel integrity",
    status: "FAIL",
    evidence: `drift detected in ${mismatches.join("; ")}`,
    durationMs,
  };
}

export function checkBwbRecapIntegrity(
  rootDir: string,
  baselines: RegressionGateBaselines,
): GateCheckResult {
  const started = Date.now();
  const mismatches: string[] = [];
  const computedParts: string[] = [];

  for (const entry of baselines.bwbWeeklyRecap.files) {
    const fullPath = path.join(rootDir, entry.file);
    if (!fs.existsSync(fullPath)) {
      mismatches.push(`${entry.file} (missing)`);
      continue;
    }
    const actualHash = sha256(fs.readFileSync(fullPath));
    computedParts.push(`${entry.file}:${actualHash}`);
    if (actualHash !== entry.sha256) {
      mismatches.push(
        `${entry.file} (expected ${entry.sha256.slice(0, 12)}, got ${actualHash.slice(0, 12)})`,
      );
    }
  }

  const combined = sha256(computedParts.join("\n"));
  if (mismatches.length === 0 && combined !== baselines.bwbWeeklyRecap.combinedSha256) {
    mismatches.push(
      `combined digest mismatch (expected ${baselines.bwbWeeklyRecap.combinedSha256.slice(0, 12)}, got ${combined.slice(0, 12)})`,
    );
  }

  const durationMs = Date.now() - started;
  if (mismatches.length === 0) {
    return {
      id: 5,
      name: "BWB weekly-recap integrity",
      status: "PASS",
      evidence: `${baselines.bwbWeeklyRecap.files.length}/3 frozen files match baseline (sha256 ${combined.slice(0, 12)})`,
      durationMs,
    };
  }

  return {
    id: 5,
    name: "BWB weekly-recap integrity",
    status: "FAIL",
    evidence: `drift detected in ${mismatches.join("; ")}`,
    durationMs,
  };
}

export function checkRouteCensus(
  rootDir: string,
  baselines: RegressionGateBaselines,
  runCommand: CommandRunner,
): GateCheckResult {
  const started = Date.now();
  const suite = baselines.routeCensusBaseline.suite;
  const res = runCommand("node", ["--import", "tsx", "--test", suite], {
    cwd: rootDir,
    timeoutMs: 60_000,
  });
  const durationMs = Date.now() - started;
  const combined = `${res.stdout}\n${res.stderr}`;

  if (res.exitCode === 0) {
    return {
      id: 6,
      name: "Route census",
      status: "PASS",
      evidence: `route-census.test.ts passed (0 failures, ${(durationMs / 1000).toFixed(1)}s)`,
      durationMs,
    };
  }

  const parsed = parseNodeTestFailures(combined);
  const countMatch = /in-scope endpoint count is (\d+), fixture says (\d+)/.exec(combined);
  const actualCount = countMatch ? Number(countMatch[1]) : null;
  const fixtureCount = countMatch ? Number(countMatch[2]) : null;

  const isExactBaseline =
    parsed.failingTests.length === 1 &&
    parsed.failingTests[0] === baselines.routeCensusBaseline.failingTest &&
    actualCount === baselines.routeCensusBaseline.expectedActualCount &&
    fixtureCount === baselines.routeCensusBaseline.expectedFixtureCount;

  if (isExactBaseline) {
    return {
      id: 6,
      name: "Route census",
      status: "BASELINE",
      evidence: `known baseline: 1/4 failing (${baselines.routeCensusBaseline.failingTest}: ${actualCount} vs fixture ${fixtureCount})`,
      durationMs,
    };
  }

  const detail = parsed.failingTests.length > 0
    ? `${parsed.failingTests.length} failing (${parsed.failingTests.join("; ")})` +
      (actualCount !== null ? ` [count ${actualCount} vs fixture ${fixtureCount}]` : "")
    : `exit ${res.exitCode} (unexpected failure shape)`;

  return {
    id: 6,
    name: "Route census",
    status: "FAIL",
    evidence: `regression beyond route-census baseline: ${detail}`,
    durationMs,
  };
}

export function checkFelixSendEmailGate(rootDir: string): GateCheckResult {
  const started = Date.now();
  const failures: string[] = [];

  const readOrFail = (relPath: string): string | null => {
    const full = path.join(rootDir, relPath);
    if (!fs.existsSync(full)) {
      failures.push(`missing ${relPath}`);
      return null;
    }
    return fs.readFileSync(full, "utf8");
  };

  // 1. Destructive tool policy must require approval for send_email.
  const policySrc = readOrFail("server/safety/destructive-tool-policy.ts");
  if (policySrc !== null) {
    const policyMatch = /send_email\s*:\s*\{[^}]*requiresApproval\s*:\s*true[^}]*\}/.test(policySrc);
    if (!policyMatch) {
      failures.push("destructive-tool-policy.ts missing send_email requiresApproval: true");
    }
  }

  // 2. Mutation classifier must mark send_email as both MUTATING and HIGH_RISK.
  const mutationSrc = readOrFail("server/tool-mutation.ts");
  if (mutationSrc !== null) {
    const mutatingSet = /const MUTATING_TOOLS\s*=\s*new Set\(\[[\s\S]*?"send_email"[\s\S]*?\]\)/.test(mutationSrc);
    const highRiskSet = /const HIGH_RISK_TOOLS\s*=\s*new Set\(\[[\s\S]*?"send_email"[\s\S]*?\]\)/.test(mutationSrc);
    if (!mutatingSet || !highRiskSet) {
      failures.push("tool-mutation.ts must include send_email in both MUTATING_TOOLS and HIGH_RISK_TOOLS");
    }
  }

  // 3. chat-engine must route tool calls through executeGuardedTool without skipApprovalGate: true.
  const chatSrc = readOrFail("server/chat-engine.ts");
  if (chatSrc !== null) {
    const callStart = chatSrc.indexOf("executeGuardedTool(toolName, parsedArgs, {");
    if (callStart === -1) {
      failures.push("chat-engine.ts missing executeGuardedTool(toolName, parsedArgs, ...) dispatch");
    } else {
      const callEnd = chatSrc.indexOf("});", callStart);
      const callSlice = callEnd === -1 ? chatSrc.slice(callStart, callStart + 800) : chatSrc.slice(callStart, callEnd);
      if (/skipApprovalGate\s*:\s*true/.test(callSlice)) {
        failures.push("chat-engine.ts passes skipApprovalGate: true to executeGuardedTool");
      }
    }
  }

  // 4. guarded-tool-executor must enforce requestToolConfirmation + denial BEFORE executeTool/executeToolWithTimeout.
  const guardedSrc = readOrFail("server/guarded-tool-executor.ts");
  if (guardedSrc !== null) {
    const classifyIdx = guardedSrc.indexOf("classifyToolRisk(toolName");
    const confirmIdx = classifyIdx === -1 ? -1 : guardedSrc.indexOf("requestToolConfirmation(", classifyIdx);
    const denyIdx = confirmIdx === -1 ? -1 : guardedSrc.indexOf("denied: true", confirmIdx);
    const afterDeny = denyIdx === -1 ? "" : guardedSrc.slice(denyIdx);
    const execRelIdx = afterDeny.search(/\bexecuteTool(?:WithTimeout)?\s*\(/);
    if (classifyIdx === -1 || confirmIdx === -1 || denyIdx === -1 || execRelIdx === -1) {
      failures.push("guarded-tool-executor.ts missing ordered classifyToolRisk -> requestToolConfirmation -> denied: true -> executeToolWithTimeout chain");
    }
  }

  // 5. server/tools.ts send_email case must route to handleSendEmail with outbound redaction before sendEmail.
  const toolsSrc = readOrFail("server/tools.ts");
  if (toolsSrc !== null) {
    const caseMatches = /case\s+"send_email"\s*:\s*return\s+handleSendEmail\(/.test(toolsSrc);
    const handlerIdx = toolsSrc.indexOf("async function handleSendEmail(");
    if (!caseMatches || handlerIdx === -1) {
      failures.push("server/tools.ts missing case \"send_email\" -> handleSendEmail");
    } else {
      const handlerSlice = toolsSrc.slice(handlerIdx, handlerIdx + 2500);
      const redactIdx = handlerSlice.indexOf("enforceOutbound(");
      const sendIdx = handlerSlice.indexOf("await sendEmail(");
      if (redactIdx === -1 || sendIdx === -1 || !(redactIdx < sendIdx)) {
        failures.push("handleSendEmail missing enforceOutbound before sendEmail");
      }
    }
  }

  const durationMs = Date.now() - started;
  if (failures.length === 0) {
    return {
      id: 7,
      name: "Felix send_email approval gate",
      status: "PASS",
      evidence: "static chain verified: policy(requiresApproval) -> tool-mutation(HIGH_RISK) -> chat-engine -> guarded-tool-executor(HITL before executeTool) -> handleSendEmail(enforceOutbound)",
      durationMs,
    };
  }

  return {
    id: 7,
    name: "Felix send_email approval gate",
    status: "FAIL",
    evidence: failures.join("; "),
    durationMs,
  };
}

export function validateHealthReadyShape(body: unknown): { ok: true } | { ok: false; reason: string } {
  if (!body || typeof body !== "object") {
    return { ok: false, reason: "response body is not a JSON object" };
  }
  const obj = body as Record<string, unknown>;
  if (obj.status !== "ready") return { ok: false, reason: `status=${String(obj.status)} (expected "ready")` };
  if (obj.ready !== true) return { ok: false, reason: `ready=${String(obj.ready)} (expected true)` };
  if (obj.routesMounted !== true) return { ok: false, reason: `routesMounted=${String(obj.routesMounted)} (expected true)` };
  if (obj.seeded !== true) return { ok: false, reason: `seeded=${String(obj.seeded)} (expected true)` };
  if (typeof obj.uptimeSeconds !== "number" || !Number.isFinite(obj.uptimeSeconds) || obj.uptimeSeconds < 0) {
    return { ok: false, reason: `uptimeSeconds invalid (${String(obj.uptimeSeconds)})` };
  }
  if (typeof obj.timestamp !== "string" || Number.isNaN(Date.parse(obj.timestamp))) {
    return { ok: false, reason: `timestamp invalid (${String(obj.timestamp)})` };
  }
  return { ok: true };
}

export async function checkApiV1Health(
  rootDir: string,
  opts: {
    production?: boolean;
    productionUrl?: string;
    productionApiKey?: string;
    fetchImpl?: FetchImpl;
  } = {},
): Promise<GateCheckResult> {
  const started = Date.now();
  const failures: string[] = [];

  const apiV1Path = path.join(rootDir, "server/routes/api-v1.ts");
  if (!fs.existsSync(apiV1Path)) {
    failures.push("missing server/routes/api-v1.ts");
  } else {
    const src = fs.readFileSync(apiV1Path, "utf8");
    const routeBlock = /app\.get\(\s*["']\/api\/v1\/health["']\s*,\s*authMiddleware\s*,\s*requireApiKeyOnly\s*,([\s\S]*?)\)\s*;/.exec(src);
    if (!routeBlock) {
      failures.push("api-v1.ts missing authenticated GET /api/v1/health route");
    } else {
      const body = routeBlock[1];
      const requiredSnippets = [
        /status\(\s*200\s*\)/,
        /status\s*:\s*["']ready["']/,
        /ready\s*:\s*true/,
        /routesMounted\s*:\s*true/,
        /seeded\s*:\s*true/,
        /uptimeSeconds\s*:/,
        /timestamp\s*:/,
      ];
      for (const re of requiredSnippets) {
        if (!re.test(body)) {
          failures.push(`api-v1.ts /api/v1/health missing required field pattern ${re.source}`);
        }
      }
    }
  }

  const indexPath = path.join(rootDir, "server/index.ts");
  if (!fs.existsSync(indexPath)) {
    failures.push("missing server/index.ts");
  } else {
    const idxSrc = fs.readFileSync(indexPath, "utf8");
    if (!/let\s+appReady\s*=\s*false/.test(idxSrc) || !/appReady\s*=\s*true/.test(idxSrc)) {
      failures.push("server/index.ts missing appReady boot-readiness guard");
    }
  }

  if (failures.length > 0) {
    return {
      id: 8,
      name: "/api/v1/health ready-shape",
      status: "FAIL",
      evidence: failures.join("; "),
      durationMs: Date.now() - started,
    };
  }

  if (!opts.production) {
    return {
      id: 8,
      name: "/api/v1/health ready-shape",
      status: "PASS",
      evidence: "offline contract verified (authMiddleware + requireApiKeyOnly + 200 {status:'ready', ready, routesMounted, seeded, uptimeSeconds, timestamp}; production untouched)",
      durationMs: Date.now() - started,
    };
  }

  // Optional read-only production health check (--production)
  const baseUrl = (opts.productionUrl || process.env.GATE_PRODUCTION_URL || DEFAULT_PRODUCTION_URL).replace(/\/+$/, "");
  const targetUrl = `${baseUrl}/api/v1/health`;
  const apiKey = opts.productionApiKey ?? process.env.GATE_PRODUCTION_API_KEY ?? process.env.VISIONCLAW_API_KEY;
  const doFetch: FetchImpl = opts.fetchImpl ?? ((url, init) => fetch(url, init));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const resp = await doFetch(targetUrl, { method: "GET", headers, signal: controller.signal });
    const text = await resp.text();
    const durationMs = Date.now() - started;

    if (resp.status === 200) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return {
          id: 8,
          name: "/api/v1/health ready-shape",
          status: "FAIL",
          evidence: `production GET ${targetUrl} returned HTTP 200 non-JSON body`,
          durationMs,
        };
      }
      const shape = validateHealthReadyShape(parsed);
      if (!shape.ok) {
        return {
          id: 8,
          name: "/api/v1/health ready-shape",
          status: "FAIL",
          evidence: `production GET ${targetUrl} HTTP 200 failed ready-shape: ${shape.reason}`,
          durationMs,
        };
      }
      const uptime = (parsed as { uptimeSeconds: number }).uptimeSeconds;
      return {
        id: 8,
        name: "/api/v1/health ready-shape",
        status: "PASS",
        evidence: `offline contract PASS + production GET ${targetUrl} HTTP 200 ready (uptime ${uptime}s)`,
        durationMs,
      };
    }

    if (!apiKey && resp.status === 401) {
      return {
        id: 8,
        name: "/api/v1/health ready-shape",
        status: "PASS",
        evidence: `offline contract PASS + production GET ${targetUrl} live & auth-gated (HTTP 401 without API key)`,
        durationMs,
      };
    }

    return {
      id: 8,
      name: "/api/v1/health ready-shape",
      status: "FAIL",
      evidence: `production GET ${targetUrl} returned unexpected HTTP ${resp.status}`,
      durationMs,
    };
  } catch (err) {
    return {
      id: 8,
      name: "/api/v1/health ready-shape",
      status: "FAIL",
      evidence: `production GET ${targetUrl} failed: ${err instanceof Error ? err.message : String(err)}`,
      durationMs: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function formatItemLine(item: GateCheckResult): string {
  return `[${item.status}] ${item.id}. ${item.name} — ${item.evidence}`;
}

export function computeOverallVerdict(items: readonly GateCheckResult[]): {
  passed: boolean;
  failCount: number;
  baselineCount: number;
  passCount: number;
  verdict: string;
} {
  let failCount = 0;
  let baselineCount = 0;
  let passCount = 0;
  for (const item of items) {
    if (item.status === "FAIL") failCount++;
    else if (item.status === "BASELINE") baselineCount++;
    else passCount++;
  }
  const passed = failCount === 0;
  const verdict = passed ? "GATE: PASS" : `GATE: FAIL — ${failCount} items`;
  return { passed, failCount, baselineCount, passCount, verdict };
}

export function formatReportTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}`;
}

export function formatReportMarkdown(args: {
  now: Date;
  full: boolean;
  production: boolean;
  items: readonly GateCheckResult[];
  verdict: string;
}): string {
  const modes = [
    args.full ? "--full" : "targeted",
    args.production ? "--production" : "offline",
  ].join(", ");

  const lines = [
    `# VisionClaw Pre-Republish Regression Gate`,
    ``,
    `- Timestamp (UTC): ${args.now.toISOString()}`,
    `- Mode: ${modes}`,
    ``,
    `## Check Results`,
    ``,
    ...args.items.map((item) => `- ${formatItemLine(item)}`),
    ``,
    `## Verdict`,
    ``,
    args.verdict,
    ``,
  ];
  return lines.join("\n");
}

export function writeReportArtifact(
  rootDir: string,
  reportsDir: string,
  now: Date,
  reportMarkdown: string,
): string {
  const absDir = path.isAbsolute(reportsDir) ? reportsDir : path.join(rootDir, reportsDir);
  fs.mkdirSync(absDir, { recursive: true });
  const fileName = `regression-gate-${formatReportTimestamp(now)}.md`;
  const fullPath = path.join(absDir, fileName);
  fs.writeFileSync(fullPath, reportMarkdown, "utf8");
  return fullPath;
}

export async function runRegressionGate(options: RegressionGateOptions = {}): Promise<RegressionGateRunResult> {
  const rootDir = options.rootDir ?? process.cwd();
  const baselinesPath = options.baselinesPath ?? DEFAULT_BASELINES_PATH;
  const reportsDir = options.reportsDir ?? DEFAULT_REPORTS_DIR;
  const runCommand = options.runCommand ?? defaultCommandRunner;
  const now = options.now ?? new Date();
  const full = Boolean(options.full);
  const production = Boolean(options.production);
  const writeReport = options.writeReport !== false;

  const baselines = loadBaselines(rootDir, baselinesPath);

  const items: GateCheckResult[] = [];
  items.push(checkTypecheck(rootDir, runCommand));
  items.push(checkBuildAndPortableInstall(rootDir, runCommand));
  items.push(
    checkPipelineSuites(rootDir, baselines, runCommand, {
      full,
      targetedSuites: options.targetedSuites,
    }),
  );
  items.push(checkJuryIntegrity(rootDir, baselines));
  items.push(checkBwbRecapIntegrity(rootDir, baselines));
  items.push(checkRouteCensus(rootDir, baselines, runCommand));
  items.push(checkFelixSendEmailGate(rootDir));
  items.push(
    await checkApiV1Health(rootDir, {
      production,
      productionUrl: options.productionUrl,
      productionApiKey: options.productionApiKey,
      fetchImpl: options.fetchImpl,
    }),
  );

  const summary = computeOverallVerdict(items);
  const reportMarkdown = formatReportMarkdown({
    now,
    full,
    production,
    items,
    verdict: summary.verdict,
  });

  let reportPath: string | undefined;
  if (writeReport) {
    reportPath = writeReportArtifact(rootDir, reportsDir, now, reportMarkdown);
  }

  return {
    ...summary,
    items,
    reportMarkdown,
    reportPath,
  };
}
