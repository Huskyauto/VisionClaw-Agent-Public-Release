# Full GLM-5.3 → GLM-5.4

Owner requested replacement, not an extra optional model. Development source
change; publication and production inference are separate evidence.

## Scope and routes

- Exact full `z-ai/glm-5.3` and `openference/glm-5.3` selections normalize to
  their respective GLM-5.4 IDs, including settings saved before this change.
  Bare standard-API and uppercase Openference wire IDs also normalize.
- Existing Openference reasoning defaults/fallback entries and the existing
  authorized Z.ai metered jury recovery seat use GLM-5.4.
- Flash, FlashX, Mammouth Flash and the separate AIHubMix layout-review workflow
  are unchanged. History, stored receipts and existing cost rows are not rewritten.
- No new provider lane, tool, permission, paid default, jury vote or schema.
  Openference's operator stop remains authoritative.
- Registry UI names/limits update through the existing dynamic model catalog.
  Ordinary generic routing retains its prior paid/included policy; the direct
  Z.ai account still requires its existing owner/metered jury pin.

## Compatibility and cost

First-party [model guide](https://docs.z.ai/guides/llm/glm-5.4),
[migration guide](https://docs.z.ai/guides/overview/migrate-to-glm-new) and
[pricing](https://docs.z.ai/guides/overview/pricing), checked December 3, 2026:
1M context, 128K maximum output, enabled thinking, low/high/max effort,
`tool_stream` for streamed tools. Do not disable thinking; legacy effort values
map to supported values. The ordinary default is low effort and 4096 total
output tokens; explicit bounded requests may use more, up to 128000.
Text-only support is retained here; advertised image/video capability does not
authorize unbounded media expansion or change the layout-review export consent.

Standard API rates: $1.40/M uncached input, $0.26/M cached input and $4.40/M
output. Reserve at uncached rates through the existing shared aggregate budget
before direct spending. Unknown/partial outcomes retain their reservation.
Host-proven denial after admission but before physical dispatch releases only
that unused reservation and does not mark the completion as uncertain.
No SDK/parameter retries or automatic paid stream-creation recovery. Direct
requests have a 60-second deadline, cannot override SDK routes/headers/body,
and return only the guarded completion surface, never a raw SDK client.
Missing model/usage receipts refuse success; missing usage warns explicitly and
retains the hold instead of inventing a zero-cost ledger entry.
`ZAI_GLM54_DISABLED=1` stops direct admission and existing-client dispatch.
Existing owner context, provider health and owner metered recovery enable
are rechecked before dispatch. No configuration flag was enabled by this change.

The Coding Plan remains restricted to supported products. Its endpoint/credits
must not be substituted for this funded standard API account.

## Evidence boundaries

Read-only Openference catalog listed `GLM-5.4`; OpenRouter catalog listed
`z-ai/glm-5.4` with the same standard tariff. Listing is not account inference
readiness. Openference is currently operator-disabled and was not enabled to
test generation. A direct synthetic probe is limited to one request <=$0.05
within the ordinary shared budget; its outcome is reported separately.

The one approved development nonstream probe succeeded on December 3:
requesting the old `z-ai/glm-5.3` pin resolved to and returned `glm-5.4`,
with the exact synthetic known answer, 19 input tokens and 45 output tokens
(40 reasoning). Maximum reservation was four cents; this is neither a live
Openference generation test nor production/streaming verification. It was not
repeated after the independently reviewed pre-dispatch/receipt hardening;
offline composition tests verify those changes without additional paid calls.

Focused offline checks cover saved aliases, Flash preservation, provider pins,
tariffs/limits, required parameters, budget-before-dispatch/ledger identity,
denied tenant/budget/cancellation, no uncertain replay and SDK retry refusal.
Whole-app release verification and actual publication remain separate.
