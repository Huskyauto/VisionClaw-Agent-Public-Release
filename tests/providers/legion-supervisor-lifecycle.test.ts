import test from "node:test";
import assert from "node:assert/strict";
import { LegionSupervisorLifecycle } from "../../server/legion/supervisor-lifecycle";

test("a delayed warmup from the previous connection cannot run after recovery restart", async () => {
  const life = new LegionSupervisorLifecycle();
  assert.equal(life.start(true), true);
  let loaded!: (module: { warmLegionModel(): Promise<void> }) => void;
  let calls = 0;
  const late = life.warmup(() => new Promise(resolve => { loaded = resolve; }), () => true);
  life.stop(false);
  assert.equal(life.start(false), true);
  loaded({ warmLegionModel: async () => { calls++; } });
  await late;
  await life.warmup(async () => ({ warmLegionModel: async () => { calls++; } }), () => true);
  assert.equal(calls, 0);
});

test("terminal shutdown cannot be reversed by a finishing recovery transaction", () => {
  const life = new LegionSupervisorLifecycle();
  life.start(true);
  life.stop(true);
  assert.equal(life.signal.aborted, true);
  assert.equal(life.start(false), false);
  assert.equal(life.signal.aborted, true);
});

test("only a ready current lifecycle may warm; a failed loader remains an explicit error", async () => {
  const life = new LegionSupervisorLifecycle();
  life.start(true);
  let calls = 0;
  await life.warmup(async () => ({ warmLegionModel: async () => { calls++; } }), () => true);
  await life.warmup(async () => ({ warmLegionModel: async () => { calls++; } }), () => false);
  assert.equal(calls, 1);
  await assert.rejects(life.warmup(async () => { throw Error("synthetic load failure"); }, () => true), /load failure/);
});
