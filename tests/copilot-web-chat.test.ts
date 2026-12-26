import { test } from "node:test";
import assert from "node:assert/strict";
import { answerCopilotFromOwnerWebChat } from "../server/lib/copilot-web-chat";

const owner = {
  ownerAuthorized: true, tenantId: 1, conversationTenantId: 1, ownerTenantId: 1,
  conversationId: 7, persona: { id: 2, name: "Felix" },
};

test("an explicit owner Copilot message goes to copilot_chat with no model arguments", async () => {
  const calls: any[] = [];
  const reply = await answerCopilotFromOwnerWebChat("Copilot: review this", owner, async (name, args, ctx) => {
    calls.push([name, args, ctx.conversationId]);
    return { success: true, text: "Looks fine.", model: "gpt-5.4-mini", truncated: false };
  });
  assert.deepEqual(calls, [["copilot_chat", {}, 7]]);
  assert.equal(reply, "**Copilot (gpt-5.4-mini):**\n\nLooks fine.");
});

test("a failure is reported as a failure, never answered by another model", async () => {
  const reply = await answerCopilotFromOwnerWebChat("Copilot: hi", owner, async () => ({ error: "Copilot daily limit reached" }));
  assert.match(reply!, /^Copilot did not answer: Copilot daily limit reached/);
});

test("mentions, other personas, other tenants and non-owners fall through without a call", async () => {
  const never = async () => { throw new Error("must not run"); };
  for (const [content, ctx] of [
    ["What did Copilot say?", owner],
    ["Don't use Copilot for this", owner],
    ["Copilot: hi", { ...owner, persona: { id: 5 } }],
    ["Copilot: hi", { ...owner, ownerAuthorized: false }],
    ["Copilot: hi", { ...owner, tenantId: 2, conversationTenantId: 2 }],
    ["Copilot: hi", { ...owner, conversationTenantId: 2 }],
  ] as const) {
    assert.equal(await answerCopilotFromOwnerWebChat(content, ctx, never), null, content);
  }
});
