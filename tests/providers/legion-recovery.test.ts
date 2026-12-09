import test from "node:test";
import assert from "node:assert/strict";
import { createLegionRecovery } from "../../server/legion/recovery";

test("recovery refuses before stopping or writing without both owner attestations", async () => {
  const calls: string[] = [];
  const recovery = createLegionRecovery({
    stop: async () => { calls.push("stop"); },
    recover: async () => { calls.push("write"); return { auditId: 10, releasedRequestIds: [1] }; },
    restart: () => { calls.push("restart"); },
  });
  await assert.rejects(recovery.execute({
    expectedSnapshot: "a".repeat(64),
    confirmedPreviousServerStopped: false,
    confirmedLenovoStopped: true,
  }), /confirm/i);
  assert.deepEqual(calls, []);
});

test("a concurrent recovery cannot stop, write or restart behind an active recovery", async () => {
  let unblock!: () => void;
  const stopped = new Promise<void>(resolve => { unblock = resolve; });
  let stops = 0;
  const recovery = createLegionRecovery({
    stop: async () => { stops++; await stopped; },
    recover: async () => ({ auditId: 10, releasedRequestIds: [1] }),
    restart: () => {},
  });
  const request = { expectedSnapshot: "a".repeat(64),
    confirmedPreviousServerStopped: true, confirmedLenovoStopped: true };
  const first = recovery.execute(request);
  const second = recovery.execute(request);
  try {
    const outcome = await Promise.race([second.then(() => "accepted", error => String(error)),
      new Promise<string>(resolve => setTimeout(() => resolve("blocked without refusal"), 50))]);
    assert.match(outcome, /already.*progress/i);
    assert.equal(stops, 1);
  } finally { unblock(); await Promise.allSettled([first, second]); }
});

test("a stop deadline refuses writes and retains the in-process fence until stop settles", async () => {
  let unblock!: () => void;
  let writes = 0;
  const recovery = createLegionRecovery({
    stop: () => new Promise<void>(resolve => { unblock = resolve; }),
    recover: async () => { writes++; return { auditId: 10, releasedRequestIds: [] }; },
    restart: () => { throw Error("must not restart"); },
  }, 10);
  const request = { expectedSnapshot: "a".repeat(64),
    confirmedPreviousServerStopped: true, confirmedLenovoStopped: true };
  const attempt = recovery.execute(request);
  const outcome = await Promise.race([attempt.then(() => "accepted", error => String(error)),
    new Promise<string>(resolve => setTimeout(() => resolve("no deadline"), 80))]);
  try {
    assert.match(outcome, /stop.*unconfirmed/i);
    await assert.rejects(recovery.execute(request), /already.*progress/i);
    assert.equal(writes, 0);
  } finally { unblock(); await Promise.allSettled([attempt]); }
});

test("failed stops or stores never request restart, and a failed restart retains its committed receipt", async () => {
  const request = { expectedSnapshot: "a".repeat(64),
    confirmedPreviousServerStopped: true, confirmedLenovoStopped: true };
  for (const scenario of ["stop", "store", "restart"]) {
    const calls: string[] = [];
    const recovery = createLegionRecovery({
      stop: async () => { calls.push("stop"); if (scenario === "stop") throw Error("stop failed"); },
      recover: async () => {
        calls.push("store"); if (scenario === "store") throw Error("store failed");
        return { auditId: 10, releasedRequestIds: [5438] };
      },
      restart: () => { calls.push("restart"); throw Error("restart failed"); },
    });
    if (scenario !== "restart") {
      await assert.rejects(recovery.execute(request), /failed/);
      assert.equal(calls.includes("restart"), false);
    } else {
      assert.deepEqual(await recovery.execute(request), {
        auditId: 10, releasedRequestIds: [5438], supervisorRestart: "not_started",
      });
    }
  }
});
