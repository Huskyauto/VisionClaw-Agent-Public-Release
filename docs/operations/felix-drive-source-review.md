# Felix source access and packet reviews

Development repair, December 4, 2026. Not published or a completed packet review.

## Incident and evidence

Production owner thread 620 had no bound project. The owner had 480 registered
tenant/project Drive roots; unscoped discovery refuses more than 256. The Drive
search catch then suppressed that scope failure and returned successful
`no_matches`. A working connectivity probe did not prove source access.

The initial shared request described local paths on Spark's machine, not source
IDs. After Spark filed root-level copies, an independent connector listing found
29 source documents in Daily AI Insights: three new packets with five files each
and two Wave 0 packets with seven each. Every full media read returned HTTP 200
and matched its listed byte length. That is source readability evidence through
the connector, not proof of a published Felix tool call or independent testing.

## Read contract

- Exact file authorization walks bounded ancestry (16 nodes, depth 8, eight-second
  deadline) and checks root membership with tenant-bound database queries rather
  than loading the whole registry. The 256-parent provider-query cap remains.
- List/search accept `folderId`, authorize that folder first, and enumerate direct
  children only. Follow `nextPageToken` as `pageToken` with the same query and scope.
  List relevant subfolders explicitly; this is not recursive full-Drive search.
- A folder ID is not authorization. The three existing owner collaboration roots
  (No Hype Website, Daily AI Insights, Storefront Build Insights) grant only the
  canonical owner read access. They never grant another tenant access, override
  a bound project, or authorize upload, sharing or deletion.
- December 5 filing repair adds a separate authenticated-owner-only private
  dated Felix Markdown upload exception to the existing Daily AI Insights root.
  It does not change these shared read grants. Exact limits, no-replay recovery
  and post-upload verification: `felix-packet-review-filing.md`.
- Failed/partial discovery is explicit. `no_matches` is not a provider-error
  fallback. Owner-only `authorizedReadFolderIds` supply narrower recovery scopes.
  Search results and registry records are not proof that file bytes were read.
- Downloads preserve project scope, backup restrictions, private tenant paths,
  bounded bytes and exclusive creation. Shared-drive reads use Google's required
  shared-drive flags. No Drive ACL or OAuth grants are modified.
- Downloaded bodies must be nonempty and match available remote size/checksums
  before saving. Recovery reuses private cached bytes only when a freshly fetched
  remote checksum matches; absent or changed checksums report unverified/stale
  cache rather than overwrite or silently re-download. A fresh filename remains
  available after explicit source-unavailable results.

## Review procedure after owner publication

1. Use the exact Daily AI Insights root or packet folder provided in the review
   handoff. Do not infer a source from a similarly named generated review PDF.
2. Enumerate all required files/pages. Download each exact ID to its returned
   private path, then `read_file` that path. Record identity/version and coverage.
3. If any required body is unavailable, report PARTIAL/source unavailable before
   paid review fan-out. Do not regenerate the source packet or claim simulations.
4. Only source-complete work may proceed to the approved review procedure.
   Review verdicts, commercial approvals and publication are separate decisions.

The persona guidance teaches this prerequisite; it is not a new global
orchestration enforcement gate. No paid packet evaluation was launched by the
repair. Other agents' claimed reviews have not been independently certified.

## Verification and rollback

Focused offline tests cover the 480-root case, ancestry/cycles/restricted metadata,
foreign tenant denial, owner-read-only shared roots, bound-project isolation,
folder/page forwarding, provider errors and private downloads. Source-bound
GitHub checks must include these tests plus mandatory Built With Bob regressions.
The existing whole-app file-girth backlog is not cleared by this scoped repair.

Rollback the scoped source change if needed; no migration, ACL rollback or
credential rotation is involved. Preserve source files, run receipts, budgets and
review history. A publish and a no-cost authenticated source-read check remain
necessary before declaring Felix operational.
