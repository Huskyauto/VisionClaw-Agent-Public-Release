# Owner-chat recap launch admission (development, unpublished)

## Publication remains on HOLD

This is a source fix for unintended **pre-model shortcut dispatch**, not evidence
of a tenant/authentication exploit. No production chat was submitted to test it.
No recap, paid provider request, configuration relaxation, source/master
overwrite, cancellation, shutdown, ordinary GitHub push or publication is
authorized by this change.

Source review and fresh exact-source release verification are still required
before publication readiness can be reconsidered. Production acceptance remains
separate. This change does not stop an already-running worker or repair Cancel;
it does not establish the preservation or termination of either incident job.

## Why the old shortcut launched

`server/routes.ts` calls the owner-web-chat preflight before model preparation.
`isBwbWeeklyRecapBrief` classified the topic using brand/week/recap keywords.
That same function deliberately protects generic video routes from choosing the
wrong production pipeline; it is not evidence that a user authorized creation.
Using its topic match alone as launch admission started work for an explicitly
maintenance-only message.

The launch helper now requires `hasAffirmativeBwbWeeklyCreationIntent` **and**
the existing topic match, before persona lookup, policy checks, window/fact
extraction, launch claiming or tool dispatch. Admission is deterministic and
local; it cannot purchase a model judgment.

## Command contract (relaxed December 26, owner ruling)

The owner is the only user and his saved prompt was being rejected. The message
must still open with a request to build the weekly recap, for example
`Build this week's Built With Bob weekly recap.` Anything after that is accepted
except an explicit call-off ("don't run it", "cancel this", "discussion only"),
a resume/job-id request, or a follow-up question. Messages that only mention the
recap (maintenance, diagnostics, reports) still fall through to ordinary chat.

A recap handed to Felix by another agent now receives `bwb_weekly_build` when
the delegated instructions open the same way.

Owner authorization, tenant 1, verified Felix identity, tool policy, budget
gates, launch-key reuse and approval-first publishing are unchanged.

## Offline evidence and reproduction

The response retained at `.local/bwb-preserve-production-response.json` contains
the unintended launch acknowledgement, **not** the original prompt. The exact
payload is reconstructed verbatim in the tracked fixture
`tests/fixtures/bwb-preservation-prompt.ts` from the retained submission script's
`inspect` branch. Its embedded shell command is inert test data, never executed.
An offline expression-only comparison verified all 2,089 bytes against that
retained submission (SHA-256:
`93c10f8c75dc4d35d3462144de966e0d8c3a3ca09e32f2a25fc393679ad3e9cf`).

Before the repair, `tests/video/bwb-web-chat-intent-http.test.ts` failed with:

> Read-only request launched work … 1 !== 0

The initial failing HTTP fixture used a synthetic validated owner session, real
`getTenantFromRequest` / `isAdminRequest` / `isPlatformAdmin`, and the actual
message-handler source through admission, attachment/scanner transformation,
message persistence, launch and fixed-name executor. It reproduced the original
“weekly recap build was started through Felix” SSE acknowledgement. The final
`executeTool` boundary was replaced with a counter and synthetic acknowledgement;
the later model continuation, database and external services were isolated.
There was no production login, actual paid dispatch or live chat.
The final regression additionally runs the real `authMiddleware` and tenant
async context, hydrating synthetic owner/customer sessions from an isolated
session-store seam rather than stamping request identities in the HTTP test.

Additional observed failures covered an imperative followed by “Actually,
don't” and an imperative describing a button label; both now fall through.

Run the regressions with no inherited provider or database credentials:

```sh
env -i PATH="$PATH" HOME="$HOME" node --import tsx --test \
  tests/video/bwb-web-chat-intent-http.test.ts
```

The regression covers the exact incident, positive/negative/mixed intent through
the helper and real HTTP source, zero `executeTool` calls for rejected shortcuts,
attachments/direct-execution flags, preserved window/weight/key/context fields,
truthful reused-job acknowledgement, anonymous/customer/API-key denials,
rate/usage denials, tenant/Felix/policy checks and failed durable acknowledgements.
The HTTP authentication seam is synthetic; this is not an end-to-end production
login or provider/billing test.

The test is registered in the fixed BWB verification profile and main suite.
Its helper, fixture, admission code and real ingress/auth/brief sources are
explicitly included in BWB source-bound verification inputs. Passing these
offline checks alone does **not** clear current-source release verification or
production acceptance.
