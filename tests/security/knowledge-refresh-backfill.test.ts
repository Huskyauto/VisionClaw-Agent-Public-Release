import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { transformSync } from "esbuild";

test("catalog backfill selects and counts only active, unexpired knowledge", () => {
  const source = readFileSync("scripts/agent-knowledge-refresh.ts", "utf8");
  const start = source.indexOf("  // Embedding backfill for the sources THIS script manages.");
  const body = source.slice(start, source.indexOf("  const status = await getSyncStatus();", start));
  const queries = [...body.matchAll(/FROM agent_knowledge([\s\S]*?)`/g)];
  assert.equal(queries.length, 2, "check both candidates and remaining backlog");
  for (const [, query] of queries) {
    assert.match(query, /archived_at IS NULL/);
    assert.match(query, /expires_at IS NULL OR expires_at > NOW\(\)/);
  }
});

test("scheduled catalog backfill preserves each row's tenant and content binding", async () => {
  const source = readFileSync("scripts/agent-knowledge-refresh.ts", "utf8");
  const start = source.indexOf("  // Embedding backfill for the sources THIS script manages.");
  const end = source.indexOf("  const status = await getSyncStatus();", start);
  assert.ok(start > 0 && end > start);
  const body = source.slice(start, end).replace(
    /await import\("\.\.\/server\/embeddings"\)/g,
    "embeddingModule",
  );
  const rows = [
    { id: 11, tenant_id: 1, title: "skill:one", content: "first runbook" },
    { id: 22, tenant_id: 7, title: "skill:two", content: "second runbook" },
  ];
  const writes: Array<{ id: number; tenantId: number; expectedKnowledgeContent: string }> = [];
  const errors: string[] = [];
  let initialized = false;
  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join("?"), values }),
    { join: (values: unknown[]) => values },
  );
  const code = transformSync(body, { loader: "ts", format: "esm", target: "es2022" }).code;
  await vm.runInNewContext(`(async () => { ${code} })()`, {
    activeTenantIds: [1, 7],
    sql,
    db: {
      execute: async (query: { text: string }) =>
        query.text.includes("SELECT count(*)")
          ? { rows: [{ n: 0 }] }
          : { rows },
    },
    embeddingModule: {
      initPgVector: async () => { initialized = true; },
      generateEmbedding: async () => [0.1],
      storeEmbeddingVec: async (
        table: string, id: number, _vector: number[],
        options: { tenantId?: number; expectedKnowledgeContent?: string },
      ) => {
        assert.ok(initialized, "the vector writer must be initialized in this process");
        assert.equal(table, "agent_knowledge");
        assert.ok(Number.isSafeInteger(options.tenantId) && Number(options.tenantId) > 0,
          "the real vector writer refuses a missing tenant");
        const row = rows.find(row => row.id === id)!;
        assert.equal(options.tenantId, row.tenant_id);
        assert.equal(options.expectedKnowledgeContent, `${row.title} ${row.content}`);
        writes.push({ id, tenantId: options.tenantId!, expectedKnowledgeContent: options.expectedKnowledgeContent! });
        return true;
      },
    },
    setTimeout: (callback: () => void) => { callback(); return 0; },
    console: { log() {}, error: (...args: unknown[]) => errors.push(args.join(" ")) },
  });
  assert.deepEqual(errors, [], "backfill must not hide tenant-binding failures");
  assert.equal(writes.length, 2);
  assert.deepEqual(writes.map(write => write.tenantId), [1, 7]);
});
