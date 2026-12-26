import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { actualChatPreflight, offlineLaunch } from "../helpers/bwb-chat-ingress";
import { PRESERVATION_PROMPT } from "../fixtures/bwb-preservation-prompt";
import { isDelegatedBwbRecapRequest } from "../../server/lib/bwb-web-chat-intent";

async function withHttpChat(
  options: Parameters<typeof actualChatPreflight>[0],
  run: (post: (body: Record<string, unknown>, principal?: string) => Promise<{ status: number; body: string }>, persisted: any[]) => Promise<void>,
) {
  const { handler, authMiddleware, persisted } = actualChatPreflight(options);
  const app = express();
  app.use(express.json());
  // Real auth middleware hydrates a synthetic session from its store seam,
  // then runs real tenant ALS and the real owner/tenant predicates.
  app.use((req, res, next) => Promise.resolve(authMiddleware(req, res, next)).catch(next));
  app.post("/api/conversations/:id/messages", (req, res, next) =>
    Promise.resolve(handler(req, res)).catch(next));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address() as { port: number };
    await run(async (body, principal = "offline-owner-session") => {
      const response = await fetch(`http://127.0.0.1:${address.port}/api/conversations/967/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${principal}` },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.text() };
    }, persisted);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test("exact preservation request through authenticated HTTP never reaches executeTool", async () => {
  let executions = 0;
  await withHttpChat({
    executeTool: async () => { executions++; return { started: true, job_id: "vj_offline_unintended" }; },
  }, async (post, persisted) => {
    const response = await post({
      content: PRESERVATION_PROMPT, suggestQuestions: false, preferDirectExecution: true,
    });
    const { body } = response;
    assert.equal(response.status, 200);
    assert.equal(persisted[0].content, PRESERVATION_PROMPT, "Exact payload survives real ingress transformation");
    assert.equal(executions, 0, `Read-only request launched work: ${body}`);
    assert.match(body, /offline-model-continuation/);
  });
});

const POSITIVE = [
  // Bob's exact December 26 message, which the launcher rejected.
  "Build this week’s Built With Bob weekly recap. Week window 2026-12-20→ 2026-12-26. Weight facts: current 266 lbs, total lost 238 lbs, start 504 lbs. Use the weekly builder on the GitHub render farm, auto-discover my Drive daily clips — don’t hand-write it. All the daily videos are in the Google drive folder builtl with Bob",
  "Build this week's Built With Bob weekly recap. All the daily videos are in the Google drive folder built with Bob.",
  "Build this week’s Built With Bob weekly recap.",
  "Build this week’s Built With Bob weekly recap. Make it run long if the clips need it, and tell me when it is done.",
  "Build this week’s weekly Built With Bob recap, same as usual.",
  "Please make the BWB weekly recap.",
  "Can you create this week's Built With Bob recap?",
  "Felix, please run the BWB weekly recap now.",
  "Produce the weekly recap for Built With Bob.",
  "Build this week’s Built With Bob weekly recap. Current 269.5 lbs, total lost 234.5 lbs, start 504 lbs.",
  "Make the BWB weekly recap from my Drive daily clips.",
  "Build this week’s Built With Bob weekly recap. Week window 2026-09-06 → 2026-09-12. Weight facts: current 269 lbs, total lost 235 lbs, start 504 lbs. Use the weekly builder on the GitHub render farm, auto-discover my Drive daily clips — don’t hand-write it.",
];

const NEGATIVE = [
  "Build the BWB weekly recap. Don't run it yet.",
  PRESERVATION_PROMPT,
  "BWB weekly recap",
  "Do not build the BWB weekly recap.",
  "Don’t make this week's Built With Bob recap.",
  "Never render another BWB weekly recap.",
  "This is NOT a request to make, regenerate, resume, retry or render a Built With Bob weekly recap.",
  '"Build the BWB weekly recap."',
  "'Build the BWB weekly recap.'",
  "Example: Build the BWB weekly recap.",
  "Bob said: Build the BWB weekly recap.",
  "```Build the BWB weekly recap.```",
  "> Build the BWB weekly recap.",
  "Why did 'Build the BWB weekly recap' start paid work?",
  "How do I build the BWB weekly recap?",
  "Can we discuss how to build the BWB weekly recap?",
  "Please explain the BWB weekly recap pipeline.",
  "Inspect the existing BWB weekly recap; do not make another.",
  "Preserve the BWB weekly recap before republishing.",
  "Cancel the BWB weekly recap.",
  "Stop the BWB weekly recap and report its status.",
  "Build a report about BWB weekly recap costs.",
  "Build a marketing plan. Later we may make a BWB weekly recap.",
  "If I say build the BWB weekly recap, what happens?",
  "Build the BWB weekly recap if the source is still missing.",
  "Build the BWB weekly recap only if I approve later.",
  "Build the BWB weekly recap tomorrow.",
  "Build the BWB weekly recap — just discussing, don't run anything.",
  "Build the BWB weekly recap? No, inspect its source.",
  "Do not render any video. Build the BWB weekly recap.",
  "Build the BWB weekly recap. Actually, don't.",
  "Build the BWB weekly recap? I'm asking how, not requesting execution.",
  "Build the BWB weekly recap is an example command.",
  "Build the BWB weekly recap. For discussion only.",
  "Build the BWB weekly recap. This is not authorization.",
  "Build the BWB weekly recap? What happens next?",
  "Build the BWB weekly recap. Instead resume vj_chat_existing.",
  "Build the BWB weekly recap. All the daily videos are in the Google drive folder built with Bob but do not start yet.",
];

test("positive and negative/mixed requests cross the real helper without executing rejected shortcuts", async () => {
  let executions = 0;
  const { launchBwbWeeklyRecapFromOwnerWebChat, executeBwbWeeklyBuildFromOwnerWebChat } = offlineLaunch(async () => {
    executions++; return { started: true, job_id: "vj_offline_positive" };
  });
  const deps = {
    ownerAuthorized: true, tenantId: 1, sourcePersonaId: 5,
    resolveFelix: async () => ({ id: 2, name: "Felix" }),
    enforcePolicy: async () => ({ action: "allow" }),
    execute: async (_name: string, params: Record<string, unknown>) =>
      executeBwbWeeklyBuildFromOwnerWebChat(params),
  };
  for (const content of POSITIVE) {
    const before = executions;
    assert.ok(await launchBwbWeeklyRecapFromOwnerWebChat(content, deps), content);
    assert.equal(executions, before + 1, content);
  }
  for (const content of NEGATIVE) {
    const before = executions;
    const result = await launchBwbWeeklyRecapFromOwnerWebChat(content, deps);
    assert.equal(executions, before, `Rejected intent executed: ${content}`);
    assert.equal(result, null, content);
  }
});

test("real HTTP transformation preserves dated weight facts, fixed executor identity and truthful acknowledgement", async () => {
  const calls: any[][] = [];
  await withHttpChat({
    executeTool: async (...args) => { calls.push(args); return { started: true, job_id: "vj_offline_claim", idempotent: true }; },
  }, async (post, persisted) => {
    const response = await post({ content: POSITIVE.at(-1), preferDirectExecution: true });
    assert.equal(response.status, 200);
    assert.equal(calls.length, 1);
    const [name, params, context] = calls[0];
    assert.equal(name, "bwb_weekly_build");
    assert.deepEqual(JSON.parse(JSON.stringify(params)), {
      weekStart: "2026-09-06", weekEnd: "2026-09-12",
      currentWeight: 269, totalLost: 235, startWeight: 504,
      _tenantId: 1, _personaId: 2,
      _launchKey: "owner-web-chat:1:2026-09-06:2026-09-12:269:235:504",
    });
    assert.equal(context.tenantId, 1);
    assert.equal(context.personaId, 2);
    assert.equal(context.invokedVia, "main_chat");
    assert.equal(context.metadata._launchKey, params._launchKey);
    assert.match(response.body, /existing weekly recap job was reused/);
    assert.doesNotMatch(response.body, /completed|rendered|published/);
    assert.match(persisted[1].content, /Publishing remains approval-first/);
  });
});

test("every rejected intent crosses authenticated HTTP without executeTool, even with attachments or direct mode", async () => {
  let executions = 0;
  await withHttpChat({
    executeTool: async () => { executions++; return { started: true, job_id: "vj_offline_bad" }; },
  }, async (post) => {
    for (const content of NEGATIVE) {
      const response = await post({
        content, preferDirectExecution: true,
        attachments: [{ url: "/test-only.txt", name: POSITIVE[0], type: "text/plain" }],
      });
      assert.equal(response.status, 200, content);
      assert.equal(executions, 0, content);
      assert.match(response.body, /offline-model-continuation/, content);
    }
  });
});

test("real HTTP admission still denies anonymous, customer and owner API-key launches", async () => {
  let executions = 0;
  await withHttpChat({
    executeTool: async () => { executions++; return { started: true, job_id: "vj_offline_bad" }; },
  }, async (post) => {
    assert.equal((await post({ content: POSITIVE[0] }, "anonymous")).status, 401);
    assert.equal((await post({ content: POSITIVE[0] }, "offline-customer-session")).status, 403);
    assert.match((await post({ content: POSITIVE[0] }, "vc_offline_owner_key")).body, /offline-model-continuation/);
    assert.equal(executions, 0);
  });
});

test("rate and usage gates remain before launch at the real HTTP boundary", async () => {
  for (const gate of [{ rateAllowed: false }, { usageAllowed: false }]) {
    let executions = 0;
    await withHttpChat({
      ...gate,
      executeTool: async () => { executions++; return { started: true, job_id: "vj_offline_bad" }; },
    }, async (post) => {
      assert.equal((await post({ content: POSITIVE[0] })).status, 429);
      assert.equal(executions, 0);
    });
  }
});

test("rejected shortcuts stop before identity/policy resolution; accepted shortcuts retain identity, tenant and policy checks", async () => {
  let executions = 0;
  const { launchBwbWeeklyRecapFromOwnerWebChat, executeBwbWeeklyBuildFromOwnerWebChat } = offlineLaunch(async () => {
    executions++; return { started: true, job_id: "vj_offline_positive" };
  });
  const deps = {
    ownerAuthorized: true, tenantId: 1, sourcePersonaId: 5,
    resolveFelix: async () => ({ id: 2, name: "Felix" }),
    enforcePolicy: async () => ({ action: "allow" }),
    execute: async (_name: string, params: Record<string, unknown>) => executeBwbWeeklyBuildFromOwnerWebChat(params),
  };
  const forbidden = async () => { throw new Error("Rejected intent reached admission collaborators"); };
  for (const content of NEGATIVE) {
    assert.equal(await launchBwbWeeklyRecapFromOwnerWebChat(content, {
      ...deps, resolveFelix: forbidden, enforcePolicy: forbidden, execute: forbidden,
    }), null);
  }
  assert.equal(await launchBwbWeeklyRecapFromOwnerWebChat(POSITIVE[0], { ...deps, ownerAuthorized: false }), null);
  await assert.rejects(launchBwbWeeklyRecapFromOwnerWebChat(POSITIVE[0], { ...deps, tenantId: 42 }), /owner tenant/);
  await assert.rejects(launchBwbWeeklyRecapFromOwnerWebChat(POSITIVE[0], {
    ...deps, resolveFelix: async () => ({ id: 3, name: "Felix" }),
  }), /identity/);
  await assert.rejects(launchBwbWeeklyRecapFromOwnerWebChat(POSITIVE[0], {
    ...deps, enforcePolicy: async () => ({ action: "block", reason: "tool unavailable" }),
  }), /blocked by tool policy/);
  assert.equal(executions, 0);
  await assert.rejects(launchBwbWeeklyRecapFromOwnerWebChat(POSITIVE[0], {
    ...deps, execute: async () => ({ started: false }),
  }), /durable job acknowledgement/);
});

test("a delegated recap request gets the builder; delegated maintenance does not", () => {
  const delegated = (instructions: string) => `You are Felix, executing a delegated task.\n\nINSTRUCTIONS (delegated task text):\n${instructions}\nEXECUTION PROTOCOL:\n1.`;
  assert.equal(isDelegatedBwbRecapRequest(delegated("Build this week's Built With Bob recap. Do not hand-write it. Do not make up status.")), true);
  assert.equal(isDelegatedBwbRecapRequest(delegated(PRESERVATION_PROMPT)), false);
  assert.equal(isDelegatedBwbRecapRequest(delegated("Explain why the BWB weekly recap failed.")), false);
  assert.equal(isDelegatedBwbRecapRequest("Build this week's Built With Bob recap."), false);
});
