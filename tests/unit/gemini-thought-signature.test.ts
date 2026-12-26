import test from "node:test";
import assert from "node:assert/strict";
import { wrapClientWithParamAdaptation } from "../../server/lib/param-adaptation";

const GOOGLE = "https://generativelanguage.googleapis.com/v1beta/openai/";
const history = () => [
  { role: "user", content: "read it" },
  { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: "{}" } }] },
  { role: "tool", tool_call_id: "c1", content: "ok" },
];

async function dispatched(baseURL: string, model: string, messages = history()) {
  let sent: any;
  const client = wrapClientWithParamAdaptation({
    baseURL,
    chat: { completions: { create: async (p: any) => { sent = p; return {}; } } },
  });
  await client.chat.completions.create({ model, messages });
  return sent.messages[1].tool_calls[0];
}

test("Gemini 3+ replayed tool calls carry a signature, without mutating history", async () => {
  for (const model of ["gemini-4-hydrogen", "gemini-3.1-pro-preview"]) {
    const messages = history();
    const call = await dispatched(GOOGLE, model, messages);
    assert.equal(call.extra_content.google.thought_signature, "skip_thought_signature_validator");
    assert.equal((messages[1] as any).tool_calls[0].extra_content, undefined);
  }
});

test("a real signature is preserved", async () => {
  const messages = history();
  (messages[1] as any).tool_calls[0].extra_content = { google: { thought_signature: "real" } };
  assert.equal((await dispatched(GOOGLE, "gemini-4-hydrogen", messages)).extra_content.google.thought_signature, "real");
});

test("other endpoints and older Gemini receive no extra field", async () => {
  assert.equal((await dispatched("https://api.openai.com/v1", "gpt-6-luna")).extra_content, undefined);
  assert.equal((await dispatched("https://openrouter.ai/api/v1", "google/gemini-4-neon")).extra_content, undefined);
  assert.equal((await dispatched(GOOGLE, "gemini-2.5-flash")).extra_content, undefined);
});
