/**
 * Development-only focused UI follow-up. Canonical owner sign-in stays real.
 * ONLY Playbook APIs are routed to real handlers over an isolated memory repo.
 * No production DB fixture, model request, enable action or Drive upload.
 * Run manually: node --import tsx tests/playbooks/browser-acceptance.ts
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import express from "express";
import type { AddressInfo } from "node:net";
import { chromium } from "playwright";
import { emptyWorkspace, meetingPilot } from "../../shared/playbooks";
import { applyAction, parseAction, view } from "../../server/playbooks/actions";
import { createRunner } from "../../server/playbooks/runner";
import { verifyBundle } from "../../server/playbooks/exports";
import type { ArtifactBytes, Repository } from "../../server/playbooks/store";
import { registerPlaybookRoutes } from "../../server/routes/playbooks";
import { createCsrfMiddleware, generateCsrfToken, getCsrfSessionKey } from "../../server/validation";

async function main() {
  if (process.env.NODE_ENV === "production" || process.env.REPLIT_DEPLOYMENT === "1" ||
      !process.env.REPLIT_DEV_DOMAIN?.endsWith(".replit.dev"))
    throw Error("Requires the development preview; production is forbidden");
  const base = `https://${process.env.REPLIT_DEV_DOMAIN}`;
  let state = emptyWorkspace();
  const artifacts = new Map<string, ArtifactBytes>();
  const repo: Repository = {
    async update(t, fn, bytes) {
      assert.equal(t, 1);
      const copy = structuredClone(state), result = fn(copy);
      if (bytes) artifacts.set(bytes.id, bytes);
      state = copy; return structuredClone(result);
    },
    async artifact(t, book, id) {
      assert.equal(t, 1); const a = artifacts.get(id);
      if (!a || a.bookId !== book) throw Error("Missing fixture artifact"); return a;
    },
  };
  const act = (action: string, data: any = {}, extra: any = {}) =>
    applyAction(1, state, parseAction({ action, data, ...extra }));
  const check = { kind: "contains" as const, value: "synthetic" };
  act("create", { document: { ...meetingPilot.document, title: "OFFLINE browser fixture",
    steps: [{ id: "draft", operation: "draft_text", instruction: "Return a synthetic draft.",
      input: "input", dependsOn: [], output: "text", requiredKeys: [] }], checks: [check] } });
  const bind = () => ({ bookId: state.books[0].id, expectedRevisionId: state.books[0].currentRevisionId, expectedSuiteId: state.books[0].currentSuiteId });
  act("suite", { reviewed: true, suite: { name: "Offline browser fixture", cases:
    meetingPilot.suite.cases.map(c => ({ ...c, checks: [check] })) } }, bind());
  act("enable", { enabled: true }); act("run", { mode: "suite" }, bind());
  await createRunner(repo, async () => ({
    model: "offline-fixture", maximumCents: 0,
    invoke: async (_p, _s, before) => {
      await before(); return { output: "Retained synthetic fixture output.", receipt: {
        route: "offline-fixture", model: "offline-fixture", modelStatus: "reported",
        inputTokens: 1, outputTokens: 1, cashCents: 0, usageStatus: "reported",
      } };
    },
  }))(1);
  assert.equal(state.books[0].runs[0].status, "passed");
  act("enable", { enabled: false });
  const app = express();
  const tenant = (req: express.Request) => req.headers.authorization === "Bearer owner" ? 1 : null;
  app.use(express.json(), createCsrfMiddleware(tenant));
  registerPlaybookRoutes(app, { ADMIN_TENANT_ID: 1, getTenantFromRequest: tenant,
    authMiddleware: (req: express.Request, res: express.Response, next: express.NextFunction) =>
      tenant(req) ? next() : res.sendStatus(401),
    isAdminRequest: req => tenant(req) === 1,
  }, { repo, startWorker: () => undefined });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const fixtureBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/api/auth/login`, { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: process.env.ADMIN_PIN }) });
  const auth = await login.json();
  assert.equal(login.ok, true, "Canonical login must succeed; never bypass it");
  assert.equal(typeof auth.token, "string");
  const browser = await chromium.launch({ executablePath: "/repl/tools/bin/chromium", args: ["--no-sandbox"] });
  try {
    const context = await browser.newContext({ acceptDownloads: true });
    await context.addInitScript(t => localStorage.setItem("vc_token", t), auth.token);
    const page = await context.newPage(), errors: string[] = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/api/admin/playbooks**", async route => {
      const url = new URL(route.request().url());
      assert.ok(url.pathname.startsWith("/api/admin/playbooks"));
      const headers = { ...route.request().headers(), authorization: "Bearer owner",
        "x-csrf-token": generateCsrfToken(getCsrfSessionKey({ headers: { authorization: "Bearer owner" } } as any, 1)) };
      for (const key of ["cookie", "origin", "referer", "host"]) delete (headers as any)[key];
      const response = await route.fetch({ url: fixtureBase + url.pathname, headers });
      await route.fulfill({ response });
    });
    await page.goto(`${base}/admin/playbook-builder`);
    await page.getByLabel("Confirm identity string", { exact: true }).fill(view(state).books[0].currentIdentity!);
    await page.getByRole("button", { name: "Approve exact current tested version & export", exact: true }).click();
    const downloadButton = page.getByRole("button", { name: "Download archive", exact: true });
    await downloadButton.waitFor();
    const downloaded = page.waitForEvent("download");
    await downloadButton.click();
    const path = await (await downloaded).path(); assert.ok(path);
    const manifest = verifyBundle(await readFile(path!));
    assert.equal(manifest.identity, view(state).books[0].currentIdentity);
    assert.equal(state.books[0].exports.length, 1);
    await page.getByRole("button", { name: "Reload saved version · discard local notes", exact: true }).click();
    // Launch approvals use only this isolated synthetic repository. These are
    // UI-boundary checks, NOT hosted platform execution or a real offer approval.
    const launchFields: Record<string, string> = {
      "Offer title": "OFFLINE sample offer",
      "Who is this for?": "Synthetic small team reviewers",
      "Buyer’s problem": "Synthetic notes need clear draft follow-ups.",
      "Concrete outcome": "A synthetic draft to review before any real use.",
      "Exact listing words": "Offline fixture only. Not an actual customer listing.",
      "Prerequisites": "Synthetic inputs and the offline test harness.",
      "Limitations": "No live tools, customer work or hosted model test.",
      "License and support": "Synthetic original test words; no actual sale.",
      "Price · USD": "9.00",
      "Platforms · one per line": "Offline fixture\nSecond fixture",
    };
    for (const [label, value] of Object.entries(launchFields)) await page.getByLabel(label, { exact: true }).fill(value);
    await page.getByRole("button", { name: "Save offer plan", exact: true }).click();
    await page.getByRole("button", { name: "Reload saved version · discard local notes", exact: true }).click();
    await page.getByLabel("Actual environment / model", { exact: true }).fill("Synthetic browser fixture; no hosted model.");
    await page.getByLabel("Evidence notes", { exact: true }).fill("Recorded only to verify the isolated approval UI.");
    await page.getByRole("checkbox", { name: "I personally executed this exact export", exact: false }).check();
    const platformPicker = page.getByLabel("Platform from saved plan", { exact: true });
    await platformPicker.selectOption("Second fixture");
    assert.equal(await page.getByRole("checkbox", { name: "I personally executed this exact export", exact: false }).isChecked(), false);
    assert.equal(await page.getByLabel("Evidence notes", { exact: true }).inputValue(), "");
    assert.equal(await page.getByLabel("Actual environment / model", { exact: true }).inputValue(), "");
    await platformPicker.selectOption("Offline fixture");
    await page.getByLabel("Actual environment / model", { exact: true }).fill("Synthetic browser fixture; first platform only.");
    await page.getByLabel("Evidence notes", { exact: true }).fill("Synthetic first-platform notes, not reusable for another platform.");
    await page.getByRole("checkbox", { name: "I personally executed this exact export", exact: false }).check();
    // Publishing a second private export must not silently rebind A's checked
    // attestation to B, even though the launch version and offer did not change.
    await page.getByRole("button", { name: "Approve exact current tested version & export", exact: true }).click();
    await page.getByRole("button", { name: "Reload saved version · discard local notes", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Record platform note", exact: true }).isDisabled(), true);
    await page.getByRole("button", { name: "Reload saved version · discard local notes", exact: true }).click();
    assert.equal(await page.getByRole("checkbox", { name: "I personally executed this exact export", exact: false }).isChecked(), false);
    assert.equal(await page.getByLabel("Evidence notes", { exact: true }).inputValue(), "");
    await page.getByLabel("Actual environment / model", { exact: true }).fill("Synthetic browser fixture; exact replacement package.");
    await page.getByLabel("Evidence notes", { exact: true }).fill("Fresh synthetic attestation for the replacement export.");
    await page.getByRole("checkbox", { name: "I personally executed this exact export", exact: false }).check();
    await page.getByRole("button", { name: "Record platform note", exact: true }).click();
    await page.getByRole("button", { name: "Reload saved version · discard local notes", exact: true }).click();
    await platformPicker.selectOption("Second fixture");
    await page.getByLabel("Actual environment / model", { exact: true }).fill("Second synthetic fixture environment, not a hosted platform.");
    await page.getByLabel("Evidence notes", { exact: true }).fill("Separate synthetic review of the second named platform.");
    await page.getByRole("checkbox", { name: "I personally executed this exact export", exact: false }).check();
    await page.getByRole("button", { name: "Record platform note", exact: true }).click();
    await page.getByRole("button", { name: "Reload saved version · discard local notes", exact: true }).click();
    for (const label of ["Outcome — what happened?", "Accuracy — what was correct or wrong?",
      "Usability — could the intended buyer use it?", "Rights — what did you check?"]) {
      await page.getByLabel(label, { exact: true }).fill("Synthetic reviewer observation for this offline fixture.");
    }
    await page.getByRole("checkbox", { name: "I personally reviewed", exact: false }).check();
    await page.getByRole("button", { name: "Record quality review", exact: true }).click();
    await page.getByRole("button", { name: "Reload saved version · discard local notes", exact: true }).click();
    await page.getByLabel("Type the exact approval phrase", { exact: true }).pressSequentially("I approve this exact offer and price");
    await page.getByRole("button", { name: "Approve this exact offer", exact: true }).click();
    await page.getByText("Saved status: ready", { exact: true }).waitFor();
    assert.equal(view(state).books[0].launchStatus.ready, true);
    await page.getByRole("button", { name: "Withdraw approval", exact: true }).click();
    await page.getByText("Saved status: ready", { exact: true }).waitFor({ state: "hidden" });
    assert.equal(view(state).books[0].launchStatus.ready, false);
    // Real failed suite -> proposed instruction-only change -> browser approval.
    const offline = (output: string) => createRunner(repo, async () => ({
      model: "offline-fixture", maximumCents: 0, invoke: async (_p, _s, before) => {
        await before(); return { output, receipt: { route: "offline-fixture", model: "offline-fixture",
          modelStatus: "reported", inputTokens: 1, outputTokens: 1, cashCents: 0, usageStatus: "reported" } };
      },
    }));
    act("enable", { enabled: true }); act("run", { mode: "suite" }, bind());
    await offline("Missing expected marker.")(1);
    const failed = state.books[0].runs.at(-1)!; assert.equal(failed.status, "failed");
    act("propose", { runId: failed.id }, bind());
    await offline(JSON.stringify({ instructions: [{ stepId: "draft",
      instruction: "Return a synthetic draft, explicitly preserving uncertainty." }] }))(1);
    const correction = state.books[0].corrections.at(-1)!, priorRevision = state.books[0].currentRevisionId;
    assert.equal(correction.status, "proposed");
    await page.reload();
    const approve = page.getByRole("button", { name: "Approve · queue full-suite retest", exact: true });
    await approve.waitFor();
    const approved = page.waitForResponse(r => new URL(r.url()).pathname === "/api/admin/playbooks/action" && r.request().method() === "POST");
    await approve.click(); assert.equal((await approved).ok(), true);
    assert.notEqual(state.books[0].currentRevisionId, priorRevision);
    assert.equal(state.books[0].corrections.at(-1)!.afterDigest, correction.afterDigest);
    assert.equal(state.books[0].runs.at(-1)!.operation, "suite");
    assert.equal(state.books[0].runs.at(-1)!.status, "queued");
    assert.equal(view(state).books[0].verifiedRunId, null);
    await offline("Retained synthetic full-retest output.")(1);
    assert.equal(state.books[0].runs.at(-1)!.status, "passed");
    assert.equal(state.books[0].runs.at(-1)!.steps.length, 5);
    act("convert", { source: "Synthetic conversion fixture; keep the same bounded draft operation." }, bind());
    await offline(JSON.stringify({ document: { ...state.books[0].revisions.at(-1)!.document,
      title: "Converted offline fixture" }, warnings: ["Owner review required."] }))(1);
    const converted = state.books[0].runs.at(-1)!; assert.equal(converted.status, "passed");
    await page.reload();
    await page.getByRole("button").filter({ hasText: converted.id }).click();
    await page.getByRole("button", { name: "Stage as draft for review", exact: true }).click();
    await page.getByRole("button", { name: "Load into editor", exact: true }).click();
    assert.equal(await page.getByLabel("Playbook title", { exact: true }).inputValue(), "Converted offline fixture");
    const saved = page.waitForResponse(r => new URL(r.url()).pathname === "/api/admin/playbooks/action" && r.request().method() === "POST");
    await page.getByRole("button", { name: "Save revision", exact: true }).click();
    assert.equal((await saved).ok(), true);
    assert.equal(state.books[0].revisions.at(-1)!.document.title, "Converted offline fixture");
    // New in-memory uncertain operation; never dispatched or persisted in the app DB.
    act("enable", { enabled: true }); act("run", { mode: "manual", input: "Synthetic fixture input." }, bind());
    const run = state.books[0].runs.at(-1)!; run.status = "uncertain";
    run.steps = [{ key: "fixture-unknown", caseId: "manual", stepId: "draft", phase: "claimed", startedAt: run.createdAt }];
    act("enable", { enabled: false });
    await page.reload();
    await page.getByRole("button").filter({ hasText: run.id }).click();
    const phrase = page.getByLabel("Exact stopped-operation confirmation", { exact: true });
    await phrase.pressSequentially("I confirmed the provider operation has stopped");
    assert.equal(await phrase.inputValue(), "I confirmed the provider operation has stopped");
    assert.equal(await phrase.evaluate(e => e === window.document.activeElement), true, "Typing must retain focus");
    await page.getByLabel("Evidence note for stopped provider operation", { exact: true }).fill("Offline fixture only; no provider was contacted.");
    await page.getByRole("checkbox", { name: "I personally confirmed through the provider", exact: false }).check();
    const reconciled = page.waitForResponse(r => new URL(r.url()).pathname === "/api/admin/playbooks/action" && r.request().method() === "POST");
    await page.getByRole("button", { name: "Confirm stopped · cancel uncertain run", exact: true }).click();
    assert.equal((await reconciled).ok(), true);
    assert.equal(state.books[0].runs.at(-1)!.status, "cancelled");
    assert.equal(state.enabled, false); assert.deepEqual(errors, []);
    await context.close();
    console.log("PASS: isolated real-handler offer save, export-target drift refusal, platform/quality attestations, exact offer approval/withdrawal, conversion/full retest, ZIP/hash and recovery; no live model or Drive calls.");
  } finally {
    await browser.close();
    try {
      const headers = { authorization: `Bearer ${auth.token}` };
      const csrf = await fetch(`${base}/api/auth/csrf-token`, { headers }).then(r => r.json());
      assert.equal(typeof csrf.csrfToken, "string", "Cleanup must use normal session-bound CSRF");
      const logout = await fetch(`${base}/api/auth/logout`, { method: "POST",
        headers: { ...headers, "x-csrf-token": csrf.csrfToken } });
      assert.equal(logout.ok, true, "Test session revocation must be confirmed, not silently assumed");
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
