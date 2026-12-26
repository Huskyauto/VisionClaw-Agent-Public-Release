// GPT-6 Luna cannot reason and use function tools in Chat Completions, so
// tool-bearing requests go through the Responses API. This translates the
// request and the result (streamed or not) to and from the Chat Completions
// shape, so no tool loop has to change.

// Luna's reasoning items must accompany its own function calls on the next tool
// step. With store:false we hold them here, keyed by call_id. A miss (restart,
// or a call another model made) just replays the bare call.
const MAX_REMEMBERED = 500;
const remembered = new Map<string, any[]>();

function remember(output: any[] | undefined): void {
  for (const item of output ?? []) {
    if (item?.type !== "function_call") continue;
    remembered.set(item.call_id, output!);
    if (remembered.size > MAX_REMEMBERED) remembered.delete(remembered.keys().next().value!);
  }
}

const textOf = (content: any): string =>
  typeof content === "string" ? content
    : Array.isArray(content) ? content.map((p) => p?.text ?? "").join("") : "";

function userContent(content: any): any {
  if (!Array.isArray(content)) return content ?? "";
  return content.map((part) => {
    if (part?.type === "text") return { type: "input_text", text: part.text };
    if (part?.type === "image_url") {
      return { type: "input_image", image_url: part.image_url.url, detail: part.image_url.detail ?? "auto" };
    }
    throw new Error(`Unsupported content part for GPT-6 Luna Responses: ${part?.type}`);
  });
}

export function toResponsesInput(messages: any[]): any[] {
  const input: any[] = [];
  for (const m of messages) {
    if (m.role === "tool") {
      input.push({ type: "function_call_output", call_id: m.tool_call_id, output: textOf(m.content) });
    } else if (m.role === "assistant") {
      const calls: any[] = m.tool_calls ?? [];
      const prior = calls.map((c) => remembered.get(c.id)).find(Boolean);
      const wanted = new Set(calls.map((c) => c.id));
      const replayed = new Set<string>();
      for (const item of prior ?? []) {
        if (item.type === "function_call") {
          if (!wanted.has(item.call_id)) continue; // capped by the caller: no result will follow
          replayed.add(item.call_id);
        }
        input.push(item);
      }
      const text = textOf(m.content);
      if (text && !prior?.some((i) => i.type === "message")) input.push({ role: "assistant", content: text });
      for (const c of calls) {
        if (!replayed.has(c.id)) {
          input.push({ type: "function_call", call_id: c.id, name: c.function.name, arguments: c.function.arguments || "{}" });
        }
      }
    } else {
      input.push({ role: m.role, content: userContent(m.content) });
    }
  }
  return input;
}

/** `params` is the caller's Chat request; `maxOutput` its validated output cap. */
export function toResponsesRequest(params: any, maxOutput: number | undefined): any {
  const choice = params.tool_choice;
  const format = params.response_format;
  return {
    model: params.model,
    input: toResponsesInput(params.messages),
    // Chat functions are non-strict by default; Responses defaults to strict.
    tools: params.tools.map((t: any) => ({
      type: "function", name: t.function.name, description: t.function.description,
      parameters: t.function.parameters ?? { type: "object", properties: {} },
      strict: t.function.strict ?? false,
    })),
    ...(choice ? { tool_choice: typeof choice === "string" ? choice : { type: "function", name: choice.function.name } } : {}),
    ...(params.parallel_tool_calls !== undefined ? { parallel_tool_calls: params.parallel_tool_calls } : {}),
    ...(params.reasoning_effort ? { reasoning: { effort: params.reasoning_effort } } : {}),
    ...(maxOutput !== undefined ? { max_output_tokens: maxOutput } : {}),
    ...(format && format.type !== "text" ? {
      text: { format: format.type === "json_schema" ? { type: "json_schema", ...format.json_schema } : format },
    } : {}),
    ...(params.prompt_cache_key ? { prompt_cache_key: params.prompt_cache_key } : {}),
    service_tier: "default",
    store: false,
    include: ["reasoning.encrypted_content"],
    ...(params.stream ? { stream: true } : {}),
  };
}

function toChatUsage(u: any): any {
  if (!u) return undefined;
  return {
    prompt_tokens: u.input_tokens, completion_tokens: u.output_tokens, total_tokens: u.total_tokens,
    prompt_tokens_details: { cached_tokens: u.input_tokens_details?.cached_tokens ?? 0 },
    completion_tokens_details: { reasoning_tokens: u.output_tokens_details?.reasoning_tokens ?? 0 },
  };
}

function finishReason(response: any, hasCalls: boolean): string {
  if (response.status === "incomplete") {
    return response.incomplete_details?.reason === "content_filter" ? "content_filter" : "length";
  }
  return hasCalls ? "tool_calls" : "stop";
}

function failure(event: any): Error {
  const detail = event?.response?.error ?? event?.error ?? event;
  return Object.assign(new Error(`GPT-6 Luna response failed: ${detail?.message ?? detail?.code ?? "unknown error"}`),
    { code: detail?.code });
}

export function toChatCompletion(response: any): any {
  if (response.status === "failed") throw failure({ response });
  remember(response.output);
  let content = "";
  let refusal = "";
  const toolCalls: any[] = [];
  for (const item of response.output ?? []) {
    if (item.type === "function_call") {
      toolCalls.push({ id: item.call_id, type: "function", function: { name: item.name, arguments: item.arguments } });
    } else if (item.type === "message") {
      for (const part of item.content ?? []) {
        if (part.type === "output_text") content += part.text;
        if (part.type === "refusal") refusal += part.refusal;
      }
    }
  }
  return {
    id: response.id, object: "chat.completion", created: response.created_at, model: response.model,
    choices: [{
      index: 0,
      message: {
        role: "assistant", content: content || null, refusal: refusal || null,
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      },
      finish_reason: finishReason(response, toolCalls.length > 0),
    }],
    usage: toChatUsage(response.usage),
  };
}

export function toChatStream(stream: any, includeUsage: boolean): any {
  async function* chunks() {
    const slots = new Map<number, number>(); // output_index -> tool call index
    let meta: any = {};
    const chunk = (delta: any, finish: string | null = null) => ({
      ...meta, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: finish }],
    });
    for await (const event of stream) {
      const type = event.type;
      if (type === "response.created") {
        meta = { id: event.response.id, created: event.response.created_at, model: event.response.model };
      } else if (type === "response.output_text.delta") {
        yield chunk({ content: event.delta });
      } else if (type === "response.refusal.delta") {
        yield chunk({ refusal: event.delta });
      } else if (type === "response.output_item.added" && event.item?.type === "function_call") {
        const index = slots.size;
        slots.set(event.output_index, index);
        yield chunk({ tool_calls: [{ index, id: event.item.call_id, type: "function",
          function: { name: event.item.name, arguments: event.item.arguments || "" } }] });
      } else if (type === "response.function_call_arguments.delta") {
        yield chunk({ tool_calls: [{ index: slots.get(event.output_index), function: { arguments: event.delta } }] });
      } else if (type === "response.completed" || type === "response.incomplete") {
        remember(event.response.output);
        yield chunk({}, finishReason(event.response, slots.size > 0));
        if (includeUsage) yield { ...meta, object: "chat.completion.chunk", choices: [], usage: toChatUsage(event.response.usage) };
        // Keep draining: the cost and budget wrappers settle when the stream ends.
      } else if (type === "response.failed" || type === "error") {
        throw failure(event);
      }
    }
  }
  return { controller: stream.controller, [Symbol.asyncIterator]: chunks };
}
