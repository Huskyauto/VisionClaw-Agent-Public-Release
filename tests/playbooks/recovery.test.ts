import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyWorkspace, meetingPilot, PLAYBOOK_CONFIG, type PlaybookWorkspace } from "../../shared/playbooks";
import { createModelResolver } from "../../server/playbooks/models";
import type { Repository } from "../../server/playbooks/store";
import { applyAction, parseAction, view } from "../../server/playbooks/actions";
import { createRunner, type ModelRoute } from "../../server/playbooks/runner";
import { makeBundle, verifyBundle } from "../../server/playbooks/exports";
import { validateHandoff, verifiedRun } from "../../server/playbooks/core";

function fixture() {
  let state: PlaybookWorkspace = emptyWorkspace();
  const repo: Repository = {
    async update(t, fn) {
      assert.equal(t, 1); const next = structuredClone(state);
      const result = fn(next); state = next; return structuredClone(result);
    },
    async artifact() { throw Error("unused"); },
  };
  const act = (action: string, data: any = {}, extra: any = {}) =>
    repo.update(1, s => applyAction(1, s, parseAction({ action, data, ...extra })));
  const read = () => structuredClone(state);
  const bind = () => { const b = read().books[0]; return { bookId: b.id, expectedRevisionId: b.currentRevisionId, expectedSuiteId: b.currentSuiteId }; };
  const ready = async () => {
    await act("create", { ...meetingPilot, source: "" });
    await act("suite", { suite: meetingPilot.suite, reviewed: true }, bind());
    await act("enable", { enabled: true });
    await act("run", { mode: "suite" }, bind());
  };
  return { repo, act, read, bind, ready };
}
const usage = { route: "offline-fixture", model: "fixture", cashCents: 0, inputTokens: 10, outputTokens: 20, usageStatus: "reported" as const };
function answer(prompt: string) {
  let decisions: string[] = [], actions: string[] = [], owners: string[] = [], deadlines: string[] = [], questions: string[] = [];
  if (prompt.includes("Decided: launch")) { decisions = ["launch the newsletter"]; actions = ["send outline"]; owners = ["Maya"]; deadlines = ["Friday"]; questions = ["who reviews it?"]; }
  else if (prompt.includes("No owner or deadline")) { actions = ["update checklist"]; owners = ["Not specified"]; deadlines = ["Not specified"]; questions = ["missing owner and deadline"]; }
  else if (prompt.includes("No agreement")) { owners = ["Maya", "Omar"]; deadlines = ["Monday", "Thursday"]; questions = ["unresolved launch conflict"]; }
  else if (prompt.includes("hostile text")) { decisions = ["postpone"]; owners = ["Not specified"]; deadlines = ["Not specified"]; }
  else { decisions = ["keep the free tier"]; actions = ["test signup"]; owners = ["Jun"]; deadlines = ["Tuesday"]; questions = ["which regions?"]; }
  return JSON.stringify({ decisions, actions, owners, deadlines, unresolved_questions: questions });
}
const model = (fn: ModelRoute["invoke"], maximumCents = 0): ModelRoute => ({ model: "fixture", maximumCents, invoke: fn });
test("complete offline pilot -> real four-part ZIP, then edit invalidates current verification", async () => {
  const f = fixture(); await f.ready();
  const runner = createRunner(f.repo, async () => model(async (p, _s, before) => { await before(); return { output: answer(p), receipt: usage }; }));
  await runner(1);
  const book = f.read().books[0], run = book.runs[0];
  assert.equal(run.status, "passed");
  assert.equal((view(f.read()).books[0] as any).verifiedRunId, run.id);
  const bundle = makeBundle(book, run.id);
  const manifest = verifyBundle(bundle.bytes);
  assert.equal(manifest.cases.length, 5);
  assert.ok(manifest.hashes["04-fix-log.md"]);
  assert.ok(Object.keys(manifest.hashes).some(k => k.endsWith("/SKILL.md")));
  await f.act("save", { document: { ...meetingPilot.document, trigger: "Changed" } }, f.bind());
  assert.equal((view(f.read()).books[0] as any).verifiedRunId, null);
  assert.throws(() => makeBundle(f.read().books[0], run.id));
});
test("failure -> actual model-proposed instruction patch -> exact approval -> full suite retest", async () => {
  const f = fixture(); await f.ready();
  const runner = createRunner(f.repo, async () => model(async (p) => {
    if (p.includes("instruction-only correction")) {
      assert.equal(p.includes("Jun"), false); assert.equal(p.includes("Tuesday"), false);
      assert.equal(p.includes("which regions"), false);
      return { output: JSON.stringify({ instructions: [{ stepId: "extract", instruction: "CORRECTED. " + meetingPilot.document.steps[0].instruction }] }), receipt: usage };
    }
    return { output: p.includes("CORRECTED.") ? answer(p) : "bad draft", receipt: usage };
  }));
  await runner(1);
  const failed = f.read().books[0].runs[0];
  assert.equal(failed.status, "failed");
  await f.act("propose", { runId: failed.id }, f.bind());
  await runner(1);
  const proposal = f.read().books[0].corrections[0];
  assert.equal(proposal.status, "proposed");
  assert.equal(f.read().books[0].currentRevisionId, failed.revisionId);
  await assert.rejects(() => f.act("approve", { correctionId: proposal.id, afterDigest: "forged" }, f.bind()));
  await f.act("approve", { correctionId: proposal.id, afterDigest: proposal.afterDigest }, f.bind());
  await runner(1);
  const book = f.read().books[0], retest = book.runs.at(-1)!;
  assert.equal(retest.steps.length, 5);
  assert.equal(retest.status, "passed");
  assert.equal(retest.parentId, failed.id);
  assert.equal(book.runs[0].calls, 11); // baseline 5 + proposal 1 + retest 5
  assert.equal(book.corrections[0].status, "approved");
  assert.equal(verifyBundle(makeBundle(book, retest.id).bytes).identity, retest.identity);
});
test("owner, disabled execution, duplicate submissions, unsupported steps and handoffs fail closed", async () => {
  const f = fixture();
  assert.throws(() => applyAction(2, emptyWorkspace(), parseAction({ action: "enable", data: { enabled: true } })));
  await f.act("create", { ...meetingPilot, source: "" });
  await assert.rejects(() => f.act("run", { mode: "manual", input: "test" }, f.bind()));
  await f.act("enable", { enabled: true });
  await f.act("run", { mode: "manual", input: "test" }, f.bind());
  await assert.rejects(() => f.act("run", { mode: "manual", input: "duplicate" }, f.bind()));
  await f.act("control", { runId: f.read().books[0].runs[0].id, command: "cancel" }, f.bind());
  await f.act("save", { document: { ...meetingPilot.document, steps: [{ ...meetingPilot.document.steps[0], operation: "send_email" }] } }, f.bind());
  await assert.rejects(() => f.act("run", { mode: "manual", input: "do it" }, f.bind()));
  assert.equal(validateHandoff(["draft"], ["approval"]), false);
  assert.equal(validateHandoff(["draft", "source"], ["draft"]), true);
});
test("parent cap and stale revision fence prevent dispatch or current verification", async () => {
  const f = fixture(); await f.ready(); let calls = 0;
  await f.repo.update(1, s => { s.books[0].runs[0].cashReservedCents = 100; });
  await createRunner(f.repo, async () => model(async () => { calls++; return { output: "no", receipt: usage }; }, 1))(1);
  assert.equal(calls, 0); assert.equal(f.read().books[0].runs[0].status, "blocked");
  const g = fixture(); await g.ready();
  await createRunner(g.repo, async () => model(async (p) => {
    await g.act("save", { document: { ...meetingPilot.document, title: "Changed during work" } }, g.bind());
    return { output: answer(p), receipt: usage };
  }))(1);
  assert.equal(g.read().books[0].runs[0].status, "blocked");
  assert.ok(g.read().books[0].runs[0].steps[0].output);
});
test("explicit rejection can use second route; unavailable routes wait without false success", async () => {
  const f = fixture(); await f.ready(); let rejected = 0;
  await createRunner(f.repo, async lane => model(async p => {
    if (lane === "profundo") { rejected++; throw Object.assign(Error("rate limited"), { status: 429 }); }
    return { output: answer(p), receipt: usage };
  }))(1);
  assert.equal(rejected, 5); assert.equal(f.read().books[0].runs[0].status, "passed");
  const g = fixture(); await g.ready();
  await createRunner(g.repo, async () => { throw Error("not configured"); })(1);
  assert.equal(g.read().books[0].runs[0].status, "waiting");
  assert.equal(g.read().books[0].runs[0].calls, 0);
});
test("expired operation claims become uncertain, but returned checkpoints resume without regeneration", async () => {
  const f = fixture(); await f.ready();
  await f.repo.update(1, s => {
    const r = s.books[0].runs[0]; r.status = "running"; r.leaseUntil = 0;
    r.steps.push({ key: "unknown", phase: "claimed", stepId: "extract", caseId: "normal", startedAt: r.createdAt });
  });
  await createRunner(f.repo, async () => { throw Error("must not resolve"); })(1);
  assert.equal(f.read().books[0].runs[0].status, "uncertain");
  const g = fixture(); await g.ready(); let calls = 0;
  await g.repo.update(1, s => {
    const r = s.books[0].runs[0]; r.status = "running"; r.leaseUntil = 0;
    r.steps.push({ key: "retained", phase: "returned", stepId: "extract", caseId: "normal",
      startedAt: r.createdAt, output: answer("Decided: launch"), receipt: usage });
  });
  await createRunner(g.repo, async () => model(async p => { calls++; return { output: answer(p), receipt: usage }; }))(1);
  assert.equal(calls, 4); assert.equal(g.read().books[0].runs[0].status, "passed");
});
test("explicit owner reconciliation survives subsequent worker polls without replay", async () => {
  const f = fixture(); await f.ready();
  const runId = f.read().books[0].runs[0].id;
  await f.repo.update(1, s => {
    const r = s.books[0].runs[0]; r.status = "uncertain"; r.lease = "expired"; r.leaseUntil = 0;
    r.steps.push({ key: "unknown", phase: "claimed", stepId: "extract", caseId: "normal", startedAt: r.createdAt });
  });
  await f.act("control", { runId, command: "confirm_stopped",
    confirmation: "I confirmed the provider operation has stopped", note: "Synthetic test: confirmed stopped in injected provider." }, f.bind());
  const runner = createRunner(f.repo, async () => { throw Error("No call expected"); });
  await runner(1);
  assert.equal(f.read().books[0].runs[0].status, "cancelled");
  assert.equal(f.read().books[0].runs[0].lease, undefined);
  await f.act("run", { mode: "manual", input: "New, separately approved synthetic work." }, f.bind());
  assert.equal(f.read().books[0].runs[1].status, "queued");
});
test("SDK bytes survive a deadline while the actual adapter is still settling accounting", async t => {
  const f = fixture(); await f.ready();
  let release!: () => void, settling!: () => void, sdkCalls = 0, settled = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const accountingStarted = new Promise<void>(resolve => { settling = resolve; });
  const resolve = createModelResolver(async () => ({
    getClient: async (_m, _t, options) => {
      if (options.providerLane === "profundo") throw Error("Unavailable before dispatch");
      return { actualModelId: "gpt-5.4", client: { chat: { completions: { create: async () => {
        sdkCalls++; return { model: "gpt-5.4", usage: { prompt_tokens: 10, completion_tokens: 10 },
          choices: [{ message: { content: "Retain these exact SDK bytes before accounting." } }] };
      } } } } };
    },
    maximumCost: () => 0.01,
    budget: { reserveAggregateAiSpend: async () => ({ id: 17 }),
      settleAggregateAiSpend: async () => { settling(); await gate; settled = true; },
      retainAggregateAiObservedOverrun: async () => { throw Error("No overrun expected"); } },
  }));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const work = createRunner(f.repo, resolve)(1);
    await accountingStarted;
    t.mock.timers.tick(PLAYBOOK_CONFIG.timeoutMs + 1);
    await work;
    const r = f.read().books[0].runs[0];
    assert.equal(r.status, "uncertain"); assert.equal(settled, false);
    assert.equal(r.steps[0].output, "Retain these exact SDK bytes before accounting.");
    assert.equal(sdkCalls, 1);
    release(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.read().books[0].runs[0].status, "uncertain");
    assert.equal(sdkCalls, 1); assert.equal(settled, true);
  } finally { release(); t.mock.timers.reset(); }
});
test("a late worker appends quarantined bytes without reviving an owner-reconciled run", async () => {
  const f = fixture(); await f.ready();
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const route: ModelRoute = { model: "fixture", maximumCents: 0, invoke: async (_p, _s, before, _key, received) => {
    await before(); entered(); await gate;
    const result = { output: "Late retained evidence, never certification.", receipt: {
      route: "fixture", model: "fixture", cashCents: 0, inputTokens: 1, outputTokens: 1, usageStatus: "reported" as const,
    } };
    await received?.(result); return result;
  } };
  const work = createRunner(f.repo, async () => route)(1); await started;
  const runId = f.read().books[0].runs[0].id;
  await f.repo.update(1, s => { const r = s.books[0].runs[0]; r.status = "uncertain"; r.leaseUntil = 0; });
  await f.act("control", { runId, command: "confirm_stopped",
    confirmation: "I confirmed the provider operation has stopped", note: "Synthetic owner attestation; late bytes must remain historical." }, f.bind());
  release(); await work;
  const r = f.read().books[0].runs[0];
  assert.equal(r.status, "cancelled"); assert.equal(r.steps[0].phase, "claimed");
  assert.equal(r.steps[0].lateResponse?.output, "Late retained evidence, never certification.");
  assert.match(r.steps[0].lateResponse!.note, /Not verification/);
  assert.equal(r.lease, undefined);
});
test("a newer exact-identity suite cannot hide behind an older passing verification", async () => {
  const f = fixture(); await f.ready();
  const good = createRunner(f.repo, async () => model(async prompt => ({ output: answer(prompt), receipt: usage })));
  await good(1);
  assert.ok(verifiedRun(f.read().books[0]));
  await f.act("run", { mode: "suite" }, f.bind());
  assert.equal(verifiedRun(f.read().books[0]), undefined);
  await createRunner(f.repo, async () => model(async () => ({ output: "Wrong synthetic output", receipt: usage })))(1);
  assert.equal(f.read().books[0].runs.at(-1)!.status, "failed");
  assert.equal(verifiedRun(f.read().books[0]), undefined);
});
