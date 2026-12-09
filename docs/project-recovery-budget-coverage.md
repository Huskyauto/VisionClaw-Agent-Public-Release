# Project completion and shared metered budget — development scope

**Status:** source work in progress. Not published; no claim that every project
will finish automatically or every charge fits under $30. Owner policy is
approximately $30 **per UTC day across all tenants and projects** for the
ordinary aggregate metered-AI ledger, never $30 per project. The owner's
**weekly Built With Bob recap, all daily Storefront Build Insights contributions
and reviews, Daily AI Insights, and authenticated owner-directed work are excluded** from
this shared allowance, not free and not exempt from provider or safety limits.

## Owner-directed work — December 4 policy change

Bob explicitly removed the shared daily cap from work he personally initiates.
The existing authenticated-entry helper binds a private owner request receipt
after owner session, scoped API-key or OIDC authentication. Felix/Spark owner API
work therefore does not require an open browser session. Same-tenant inline
delegation retains the receipt; a tenant switch or fresh cron/background context
clears it. An explicit tenant binding alone cannot mint it. Playbook inline model
adapters preserve existing request authority rather than pretending to start a
new background job. Generic queued/unattended hosts do not inherit this receipt.
For owner-started Playbook Builder runs only, the authenticated action (or safe
explicit resume) stores a seven-day, purpose-separated `SESSION_SECRET` HMAC
bound to the actual book/run/parent, revision/suite source bytes, input, operation
and limits. The worker recomputes that subject and verifies the signature before
route resolution and invocation. A restored worker cannot mint another receipt.
Missing/forged/copied/changed/expired receipts or a rotated/unavailable signing key
grant no exception; ordinary admission still applies. Current operator-capped
mode overrides receipts. Receipts are omitted from workspace views and exports.
This does not exempt every tenant-1 worker or authorize a new run or replay.

Those admitted requests reserve and settle under the `owner-directed` bucket;
their costs can exceed $30/day and remain visible separately. Existing ordinary
holds are not refunded, erased or reclassified. Duplicate attempt identities,
uncertain holds, verified tariffs, model permissions, provider stops, request/
project limits and the owner's global paid pause remain. The Playbook Builder's
$1/165-call parent limit is unchanged. This does not purchase credits, enable
paid providers, or exempt every future unattended job.

`OWNER_DIRECTED_BUDGET_MODE` defaults to exact `separate`. Set `capped` to restore
ordinary admission for new owner requests; any configured value other than exact
`separate` is capped. Existing protected schedules are unaffected. The durable
paid pause remains the immediate all-covered-paid-work stop. No historical cost
rewrite occurs when changing modes. Source verification is not live activation:
publish the reviewed source, then verify a fresh authenticated request.

## Protected owner workflows (source only; not production activation)

Only fixed owner execution hosts assign a private asynchronous workload
scope. The recap orchestrator, standalone weekly builder and dedicated weekly
GitHub/local render executables re-establish it deliberately across processes.
The daily report's validated scheduled/smoke CLI does the same, including its
existing checkpoint/recovery path. Generic video builders do not grant scope.
The recurring scheduler also protects the two already-approved storefront
occurrences. Source-owned owner/record/cron/persona/target/prompt-digest bindings
are checked before claiming; changed bindings refuse execution, without consuming
the occurrence or generation spend. Successful claims run persona expansion in
an explicit owner cron context and the private storefront scope. The existing
hidden conversation is selected for the scheduled persona as well as tenant.
Failures do not send the instruction text as a successful storefront result.
No tool argument, payload opt-in, title, environment value or legacy `costExempt`
flag grants a scheduled-workflow exception. Other owner schedules do not inherit
it. Manually named projects alone are not authority; authenticated owner requests
use the separate policy above. Future daily-work hosts must implement the same owner-approved
policy through reviewed bindings, not self-enroll with a label.

Storefront schedule instructions are updated through the normal owner API and
read back against the source registry. That changes instructions only: the
runtime quota exclusion requires publication. It does not retroactively relabel
earlier work or certify future Drive filings. This coverage concerns work
executed by VisionClaw; other agents' external accounts are not controlled here.

Protected paid requests keep nonzero maximum-cost reservations, idempotent
tenant-bound receipts, actual-cost settlement and uncertain/overrun holds.
Server-owned reservation-key namespaces separate quota sums; receipt aliases
allow adapters to settle by their original key even after scope exit. Reusing
that original attempt in a different quota category is refused. The cost ledger
adds a host-derived operation prefix without changing provider/model, dollars,
tokens, mission or department attribution. Forged reserved prefixes are refused
at admission or neutralized by the ledger writer.

The older autonomous governor excludes these ledger records from ordinary
spend, and does not reserve ordinary coarse run allowance for protected work.
It still checks the explicit paid stop. Actual paid requests still pass their
own bounded aggregate admission, price verification and settlement. No historical
bill, uncertain reservation, claim, checkpoint or daily admission is rewritten.
Existing provider/model access, operation bounds, owner approvals, report
cooldowns and uncertain-outcome quarantine remain; this does not buy capacity
or authorize a new model, retry, scheduled recap or publication.

The owner recovery panel separately reports each workflow's covered held and
settled cents and its recorded cost ledger dollars. These overlapping totals
must **not be added together**. Unavailable optional ledger telemetry is marked
unavailable, not zero. The UTC panel is prospective instrumentation, not a
reconciliation of past vendor bills or proof every vendor records a charge.

## Covered by reserve-before-dispatch

- Ordinary OpenAI-compatible paid Chat/Responses through the shared provider
  wrappers, with verified tariff, bounded explicit input/output, a trusted tenant
  and one concurrent global reservation. SDK retries are disabled. Explicit
  rejections can release unused holds; partial/unknown outcomes retain holds.
- Direct Anthropic message calls from crews, IdeaBrowser, inbox, archive demo
  and repurposing, using the same cap. Owner-only command entrypoints establish
  their own tenant scope; public demo binds to an existing owner-owned order.
  Media is refused except the one bounded Sonnet 4.5 image adapter.
- The direct Google business-report compiler, which has an existing local
  per-report ceiling, now also reserves the shared cap before native dispatch.
  Owner-pinned report compiler authors reserve shared capacity **before** an
  operation claim and keep the original pinned model and paid-package budget.
- Metered-factory embeddings now reserve before API dispatch and settle from
  token usage; the original owner-fallback resolver is no longer used to grant
  new paid requests without matching trusted context. This is not a claim that
  every separate third-party vector API uses the factory.
- Already-dedicated Meta, Mammouth, CheaperInference and Fable 5.2 adapters
  own aggregate reservations. Included/subscription routes are not charged a
  second time. A ledger record or a customer-owned key is not itself evidence
  of inclusion or free use.

## Not covered by this $30 admission contract

- **OpenAI speech and transcription, Fish Audio, ElevenLabs TTS/Scribe,
  generic OpenAI/Gemini/DALL-E image generation, VibeVoice and Perplexity
  research** have no complete proven maximum cash-cost bound or do not pass
  the shared admission point today. Some are post-call cost-ledger only.
  Subscription, prepaid credit or provider free-tier balance is not a zero-dollar
  guarantee. Do not silently label these paths covered, disable their existing
  guards, or replace Fish in the weekly Built With Bob recap.
- Replit-managed inference, fixed subscriptions, platform/billing fees,
  external provider balances, unknown vendor charges and external outreach
  are not reconciled with this ledger. Do not claim this as a hard account bill
  limit, and do not order credits to bypass a block.
- Automatic safe-model recovery applies only to ordinary background text
  completions; it does **not** replace explicit pins, three-author jury
  independence, approval, paid-deliverable quality or BWB voice/clips/facts.
  Unsupported or uncertain operations stay retained/blocked for inspection.

## Operator contract

Advisory owner-spend notices separately summarize the previous UTC day's
`agent_cost_ledger` provider/adapter–model–workload usage and warn once per UTC day
about rapid recorded paid-spend growth. Owner/protected costs remain included in
visibility, not added back to the ordinary allowance. These notices do not change
admission, holds, pauses or access. Recorded usage is not card top-ups or invoices.
See `docs/operations/owner-spend-notices.md` for thresholds, deduplication,
delivery uncertainty and production-only configuration.

The owner-only project recovery panel shows shared reserved and accounted
usage, pause state, retained project waits and the next eligible time. Pause
blocks **new aggregate reservations** but cannot cancel in-flight calls or
unmetered services. An expired report processing window waits for a separate
exact-snapshot, owner-confirmed renewal; renewal extends processing validity
only, not price, model, payment, external delivery or uncertain-spend authority.
The panel lists at most 20 retained owner records, prioritizing attention states;
it is not an inventory of every project engine. Failed enrolled reports remain
visible for reconciliation. It is not a generic retry button.
Optional recent route history reads the owner's existing cost-ledger adapter
records only; it is not independent remote served-model evidence. A failed or
slow history query times out separately so it cannot hide budget controls.
Company report dispatch stops at processing expiry, but receipt checkpoints keep
their tenant/attempt/live-lease authority. Only known preclaim interruptions
resume automatically after renewal; uncertainty and prior claims are not cleared.

No persona tool, allowlist or execution authority was added. The changes are
admission/queue infrastructure and an owner-only panel, not an agent-invoked
permission to switch pinned providers or edit financial controls. Existing
agent safety and approval instructions remain binding.

These are implementation boundaries, not proof of live provider bills or a
published app. Release requires source-bound GitHub checks, BWB gates, focused
report continuation/restart evidence and independent review closure. The
remaining unsupported services need their own verified admission units and
reconciliation before claiming whole-system coverage.
