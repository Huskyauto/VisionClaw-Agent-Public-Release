import test from "node:test";
import assert from "node:assert/strict";
import { createLegionRecoveryStore } from "../../server/legion/recovery-store";

function fixture(timeoutMs = 15_000) {
  const queries: { text: string; values?: unknown[] }[] = [];
  let held = true;
  let busy = false;
  let writes = 0;
  const faults: { failAudit?: boolean; failRollback?: boolean; stallCommit?: Promise<void> } = {};
  const releases: boolean[] = [];
  const identity = () => [{ holder: held ? "synthetic-holder" : null,
    updated_at: "2026-11-28 10:52:08.593205+00" }];
  const request = [{ id: 5438, kind: "legion_lenovo_reservation", status: "relay_uncertain",
    environment: "production", request_id: "synthetic-request", has_result: false,
    started_at: "2026-11-28 07:02:20.252292+00" }];
  const client = {
    async query(text: string, values?: unknown[]) {
      queries.push({ text, values });
      if (text === "ROLLBACK" && faults.failRollback) throw Error("synthetic rollback failure");
      if (text === "COMMIT" && faults.stallCommit) await faults.stallCommit;
      if (text.includes("pg_try_advisory_xact_lock")) return { rows: [{ acquired: !busy }], rowCount: 1 };
      if (text.includes("FROM legion_node_states")) return { rows: identity(), rowCount: 1 };
      if (text.includes("FROM agent_jobs")) return { rows: request, rowCount: request.length };
      if (text.includes("UPDATE legion_node_states")) { held = false; writes++; return { rows: [], rowCount: 1 }; }
      if (text.includes("UPDATE agent_jobs")) { writes++; return { rows: [{ id: 5438 }], rowCount: 1 }; }
      if (text.includes("INSERT INTO agent_jobs")) {
        if (faults.failAudit) throw Error("synthetic primary audit failure");
        writes++; return { rows: [{ id: 9000 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release(destroy = false) { releases.push(destroy); },
  };
  return { store: createLegionRecoveryStore({ connect: async () => client }, "production", timeoutMs),
    queries, setBusy: () => { busy = true; }, writes: () => writes, request, faults, releases };
}

test("recovery refuses a changed exact snapshot before clearing either lock", async () => {
  const f = fixture();
  const before = await f.store.inspect();
  f.request[0].request_id = "different-request";
  await assert.rejects(f.store.recover(before.snapshot), /changed/i);
  assert.equal(f.writes(), 0);
  assert.ok(f.queries.some(q => q.text === "ROLLBACK"));
});

test("busy physical admission and active requests refuse without releasing state", async () => {
  for (const scenario of ["busy", "running", "other-environment"]) {
    const f = fixture();
    if (scenario === "busy") f.setBusy();
    if (scenario === "running") f.request[0].status = "relay_running";
    if (scenario === "other-environment") f.request[0].environment = "development";
    const before = await f.store.inspect();
    await assert.rejects(f.store.recover(before.snapshot), /busy|active|other-environment/);
    assert.equal(f.writes(), 0);
  }
});

test("exact recovery preserves ciphertext and original outcome and commits an audit with both releases", async () => {
  const f = fixture();
  const before = await f.store.inspect();
  assert.equal(JSON.stringify(before).includes("synthetic-holder"), false);
  assert.equal(JSON.stringify(before).includes("synthetic-request"), false);
  const receipt = await f.store.recover(before.snapshot);
  assert.deepEqual(receipt, { auditId: 9000, releasedRequestIds: [5438] });
  const identityWrite = f.queries.find(q => q.text.includes("UPDATE legion_node_states"))!;
  assert.ok(identityWrite.text.includes("holder=$2 AND updated_at::text=$3"));
  assert.equal(identityWrite.values?.[2], "2026-11-28 10:52:08.593205+00");
  assert.equal(identityWrite.text.includes("SET payload"), false);
  const requestWrite = f.queries.find(q => q.text.includes("UPDATE agent_jobs"))!;
  assert.ok(requestWrite.text.includes("status='relay_released'"));
  assert.ok(requestWrite.text.includes("tenant_id=1"));
  const audit = f.queries.find(q => q.text.includes("INSERT INTO agent_jobs"))!;
  assert.equal(JSON.parse(audit.values?.[2] as string).originalOutcome, "unknown");
  assert.equal(f.queries.at(-1)?.text, "COMMIT");
});

test("a saved server-side result must be reconciled rather than released", async () => {
  const f = fixture();
  f.request[0].has_result = true;
  const before = await f.store.inspect();
  await assert.rejects(f.store.recover(before.snapshot), /saved result.*reconcil/i);
  assert.equal(f.writes(), 0);
});

test("rollback failure preserves the primary error and destroys rather than reuses the connection", async () => {
  const f = fixture();
  const before = await f.store.inspect();
  f.faults.failAudit = true;
  f.faults.failRollback = true;
  await assert.rejects(f.store.recover(before.snapshot), /primary audit failure/);
  assert.equal(f.releases.at(-1), true);
});

test("a stalled commit acknowledgment becomes unknown within the deadline without restart or replay", async () => {
  const f = fixture(15);
  const before = await f.store.inspect();
  let unblock!: () => void;
  f.faults.stallCommit = new Promise<void>(resolve => { unblock = resolve; });
  const attempt = f.store.recover(before.snapshot);
  const outcome = await Promise.race([attempt.then(() => "accepted", error => String(error)),
    new Promise<string>(resolve => setTimeout(() => resolve("no deadline"), 90))]);
  try {
    assert.match(outcome, /database outcome unconfirmed/i);
    assert.equal(f.releases.at(-1), true);
  } finally { unblock(); await Promise.allSettled([attempt]); }
  assert.equal(f.queries.filter(q => q.text === "COMMIT").length, 2, "one inspect and one recovery, no replay");
});
