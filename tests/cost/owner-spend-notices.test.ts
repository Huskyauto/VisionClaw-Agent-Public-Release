import test from "node:test";
import assert from "node:assert/strict";
import { PgDialect } from "drizzle-orm/pg-core";
import { createOwnerSpendNoticeStore } from "../../server/lib/owner-spend-notice-store";
import { buildOwnerSpendNotices, runOwnerSpendNotices, ownerSpendNoticesEnabled } from "../../server/lib/owner-spend-notices";

test("daily summary includes owner and protected costs without treating usage as card charges", () => {
  const notices = buildOwnerSpendNotices({
    now: new Date("2026-12-07T12:00:00Z"),
    rows: [
      { period: "yesterday", adapter: "cheaperinference", model: "luna", workflow: "owner-directed", dollars: "42", calls: 12 },
      { period: "yesterday", adapter: "fish", model: "speech", workflow: "bwb-weekly", dollars: "3", calls: 1 },
      { period: "yesterday", adapter: "openrouter", model: "some-model", workflow: "ordinary", dollars: "2", calls: 2 },
    ],
  });
  assert.equal(notices.length, 1);
  assert.equal(notices[0].key, "owner-spend:daily:2026-12-06");
  assert.match(notices[0].text, /\$47\.00/);
  assert.match(notices[0].text, /cheaperinference.*luna.*owner-directed.*\$42\.00/);
  assert.match(notices[0].text, /fish.*speech.*bwb-weekly.*\$3\.00/);
  assert.match(notices[0].text, /not card top-ups or invoices/);
  assert.match(notices[0].text, /No work was stopped/);
});

test("invalid telemetry is unavailable, never a zero-dollar report", () => {
  for (const dollars of ["NaN", "", "-1", "Infinity", "1oops"]) {
    assert.throws(() => buildOwnerSpendNotices({
      now: new Date(), rows: [{ period: "yesterday", adapter: "a", model: "m", workflow: "ordinary", dollars, calls: 1 }],
    }), /Invalid/);
  }
});

test("concurrent/restarted observers do not resend, including an uncertain Gmail outcome", async () => {
  const claimed = new Set<string>();
  const outcomes: string[] = [];
  let sends = 0;
  const deps = {
    permitted: () => true,
    observe: async () => [],
    claim: async (notice: { key: string }) => {
      if (claimed.has(notice.key)) return false;
      claimed.add(notice.key);
      return true;
    },
    finish: async (_key: string, outcome: "verified" | "uncertain") => { outcomes.push(outcome); },
    send: async () => { sends++; throw new Error("accepted but INBOX not verified"); },
  };
  await Promise.all([runOwnerSpendNotices(new Date("2026-12-07T12:00:00Z"), deps),
    runOwnerSpendNotices(new Date("2026-12-07T12:00:00Z"), deps)]);
  await runOwnerSpendNotices(new Date("2026-12-07T13:00:00Z"), deps);
  assert.equal(sends, 1);
  assert.deepEqual(outcomes, ["uncertain"]);
  await runOwnerSpendNotices(new Date("2026-12-08T00:05:00Z"), { ...deps, send: async () => { sends++; } });
  assert.equal(sends, 2);
  assert.deepEqual(outcomes, ["uncertain", "verified"]);
});

test("only production owner observers run; disabled or failing observers cannot affect work", async () => {
  assert.equal(ownerSpendNoticesEnabled({ NODE_ENV: "development" }), false);
  assert.equal(ownerSpendNoticesEnabled({ NODE_ENV: "production" }), true);
  for (const flag of ["0", "true", "yes", ""]) {
    assert.equal(ownerSpendNoticesEnabled({ NODE_ENV: "production", OWNER_SPEND_NOTICES_ENABLED: flag }), false);
  }
  let touched = false;
  const deps = {
    permitted: () => false,
    observe: async () => { touched = true; throw Error("offline"); },
    claim: async () => true, finish: async () => {}, send: async () => {},
  };
  await runOwnerSpendNotices(new Date(), deps);
  assert.equal(touched, false);
  assert.deepEqual(await runOwnerSpendNotices(new Date(), { ...deps, permitted: () => true }), { failed: true });
});

test("rapid growth warns once per UTC day key, without annualizing or making a new cap", () => {
  const rows = [
    { period: "last-hour" as const, adapter: "paid-route", model: "m", workflow: "owner-directed", dollars: "35", calls: 5 },
    { period: "prior-hour" as const, adapter: "paid-route", model: "m", workflow: "owner-directed", dollars: "5", calls: 1 },
  ];
  const first = buildOwnerSpendNotices({ now: new Date("2026-12-07T00:10:00Z"), rows });
  const later = buildOwnerSpendNotices({ now: new Date("2026-12-07T23:00:00Z"), rows });
  assert.equal(first.length, 2);
  assert.equal(first[1].key, later[1].key);
  assert.match(first[1].text, /\$35\.00.*\$5\.00/);
  assert.match(first[1].text, /No work was stopped/);
  for (const [current, previous] of [[9, 0], [10, 9], [19, 10], [0, 0]]) {
    const quiet = rows.map((r, i) => ({ ...r, dollars: String(i ? previous : current) }));
    assert.equal(buildOwnerSpendNotices({ now: new Date("2026-12-07T12:00:00Z"), rows: quiet }).length, 1);
  }
});

test("real store binds owner/window scope and serializes durable claims across observers", async () => {
  const dialect = new PgDialect();
  const queries: { sql: string; params: unknown[] }[] = [];
  const saved = new Map<string, { id: number; outcome: string }>();
  let tail = Promise.resolve();
  const execute = async (query: Parameters<typeof dialect.sqlToQuery>[0]) => {
    const q = dialect.sqlToQuery(query);
    queries.push(q);
    if (q.sql.includes("FROM agent_cost_ledger")) {
      assert.match(q.sql, /WHERE l.tenant_id = \$\d+/);
      assert.ok(q.params.includes(1));
      assert.ok(q.params.includes("2026-12-06T00:00:00.000Z"));
      assert.ok(q.params.includes("2026-12-07T00:00:00.000Z"));
      assert.ok(q.params.includes("2026-12-06T22:10:00.000Z")); // prior-hour crosses midnight
      return { rows: [{ period: "yesterday", adapter: "llm.wallet", model: "m", workflow: "owner-directed", dollars: "40", calls: 1 }] };
    }
    if (q.sql.includes("SELECT id FROM agent_jobs")) {
      const record = saved.get(String(q.params[2]));
      return { rows: record ? [record] : [] };
    }
    if (q.sql.includes("INSERT INTO agent_jobs")) {
      const notice = JSON.parse(String(q.params[2]));
      saved.set(notice.key, { id: saved.size + 1, outcome: notice.outcome });
    }
    if (q.sql.includes("UPDATE agent_jobs")) {
      const record = saved.get(String(q.params[3]));
      if (!record || record.outcome !== "claimed") return { rows: [] };
      record.outcome = JSON.parse(String(q.params[0]));
      return { rows: [{ id: record.id }] };
    }
    return { rows: [] };
  };
  const db = {
    execute,
    async transaction<T>(fn: (tx: { execute: typeof execute }) => Promise<T>) {
      const prior = tail;
      let release!: () => void;
      tail = new Promise<void>(resolve => { release = resolve; });
      await prior;
      try { return await fn({ execute }); } finally { release(); }
    },
  };
  const store = createOwnerSpendNoticeStore(db);
  const now = new Date("2026-12-07T00:10:00Z");
  const snapshot = await store.observe(now);
  const notice = buildOwnerSpendNotices({ now, rows: snapshot })[0];
  assert.match(notice.text, /\$40\.00/);
  assert.equal(queries.some(q => /INSERT|UPDATE|DELETE/.test(q.sql)), false);
  assert.deepEqual(await Promise.all([store.claim(notice), store.claim(notice)]), [true, false]);
  await store.finish(notice.key, "uncertain");
  assert.equal(saved.get(notice.key)?.outcome, "uncertain");
  assert.equal(await createOwnerSpendNoticeStore(db).claim(notice), false); // process restart
  for (const q of queries.filter(q => /FROM agent_jobs|UPDATE agent_jobs/.test(q.sql))) {
    assert.match(q.sql, /tenant_id\s*=\s*\$\d+/);
    assert.ok(q.params.includes(1));
    assert.ok(q.params.includes("owner_spend_notice"));
  }
});

test("successful observers deduplicate daily and growth separately and retain claims on receipt failure", async () => {
  const claims = new Set<string>();
  const sent: string[] = [];
  const deps = {
    permitted: () => true,
    observe: async () => [
      { period: "last-hour" as const, adapter: "llm.wallet", model: "m", workflow: "owner-directed", dollars: "10", calls: 3 },
      { period: "today" as const, adapter: "llm.wallet", model: "m", workflow: "owner-directed", dollars: "55", calls: 20 },
    ],
    claim: async (notice: { key: string }) => {
      if (claims.has(notice.key)) return false;
      claims.add(notice.key);
      return true;
    },
    finish: async () => {},
    send: async (notice: { key: string; text: string }) => {
      sent.push(notice.key);
      if (notice.key.includes("growth")) assert.match(notice.text, /Today UTC recorded total: \$55\.00/);
    },
  };
  const now = new Date("2026-12-07T12:00:00Z");
  await Promise.all([runOwnerSpendNotices(now, deps), runOwnerSpendNotices(now, deps)]);
  assert.equal(sent.length, 2);
  assert.equal(new Set(sent).size, 2);
  const tomorrow = new Date("2026-12-08T12:00:00Z");
  await runOwnerSpendNotices(tomorrow, { ...deps, finish: async () => { throw Error("DB unavailable after send"); } });
  await runOwnerSpendNotices(tomorrow, deps);
  assert.equal(sent.filter(key => key === "owner-spend:daily:2026-12-07").length, 1);
  const before = sent.length;
  await runOwnerSpendNotices(new Date("2026-12-09T12:00:00Z"), {
    ...deps, observe: async () => { throw Error("ledger unavailable"); },
  });
  assert.equal(sent.length, before);
});
