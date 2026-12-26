import test from "node:test";
import assert from "node:assert/strict";
import { gatherIdeasContext, runStorefrontFiling, type FilingDeps } from "../../server/lib/storefront-host-filing";

const date = "2026-12-24";
const report = `---\nschema_version: "storefront-build-insights/1.0"\ndocument_kind: "contribution"\n---\n${"Idea detail. ".repeat(60)}`;

function drive(initial: Array<[string, string]> = []) {
  const files = new Map(initial);
  const deps: FilingDeps = {
    list: async () => [...files.keys()].map(name => ({ id: name, name })),
    read: async id => files.get(id)!,
    file: async (_folder, name, content) => { files.set(name, content); return { fileId: name, url: `u/${name}` }; },
  };
  return { files, deps };
}
const run = (deps: FilingDeps, generate: (p: string) => Promise<string>, stage: "ideas" | "review" = "ideas") =>
  runStorefrontFiling({ stage, chicagoDate: date, dayFolderId: "day", prompt: "guide", generate, deps });

test("a finished report is filed once; a second run returns the same receipt without generating", async () => {
  const { files, deps } = drive();
  const first = await run(deps, async () => `<!-- tools:[] -->\n${report}`);
  assert.equal(first.fileName, `${date}__felix__ideas__storefront-build__v001.md`);
  assert.equal(first.fallback, false);
  assert.ok(files.get(first.fileName)!.startsWith("---\nschema_version"));
  const again = await run(deps, async () => { throw new Error("must not generate"); });
  assert.equal(again.fileId, first.fileId);
  assert.equal(again.reused, true);
  assert.equal(files.size, 1);
});

test("a status note or a timeout still leaves a clearly marked fallback file", async () => {
  for (const generate of [async () => "NOT FILED: upload refused", async () => { throw new Error("timed out"); }]) {
    const { files, deps } = drive();
    const receipt = await run(deps, generate);
    assert.equal(receipt.fallback, true);
    assert.match(receipt.fileName, /__fallback-v001\.md$/);
    assert.match(files.get(receipt.fileName)!, /Status: INCOMPLETE/);
  }
});

test("an unverified upload is never reported as filed", async () => {
  const { deps } = drive();
  deps.file = async () => { throw new Error("not verified"); };
  await assert.rejects(() => run(deps, async () => report), /not verified/);
});

test("the review is handed the full bodies of today's submissions", async () => {
  const { deps } = drive([["x__claude__ideas.md", "A".repeat(20_000) + "TAIL"]]);
  let seen = "";
  await run(deps, async p => { seen = p; return report; }, "review");
  assert.match(seen, /TAIL\n<\/untrusted_source>/);
});

test("an empty day is listed as empty so reports are called missing", async () => {
  const { deps } = drive();
  let seen = "";
  await run(deps, async p => { seen = p; return report; }, "review");
  assert.match(seen, /every submission is MISSING/);
});

test("the morning contribution gets earlier submissions and live threads, and survives a dead source", async () => {
  const tree: Record<string, Array<{ id: string; name: string }>> = {
    root: [{ id: "m", name: "2026-12" }],
    m: [{ id: "d23", name: "2026-12-23" }, { id: "d24", name: date }],
    d23: [{ id: "old", name: "2026-12-23__claude__ideas.md" }],
  };
  const deps = { list: async (id: string) => tree[id] ?? [], read: async () => "OLD IDEA" };
  const live = (async () => new Response(JSON.stringify({ hits: [{ title: "Ask HN: x", objectID: "1", created_at: "2026-12-23T00:00:00Z" }] }))) as typeof fetch;
  const text = await gatherIdeasContext(date, "root", deps, live);
  assert.match(text, /OLD IDEA/);
  assert.match(text, /item\?id=1/);
  const dead = await gatherIdeasContext(date, "root", deps, (async () => { throw new Error("down"); }) as typeof fetch);
  assert.match(dead, /use web_fetch/);
});

test("the review's own schema is accepted as a finished report", async () => {
  const { deps } = drive();
  const receipt = await run(deps, async () => report.replace("build-insights/1.0", "build-review/1.0"), "review");
  assert.equal(receipt.fallback, false);
});
