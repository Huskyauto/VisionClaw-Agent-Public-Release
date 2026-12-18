# GPT-6.3 Astra owner model choice

GPT-6.3 Astra (`gpt-6.3-astra`) is an explicit model-picker option for the
platform owner, intended for difficult reasoning and final review. Manual
selection does not change standard chat defaults, Profundo, automatic
routing/failover, existing GPT-6.2 models, the old Astra finisher
(`gpt-6-astra`), or Replit Agent's own model.

## Manual-only boundary (never a jury seat)

`gpt-6.3-astra` is strictly manual-only for the authenticated platform owner.
It is never included in automatic model tiers (`data/model-tiers.json`), never
assigned a jury seat, and never exposed to non-owner tenants or unverified
callers.

## Rates assumption

Published OpenAI Standard rates for `gpt-6.3-astra` are not stored in this
repository. Until official rates are verified, VisionClaw assumes GPT-6.2
Astra's Standard rates (**$8/M input, $40/M output**) for pre-dispatch
reservation math, cost-ledger estimation, and the model-registry description.
All numeric GPT-6.3 rate values live in a single table
(`GPT_63_STANDARD_RATES` in `server/lib/gpt-6-3.ts`) and are spread into the
cost ledger so any future rate correction is a one-line change.

## Design boundaries

1. Assumed Standard OpenAI rates per million tokens are $8 input / $40 output
   for `gpt-6.3-astra`. Above 272K input tokens the whole request costs 2×
   input and 1.5× output. Reserve worst-case tokens and cache writes (1.25×)
   per call against the existing $30 UTC-day aggregate paid-AI cap; no retries
   after failure.
2. No new durable storage: use the existing spend reservations and usage ledger.
3. Missing credentials, usage, or ledger persistence fail closed. An uncertain
   dispatch retains its hold and cannot be repeated on its client. An observed
   overrun retains a larger hold.
4. One server-owned reservation UUID (`gpt63:<uuid>`) per dispatch, with a 180s
   timeout (185s non-recoverable stream-creation policy) and `maxRetries: 0`.
   Subsequent successful tool rounds are separately reserved and charged.
5. Only authenticated, explicit owner selection with paid access can resolve a
   client; the active owner tenant is required again at dispatch. Existing tool
   gates and tenant isolation rules remain intact.
6. `OPENAI_GPT_63_DISABLED=1` or removing `OPENAI_API_KEY` hides the model from
   the owner picker and blocks new dispatches.
7. The owner chooses the model. Existing policy and tools retain authority; the
   model cannot authorize its own budget or disable protections.
8. Verify exact identity, cost, pre-dispatch gating, audited stream release,
   and exclusion from automatic defaults. A catalog hit is not generation
   evidence.
