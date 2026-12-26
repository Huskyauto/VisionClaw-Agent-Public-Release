import assert from "node:assert/strict";
import test from "node:test";
import { wrapGpt6LunaClient } from "../../server/lib/gpt-6-luna";

const tools = [{ type: "function", function: { name: "read_file", parameters: { type: "object" } } }];
const reasoning = { type: "reasoning", id: "rs_1", encrypted_content: "x", summary: [] };
const call = (id: string) => ({ type: "function_call", id: "fc_" + id, call_id: id, name: "read_file", arguments: "{}" });

function fake(responses: (body: any) => any) {
  const sent: { responses: any[]; chat: any[] } = { responses: [], chat: [] };
  const client = wrapGpt6LunaClient({
    chat: { completions: { create: async (p: any) => { sent.chat.push(p); return { via: "chat" }; } } },
    responses: { create: async (p: any) => { sent.responses.push(p); return responses(p); } },
  } as any, () => false);
  return { sent, create: (p: any) => client.chat.completions.create({ model: "gpt-6-luna", ...p }) as Promise<any> };
}

test("tool turns keep reasoning, and replay it only for the calls the caller ran", async () => {
  const f = fake(() => ({ status: "completed", output: [reasoning, call("a"), call("b")] }));
  const first = await f.create({ messages: [{ role: "user", content: "go" }], tools, reasoning_effort: "high", max_completion_tokens: 900 });
  assert.equal(first.choices[0].finish_reason, "tool_calls");
  const body = f.sent.responses[0];
  assert.deepEqual([body.reasoning, body.max_output_tokens, body.store, body.tools[0].strict], [{ effort: "high" }, 900, false, false]);
  const message = first.choices[0].message;
  await f.create({ tools, messages: [
    { role: "user", content: "go" },
    { ...message, tool_calls: message.tool_calls.slice(0, 1) },
    { role: "tool", tool_call_id: "a", content: "ok" },
  ] });
  assert.deepEqual(f.sent.responses[1].input.slice(1).map((i: any) => i.type), ["reasoning", "function_call", "function_call_output"]);
});

test("streams arrive in Chat chunk shape", async () => {
  const f = fake(() => (async function* () {
    yield { type: "response.output_item.added", output_index: 1, item: { ...call("s"), arguments: "" } };
    yield { type: "response.function_call_arguments.delta", output_index: 1, delta: "{}" };
    yield { type: "response.completed", response: { status: "completed", output: [], usage: { input_tokens: 3, output_tokens: 2 } } };
  })());
  const chunks: any[] = [];
  for await (const c of await f.create({ messages: [{ role: "user", content: "go" }], tools, stream: true, stream_options: { include_usage: true } })) chunks.push(c);
  assert.equal(chunks[0].choices[0].delta.tool_calls[0].id, "s");
  assert.deepEqual(chunks[1].choices[0].delta.tool_calls[0], { index: 0, function: { arguments: "{}" } });
  assert.equal(chunks[2].choices[0].finish_reason, "tool_calls");
  assert.equal(chunks[3].usage.prompt_tokens, 3);
});

test("no tools, or reasoning none, stay on Chat; a rejected shape falls back without reasoning", async () => {
  const f = fake(() => { throw Object.assign(new Error("bad shape"), { status: 400 }); });
  await f.create({ messages: [] });
  await f.create({ messages: [], tools, reasoning_effort: "none" });
  assert.equal(f.sent.responses.length, 0);
  assert.equal((await f.create({ messages: [], tools, reasoning_effort: "high" })).via, "chat");
  assert.equal(f.sent.chat.at(-1).reasoning_effort, "none");
});

test("a server failure is not silently retried on another interface", async () => {
  const f = fake(() => { throw Object.assign(new Error("down"), { status: 503 }); });
  await assert.rejects(f.create({ messages: [], tools }), /down/);
  assert.equal(f.sent.chat.length, 0);
});
