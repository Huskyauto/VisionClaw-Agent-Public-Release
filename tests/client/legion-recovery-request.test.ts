import test from "node:test";
import assert from "node:assert/strict";
import { setAuthToken } from "../../client/src/lib/queryClient";
import { sendLegionRecoveryRequest } from "../../client/src/lib/legion-recovery-request";

test("a headerless 503 on recovery is never replayed and carries normal auth and CSRF", async () => {
  const original = globalThis.fetch;
  let posts = 0;
  setAuthToken("synthetic-owner-recovery-session");
  globalThis.fetch = async (input, init) => {
    if (String(input) === "/api/auth/csrf-token")
      return new Response(JSON.stringify({ csrfToken: "synthetic-csrf" }), { status: 200 });
    posts++;
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("authorization"), "Bearer synthetic-owner-recovery-session");
    assert.equal(headers.get("x-csrf-token"), "synthetic-csrf");
    assert.equal(init?.credentials, "include");
    return new Response("synthetic upstream timeout", { status: 503 });
  };
  try {
    await assert.rejects(sendLegionRecoveryRequest({ expectedSnapshot: "a".repeat(64),
      confirmedPreviousServerStopped: true, confirmedLenovoStopped: true }), /503/);
    assert.equal(posts, 1);
  } finally { globalThis.fetch = original; setAuthToken(null); }
});

test("a recovery CSRF refusal is shown once rather than automatically refreshing and replaying", async () => {
  const original = globalThis.fetch;
  let posts = 0;
  let csrfReads = 0;
  setAuthToken("synthetic-csrf-owner-session");
  globalThis.fetch = async input => {
    if (String(input) === "/api/auth/csrf-token") {
      csrfReads++;
      return new Response(JSON.stringify({ csrfToken: "synthetic-csrf" }), { status: 200 });
    }
    posts++;
    return new Response(JSON.stringify({ error: "CSRF validation failed" }), { status: 403 });
  };
  try {
    await assert.rejects(sendLegionRecoveryRequest({ expectedSnapshot: "a".repeat(64),
      confirmedPreviousServerStopped: true, confirmedLenovoStopped: true }), /403: CSRF validation failed/);
    assert.equal(posts, 1);
    assert.equal(csrfReads, 1);
  } finally { globalThis.fetch = original; setAuthToken(null); }
});

test("one browser deadline covers stalled CSRF and response bodies without a late physical POST", async () => {
  const original = globalThis.fetch;
  try {
    for (const scenario of ["csrf", "body"]) {
      setAuthToken(`synthetic-owner-${scenario}`);
      let posts = 0;
      let releaseCsrf!: (response: Response) => void;
      let stream!: ReadableStreamDefaultController<Uint8Array>;
      const delayedCsrf = new Promise<Response>(resolve => { releaseCsrf = resolve; });
      globalThis.fetch = async (input, init) => {
        if (String(input) === "/api/auth/csrf-token")
          return scenario === "csrf" ? delayedCsrf :
            new Response(JSON.stringify({ csrfToken: "synthetic-csrf" }), { status: 200 });
        // Native fetch refuses an already aborted request before network dispatch.
        init?.signal?.throwIfAborted();
        posts++;
        return new Response(new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } }));
      };
      const attempt = sendLegionRecoveryRequest({ expectedSnapshot: "a".repeat(64),
        confirmedPreviousServerStopped: true, confirmedLenovoStopped: true }, 15);
      const outcome = await Promise.race([attempt.then(() => "accepted", error => String(error)),
        new Promise<string>(resolve => setTimeout(() => resolve("no deadline"), 90))]);
      try {
        assert.match(outcome, /outcome unconfirmed/i);
      } finally {
        releaseCsrf(new Response(JSON.stringify({ csrfToken: "synthetic-csrf" }), { status: 200 }));
        stream?.close();
        await Promise.allSettled([attempt]);
      }
      await new Promise(resolve => setTimeout(resolve, 0));
      assert.equal(posts, scenario === "csrf" ? 0 : 1);
    }
  } finally { globalThis.fetch = original; setAuthToken(null); }
});

test("delayed timer processing cannot dispatch after the monotonic deadline", async () => {
  const original = globalThis.fetch;
  let resolveCsrf!: (response: Response) => void;
  const csrf = new Promise<Response>(resolve => { resolveCsrf = resolve; });
  let posts = 0;
  setAuthToken("synthetic-owner-monotonic");
  globalThis.fetch = async (input, init) => {
    if (String(input) === "/api/auth/csrf-token") return csrf;
    init?.signal?.throwIfAborted();
    posts++;
    return new Response(JSON.stringify({ auditId: 10, releasedRequestIds: [], supervisorRestart: "requested" }));
  };
  try {
    const attempt = sendLegionRecoveryRequest({ expectedSnapshot: "a".repeat(64),
      confirmedPreviousServerStopped: true, confirmedLenovoStopped: true }, 10);
    const until = performance.now() + 30;
    while (performance.now() < until) { /* prevent the timer callback from running */ }
    resolveCsrf(new Response(JSON.stringify({ csrfToken: "synthetic-csrf" })));
    await assert.rejects(attempt, /outcome unconfirmed/);
    assert.equal(posts, 0);
  } finally { globalThis.fetch = original; setAuthToken(null); }
});
