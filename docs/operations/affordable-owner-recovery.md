# Affordable owner recovery — December 6, 2026

## Owner contract

Use existing lower-cost access rather than buy another subscription or make
Meta the automatic expensive default. Preserve personally initiated work outside
the ordinary shared $30/day allowance, and preserve existing scheduled weekly
recap, Daily AI Insights and Storefront Build Insights exceptions.

This is not unlimited provider credit, permission to remove paid stops, or a
guarantee that third-party services always work. Do not purchase a second request
when the first outcome is uncertain. Completed tool work and billing receipts
must not be replayed to obtain another model response.

## Implemented recovery

For the existing authenticated owner-Felix API/A2A default-model path:

1. Profundo's exact requested subscription model.
2. Existing exact Replit fallback; this can use Replit-managed billing.
3. Existing CheaperInference Luna wallet, only with its existing exact automatic
   opt-in, enabled key, tenant scope, health, current catalog/discount checks and
   bounded paid admission.

The third route is explicitly a backup model, not proof it served the original
subscription model. Exact manual model selections do not gain this ladder.
Existing recovery logic retains source/tool context and durable turn evidence;
no new request replay, generic timeout retry, tool rerun or quality bypass is
introduced here. If all routes fail, report the actual failure, not completion.

CheaperInference catalog recognition now accepts the exact extraction and legacy
completion endpoints as **discovery only**. They never become callable through
chat/media dispatch. Unknown types, endpoint mismatches, duplicate identities
and malformed callable pricing still reject discovery.

The existing routine-model preference remains separately opt-in and applies
only to fast/balanced generic routing. It checks both ordinary and conservative
input/output rates against the baseline before choosing the newer Luna.
The exact Felix backup stays on the established Luna identity.

## Budget wording correction

Older model/tool descriptions promised a provider-specific $20 UTC-day cap.
The inspected implementation instead enforces a maximum $20 **per-request
reservation**, plus ordinary shared aggregate admission and its existing
owner/protected-workflow exceptions. Descriptions now state that truth.
This repair does not add a new daily cap that would stop owner work or relax
existing reservations, uncertain holds, approvals or provider restrictions.

Paid owner-directed work can therefore exceed $30/day. Lower unit prices are
cost reduction, not a total invoice ceiling. A future provider-specific ceiling
must include honest continuation behavior and requires a separate explicit
policy decision; do not assume one exists.

## Advisory spend visibility (development source)

Daily owner-ledger summaries and deduplicated rapid-growth warnings use existing
verified owner Gmail delivery. They report provider/adapter, model and trusted
workload costs, including existing owner/protected exceptions. They never stop
work, reset uncertain holds, enable providers or treat card top-ups as usage.
Thresholds, exact-value disable switch, delivery uncertainty and offline evidence:
`docs/operations/owner-spend-notices.md`. This is source instrumentation, not
proof of live notice receipt or vendor-invoice reconciliation.

## Recovery evidence and boundaries

Offline RED/GREEN tests cover observed discovery failure and owner fallback
admission. Native provider/host fixtures cover exact lane pinning, explicit
paid-deny floors, catalog/price rechecks and no actual network dispatch.
Existing budget tests cover owner exceptions, scheduled exceptions, ordinary
caps, tenant isolation and uncertain holds.

December 6 metadata-only read: 502 eligible catalog entries after the parser
repair. Current baseline rates were $0.08/M input and $0.48/M output; the
routine alternative was about $0.066935/M and $0.334675/M respectively.
These are dated discovery rates, not a generation receipt or future-price
promise. No paid inference was used for this check.

Meta disabled settings have been saved in shared configuration. Openference
and Standard Compute stops remain in place. No inference entitlement, completed
Felix review, independent quality verdict or live publication is established by
these development checks. Publication and a separately authorized bounded real
workload remain distinct acceptance steps.

Rollback: revert this scoped source delta to restore the prior two-route
Felix policy. The existing `CHEAPER_INFERENCE_AUTOMATIC_ENABLED=0` stops new
automatic wallet selection; do not change it silently or refund old holds.
