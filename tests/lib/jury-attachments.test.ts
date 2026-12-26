import test from "node:test";
import assert from "node:assert/strict";
import { buildJuryDocuments, storedBytes, MAX_JURY_DOCUMENT_CHARS } from "../../server/lib/jury-attachments";

const turn = (content: string) => ({ role: "user", content });
const attached = turn(`<!-- attachments:${JSON.stringify([{ url: "/uploads/1-a.md?tid=1&sig=x", name: "brief.md" }])} -->\nreview this`);

test("the whole attached brief reaches the jury, even after a follow-up turn", async () => {
  const brief = "a".repeat(20_000) + "LAST-LINE";
  const reads: unknown[] = [];
  const out = await buildJuryDocuments([attached, turn("jump right in")], 7,
    async (tenantId, filename) => { reads.push([tenantId, filename]); return brief; });
  assert.ok(out.context.includes("LAST-LINE"));
  assert.deepEqual(reads, [[7, "1-a.md"]]);
  assert.equal(out.documents[0].truncated, false);
});

test("oversize and unreadable documents are reported, never silent", async () => {
  const big = await buildJuryDocuments([attached], 1, async () => "a".repeat(MAX_JURY_DOCUMENT_CHARS + 1));
  assert.equal(big.documents[0].truncated, true);
  assert.match(big.context, /TRUNCATED/);
  const missing = await buildJuryDocuments([attached], 1, async () => null);
  assert.equal(missing.documents[0].read, false);
});

test("an old attachment is not dragged into a later unrelated jury", async () => {
  const out = await buildJuryDocuments([attached, turn("1"), turn("2"), turn("3")], 1, async () => "x");
  assert.deepEqual(out.documents, []);
});

test("plain-text and base64 uploads both decode exactly, never to garbage", () => {
  const text = "# Brief \u2014 $298 a month\n".repeat(20);
  const size = Buffer.byteLength(text);
  assert.equal(storedBytes(text, size)?.toString(), text);
  assert.equal(storedBytes(Buffer.from(text).toString("base64"), size)?.toString(), text);
  assert.equal(storedBytes("", size), null);
});
