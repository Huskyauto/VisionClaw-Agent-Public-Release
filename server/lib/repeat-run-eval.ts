/**
 * Repeat-Run Reliability Evaluator (Pass@k vs Pass^k).
 *
 * Inspired by Meta's PSIVal finding (Dec 11, 2026): a single successful demo
 * run reflects Pass@k (solved at least once), whereas production reliability is
 * Pass^k (solved every time across k independent rollouts).
 *
 * Reports per-run pass rate, Pass@k, Pass^k, consistency gap, latency, and cost
 * side by side so VisionClaw operators never confuse a lucky rollout with a
 * repeatable workflow.
 */

export interface RepeatRunScenario<TInput = unknown> {
  id: string;
  name: string;
  input: TInput;
}

export interface SingleRunOutcome {
  passed: boolean;
  latencyMs?: number;
  costUsd?: number;
  note?: string;
  /** Ordered tool names invoked during this attempt, when the runner records them. */
  tools?: string[];
}

export interface ScenarioRepeatSummary {
  id: string;
  name: string;
  runs: number;
  passedCount: number;
  perRunRate: number;
  passAtK: boolean;
  passPowK: boolean;
  avgLatencyMs: number;
  totalCostUsd: number;
  outcomes: SingleRunOutcome[];
  divergence?: {
    attemptA: number;
    attemptB: number;
    stepIndex: number;
    toolA?: string;
    toolB?: string;
  };
}

export interface RepeatRunReport {
  k: number;
  scenarioCount: number;
  totalRuns: number;
  perRunPassRate: number;
  passAtKRate: number;
  passPowKRate: number;
  consistencyGap: number;
  avgCostPerRunUsd: number;
  avgLatencyMs: number;
  scenarios: ScenarioRepeatSummary[];
}

export function summarizeRepeatRuns(
  k: number,
  scenarios: Array<{ id: string; name: string; outcomes: SingleRunOutcome[] }>,
): RepeatRunReport {
  if (!Number.isInteger(k) || k < 1) {
    throw new Error("k must be a positive integer");
  }
  const summaries: ScenarioRepeatSummary[] = scenarios.map((s) => {
    const runs = s.outcomes.length;
    const passedCount = s.outcomes.filter((o) => o.passed).length;
    const totalLatency = s.outcomes.reduce((acc, o) => acc + (o.latencyMs || 0), 0);
    const totalCostUsd = s.outcomes.reduce((acc, o) => acc + (o.costUsd || 0), 0);
    const passAtK = passedCount >= 1;
    const passPowK = runs >= k && passedCount === runs;

    let divergence: ScenarioRepeatSummary["divergence"];
    if (passAtK && !passPowK) {
      const firstPassIdx = s.outcomes.findIndex((o) => o.passed);
      const firstFailIdx = s.outcomes.findIndex((o) => !o.passed);
      if (firstPassIdx !== -1 && firstFailIdx !== -1) {
        const toolsA = s.outcomes[firstPassIdx].tools;
        const toolsB = s.outcomes[firstFailIdx].tools;
        if (Array.isArray(toolsA) && Array.isArray(toolsB)) {
          const minLen = Math.min(toolsA.length, toolsB.length);
          let stepIndex = 0;
          while (stepIndex < minLen && toolsA[stepIndex] === toolsB[stepIndex]) {
            stepIndex++;
          }
          if (stepIndex < toolsA.length || stepIndex < toolsB.length) {
            divergence = {
              attemptA: firstPassIdx + 1,
              attemptB: firstFailIdx + 1,
              stepIndex,
              ...(stepIndex < toolsA.length ? { toolA: toolsA[stepIndex] } : {}),
              ...(stepIndex < toolsB.length ? { toolB: toolsB[stepIndex] } : {}),
            };
          }
        }
      }
    }

    return {
      id: s.id,
      name: s.name,
      runs,
      passedCount,
      perRunRate: runs > 0 ? passedCount / runs : 0,
      passAtK,
      passPowK,
      avgLatencyMs: runs > 0 ? Math.round(totalLatency / runs) : 0,
      totalCostUsd: Number(totalCostUsd.toFixed(6)),
      outcomes: s.outcomes,
      ...(divergence ? { divergence } : {}),
    };
  });

  const scenarioCount = summaries.length;
  const totalRuns = summaries.reduce((acc, s) => acc + s.runs, 0);
  const totalPassed = summaries.reduce((acc, s) => acc + s.passedCount, 0);
  const totalCost = summaries.reduce((acc, s) => acc + s.totalCostUsd, 0);
  const totalLatency = summaries.reduce(
    (acc, s) => acc + s.outcomes.reduce((a, o) => a + (o.latencyMs || 0), 0),
    0,
  );
  const passAtKCount = summaries.filter((s) => s.passAtK).length;
  const passPowKCount = summaries.filter((s) => s.passPowK).length;

  const perRunPassRate = totalRuns > 0 ? totalPassed / totalRuns : 0;
  const passAtKRate = scenarioCount > 0 ? passAtKCount / scenarioCount : 0;
  const passPowKRate = scenarioCount > 0 ? passPowKCount / scenarioCount : 0;

  return {
    k,
    scenarioCount,
    totalRuns,
    perRunPassRate: Number(perRunPassRate.toFixed(4)),
    passAtKRate: Number(passAtKRate.toFixed(4)),
    passPowKRate: Number(passPowKRate.toFixed(4)),
    consistencyGap: Number((passAtKRate - passPowKRate).toFixed(4)),
    avgCostPerRunUsd: totalRuns > 0 ? Number((totalCost / totalRuns).toFixed(6)) : 0,
    avgLatencyMs: totalRuns > 0 ? Math.round(totalLatency / totalRuns) : 0,
    scenarios: summaries,
  };
}

export async function evaluateRepeatRuns<TInput>(
  scenarios: RepeatRunScenario<TInput>[],
  k: number,
  runner: (scenario: RepeatRunScenario<TInput>, attempt: number) => Promise<SingleRunOutcome>,
): Promise<RepeatRunReport> {
  if (!Number.isInteger(k) || k < 1) {
    throw new Error("k must be a positive integer");
  }
  const results: Array<{ id: string; name: string; outcomes: SingleRunOutcome[] }> = [];
  for (const scenario of scenarios) {
    const outcomes: SingleRunOutcome[] = [];
    for (let attempt = 1; attempt <= k; attempt++) {
      const t0 = Date.now();
      try {
        const out = await runner(scenario, attempt);
        outcomes.push({
          ...out,
          latencyMs: out.latencyMs ?? (Date.now() - t0),
        });
      } catch (err: any) {
        outcomes.push({
          passed: false,
          latencyMs: Date.now() - t0,
          costUsd: 0,
          note: `error: ${String(err?.message || err).slice(0, 160)}`,
        });
      }
    }
    results.push({ id: scenario.id, name: scenario.name, outcomes });
  }
  return summarizeRepeatRuns(k, results);
}
