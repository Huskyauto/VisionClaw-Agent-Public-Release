import assert from "node:assert/strict";
import test from "node:test";
import { buildMirror, fileOnce, trackDelegation, type LedgerStore, type TaskEntry } from "../../server/lib/task-ledger";
import { concludePlan } from "../../server/lib/plan-run-ledger";
import { chicagoInstant, runTaskWatchdog, SLOTS } from "../../server/lib/task-watchdog";
import { digestIdentity, selectUnreported } from "../../server/lib/digest-dedupe";

function memory() {
  const rows = new Map<string, TaskEntry>();
  const store: LedgerStore = {
    async assign(e) {
      if (rows.has(e.taskKey)) return;
      rows.set(e.taskKey, { dueAt: null, status: "assigned", outputLink: null, outputFileId: null, verified: false,
        fallbackAssembled: false, retryCount: 0, missReason: null, escalatedAt: null, receipt: null,
        createdAt: new Date(), updatedAt: new Date(), ...e } as TaskEntry);
    },
    async get(_t, k) { return rows.get(k) ? { ...rows.get(k)! } : null; },
    async update(_t, k, p) { Object.assign(rows.get(k)!, p); },
    async list() { return [...rows.values()].map((r) => ({ ...r })); },
  };
  return { rows, store };
}
const ok = async (id: string) => ({ ok: true, fileId: id, size: 10, reason: "verified" });
const bad = async () => ({ ok: false, fileId: null, size: null, reason: "file not found" });

test("filing the same deliverable twice, together or later, yields one file and one receipt", async () => {
  const { store } = memory();
  let uploads = 0;
  const deps = { store, verify: ok, upload: async () => ({ fileId: `f${++uploads}`, url: "https://drive.google.com/file/d/f1/view" }) };
  const request = { tenantId: 1, fileName: "a.md", content: "body" };
  const [a, b] = await Promise.all([fileOnce(request, deps), fileOnce(request, deps)]);
  const c = await fileOnce(request, deps);
  assert.equal(uploads, 1);
  assert.deepEqual(b, a);
  assert.deepEqual(c, a);
});

const plan = (links?: string[]) => ({ id: "plan_1", objective: "o", tenantId: 1, status: "complete",
  steps: [{ taskId: 1, assignedPersona: "Radar", status: "complete", result: "R", deliverableLinks: links }] }) as any;
const ledgerFor = async (p: any, verify: any, file?: any) => {
  const { rows, store } = memory();
  for (const key of ["plan:plan_1", "plan:plan_1:step:1"]) await store.assign({ tenantId: 1, taskKey: key, kind: "x", ownerAgent: "a" });
  await concludePlan(p, { store, verify, file, mirror: async () => {} });
  return rows;
};

test("a run with no file gets a verified run record before it is complete", async () => {
  const p = plan();
  const rows = await ledgerFor(p, ok, async () => ({ fileId: "rec", url: "https://drive.google.com/file/d/rec/view" }));
  assert.equal(p.status, "complete");
  assert.equal(rows.get("plan:plan_1")!.status, "filed");
  assert.equal(rows.get("plan:plan_1:step:1")!.outputFileId, "rec");
});

test("no artifact, no complete: a missing claimed file or a failed filing fails the run", async () => {
  const claimed = plan(["https://drive.google.com/file/d/abcdefghij/view"]);
  const rows = await ledgerFor(claimed, bad);
  assert.equal(claimed.status, "failed");
  assert.equal(rows.get("plan:plan_1")!.status, "failed");
  const unfiled = plan();
  await ledgerFor(unfiled, ok, async () => { throw new Error("drive down"); });
  assert.equal(unfiled.status, "failed");
  assert.match(unfiled.verificationIssue, /drive down/);
});

test("delegation is filed only with a real file", async () => {
  const { rows, store } = memory();
  const deps = { store, mirror: async () => {}, file: (async () => { throw new Error("drive down"); }) as any };
  const result = await trackDelegation({ tenantId: 1, agent: "Radar", scheduled: false }, async () => ({ success: true, result: "answer" }), deps);
  assert.equal(result.success, true);
  assert.equal([...rows.values()][0].status, "failed");
});

test("watchdog reopens once, then marks unavailable and escalates once", async () => {
  const { rows, store } = memory();
  const reruns: string[] = [], messages: string[] = [];
  const run = (now: Date) => runTaskWatchdog({ now, store, verify: ok, findSlotFile: async () => null,
    rerun: async (s) => { reruns.push(s.id); return !!s.jobId; }, escalate: async (m) => { messages.push(m); }, mirror: async () => {} });
  const at = (minutes: number) => chicagoInstant("2026-12-28", minutes);
  await run(at(9 * 60));
  assert.equal(reruns.length, 4);
  await run(at(9 * 60 + 10));
  assert.equal(messages.length, 0);
  await run(at(9 * 60 + 45));
  await run(at(9 * 60 + 55));
  const felix = rows.get("storefront:2026-12-28:felix-ideas")!;
  assert.equal(felix.status, "unavailable");
  assert.equal(felix.retryCount, 1);
  assert.match(felix.missReason!, /second miss/);
  assert.equal(messages.length, 1);
  assert.equal(reruns.length, 4);
});

test("watchdog records a late file as filed", async () => {
  const { rows, store } = memory();
  await runTaskWatchdog({ now: chicagoInstant("2026-12-28", 6 * 60), store, verify: ok,
    findSlotFile: async (s) => (s.id === "felix-ideas" ? { fileId: "x1", folderId: "d" } : null),
    rerun: async () => false, escalate: async () => {}, mirror: async () => {} });
  assert.equal(rows.get("storefront:2026-12-28:felix-ideas")!.status, "filed");
  assert.equal(rows.get("storefront:2026-12-28:replit-agent")!.status, "assigned");
  assert.equal(rows.get("dependabot:30")!.status, "filed");
});

test("Chicago due times hold across daylight saving", () => {
  assert.equal(chicagoInstant("2026-12-28", 425).toISOString(), "2026-12-28T13:05:00.000Z");
  assert.equal(chicagoInstant("2026-07-01", 425).toISOString(), "2026-07-01T12:05:00.000Z");
});

test("the mirror lists escalations and carries no task text", () => {
  const mirror = buildMirror([{ taskKey: "t", kind: "k", ownerAgent: "a", status: "unavailable", escalatedAt: new Date(), updatedAt: new Date(), dueAt: null, receipt: { secret: "no" } } as any]);
  assert.equal(mirror.attention_queue.length, 1);
  assert.doesNotMatch(JSON.stringify(mirror), /secret/);
});

test("digest skips unchanged items and repeats changed ones", async () => {
  const seen = new Map<string, string>();
  const store = { states: async () => seen, save: async (items: any[]) => { for (const i of items) seen.set(i.itemKey, i.stateHash); } };
  const id = (x: { n: string; s: string }) => digestIdentity(x.n, x.s);
  const first = await selectUnreported([{ n: "a", s: "3 open 2026-12-25" }], id, store);
  await first.markDelivered();
  const second = await selectUnreported([{ n: "a", s: "3 open 2026-12-26" }], id, store);
  assert.equal(second.items.length, 0);
  assert.equal((await selectUnreported([{ n: "a", s: "4 open" }], id, store)).items.length, 1);
});

test("slot patterns match the names actually filed", () => {
  const slot = (id: string) => SLOTS.find((s) => s.id === id)!.matches;
  assert.match("2026-12-25__felix__review__storefront-build__v001.md", slot("felix-review"));
  assert.match("2026-12-24__felix__ideas__storefront-build__v001.md", slot("felix-ideas"));
  assert.doesNotMatch("2026-12-25__felix__review__storefront-build__v001.md", slot("felix-ideas"));
  assert.match("2026-12-24__replit-agent__ideas__storefront-build__v001.md", slot("replit-agent"));
});

test("an already failed run is escalated once with its own reason, never reopened", async () => {
  const { store, rows } = memory();
  await store.assign({ tenantId: 1, taskKey: "delegation:x", kind: "delegation", ownerAgent: "Radar", status: "assigned",
    dueAt: new Date("2026-12-26T12:00:00Z") });
  await store.update(1, "delegation:x", { status: "failed", missReason: "delegation did not succeed" });
  const deps = { now: new Date("2026-12-26T13:00:00Z"), store, findSlotFile: async () => null, rerun: async () => false,
    escalate: async () => {}, mirror: async () => {} };
  const first = await runTaskWatchdog(deps);
  assert.deepEqual(first.escalated.filter((k) => k === "delegation:x"), ["delegation:x"]);
  assert.equal(rows.get("delegation:x")!.missReason, "delegation did not succeed");
  assert.equal(rows.get("delegation:x")!.status, "failed");
  assert.equal((await runTaskWatchdog(deps)).escalated.includes("delegation:x"), false);
});
