# Owner recovery of an abandoned Lenovo connection

Development implementation, December 6, 2026. Not evidence of production
recovery, working inference, or completed laptop task.

## Why this exists

The production identity was held with a November 28 timestamp and direct
reservation 5438 remained uncertain. December 6 production logs showed the
current supervisor exhausting its three retries. Spark reported idle Lenovo
inference with no relay checkpoint/result. Neither the old timestamp nor the
current supervisor's failure proves the previous server daemon stopped.

The owner-only Operator page's local maintenance panel now has **Recover a
blocked Lenovo connection**. It is not an agent/MCP/API-key operation. The
existing owner-session and CSRF controls protect its GET/POST endpoint:
`/api/admin/local-maintenance/recovery`. No credential values are displayed.

## Required independent evidence

Before confirming recovery, the owner/operator must establish:

1. Every earlier server instance capable of owning this production connection
   has actually stopped, using a shutdown record or host/process inspection.
   An absent log, failed supervisor, successful publish, stale timestamp or
   unchecked assumption is not enough. If multiple VMs might still run, stop
   here until their state is known. This is an **operator attestation**; the
   application cannot independently inspect another VM.
2. The old Lenovo inference has stopped. Inspect saved results and checkpoints
   before releasing the reservation. Preserve any found result for reconciliation
   rather than generating it again. Idle-model/worker observations must be
   correlated with the relevant request and repeated if no longer current.

The application also stops its current supervisor. It refuses if that stop or
its final checkpoint was unconfirmed, if physical inference admission is busy,
if a request is running/claimed or belongs to another environment, or if the
inspected identity/request snapshot changed. A surviving uncertain-stop flag
cannot be overridden from this control. Inspect the host rather than repeatedly
clicking recovery.

## Action and readback

1. Sign in as the original app owner. Open Operator → local maintenance.
2. Inspect recovery state. Review environment, reservations and last receipt.
3. Complete both independent shutdown checks; do not check a box merely because
   another agent recommended doing so. If either check is unknown, keep blocked.
4. Recover the exact inspected connection once. Both releases and an audit are
   committed atomically under the same PostgreSQL advisory slot used by direct
   and Spark inference, with exact identity/timestamp/request matching.
5. Inspect again. Record the recovery receipt ID and released reservation IDs.
   Recovery does **not** prove connection readiness or successful inference.
6. Only after recovery/readback, separately authorize one bounded acceptance
   check and verify the actual returned model/answer. Do not repeat the old job.

A failed HTTP response can follow a committed transaction. There is no automatic
client retry. Read current state and the most recent recovery receipt before
any further action. A changed snapshot refuses rather than reusing approval.
The POST uses the single-attempt authenticated transport rather than the shared
automatic edge/CSRF retry helper. A terminal application shutdown cannot be
reversed by a finishing recovery; delayed warmup callbacks are fenced to their
originating connection lifecycle.
Recovery-specific DB checkout/transaction/acknowledgement has a 15-second I/O
deadline separate from the 15-second supervisor-stop deadline. Expiry destroys
the connection and forbids subsequent statements; COMMIT may nevertheless have
succeeded, so the outcome remains unknown until readback. Failed rollback
discards the connection and preserves the primary failure. The browser has a
45-second deadline covering CSRF acquisition, POST and response consumption;
expiry aborts the request, never submits a late physical POST, and enables
inspection instead of holding the controls indefinitely.

## What is preserved

- Encrypted node identity payload and environment/tenant scope remain intact.
- Abandoned reservations become `relay_released`, never inference successes.
- The durable `legion_owner_recovery` job is success of the **recovery operation
  only**. Its result explicitly says `originalOutcome: unknown` and retains the
  abandoned reservation identities/timestamps before a later direct call can
  reuse a reservation row.
- The connection supervisor is requested to restart without optional model
  warmup. Recovery queues no new generation, but releasing admission permits
  already-configured routine queues to resume; it is not a pause for all jobs.
- No flags, paid providers, workload allowlists, review judgments or budgets are
  changed. Disabled/non-original background configuration refuses execution.
- The existing individual relay-release control remains separate; it does not
  recover a held server identity.

## Verification boundary

Offline coordinator, mock database and real HTTP-route fixtures cover refusal,
exact snapshots, admission, audit ordering, owner/API-key/CSRF boundaries and
unknown outcomes. They do not establish live cross-VM termination, production
recovery, signed-in rendering or local inference. No production lock should be
cleared just to make these tests pass. Fresh source-bound publishing checks and
owner publication are separate.
