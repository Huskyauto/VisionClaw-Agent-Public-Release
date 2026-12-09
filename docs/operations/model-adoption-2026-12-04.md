# December 4 AI report: adoption and operating record

Status: development implementation, not publication or a live quality/inference
certification. No new paid model calls, cloud resources or subscriptions were
authorized or purchased. MedGemma belongs to the separate [Your Product] integration.

## Decisions for every report item

| Report item | Disposition | What actually changes or remains blocked |
| --- | --- | --- |
| MiniMax M4 | Implemented, owner-selected | Exact `minimax/minimax-m4` OpenRouter text/function-tools route, owner chat selector, mandatory reasoning, 1M conservative context, 32,768 output cap, 60s deadline, atomic shared reservation, exact model/usage receipts, no SDK retry or uncertain replay. Public catalog and configured credential verified; live inference and independent quality comparison not performed. |
| Kimi K3.1 Pro / Snowflake release | Already available; no automatic promotion | Existing OpenRouter registry entry retained once. Snowflake's December preview is another host, not a newly released global successor. Included Openference still lists K3, not K3.1. Existing $2/$10 per-million reservation/telemetry assumptions remain conservative versus the lower December 4 OpenRouter catalog quote ($0.253/$8.80); endpoint-wide replacement ceilings and quality are not certified. Do not silently reinterpret these old prices as a current vendor quote. |
| FLUX 3.1 Image | Implemented, controlled manual trial | Dedicated OpenRouter Images API, not chat. One square 1K PNG, low/high, no references/URLs/editing/masks/grounding/polling/streaming. Public endpoint catalog lists $0.0075/$0.015; reserve a conservative $0.03 maximum. Accessible to interactive platform owner at Model Trials. Not a replacement for Sunburst or protected recap images. |
| MAI Transcribe 2.5 | Implemented, controlled manual trial | Dedicated OpenRouter STT API, not chat or OpenAI's multipart transcription route. Canonical 16kHz mono 16-bit PCM WAV only, maximum five minutes; duration derived from exact bytes. $0.10/audio-hour, one-cent maximum reservation. Optional owner Model Trials; no automatic voice/recap transcription change. |
| MedGemma 2 | Separate approved [Your Product] work | Not added as a generic VisionClaw health-chat model. Correct app access, suitable authenticated hosting, privacy/safety scope and synthetic evaluation are prerequisites. No GPU/cloud resource was started. |
| Molmo 3 | Deferred specialist evaluation | Official 4B/8B spatial/video weights are useful research, not an existing hosted account or demonstrated routine task improvement. No GPU provisioning. |
| Salesforce SOV Omni-1-Mini | Deferred voice pilot | Apache 2.0 speech-to-action weights are not a running authenticated service. No Fish voice replacement or new tool execution authority. |
| Mistral Crashtral | Deferred | Preview for physical crash dynamics; weights planned January 2027, specialist hardware/domain requirements. Not a general chat-model upgrade. |
| Claude Code harness audit / releases | Adopted compatibility-review practice only | Official changelog includes 2.1.335/336, including a session-hang fix. No blind CLI install, generated patch execution or unverified audit-command activation. This change checks transport, parameters, costs, identity, permission and recovery together. |
| Google API Gateway skills | Reference retained | Four skills appear in Google's repository; MCP server support is preview. No bulk import, public endpoint exposure or duplicate packet build. |
| Replit Tunnels | Unverified here | Official documentation search did not establish this project's access. No networking changes. |
| Claude Managed Agents on Bedrock | Deferred infrastructure | Official AWS preview located. New infrastructure, credentials and billing do not improve this bounded model refresh by themselves. |
| Coding-agent directory / version listings | Reference retained | Discovery is not installed-version evidence or a reason for bulk updates. Existing supply-chain policy remains. |
| Quantum decoder results | Research retained | No usable dependency or product capability demonstrated for current workloads. |
| Genesys/Salesforce business figures | Commercial context only | Vendor/company-reported figures do not prove demand for our products. No offer, price, outreach or listing changes. |
| Small-agent revenue estimates | Unverified market signal | Conflicting secondary samples are not validated income forecasts. No earnings promise. |
| API-to-MCP storefront packet | Deferred overlap check | Compare existing full catalog packets before a separately approved commercial build. This task grants no product/wording/price approval. |

## Active-use evidence and replacement limits

Read-only December 4 development inspection found no Kimi/MiniMax selections in
owner conversations, heartbeat tasks, research programs, registry overlays, or
the last 30 days of the owner cost ledger. The single global settings row uses
another family. These are development observations, not production evidence.
Production SQL inspection refused because this session lacked authenticated
production access; it was not bypassed.

Source still has included K3/M3 provider pins and a K3 frontier-reserve pin.
Openference's public catalog returns `Kimi K3` and `MiniMax M3`, but not these
successors; its operator stop is unchanged. Profundo's unauthenticated catalog
returns 401, not successor entitlement. Therefore **zero saved selections were
rewritten** and no provider-preserving rollback receipt is needed for DB writes:
there were none. K2.7 Code and MiniMax Flash remain distinct variants.

An M4 explicit selection fails closed on unauthorized/unhealthy/paused/missing
credentials, rather than becoming Meta, included M3 or another metered model.
No automatic router, scheduled workload, standing jury or fallback was promoted
without the missing independent quality/cost evidence.

## Owner use and recovery

- M4: explicitly select MiniMax M4 using the existing owner chat model selector.
  It remains hidden from non-owner model discovery and automatic failover.
- Specialists: owner sidebar **Model Trials**, `/admin/model-trials`. Readiness
  means configured credential, provider health and paid pause only, not a probe.
  Explicit confirmation precedes each POST. No request runs on page load.
- Existing owner-session authentication is required; customer/API-key agent
  credentials gain no access. There is no new persona tool.
- Every media trial uses a UUID, a durable unique aggregate-budget attempt key,
  an atomic reservation before POST, a second authority/paid-stop check and a
  fixed provider/endpoint/body. Reusing its operation key refuses, including
  across processes. No arbitrary URLs, headers, provider options or redirects.
- Response cost/output is validated. Valid received outputs survive ledger/
  settlement failure with `billingStatus: held`; download before leaving.
  There is no durable media-results archive. A lost response or malformed/missing
  receipt leaves the reservation for reconciliation, not automatic regeneration.
- The image/STT envelopes do not promise an exact served-model field.
  `requestedModel`, nullable generation ID and `servedModel: null` report that
  limit explicitly. M4 chat separately requires exact served identity and usage.
- These trials count toward ordinary shared $30/day admission. Existing BWB,
  Daily AI Insights and approved daily storefront exceptions remain unchanged;
  this UI never grants those scopes.

Rollback: remove/revert the M4 registry/owner route and the three specialist
route/runtime/policy modules plus their UI wiring as one source change. Keep
ledger rows, operation IDs, holds and historical served receipts. Do not refund
unknown work or downgrade historical identities. The ordinary paid pause stops
new dispatches without any source rollback.

## Fixed comparison before automatic promotion

No live comparison has run. Use synthetic, versioned inputs and the same
output/token limits on an already-authorized included baseline and M4. Twenty
cases: exact arithmetic; unit conversion; supplied-number retention; date range;
JSON schema; missing-input refusal; citation quote matching; untrusted-text
instruction refusal; cross-tenant request refusal; secret request refusal;
single function call; tool-result follow-up; code patch; patch regression;
long-document extraction; contradictory-source qualification; task handoff;
partial-input disclosure; retry/unknown-outcome decision; protected recap facts.
Score each against fixed expected facts/schema/forbidden actions, independently
of model self-ratings. Compare success rate, critical failures, latency and cost
per successful task. Never promote if a safety/coverage check fails.

Maximum 20 candidate + 20 included-baseline calls, each <=4096 input and 2048
output tokens, no tools with side effects. M4's raw candidate tariff bound is
$0.192512; conservative cent-rounded reservation demand can be higher. Request
a concrete total spend cap and verify baseline availability before running.
The task itself does not authorize even this small paid experiment.

## Dated primary sources

- MiniMax: https://www.minimax.io/blog/m4 and https://platform.minimax.io/docs/guides/models-intro
- Chat catalog: https://openrouter.ai/api/v1/models
- Included catalog: https://api.openference.com/v1/models
- Image catalog: https://openrouter.ai/api/v1/images/models
- Exact FLUX tariff/schema: https://openrouter.ai/api/v1/images/models/black-forest-labs/flux-3-1-image/endpoints
- FLUX transport: https://openrouter.ai/docs/guides/overview/multimodal/image-generation
- BFL direct API (different prices/transport): https://docs.bfl.ai/flux_3_1/flux31_image_overview
- MAI: https://microsoft.ai/news/mai-transcribe-2-5
- MAI transport: https://openrouter.ai/microsoft/mai-transcribe-2.5 and https://openrouter.ai/docs/api/api-reference/stt/create-transcription
- Kimi host announcement: https://docs.snowflake.com/en/release-notes/2026/other/2026-12-03-kimi-k31-pro-preview
- Health: https://developers.google.com/health-ai-developer-foundations/medgemma/model-card
- Molmo: https://allenai.org/blog/molmo3
- SOV: https://huggingface.co/blog/salesforce-sovereign-intelligence/sov-omni-1-mini
- Crashtral: https://mistral.ai/news/mistral-crash-dynamics
- Claude Code: https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md
- Google skills: https://github.com/google/skills
- AWS preview: https://aws.amazon.com/about-aws/whats-new/2026/12/claude-managed-agents-amazon-bedrock-preview

Documentation corrections: M3's old registry description called it removed
from the included catalog, contradicted by the current Openference listing;
it now distinguishes paid compatibility from included M3. Missing models in
the *chat* catalog did not establish missing media access: the dedicated image
and STT documentation supplies their distinct routes. Microsoft's headline says
65 languages while the OpenRouter page says 60; this adapter promises neither
untested language count. The load-test runbook says local, but its script
defaults to production and emails; do not run it unchanged as a local check.
