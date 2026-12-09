# Felix packet reviews: source and filing evidence

December 5, 2026 — development repair, not production review acceptance.

## Why the old result was wrong

The December 5 production review said six steps completed, but a timed-out tool
worker was retried by an outer handler despite the inner no-duplicate refusal.
Correction from the retained worker messages and remote metadata: `write_file`
automatically uploaded a real 21,163-byte report, ID
`12oVsVnbAa6txE9ofdQV19cVSqN2bzZOO`, to Customer Deliveries, not Daily AI Insights.
Its body falsely claimed the requested destination and used unsupported packet
identities and rubric. The generic delivery pipeline also added anyone-reader
permission. The follow-up actually downloaded both governing files, but could
not read them because `read_file` was not authorized in its model round; cache
collisions, misleading default-folder `info` and unscoped discovery compounded it.
The missing named Drive upload call did not mean no upload happened.
Do not treat the retained first report as an executed 33-packet review.

## Run a bounded batch

The third December 5 pilot also failed acceptance. Its complete report was cut
to 8,000 characters at the dependency handoff, leaving the reviewer's changes
list incomplete. One branch guessed companion-file IDs not returned by Drive;
another plan continued after the parent returned failure. The content reviewer
correctly rejected an unsupported receipt-matching claim, and no output filing
was found after all children settled. A valid accuracy refusal is not a Drive
outage and must not be removed to force a filing.

Development now passes complete dependency reports, bounded to 96,000
characters including handoff wrappers. Missing/oversized input refuses dispatch
and retains the original; split the assigned work explicitly rather than
truncate it or regenerate an intact draft. All host worker paths retain the
same restricted Drive/read/introspection menu. A review worker cannot generate
or execute a second owning plan. A timed-out original remains identifiable via
`unsettledChildConversationIds` and `childConversationId`; it is not proof that
work stopped or permission to retry.

Within each owning plan, source reads accept objective-supplied references or
IDs actually returned by successful, unfiltered native source-folder lists.
This restriction adds no Drive permission: tenant/project/ancestry/private-cache
authorization still applies to every read. Failed or incompleteSearch replies,
search snippets and destination listings do not authorize substitute source IDs.
Use the actual inventory's ID/name pairs, never generated IDs for companion files.
Review claimed capabilities against quoted source steps, not plausible additions.
Do not invent a `verify_with_cove` prerequisite absent from the worker's menu:
source-grounded content checking precedes filing; the existing native independent
judge follows the actual private filing and can still leave it UNVERIFIED.

Production stores logical `uploads/...` paths under the configured uploads
directory (normally `/tmp/uploads`), not necessarily beneath the workspace.
The downloader and reader must use that same root and preserve the complete
`tenant-drive/<tenant>/...` suffix. Test their real handoff with separate
workspace/upload roots; a workspace-only fixture misses this failure.
Missing private-cache files must not fall back to same-named workspace/database
content: download the exact Drive source again rather than certify other bytes.
The December 5 single-packet pilot exposed this mismatch and was not accepted.
Its development correction does not authorize a rerun or establish live success.

1. Reconcile the existing child conversations and known file receipts first.
   Never replay an uncertain worker/upload, release holds or replace a filename
   just to bypass an unresolved attempt.
2. Read the exact owner-supplied prompt and governing request. For the original
   packets, retain the numbered or table packet-folder manifest and exact slugs.
   State an explicit range such as `packets 1-1` and the exact destination in the
   orchestration objective. Start with one packet; partial batches are allowed.
3. List each exact packet `folderId` and every continuation page. Download all
   five sources and read their entire bodies, not search metadata or snippets.
   Matching caches require fresh authorization/checksums; changed sources use a
   new source filename, never overwrite. Do not use an unscoped root search as a
   prerequisite; the bounded folder registry intentionally still refuses >256.
4. Simulate a named fictional customer with messy inputs. Record actual inputs,
   produced artifact, quoted V1–V7 evidence, SHIP/FIX/KILL, and numbered proposed
   changes. No edited masters, live customer actions, listing or sale approval.
   Other independent reviewer seats stay independent.
5. Make a private Markdown filing. Each packet block starts `## Packet N — Name — exact-slug`
   and includes `Simulated customer`, `Messy input`, `Produced artifact`, V1–V7
   with PASS/WEAK/FAIL, verdict and proposed changes. Upload verbatim Markdown as
   `fileData` with `fileEncoding:"utf8"`, exact `folderId`, `share:false`, and a dated
   `YYYY-MM-DD__felix__review__<batch>__v001.md` name.
6. Before uploading, check for an existing exact filename using `google_drive`
   `list` with the destination `folderId` and `query` set to the **complete
   intended Markdown filename**. Compare returned names exactly (`query` is
   a contains filter), following only that filtered query's continuation pages.
   An existing or uncertain filing requires reconciliation, not another copy.
   Never exhaustively scan the Daily AI Insights root to find one filename.
   After upload, repeat the filtered listing and confirm the native returned ID.
   Report only returned verified file IDs. The handler verifies exact remote
   parent/name/size/checksum. A failed post-upload check keeps the ID and requires
   reconciliation, not another copy. Same-identity artifact recovery retains bytes;
   changed bytes under that identity are refused.

The second December 5 pilot read all five packet sources and four governing
documents after publication, but its destination scan competed with those reads
and exceeded the shared ten-per-minute Drive bucket. The timed-out child and
empty exact-name destination result were reconciled; no review was accepted.
Development now reserves/checks Drive admission atomically in both guarded and
direct dispatcher paths. Minute contention is paced within one 70-second total
bound; aborted waits do not dispatch, and hour/day ceilings remain hard stops.
This is process-local admission, not a distributed Google quota guarantee.
No physical read/upload/worker is automatically replayed by admission.

Packet worker policy refuses unfiltered destination-root listings and its
instructions no longer carry generic timeout replay/reroute advice. The evidence
collector separately accepts filtered post-upload destination **presence** only
for the native verified filing ID, while still requiring complete, unfiltered
packet source-folder pagination. A failed/incomplete destination query is not
proof of absence; a missing independent content judgment is still UNVERIFIED.
Offline regressions do not establish production acceptance or authorize a rerun.

Use the protocol's exact meanings: V1 Real problem; V2 Beginner-completable;
V3 Tangible artifact; V4 Time to first value; V5 Transferable skill;
V6 Messy-input realism; V7 Failure handling. Each needs a quoted PASS/WEAK/FAIL,
then `Verdict: SHIP/FIX/KILL` and numbered changes or `Changes: None`.
Do not replace them with product-market-value or executive-planning rubrics.

Independent content verification receives complete per-packet source files and
the actual filed report blocks, packed into <=46,000-character chunks rather
than truncating a large round. The native checker admits at most 50 chunks,
three concurrent single-model/no-replay judgments within a 60-second start
budget, and <=2,000,000 retained evidence characters. A single oversized packet
or missing/degraded/non-distinct judgment preserves the filing as unverified.
No automatic rerun/upload repairs missing judgment. Technical receipts alone
cannot certify simulation quality. This is not proof of a live 33-packet run.
Every served worker model, including earlier rounds/failovers, participates in
the distinct-judge comparison. Source enumeration must be unfiltered. The
review's async execution restriction allows only Drive reads and explicit
private Daily-root filing; delete/public-share/default uploads are rejected
before side effects as well as omitted from the advertised commands.
These private filings do not create a secondary OneDrive copy. Named user/group
collaborators on an authorized shared folder are allowed; the privacy receipt
means no anyone/domain access, not an unproved owner-only principal list.
An outer review-upload timeout returns explicit uncertainty plus any native
artifact/file IDs already observed. The receipt key binds filename, folder and
bytes; it is not supplied by the model and cannot authorize access or spending.
Unknown uploads do not enter automatic/adaptive retry. Malformed or mismatched
2xx metadata is an explicit failure, never successful file info.

Verified December 5 intake pointers (not authorization or proof Felix read them):
corrected instructions root copy `1RASh0-NgApt6jFOrjAs740rERFlVVKq1`, named
`2026-12-05__muse-spark__instructions__felix-133-review-corrected__v001.md`;
protocol `11TDOoBvwK0wHFjXqlV6Enoeey_rS-3B3`. The rejected v001 remains unchanged.
Existing anyone-reader permissions on that rejected file have not been revoked
by this source repair; permission cleanup requires its own authorized operation.

## Enforced boundaries

- Packet orchestration does not use model-only lean steps or menus that omit
  Drive/read. Its menu is bounded to Drive, read_file and introspection,
  within the existing persona/tool policy gates.
- Internal CEO workers are source-tagged as subagents, so they cannot generate
  new Muse context requests and advisory replies that consume review capacity.
- A child timeout cannot enter the outer text-only retry. Child conversation
  IDs and bound project context are retained.
- Completion requires an exact supplied manifest, complete folder pagination,
  all source bytes read, and structurally complete private batch filings in the
  explicitly requested Daily AI Insights root. Partial receipts remain visible.
- These checks prove technical source/filing coverage only. They cannot prove a
  model's self-reported simulation was useful or correct; independent content
  evaluation remains separate.
- Shared-root reads are still read-only. The separate upload exception requires
  authenticated owner-directed scope, no bound project, the one existing Daily
  AI Insights root, private dated Felix Markdown and <=2 MiB. It does not enable
  share/delete, other roots, other tenants, or prompt-controlled project overrides.
- Actual reservations/costs, parent limits, paid stops and approvals are unchanged.

## Activation and acceptance

Offline host and handler fixtures must pass with provider SDKs absent. Run the
exact-source GitHub checks, required independent review and development persona
sync/readback. Publication is owner-initiated and invalidates no historical work.
After publication, verify the live source/persona guidance, perform a no-paid-
inference source check, reconcile the old attempt, and accept the first small
authorized batch only after its real Drive receipt and content are checked.
Do not claim a completed review round from development fixtures.
