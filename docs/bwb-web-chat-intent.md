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

## Bounded command contract

The shortcut accepts direct requests such as:

- `Build this week’s Built With Bob weekly recap.`
- `Please make the BWB weekly recap.`
- `Can you create this week's Built With Bob recap?`
- `Produce the weekly recap for Built With Bob.`

It allows bounded ISO date windows, labeled current/lost/start weight facts
(including decimals), the canonical weekly builder/GitHub farm, and the owner's
Drive daily clips. The existing supplied window and weight extraction and
semantic launch key are unchanged.

Quoted examples, code, diagnostics, maintenance, preservation, cancellation,
negation, conditional/delayed requests and discussion-only/mixed prose cannot
authorize the shortcut. An imperative prefix is insufficient: remaining text
must consist only of recognized source/date/fact fields. The historical
`don't hand-write it` source constraint is supported, not treated as permission
to ignore other negations.

Unrecognized or elaborate requests fall through to ordinary chat, **not** to a
different automatic paid route and not to a silent creation fallback. This is
intentionally conservative; it is not a general natural-language intent model.
The later model/tool path is outside this shortcut's guarantee.

Owner authorization, tenant 1, verified Felix identity, tool policy, ordinary
executor/budget gates, launch-key reuse and durable job acknowledgement remain
in place. Topic-only pipeline guards remain broad rather than being weakened
to accept only imperative phrasing. No tool schema, persona tool access, model
provider, paid cap or recap artifact/checkpoint contract changed.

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
