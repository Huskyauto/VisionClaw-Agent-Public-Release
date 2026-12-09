# Advisory owner spend notices (development source, unpublished)

The existing health-monitor tick starts a detached observer in production only.
It scans the owner's `agent_cost_ledger` at most once per five minutes per
process, with a five-second database statement deadline. It does not invoke an
LLM, buy credits, enable a provider or change admission. Other tenants' ledger
rows are excluded.

## What the owner receives

- One concise summary for the **previous complete UTC day**, on the first
  eligible health tick after midnight. Totals include all recorded owner costs,
  including owner-directed and protected scheduled work. Largest 12
  provider/adapter–model–workload groups are shown, plus an omitted-group subtotal.
- At most one rapid-growth warning per current UTC day: trailing 60-minute
  recorded cost is at least **$10**, at least **twice** the preceding 60-minute
  cost, and at least **$5 higher**. Windows cross UTC midnight normally.
  It includes the current partial-day total and the largest recent groups.
- These thresholds control notifications only, **not spending permission**.

Provider/adapter means the ledger's existing `tool_name` (for example,
`llm.cheaperinference`), not independently verified remote routing. Missing model
identity is explicitly unattributed. Workload labels use the existing canonical
host-derived protected operation prefix; no caller flags grant exceptions.
Costs are recorded usage estimates, **not card top-ups, invoices, wallet balances,
subscription reconciliation or proof of complete vendor billing**. Ledger-only
media costs can be included; missing records cannot. A healthy empty query means
no recorded usage; malformed/unavailable telemetry suppresses the notice instead
of inventing a zero-dollar report.

## Delivery and deduplication

Uses the existing owner Gmail `sendOwnerEmailVerified` transport, configured
owner address, shared outbound preflight and INBOX verification. No new
subscription or notification provider. No development email or paid inference
is used by offline tests.

An owner-scoped advisory transaction lock atomically claims each daily or growth
key **before** sending. Claims and the exact notice snapshot live in existing
`agent_jobs` rows of kind `owner_spend_notice`, inert status `relay_worker`.
They are not runnable jobs, reservations or quota holds. Outcome is `claimed`,
`verified` or `uncertain`; it does not claim inbox delivery merely on acceptance.
These keys survive restarts and overlapping processes.

There is intentionally no automatic resend, claim expiry or reset. A crash after
claiming, ambiguous acceptance, failed verification or post-send database failure
can leave an uncertain/claimed notice. Inspect that exact key using existing
owner mailbox reconciliation before considering manual action; do not delete
the claim to retry blindly. A later day's summary is independent. Downtime does
not backfill every missed day, and late-arriving ledger rows do not resend a
previously claimed summary. This is advisory monitoring, not a billing audit.

`OWNER_SPEND_NOTICES_ENABLED` defaults to `"1"` only when `NODE_ENV=production`;
an explicit value must be exactly `"1"` to enable. Set `"0"` to stop new checks,
then restart. This does not cancel an already accepted email. No environment
values were changed as part of implementation. Missing owner mailbox logs a setup
failure without consuming a notice key. Other failures log a closed diagnostic
without provider bodies; they never stall health checks or owner work.

## Design boundaries

1. **Cost:** zero model calls. At most 288 ledger scans/process/day, two
   notification attempts/day across processes, bounded statement execution.
2. **State:** existing Postgres inert jobs, never local files.
3. **Failure:** observation fails open for owner work; delivery claims fail closed
   against duplicate mail. Uncertain sends are retained, not silently retried.
4. **Identity:** owner tenant + fixed kind + `owner-spend:daily:<reported-day>` or
   `owner-spend:growth:<current-day>`, serialized before the external send.
5. **Scope:** owner-only ledger query and state writes, explicit tenant predicates;
   no HTTP route, persona tool, new execution authority or tenant migration.
6. **Stop/observe:** production-only exact-value switch; persisted outcome and
   bounded warning logs. Normal owner email preflight remains.
7. **Authority:** deterministic reporting only. Owner controls the switch and all
   financial policy; observer cannot approve spend or change its thresholds.
8. **Capability delta:** no model/tool/concurrency permissions expanded. Offline
   fixtures prove reporting/deduplication; existing admission fixtures prove owner
   exceptions, ordinary caps, paid pause and uncertain holds remain unchanged.

Offline verification:

```sh
node --import tsx --test tests/cost/owner-spend-notices.test.ts \
  tests/cost/aggregate-ai-spend-budget.test.ts \
  tests/cost/protected-workflow-accounting.test.ts \
  tests/cost/protected-workflow-quota.test.ts
```

No live Gmail send, provider billing reconciliation or publication is established
by these fixtures. This contract supplements, not replaces,
`docs/project-recovery-budget-coverage.md` and
`docs/operations/affordable-owner-recovery.md`.
