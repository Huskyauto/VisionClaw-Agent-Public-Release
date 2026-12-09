# Agent inspection — explicit owner grant

In **Agent inspection access**, the owner selects Felix or Spark's **existing API
key** from the active credential names/IDs dropdown (never the secret), checks the exact export ID/SHA-256 and
confirms the limited disclosure. Grants expire in seven days; **Revoke access**
works even after archive. No existing agent receives a grant automatically.
The package must remain the current passing export. Revision/suite changes,
replacement exports, failed retests, expiry, revocation or archive refuse reads.

**Copy inspection request** gives non-secret target/grant identifiers, not a
credential or public URL. Felix uses `inspect_playbook_package` in an interactive
owner conversation through the guarded executor. Other personas, raw MCP calls,
background tasks and model-forged authority cannot use that tool. It is not
voice-enabled or always included; an explicit tool-name request survives the
capped Felix menu.

Spark uses its existing live/revocable owner `vc_*` credential:
`GET /api/v1/playbooks/:bookId/exports/:exportId/inspection?grantId=UUID&sha256=HASH`.
Use the Authorization Bearer header privately, never a query token or chat.
Read/chat/admin scope plus exact matching granted API-key ID are required.
A browser session, another active owner key, a customer key or caller-supplied
identity is insufficient. Revoking the credential also prevents reads.
The route is limited to 30 requests per minute per IP in each process; existing
authentication limits still apply. The tool reuses the advisory-pilot guarded
invocation receipt/switch, with the additional hard Felix/owner restriction.

Both paths verify persisted archive bytes, manifest and current identity and
recheck grant authorization after reading bytes. Responses contain only fixed
manifest fields, required artifact hashes, deterministic test/fix counts and
launch blocker descriptions with platform names removed. They do **not** include
raw playbooks, examples, cases, outputs, instruction diffs, evidence notes, model
strings or ZIP files. A full-packet handoff requires separate owner-approved
delivery, not a file/Drive workaround. Inspection never installs, dispatches,
executes, enables, edits, approves, publishes or sells anything.
No new credential, schema, model call or outbound transfer is introduced.
This source implementation and offline evidence are not a published or live
Spark/Felix acceptance claim.

# Playbook Builder

## Online review before activation

The owner page and sidebar are part of the existing web application. Create,
edit and review private drafts/suites while execution remains disabled. Exporting
an already verified exact version also needs no model activation. Authorized
agents must use their existing owner-approved access or an explicitly shared
private review packet; this feature does not make private data public or grant
them dispatch authority. Publication and authenticated production verification
are separate from source availability.

Current development acceptance includes real owner-session authoring/persistence
and phone layout. The focused approval/download/reconciliation browser fixture
uses the real handlers over an isolated in-memory repository with offline model
receipts, not customer data or hosted model calls. Run it manually with
`node --import tsx tests/playbooks/browser-acceptance.ts`; it refuses production.
Slow settlement must not discard received output; stale workers may append a
bounded historical late response to their own attempt but never certify or revive
a reconciled run. A later suite run supersedes an older exact-identity pass.

Owner workshop: `/admin/playbook-builder` in VisionClaw's existing navigation.
Private drafts, not the global Skills marketplace. Default execution is disabled.

## First use

1. Create the synthetic meeting-notes pilot, or create a manual draft.
2. Paste source text or upload a UTF-8 `.md`/`.txt` file, maximum 64 KiB.
   Remove credentials and sensitive identifiers. Notes and outputs remain private;
   do not label actual customer records synthetic.
3. Edit trigger, inputs, small single-action steps, dependencies, expected output,
   examples and checks. `draft_text` and `draft_json` are the supported operations.
   Other action names remain visible but cannot execute.
4. Optional conversion uses a real authorized model to propose a draft. Review
   warnings and explicitly save it. Conversion does not install or activate it.
5. Edit all five required suite categories: normal, missing information, conflicting
   information, misleading instructions, held-out. At most six cases and eight
   steps per case. Declare fixtures synthetic; review and save an immutable suite.
6. Explicitly enable execution. Run manually on private input or execute the suite.
   Runs use the same engine. Deterministic checks, not model self-grades, decide
   the scoped suite result. Trigger selection and arbitrary semantic quality are
   not certified by these checks.
7. Inspect each retained response/check, model route, timing and available usage.
   A missing model/usage receipt is not invented. Cash holds are conservative
   tariff estimates, not reconciled invoices.
8. Failed suites may request an instruction-only correction, twice per parent
   sequence. Inspect the exact before/after diff. Approval creates a revision and
   queues a **complete** suite retest. The fixer never receives held-out answers
   or authority to edit checks, operations, budgets or permissions.
9. A current complete pass enables explicit export approval. Editing instructions,
   cases, checks, adapter/evaluator or execution config invalidates the current
   label while preserving historical receipts. Exports contain the playbook,
   Claude-compatible skill folder, retained synthetic worked example, authentic
   fix log and a hash manifest with evidence/limitations.
10. Download the durable private ZIP, or explicitly copy it to the existing
    confidential owner-only Drive area. Drive links appear only after effective
    access checks and exact-byte read-back. No public sharing is created.

## Storefront launch review (private; unpublished)

Private export approval is not commercial launch approval. The launch section
stores a plain-language offer: buyer, problem, promised draft outcome, exact
listing words, USD price (zero allowed for a sample), prerequisites, limitations
and license/support wording. These are owner drafts, not automatically generated
commercial terms or a promise of income.

After exporting the exact passing version, test the downloaded packet in every
platform named in the offer. Record the actual environment/model, result and
evidence note. Both success and failure are retained. These are explicitly
**owner attestations**, not independently verified hosted execution. Do not
record a test that did not happen. Keep raw customer records and credentials out
of review notes; use synthetic/anonymized examples with permission.

Then review outcome, source accuracy, first-use usability without hidden setup,
and original/licensed content/privacy. Deterministic suite checks do not replace
this human review. The owner types `I approve this exact offer and price`; the
server binds approval to the offer, exact artifact hash, run, platform records
and human review. Edits, a new export, failed retests or withdrawal invalidate
the current approval. Old evidence is historical, not a current badge.

Download the private proof report separately from the four-part package. It
contains offer words and owner review notes but excludes raw playbook source and
generated run outputs. It is not automatically a public marketing receipt.
Private model execution/export remains possible without commercial approval.
No listing, sale, checkout, mailing-list collection, outreach, autonomous agent
dispatch or publication happens. A launch-ready label cannot authorize any of
those actions.

Recommended first commercial pass: review Bob's existing Monetization Playbook
draft before replacing its launch priority. Import that actual draft rather than
inventing its contents. Pipeline/briefing samples follow after their underlying
run logs and sources are checked; historical internal success is not proof that
a buyer can use a packet. Manager playbooks are templates until actual delegated
execution is separately implemented and tested.

The December 1 digest reported three contributors missing at compilation time.
This does not establish their later filing status or the failure cause. This
launch-review change does not repair or certify unattended contributions.

## Recovery and controls

Feature pause stops future dispatch; an already-running bounded operation may
finish and its response is retained. Individual pause/cancel works likewise.
Safe checkpoints resume; expired claims without confirmed responses become
**uncertain**, not retryable success. Explicit provider 429 rejection with no
output/usage may try the other authorized route. Ambiguous timeouts never do.
Unavailable routes remain **waiting** until owner resume; this is not a new cron.
An edited/archived playbook fences old workers from certifying the new version.

An uncertain Drive attempt is not resent automatically. Its received file ID,
when available, is retained for operator reconciliation. A provider-success /
database-write failure can still leave an unknown remote artifact; the retained
attempt blocks duplicate uploads. The original database download stays available.
No log or UI claim substitutes for verified delivery.

## Cost and retention

Profundo included route first, bounded priced Replit route second. No metered
external fallback or caller model/URL override. Replit requires a verified upper
tariff and aggregate daily reservation before dispatch. Authenticated owner-started
work uses separately recorded owner-directed admission rather than the ordinary
shared $30 cap. A server-signed exact-run handoff preserves that policy across the
Playbook queue without granting it to other jobs; unattended work, missing/invalid
handoffs and operator-capped mode remain ordinary. Safe authenticated resume
renews the seven-day handoff without changing the run, parent or retained costs.
Unknown prices,
paid-stop or daily admission failures block/wait. The complete baseline/correction/
retest parent shares **$1 maximum held cash and 165 calls**, including rejected
attempts; holds are conservative and never refunded at the parent level.
This product does **not** inherit Daily AI Insights/storefront/BWB exemptions.
The owner-directed exception does not lift the parent $1/165-call limit.
One active owner run; 25 playbooks, 150 retained runs total, 100 revisions/suites
and 25 exports per playbook, 16 MiB workspace and 8 MiB/export. Capacity refusal
preserves history rather than silently pruning it.

## Agent operating guidance

WHAT: private owner playbook authoring, draft execution, fixed-case evidence,
exact correction approval and four-part packaging.
WHEN: Bob wants to turn repeatable written work into a reusable tested packet.
NOT WHEN: global persona changes, live email/CRM/payment mutations, shell/code
execution, public customers, media import, publishing or autonomous agent teams.
LADDER: source material -> structured draft -> human-reviewed suite -> retained
run -> proposed fix -> exact owner approval -> full retest -> approved export.
EXAMPLE: “Bob, open Playbook Builder, create the meeting-notes pilot, review its
five synthetic cases, and enable a test when ready.”

Spark supplies research and intake; Felix coordinates scope and approval; Replit
Agent handles authorized implementation and verification. This is guidance,
not a dispatch API. Never say another agent acted without its receipt. Do not
call global `manage_skills` or marketplace import to activate a draft. No new
tool, persona allowlist, scheduler or shell authority was added.

## Storage, migration and acceptance

Dedicated `playbook_workspaces` and `playbook_artifacts` tables, tenant FK/indexes,
explicit tenant query filters, owner-role API and UI/cache masking. No generic
file store, vector-memory ingestion or public static path. Transaction-locked
state and leased work are authoritative; local files are not.

Development schema: `migrations/0116_playbook_builder.sql`; no backfill.
Disable execution before rollback. Dropping these tables destroys private
history/exports and requires separate informed approval. Managed production
schema changes use owner Publish only; no startup/build-time migration.

Tests: `node --import tsx --test tests/playbooks/*.test.ts`.
Offline injected providers prove boundaries and a controlled correction cycle,
not hosted-model quality or production activation. Existing global skill,
media/BWB, budget exemptions and storefront routines are not replaced.

Skill packaging reference checked December 1, 2026:
https://code.claude.com/docs/en/skills — skill directory with `SKILL.md`, YAML
name/description and relative references. No `allowed-tools` grants are emitted.
Compatible packaging does not prove a successful run inside Claude.
