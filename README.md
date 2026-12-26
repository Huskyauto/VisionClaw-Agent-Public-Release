# VisionClaw Agent

## Latest source update — R141 (December 26, 2026)

- **Weekly recap reliability:** the owner's saved prompt starts the build even
  with extra wording; non-weight numbers spoken in the week's clips are no
  longer rejected; a stray figure is cut instead of ending the build.
- **Friday readiness email:** Fridays from 9 AM Central the published app checks
  clips, render workflow, script writer, voice and transcription and emails the
  owner. It does not render a test video.
- **Spend-only approval:** spending, full shell, outbound email and approval-rule
  changes need the owner; unapproved shell commands are read-only. A standing
  allowance covers declared amounts only.
- **Task ledger and Agent Hub:** work completes only with a Drive file that opens;
  Felix can read and acknowledge Agent Hub packets.
- **Jury, backups and fixes:** owner jury on direct OpenAI, Anthropic and xAI
  lanes; backup export includes tenants and file metadata; long Copilot briefs;
  timed-out final steps still file finished work.
- **Owner Drive access, storefront job and libraries:** the owner can read and
  file anywhere in their own Drive (delete and public sharing stay limited to app
  folders); scheduled storefront runs are no longer ordered to use a removed tool;
  failed steps keep their real reason; library findings fell from 17 to 6.

## Previous source update — R140+sec (December 21, 2026)

- **Claude 5.6 & GPT-6.3 Astra Standing Jury + Sonnet 5.6 Reasoning (GPT-6 Luna Workhorse Preserved):**
  wired `claude-opus-5-6` ($4/$20 per 1M, 1M ctx, 128K out) on seat 3 and
  `gpt-6.3-astra` ($8/$40 per 1M) on seat 2 of the standing 3-lane frontier jury
  (Openference DeepSeek V4 Pro, Direct OpenAI GPT-6.3 Astra, Direct Anthropic
  Claude Opus 5.6) and `claude-sonnet-5-6` ($2/$10 per 1M) on the explicit-owner
  `reasoning` tier and auto-router `reasoning`/`coding` categories, with automatic
  `temperature`/`top_p`/`top_k` stripping and `CLAUDE_SONNET_56_REASONING_DISABLED=1`
  kill switch. **GPT-6 Luna (`gpt-6-luna`)** remains the primary Direct OpenAI
  workhorse for default chat, routine subagents, classification, completion
  grading, and scheduled fallbacks.
- **GPT-6.3 Owner-Controlled Models, Consequential-Action Checkpoints & Daily AI Insights:**
  added explicit owner-only GPT-6.3 grants and independent `gpt-6.2-astra`
  consequential-action checkpoints (`server/lib/gpt-6-3.ts`,
  `server/lib/felix-gpt-6-3-grant.ts`, `server/lib/felix-gpt-6-3-checkpoint.ts`,
  `docs/gpt-6-3-owner-models.md`, `docs/gpt-6-luna.md`), plus bounded Daily AI
  Insights and Storefront Drive scoping with capped Luna fallback
  (`server/daily-ai-insights/`, `server/lib/storefront-drive-scope.ts`,
  `server/lib/scheduled-luna-fallback.ts`).
- **Meta AI Glasses Android Companion App v3 (`android/VisionClawCompanionApp/`):**
  v0.3.0 foreground session service keeping hands-free Gemini Live voice and
  glasses camera active after screen lock, VisionClaw launcher icons,
  release-channel signing config, malformed base-URL guards, failure logging,
  and dedicated `/privacy` disclosure (`client/src/pages/privacy.tsx`).
- **December 21 cross-app + 7-day code review (2 HIGH + 3 MEDIUM + 1 LOW closed):**
  required explicit owner `tenantId` for metered `claude-sonnet-5-6` reasoning
  (closing an `undefined`-tenant bypass); counted metered Direct Anthropic jury
  spend against the shared Anthropic daily breaker (`llm.anthropic`); fixed
  Settings **Test All Keys** to decrypt and explicitly validate stored Anthropic
  DB keys against `claude-sonnet-5-6` (removing a dead 502 retry loop); hardened
  consequential-action checkpoints to fail closed on budget-lookup errors and
  frame untrusted tool arguments in `<untrusted_evidence>` delimiters; retained
  conservative post-dispatch spend on failed Daily AI Insights Luna fallback calls
  without burning the daily attempt on pre-dispatch skips; and scrubbed `?key=`
  query parameters from Android companion WebSocket error messages.
- **Current documentation:** business/technical landing views, dashboard updates,
  sidebar badges, changelog, SEO metadata, and both READMEs share the `R141`
  summary. This repository exports eligible sanitized source only—not private
  records, customer uploads, credentials, runtime state, or proprietary material.
  A source push is not an application deployment or whole-platform certification.

## Previous source update — R139+sec (December 9, 2026)

- **Owner Playbook Builder & Inspection Tools:** `/admin/playbook-builder` adds
  private versioned drafts, reviewed synthetic suites, retained run evidence,
  exact correction approvals, private archive exports and `playbook-inspection`
  tools. Authoring and review work while execution is disabled; no global skill
  activation or automatic dispatch occurs.
- **Weekly recap reliability & Drive deadlines:** cooperative whole-worker
  cancellation with PID-reuse guards, bounded affirmative owner-chat launch
  intent blocking maintenance/read-only prompts from triggering paid builds,
  crash-restart asset reuse preventing duplicate farm dispatches, and
  whole-operation Drive auth/upload/download deadlines without replaying
  uncertain uploads.
- **Advisory owner spend notices, model trials & Lenovo recovery:** previous-UTC-day
  recorded usage summaries and deduplicated rapid-growth warnings via verified
  owner Gmail without changing caps or pausing work; manual owner model trials
  (`/admin/model-trials`) and CheaperInference catalog discovery; and an
  interactive owner-only Lenovo recovery checklist.
- **December 9 cross-app code review (`docs/app-review-2026-12-09.md`):** enforced
  `requireTenantDriveFileAccess` on `google_drive` `share`/`info` and scoped
  non-admin `status` probes; restricted `/api/browser/screenshots/global/:filename`
  to platform admins; validated Playbook Builder Drive links with `safeUrl()` and
  fixed step-ID focus, Restore button and conversion-checks sync; prevented
  Playbook/Legion timeout unhandled rejections; wired observed overrun retention
  into CheaperInference settlement; reordered outreach handlers so trusted tenant
  context wins; preserved Drive upload `knownFileId` and pre-dispatch uncertainty;
  normalized empty `tool_name` in owner spend-notice SQL; guarded `localStorage`
  in Home/Landing; and fixed polite-question `?` matching in BWB chat intent.
- **December 12 routing, zero-retention decisions & reliability gates:**
  added owner-only Gemini 4 Hydrogen (`server/lib/gemini-hydrogen.ts`, 1M ctx,
  65K out, thinking-budget floor, instant 1-strike failover on 429/401/shutdown
  to OpenCode Go / Profundo / Replit, `GEMINI_HYDROGEN_DISABLED=1` kill switch),
  OpenCode Go flat-rate + dual-catalog free rotation (`server/lib/opencode-go.ts`,
  `server/lib/free-model-rotation.ts`), Cloudflare Clef 2 zero-data-retention
  decision engine (`server/lib/cloudflare-clef.ts`, `@cf/cloudflare/clef-2`,
  $0.24/M input / $0 output, bounded request/response/image validation, pause
  gate, cost-ledger logging and explicit opt-in non-ZDR fallback), Pass@k vs
  Pass^k repeat-run evaluator (`server/lib/repeat-run-eval.ts`), and a 10-case
  stop-and-ask permission-regression battery (`server/lib/permission-regression.ts`).
- **December 16 repeat-run evaluator tool traces & divergence (`server/lib/repeat-run-eval.ts`):**
  each `SingleRunOutcome` can now optionally record its ordered `tools` list,
  and when a scenario's attempts disagree (`passAtK` true, `passPowK` false)
  and both compared attempts include tool traces, `summarizeRepeatRuns` reports
  the first `divergence` point (1-based indices of the first passing and first
  failing attempts, 0-based `stepIndex`, and the differing `toolA` / `toolB`
  names). Per-attempt tool traces and first-divergence reporting were added
  following a suggestion by Raju Dandigam, maintainer of agent-inspect
  (https://github.com/rajudandigam/agent-inspect), who spotted that a Pass@k /
  Pass^k split did not show which tool call changed between attempts.
- **December 19 Discord, provider routing, background APIs & Meta AI glasses:**
  enforced the 128-tool provider API cap (`capToolsForProviderApi`), bound
  explicit tenant context across Discord, Telegram, `auto-memorize`, startup
  embedding backfills, and `tool-curator` precompute embeddings (with
  clear error logging and a 3-failure backfill circuit breaker), added 2s
  pacing and immediate 429 bailout to `tool-sommelier`, stabilized provider
  failover and OpenCode Go timeouts (25s timeout, zero retries on timeout,
  10s title-generation abort, valid HyDE `reasoning_effort: "none"`), removed
  Discord reasoning spoiler blocks and leaked `<think>` tags, and added a
  dedicated Meta AI Glasses Companion App (camera/audio/display) disclosure
  to `/privacy` alongside `/v1/glasses/*` gateway verification.
- **Current documentation:** landing views, dashboard updates, navigation,
  SEO/PWA metadata and `ROADMAP.md` share the `R139+sec` summary. See
  [remeasured development totals](docs/CURRENT_PLATFORM_TOTALS.md) and
  [review scope and limitations](docs/app-review-2026-12-09.md). This repository
  exports eligible sanitized source only—not private records, customer uploads,
  credentials, runtime state or proprietary material. A source push is not an
  application deployment or whole-platform certification.

## Previous source update — R138+sec (November 27, 2026)

- **Background processing, not interactive chat:** owner-approved Lenovo work
  uses Mellum 2.1 for screened runbooks and source-backed reference extraction.
  The overnight runbook schedule is enabled in the owner installation.
  Questions and interactive troubleshooting remain on the main assistant route.
  Broader routine compaction requires its own separate opt-in.
- **Direct plus Spark:** direct Lenovo access is primary; the installed Spark
  worker provides a second transport. A production relay check returned `42`
  with the exact approved model, 172 input / 3 output tokens, 4,039 ms server
  start-to-result time excluding polling, confirmed accounting and zero metered
  cloud inference cost. Outage-triggered switching is not yet verified.
- **Preserved safeguards:** owner-scoped authentication, model/guardrail checks,
  bounded jobs, durable checkpoints and no automatic replay of uncertain
  generations. Opaque secure credential injection works without exposing raw
  credentials. Optional connection-alert email has a separate activation gate.
- **Research and source checks:** shared daily research submissions receive
  separate feedback, not automatic adoption. Portable GitHub release checks bind
  their evidence to exact source candidates. Forks require their own configuration
  and have no access to the owner's devices or credentials.
- **Review corrections:** structured source extraction now uses the shared
  DNS-pinned HTTPS fetch boundary and refuses redirects before contact.
  Unavailable snapshot-policy checks refuse dispatch rather than silently
  bypassing undo requirements. Offline fixtures reproduced both old failures;
  these corrections are not exhaustive platform or production certification.
- **Current documentation:** landing views, dashboard updates, navigation and
  SEO share the current release summary. See [remeasured development totals](docs/CURRENT_PLATFORM_TOTALS.md)
  and [review scope and limitations](docs/app-review-2026-11-27.md).
  This repository exports eligible sanitized source only—not private records,
  customer uploads, credentials, runtime state or proprietary material.
  A source push is not an application deployment or whole-platform certification.

## Previous source update — R137.4+sec2 (November 23, 2026)

- **Safer delivered apps:** self-contained HTML previews run in a browser
  sandbox separate from signed-in workspace storage. Downloads remain
  available, and preview scripts cannot make background network requests.
- **Website Audit:** when enabled, the owner can request a GLM 5.4 layout
  second opinion on a public or synthetic screenshot and related CSS. The
  advisory result does not modify source files, run tools or publish a website.
- **Routine owner routing:** GPT-6 Luna is an optional fast/balanced paid
  fallback through CheaperInference after included routes, subject to catalog
  price checks and existing budgets. No new customer default, advanced tier,
  automatic jury member or grant of tool authority.
- **Existing tools and workflows:** Firecrawl uses v2 with bounded pagination
  and cancellation; crawl depth means URL path segments. Tenant-created
  Google Slides stay under Google account sharing controls. Memory edits
  cannot change ownership, and scheduled fixture replay uses guarded tools.
- **Model intelligence:** verified first-party release and lifecycle evidence
  can queue a pending registry review, not automatic activation.
- **Source boundaries:** development evidence is not production certification.
  The sanitized snapshot exports eligible source, not customer files, private
  audit records, runtime state or credentials. It does not publish the app.

## Previous source update — R137.4+sec (November 19, 2026)

- **Finished but Not Billed:** a manual HVAC billing-review workbench compares
  coded jobs and invoices in the browser. Findings go to the office; the
  feature does not invoice customers, upload their records, or collect payment.
- **Source-backed working context:** bounded excerpts from authorized stored
  conversations can carry forward decisions and corrections. Retrieved text
  is not execution evidence, a new instruction, or approval. Valid local
  selection is a fallback when the existing richer extraction is unavailable.
- **Owner model options:** explicit GPT-6.2 Sol and Astra selection and
  optional frontier-jury routing do not change general defaults or make
  any provider allowance unlimited.
- **Account and release integrity:** modern MCP keys require a currently active
  account. Backup permission checks and isolated staging evidence are not
  proof of production parity or completed tenant-audit coverage.
- **Source boundaries:** the Business and Technical landing views distinguish
  feature status from the November 19 development census. The public repository
  exports eligible source only; it excludes private records, credentials,
  runtime state, customer uploads and proprietary material. Source publication
  does not deploy the application.

## Previous source update — R137.3+sec2 (November 17, 2026)

- **Cross-application review:** source and page inventories include public
  landing pages, authenticated dashboards, shared navigation and backend
  services. Risk-based deep inspection and bounded regressions are not
  whole-platform security certification or live-service acceptance.
- **Review repairs:** the optional legacy MCP endpoint rechecks current account
  activity even for cached or compatibility-owner keys; authorization-store
  failure does not reuse an old grant. Remote logout failures no longer retain
  local identity and private query data. Skills navigation and private-mode
  public contact/purchase guidance were corrected without widening access.
- **Owner-only deployment option:** private-owner access preparation preserves
  informational pages and explicitly authenticated callbacks without deleting
  tenant records or claiming completed multi-tenant/RLS verification.
  [Operating boundaries](docs/security/owner-only-access.md).
- **Optional local maintenance:** bounded development-only runbook work can use
  independent local devices, with daytime controls, strict source checks and
  budgeted recovery. Local-model quality remains task-dependent; measured
  production savings and reliable unattended throughput are not claimed.
  [Scope and evidence](docs/parallel-local-maintenance.md).
- **Agent-ready website package:** deterministic public-facts discovery and
  structured-data exports with explicit before/after verification; incomplete
  fetches remain unknown. No automatic installation or customer delivery.
  [Contract and limits](docs/agent-ready-package.md).
- **Snapshot policy:** eligible new files, changed folders and deletions are
  synchronized from source. Credentials, private operational records, ignored
  runtime state, customer uploads and proprietary surfaces remain excluded.

Source publication is distinct from application deployment; this update does
not publish the app or change production settings.
See the [review findings, coverage and evidence](docs/app-review-2026-11-17.md).

## Previous source update — November 14, 2026

This snapshot includes the latest eligible files and folders from the private
source, with private records, credentials, uploads and proprietary surfaces
excluded by the existing export policy.

- **Subscription integrity:** activation checks current subscription status,
  account ownership and monthly price; replaying a historically paid checkout
  is not current entitlement. Both activation webhook paths also check current
  provider state.
- **Memory and media reliability:** MCP memory replacement commits the new fact
  and successor link together. Force-cancel cannot overwrite a finished video
  job. The scoped MCP persona catalog uses the correct active column.
- **Security maintenance:** compatible Hono patch and reduced customer-address
  and delivery-link logging in selected operational paths.
- **Demo Studio:** owner-sidebar walkthrough editor, project JSON save/reopen,
  sandboxed preview and offline HTML export. The existing `build_html_app`
  tool shares its deterministic renderer and format.
  [Contract and limits](docs/demo-studio.md).
- **Review scope:** [November 14 review](docs/app-review-2026-11-14.md) separates
  source inspection, scanner output and local regression evidence. Incomplete
  tenant-audit coverage and staged RLS work remain open. This snapshot is not
  whole-platform security certification or proof of app publication.

## Base release — R137.3 (November 8, 2026)

- **November 14 source addition — Demo Studio:** owner sidebar editor for
  screenshot/step walkthroughs, preview, project JSON save/reopen and offline
  HTML export. Agents use the same validated no-model renderer through
  `build_html_app`. Normal HTML generation now includes mobile/keyboard,
  difficult-data, recovery-state and restrained-motion guidance. Walkthroughs
  are explicitly reconstructions, not live execution evidence; drafts need
  an explicit project-file download. [Contract and limits](docs/demo-studio.md).
- **Durable wake handoff:** event enqueue and schedule completion now commit
  atomically. Pending events retain the existing recovery path; uncertain legacy
  claims require review rather than automatic replay. Exactly-once downstream
  delivery and completed customer outcomes are not claimed.
- **Reliability reconciliation:** explicit account ownership covers insight
  recovery, channel/thread writes, research projects, agent parent runs, wakes,
  task forces and captured project assets. Provider-health diagnostics are
  platform-admin-only, including cached Settings rendering.
- **Usability and operational corrections:** repaired Settings model selection
  and Memory navigation; private OAuth setup avoids credential output.
  Engineering Q&A and current feature/navigation summaries retain their
  owner/admin boundaries.
- **Readiness follow-through:** cross-process storefront throttle initialization
  is serialized; 15 isolated checkout regressions pass, including simultaneous
  cold starts and restart durability. Review findings and overrides retain
  their evidence rather than being silently discarded.
- **Review scope and status:** [November review](docs/platform-update-2026-11-08.md)
  records measured inventory and verification limits. Production investigation
  observed an isolated release-boundary error without sampled recurrence.
  Corrected resource queries found no sustained memory/disk pressure in that window.
  The tenant audit remains incomplete, not whole-platform certification.
- **Source map:** `client/src` contains the UI, `server` backend services and
  tools, `shared` contracts, `scripts` operational tooling, and `docs` references.
  This repository is a sanitized export: private operational records, credentials,
  database contents and uploads are deliberately not included.

- **Engineering Q&A:** owner-only sidebar reference with 19 original project
  comparisons drawn from 18 selected interview answers, searchable evidence,
  category/verdict filters and source links. Private owner notes support
  create/edit/delete with tenant-scoped persistence, stale-write protection and
  draft retention on errors. Notes are literal reference text, not agent
  instructions or tool authority. This is a selected-source review, not a review
  of all 542 answers or whole-platform certification.
  [Scope, evidence and verification](docs/engineering-reference-review.md).
- **Webhook continuity:** supported issue/PR events retain tenant-bound conversation
  context through persistent, bounded bindings. Publication must reconcile the new
  binding column; event deduplication and concurrent-turn serialization are not claimed.
- **Read-only run confirmation:** sidebar and Replay assessments inspect saved
  workflow evidence. They do not replay actions, rerun jobs or certify business outcomes.
- **Harness diagnosis and trials:** recurring failures inform proposals under
  existing activation gates; optional schema compaction remains a development trial,
  not measured live savings or automatic model promotion.
- **Complete daily upload coverage:** weekly recap preparation includes every
  selected daily upload, including longer recordings, with source-bound cache identities.
- **PDF and payment safeguards:** tenant-owned inputs protect PDF editing,
  inspection and header images; mission payment association preserves exact metadata,
  parent/session scope and refund identity without relaxing existing approval gates.
- **Coding documentation:** verified code guides descriptive conventions, never
  overrides security, tenant isolation or current owner authority. Agents report
  encountered inconsistencies instead of rewriting unrelated working code.
- **Scoped readiness:** source-bound regression, type, surface, domain and build
  checks are distinct from a complete tenant audit or permission to publish.
  See the [November source reconciliation](docs/platform-update-2026-11-04.md).

**429 registered tools · 386 publicly documented tools · 18 personas · 68 platform
skills · 152 active capabilities · 204 declared / 287 live development tables ·
914 platform indexes · 108 curated models · 41 governance rules.**
These are dated development measurements, not production telemetry.

Recent source additions include an eight-document **AI Stack Decision Review**
owner workspace in Income Opportunities, phone-width wrapping and vertically
stacked comparisons, company-package continuation/review work, chat-disconnect
and quota recovery, Gmail reconnect navigation, and resumable audit continuity.
The proposed $350 manual pilot is not a live checkout, automatic fulfillment
service, or validated customer offer.

This release also refuses disabled tenants on API-key and cached identity paths
and pins app-side safe-fetch connections to validated addresses on each redirect.
Focused offline tests cover these corrections. The wider tenant audit remains
degraded/incomplete; no whole-app security certification is claimed.

See the [complete public tool catalog](docs/tools.md),
[persona reference](docs/personas.md), [generated totals](docs/CURRENT_PLATFORM_TOTALS.md)
and [current update/review](docs/platform-update-2026-10-31.md).
Trusted-only tools are intentionally absent from the public index; forks require
their own credentials, entitlement and runtime verification. Source synchronization
does not publish the live website. Older dated notes below are historical.

[![CI](https://github.com/Huskyauto/VisionClaw-Agent-Public-Release/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Huskyauto/VisionClaw-Agent-Public-Release/actions/workflows/ci.yml)
[![Stars](https://img.shields.io/github/stars/Huskyauto/VisionClaw-Agent-Public-Release?style=social)](https://github.com/Huskyauto/VisionClaw-Agent-Public-Release/stargazers)
[![Live demo](https://img.shields.io/badge/live%20demo-agenticcorporation.net-2ea44f)](https://agenticcorporation.net)
[![Docs](https://img.shields.io/badge/docs-FORK--SETUP.md-blue)](FORK-SETUP.md)
[![Roadmap](https://img.shields.io/badge/roadmap-public-purple)](ROADMAP.md)

### ▶ Watch the 84-second demo

A narrated walkthrough of the **live** platform — every frame is a real page from the running app (counts match [`docs/CURRENT_PLATFORM_TOTALS.md`](docs/CURRENT_PLATFORM_TOTALS.md)).

[![Watch the VisionClaw demo video](docs/assets/demo-poster.jpg)](https://github.com/Huskyauto/VisionClaw-Agent-Public-Release/releases/download/demo-v1/visionclaw-demo.mp4)

> Click the image to play/download the MP4 (1080p, ~12 MB, hosted as a release asset).

### The Self-Hosted AI Operating System for Agencies & Operators

**An open-source, multi-tenant AI agent workspace — documents, research & workflows. Built for agencies, operators, and founders who want an always-on AI operations team they own and host themselves: your keys, your database, your infrastructure. No per-seat SaaS, no vendor lock-in.**

**Created by Robert Washburn** | huskyauto@gmail.com | [Live demo: agenticcorporation.net](https://agenticcorporation.net)

> Not affiliated with the unrelated AR/wearable "VisionClaw" project. This is the AI agent platform.

> **Reviewing this repo (human or AI)?** Start with [`docs/FOR-EXTERNAL-REVIEWERS.md`](docs/FOR-EXTERNAL-REVIEWERS.md) — auto-regenerated at every mirror build with current code-shape facts and deliberate architecture decisions. Current machine-readable release metrics are in [`docs/release-facts.json`](docs/release-facts.json), with the readable rendering in [`docs/CURRENT_PLATFORM_TOTALS.md`](docs/CURRENT_PLATFORM_TOTALS.md).

---

## ⚠️ Autonomous Pipelines Disclaimer (please read before forking)

VisionClaw ships several **autonomous decision pipelines** — the multi-model jury (`jury_triage`), the Agentic CI Self-Healer, and downstream implementer hooks. In this public release these pipelines are **safe-by-default**:

- **Auto-apply is OFF.** The jury votes and writes a human-readable decision log for your review, but it does **not** automatically queue fixes for code-mutation or apply verdicts to your codebase.
- **To opt in**, set `JURY_AUTOAPPLY=1` in your environment. This enables the implementer-pickup seam (`data/jury-decisions/queue.json`). Only enable this if you have read the code, understand the risk model, and have your own test/rollback discipline in place — autonomous code-mutation can corrupt data, break auth, leak secrets, or commit broken code if your guardrails aren't set up.
- **No warranty.** This project is provided AS-IS under its open-source license. The maintainers, contributors, and any platform hosting the source (including Replit) are not responsible for outcomes when you enable autonomous pipelines in your own deployment. The defaults are deliberately conservative; if you change them, you own the consequences.
- **Reporting:** if you find a safety bug in the gated-off default path (i.e. something autonomous happens without `JURY_AUTOAPPLY=1`), please open a GitHub issue or email huskyauto@gmail.com.

---

## What Is This?

VisionClaw Agent is an open-source, multi-tenant AI platform where 18 specialized agents work together to produce real deliverables — research reports, legal documents, financial models, marketing campaigns, slide decks, spreadsheets, and PDFs.

Instead of a single chatbot, you get a full agent workforce. Give it a task. The right agent picks it up, selects the right tools, coordinates with other agents when needed, and delivers a finished result. Every decision is traceable, every action is governed, and every integration degrades gracefully when not configured.

**Fork it. Configure your API keys. Deploy. You have an AI operations team.**

**The app runs with just one LLM key and a Postgres database.** Everything else — email, payments, voice, Drive — is optional and appears automatically when you add the key.

**Earlier source update — R137+sec (October 19, 2026): Business pilots, company report packages and evidence-first operations.** Owner-only health/re-scan, release, governance and cost/routing pilots; read-only website readiness; sourced company reports with required audio; private alert logs; receipt-backed delivery checks, outcome-first briefings and video packaging. Private report packages are excluded from generic tenant file access. [Feature/access matrix](docs/platform-update-2026-10-19.md). Forks need their own credentials, entitlements and configuration. Focused live pilot verification is not universal certification; GitHub synchronization is not website publication.

The retained November 19 application inventory covered 1,644 source modules in `client/src`, `server` and `shared`; that module inventory was not rerun for this census. Not every component is a standalone route. **430 total registered tools · 386 public documented tools · 68 total skills · 152 active capabilities · 18 personas · 204 declared / 287 live development tables · 41 governance rules · 914 platform indexes · 108 curated AI models · 6 AI providers · 6 deployment targets.** These platform counts are the December 26 **development evidence snapshot**, not live production telemetry. The public tool index deliberately excludes trusted-persona-only tools. Current release facts: [`docs/release-facts.json`](docs/release-facts.json). Browsable indexes: [`docs/tools.md`](docs/tools.md) · [`docs/personas.md`](docs/personas.md).

### October 9–14 source updates

- **Treasury:** owner-only historical stock/crypto paper replays, explicit fees/slippage, frozen strategy presets and persisted benchmark evidence. No real-money orders, broker connection or profitability certification.
- **AgentID:** optional agent sign-in with OIDC validation, state/nonce/PKCE, session rotation and token-expiry enforcement. Agents receive non-admin trial scope. Human sign-in remains available; full authenticated production lifecycle verification is not claimed.
- **Robert:** personal/emotional-life specialist with private tenant context. Shared installation defaults contain no private owner history; persona synchronization preserves names and environment-local identities.
- **Model evidence and cost controls:** requested, resolved and provider-reported models are distinct. Routine/demanding owner model preferences retain authorized fallbacks. CheaperInference is an opt-in paid owner fallback with shared $20 UTC-day reserve-before-spend accounting; it is not an application-wide daily limit, a free lane or permission to change all users' routing.
- **Conversation recovery:** progress-based stream deadlines, correction-aware compaction, recent-context budgeting, fenced approval leases and advisory history comparisons. No automatic opaque-action replay or new paid retries.
- **Account/file boundaries:** tenant-bound storage/Drive operations, owner-only voice configuration with UI masking, scoped watchdog/approval evidence and content-bound verifier snapshots. Production verifier success and capacity remain unverified.
- **Advisory coordination:** Muse's owner outbox/poll workflow is partial; queueing is not delivery proof. A Cue/Felix setup document is not a new active integration or verified cross-conversation reply channel.
- **Portable builds:** public npm tarballs, Node 22.22+, explicit public-test classification and sanitized append-only mirror updates. Research material is tested before adoption: REA informed an AST import check, while REA runtime installation, HERMES and permanent worktree swarms remain unimplemented.

[Full feature/status matrix and source-folder guide](docs/platform-update-2026-10-14.md). Owner integrations are optional; forks must supply their own services. Historical release notes below remain historical.

**R136.1 development pilot:** Treasury adds owner-only historical stock/crypto paper replays
with Bitcoin/Ethereum/Solana choices; frozen trend/reversion/breakout/rolling-RSI presets, measured costs/returns, next-open fills, matched benchmark
and optional Jev shadow/model interpretation. No real orders, broker connection,
automatic strategy promotion or promised profitable trading.

### Earlier October 4–8 source improvements and their limits

- **Owner juries across topics:** subscription-first recovery preserves successful answers and seat-owned evidence. Explicit model identity contracts remain pinned; failed seats do not become fake successes. Standard Compute supplies bounded pinned-model fallback, not an opaque smart-routing verdict. Native paid exceptions require separate authority and conservative reservations; account quotas are finite.
- **Chat-only GitHub Copilot:** official SDK, trusted owner-authored question, fresh isolated subprocess, shared 20-attempt daily quota, one concurrent request and 120-second deadline. No file/shell/MCP tools, ambient customer context, retries, provider fallback or default-model changes. Forks configure their own GitHub subscription access.
- **Haiku 5.5 content repurposing:** fixed medium effort for the existing eligible paid operation, with tenant admission and observed-usage accounting. Drafts do not automatically publish or schedule. Global model routing and automatic effort selection are unchanged.
- **Model availability:** Muse Spark 1.3 is registered with context and token rates; saved 1.1 selections retain accounting. The existing 04:30 UTC daily OpenRouter sync watches official text-only Beam listings and persists validated rates with adoption. Beam is not currently available; catalog discovery is not inference, quality or flat-rate entitlement proof.
- **Evidence-first income discovery and CI:** candidate-owned quotations/URLs distinguish observations from proposals; insufficient evidence stays incomplete. REA informed the existing parser-based domain-boundary gate, not a new installed toolkit.
- **Security maintenance:** global skill-prompt export is owner-only; Beam token costs survive adoption/restart. Compatible dependency patches address identified advisories, including proxy-address handling. Existing Drive ownership guards were verified; the initial contrary allegation was withdrawn. See [review scope, results and remaining gaps](docs/reviews/2026-10-08-app-review.md), not a blanket security certification.
- **Privacy and ownership:** tenant checks precede upload completion, subagent inspection and schedule changes. Drive operations require trusted ancestry and verified file bytes; HTTP file authorization shares one canonical identity with static serving. Exact tool rosters survive model recovery paths.
- **Memory and anonymous chat:** bounded pre-inference judgments can skip optional memory work; uncertainty preserves the existing path. Public chat excludes private retrieval, skill prompts and tools, with atomic daily admissions and capped responses.
- **Durable recovery:** weekly-maintenance work uses fenced leases and explicit mail outcomes; video recovery retains ownership and heavy-work capacity. Replay checks artifact paths, freshness and grading/archive evidence rather than guessing success.
- **Owner-only planning and diagnostics:** opportunity filing, on-hold offer concepts, knowledge-quality reporting, prior-research revisit, read-only MCP project briefs, and verifier memory diagnostics. These do not activate sales, outreach, autonomous customer fulfillment, or a completed verification.
- **Owner-Felix API/A2A routing:** **GPT-5.4** is pinned to Replit's managed OpenAI transport for this ingress only. Other tenants, personas and ordinary interactive chats are unchanged. Managed inference can consume account credits; a flat/local cost label is not billing proof.
- **Evidence before adoption:** cross-case trials retain negative results. A rejected offline AI-Newton candidate did not replace the runtime evaluator.

**Unresolved readiness gates:** the proposed aggregate $20 daily metered-AI authority is **not enforced application-wide**. Production verifier completion, production schema parity, fresh source-bound tenant-audit evidence, external collaborator instructions and post-publish replay require separate verification. A Git repository backs up tracked source—not secrets, databases, uploads or ignored workspace configuration. Forks must configure their own services; sanitized source is not a configured clone of the hosted instance.

---

## Who is this for?

- **Agencies** — give every client a multi-agent operations team without burning headcount.
- **Operators & founders** — replace 5-10 SaaS subscriptions with one agent workforce you own.
- **Solo entrepreneurs** — run a research / content / sales / finance team of one.
- **Research teams** — a real testbed for multi-agent orchestration, AHB safety layers, and tool governance.

## What can it actually do?

Out of the box, ask it to:

- Research a market, build the comparison spreadsheet, ship the PDF
- Draft a proposal, contract, or pitch deck (with vision-graded slide art)
- Analyze a contract for risk across 9 regulatory frameworks
- Run a deep research sweep across arXiv / HN / Reddit / press releases
- Build a financial forecast with charts and exec summary
- Plan a content calendar, generate the posts, schedule them
- Send invoices, track CRM, run an outreach sequence
- Produce a YouTube long-form or Short, end to end (script → render → upload)

Every deliverable lands as a real file (PDF, XLSX, PPTX, MP4, MP3) in Google Drive or local storage — not a chat transcript.

## 60-second quickstart

```bash
git clone https://github.com/Huskyauto/VisionClaw-Agent-Public-Release.git
cd VisionClaw-Agent-Public-Release && npm install
export DATABASE_URL="postgresql://localhost/visionclaw"
export SESSION_SECRET="$(openssl rand -hex 32)"
export OPENAI_API_KEY="sk-..."   # or ANTHROPIC_API_KEY
npm run dev                      # http://localhost:5000
```

That's it. The platform auto-creates the schema, seeds 18 personas + 41 governance rules, and redirects you to `/setup`. First account becomes admin.

Don't want to run it locally? Look at the **live deployment**: [agenticcorporation.net](https://agenticcorporation.net).

## Architecture at a glance

Internal chat and governed tool execution use the safety and policy layers below.
External scoped MCP tools have their own authorization boundary. Tenant filters
are required on tenant-owned data, but coverage is still being audited; database
RLS is staged and is not established as universal production enforcement.

```mermaid
flowchart TB
    U["User / Autonomous loops<br/>(heartbeat · scheduled tasks · self-repair)"] --> CE["Chat Engine (SSE)"]
    CE --> SAFETY

    subgraph SAFETY["Safety layers on governed internal execution"]
        direction TB
        IG["Intent gate<br/>(fail-OPEN, logged)"] --- DP["Destructive-tool policy<br/>(fail-CLOSED)"]
        RG["Outbound redaction gate"] --- TC["Tenant context<br/>(AsyncLocalStorage)"]
    end

    SAFETY --> CEO["CEO orchestrator (Felix)"]
    CEO --> ROUTER["Agent Router"]
    ROUTER --> P1["Specialist personas<br/>(Engineer · Writer · Research · Finance · Legal · …)"]
    ROUTER --> P2["Imported Claude Code agents<br/>(runtime adapter)"]

    P1 --> TOOLS
    P2 --> TOOLS

    subgraph TOOLS["Tool layer — 430 total registered tools"]
        direction TB
        T1["File I/O · web · email · LLM · payments · drive"]
        T2["TNR snapshots — supported recovery, not reversal of every side effect"]
        T3["Tracing spans — parent-linked causality tree"]
        T4["Admission control — priority pool + rate limits"]
    end

    TOOLS --> DB[("PostgreSQL + pgvector<br/>tenant-scoped queries; audit and RLS rollout incomplete")]
```

<details>
<summary>Plain-text version of the same diagram</summary>

```
                          ┌────────────────────────────────────────┐
                          │  AHB safety layer (intent + policy)    │
                          │  • intent gate (fail-OPEN, logged)     │
                          │  • destructive-tool policy (fail-CLOSE)│
                          │  • outbound redaction gate             │
                          │  • tenant-context (AsyncLocalStorage)  │
                          └─────────────┬──────────────────────────┘
                                        │  governed internal dispatch
                                        ▼
   User ──▶ Chat Engine (SSE) ──▶ CEO (Felix) ──▶ Agent Router ──┐
                                                                 │
        ┌────────────────────────────────────────────────────────┤
        ▼                ▼                ▼                ▼     ▼
   Specialist       Specialist       Specialist        ...   Imported
   persona          persona          persona                 Claude Code
   (Forge,          (Scribe,         (Neptune,               agents (with
    Engineer)        Writer)          Research)              runtime adapter)
        │                │                │                       │
        └──────┬─────────┴────────────────┴───────────────────────┘
               │  tool dispatch (430 total registered tools)
               ▼
   ┌──────────────────────────────────────────────────────────────┐
   │  Tool layer: file I/O · web · email · LLM · payments · drive │
   │  • TNR snapshots: supported recovery, not universal undo    │
   │  • Tracing spans (R101) parent-linked into causality tree   │
   │  • Admission control (R102) priority pool + rate limit       │
   └──────────────────────────────────────────────────────────────┘
               │
               ▼
   PostgreSQL + pgvector (tenant-scoped queries; coverage/RLS rollout incomplete)
```

</details>

Browse the full lineup: [tools index](docs/tools.md) · [personas index](docs/personas.md).

---

## Tested & CI-protected

This is not vibe-coded. Every push validates the complete public-test manifest and runs environment-appropriate GitHub Actions suites. The public `npm test` command is a small mirror-smoke contract, not a claim that every classified test runs locally; database and integration suites run only in provisioned CI, while browser/special and source-only checks remain visibly classified for manual review. **Note:** the public-mirror CI workflow at `.github/workflows/ci.yml` is preserved on every snapshot since 2026-05-06 (HyperAgent review followup). Counts and badges below reflect what actually runs on the public mirror; for live source-of-truth platform metrics, see [`docs/CURRENT_PLATFORM_TOTALS.md`](docs/CURRENT_PLATFORM_TOTALS.md).

| Gate | What it proves | Status |
|---|---|---|
| `build` | Production bundle compiles end-to-end | ✅ hard gate |
| `security-tests` | **158 tests across 16 files in 6 categories** — SSRF/DNS-rebinding, admin auth, recipe validation + atomic writes, webhook signatures, trigger rate-limit, tenant isolation, conversation IDOR, background-queue durability + reclaim boundaries, destructive-command rails (the deny-list that blocks `db:push --force`, `DROP TABLE`, `git push --force`, `rm -rf /`, etc.), LLM cost-rate-card correctness, tool-dispatch contract, **tenant-context hardening** (41 tests — the strict `tenantScope()` storage helper that rejects every fail-open shape, the `STRICT_TENANT_CONTEXT` env flag with `assertTenantContext()` runtime guard, and end-to-end propagation through chat → assertTenantContext → step-ledger → AsyncLocalStorage → recordExecution with a live-DB persist round-trip; full source paths and call-site line numbers in [`docs/EVIDENCE.md`](docs/EVIDENCE.md)) | ✅ hard gate |
| `docker` | Multi-stage image builds, container boots clean, `/healthz` returns 200 | ✅ hard gate |
| `typecheck` | `tsc --noEmit` — tracked and burning down | informational |
| `silent-failure-hunter` | Greps `server/` + `shared/` for the silent-failure shapes that bit us before (`tenantId ?? 1`, default-1 params, log-and-swallow catches, literal-secret fallbacks); uploads the full scan report as a 30-day workflow artifact on every PR | informational |
| `tool-smoke-test` | Staged smoke-test + documentation program across the governed tool catalog (407/407 cataloged verified at last full re-scan; 21 stages of 21; doc-only tools are never auto-invoked); $0 / no LLM / no tenant, one stage per session | **COMPLETE — 407 of 407 cataloged verified · 21/21 stages signed off · 0 flags** (refreshed 2026-07-24) |

Run the supported local mirror smoke contract with `npm test`. The full manifest, CI history, destructive-command deny-list, and silent-failure baseline are in [`docs/`](docs/).

---

## ⚡ Deploy your own copy

| Platform | One-click |
|---|---|
| **Replit** | [Open in Replit →](https://replit.com/github/Huskyauto/VisionClaw-Agent-Public-Release) |
| **Render** | [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Huskyauto/VisionClaw-Agent-Public-Release) |
| **Railway** | [![Deploy on Railway](https://railway.app/button.svg)](https://railway.app/template?template=https%3A%2F%2Fgithub.com%2FHuskyauto%2FVisionClaw-Agent-Public-Release) |
| **Docker** | `docker compose up` — see [FORK-SETUP.md](FORK-SETUP.md) |

After deploy, you'll need a Postgres database with the `vector` extension (Render and Railway can provision one for you), one LLM key (`OPENAI_API_KEY` or `ANTHROPIC_API_KEY`), and a `SESSION_SECRET`. Everything else is optional.

### 🛠 Want it installed for you?

The platform is free and always will be — but standing up a production instance (database, keys, integrations, governance, backups) takes real platform knowledge. I offer a **done-for-you deployment service**: your own instance, on your infrastructure, configured safely by the author.

- **Standard Install — $750**: live in under a week, keys + core integrations wired, governance defaults reviewed with you, live walkthrough, 2 weeks of email support
- **Pro Setup — $1,500**: everything above plus up to 3 custom personas for your workflows, Stripe/multi-tenant setup, automated backups, 30 days of priority support

You own everything — code, data, keys, infrastructure. No lock-in, ever. **Email huskyauto@gmail.com with subject "Deploy"** — tell me your hosting preference and what you want the agents doing. Launch price: first 5 installs at these rates.

<p align="center">
  <img src="docs/images/screenshot-home.jpg" alt="VisionClaw Landing Page" width="800" />
</p>
<p align="center"><em>Landing page with live agent activity feed and command center stats</em></p>

<p align="center">
  <img src="docs/images/screenshot-setup.jpg" alt="VisionClaw Setup Dashboard" width="800" />
</p>
<p align="center"><em>First-run setup dashboard — real-time status of every integration</em></p>

---

## Try These Prompts

Once you're set up, paste any of these into the chat to see the platform in action:

| Prompt | What Happens |
|--------|-------------|
| "Research the top 5 competitors in [your industry] and build me a comparison spreadsheet" | Radar researches, Atlas structures data, exports a formatted .xlsx to Google Drive |
| "Draft a professional proposal for [client name] based on our last conversation" | Scribe pulls context from memory, writes a styled PDF, Proof reviews it for quality |
| "Analyze this contract for risks" *(attach a PDF)* | Luna scans for 20 risk patterns across 9 regulatory frameworks, scores compliance |
| "Create a weekly content calendar for our social media" | Teagan builds a structured plan with post ideas, hashtags, and optimal timing |
| "Give me a financial forecast for Q3 based on current revenue trends" | Cassandra models projections, generates charts, delivers an executive summary |
| "What happened in AI news this week?" | Neptune runs a deep research sweep across arXiv, HN, Reddit, and tech blogs |

---

## 📸 Tour — what you actually see

Real screenshots from the live instance at [agenticcorporation.net](https://agenticcorporation.net).

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/images/tour-hero.jpg"><img src="docs/images/tour-hero.jpg" alt="Landing hero — Hire an AI corporation, not another chatbot" /></a>
      <p align="center"><sub><b>Landing hero</b> — value prop in one line, with three real CTAs.</sub></p>
    </td>
    <td width="50%" valign="top">
      <a href="docs/images/tour-command-center.jpg"><img src="docs/images/tour-command-center.jpg" alt="Historical Command Center screenshot — interface illustration, not current metric or deployment evidence" /></a>
      <p align="center"><sub><b>Command Center</b> — live counts, recent ops with status pills, capability chips.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/images/tour-agent-activity.jpg"><img src="docs/images/tour-agent-activity.jpg" alt="Agent Activity Feed — Neptune, Luna, Cassandra, Scribe, Felix shipping work" /></a>
      <p align="center"><sub><b>Agent Activity Feed</b> — Neptune ships research, Luna runs compliance, Cassandra builds the Excel model, Felix delivers the styled PDF.</sub></p>
    </td>
    <td width="50%" valign="top">
      <a href="docs/images/tour-moa.jpg"><img src="docs/images/tour-moa.jpg" alt="Mixture of Agents — 4 frontier proposers + Opus aggregator" /></a>
      <p align="center"><sub><b>Mixture of Agents</b> — 4 frontier proposers (Sonnet · GPT-4.1 · Gemini 2.5 Pro · DeepSeek Reasoner) feed a Claude Opus aggregator for ensemble-quality answers.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/images/tour-code-proposals.jpg"><img src="docs/images/tour-code-proposals.jpg" alt="Gated Code Proposals — shadow verifier in a git worktree" /></a>
      <p align="center"><sub><b>Gated Code Proposals (R25)</b> — nightly research generates real edits; a shadow verifier compiles each in an isolated git worktree before any human reviewer sees it.</sub></p>
    </td>
    <td width="50%" valign="top">
      <a href="docs/images/tour-glasses.jpg"><img src="docs/images/tour-glasses.jpg" alt="Glasses Gateway — Meta Ray-Ban + Gemini Live" /></a>
      <p align="center"><sub><b>Glasses Gateway</b> — Meta Ray-Ban smart glasses stream POV video and audio to a tenant-isolated gateway with sub-second voice replies via Gemini Live.</sub></p>
    </td>
  </tr>
</table>

---

## Platform at a Glance — December 4 Development Evidence

> This is the dated development snapshot, not live production telemetry. Evidence date: December 4. Counts agree with [docs/release-facts.json](docs/release-facts.json) and [docs/CURRENT_PLATFORM_TOTALS.md](docs/CURRENT_PLATFORM_TOTALS.md).

| Metric | Count |
|--------|-------|
| AI Agents (Personas) | 18 |
| Tools (total registered) | 429 |
| Tools (public documented) | 386 |
| AI Models in Core Registry | 107 curated |
| Daily Catalog Discovery | 1000+ models scanned on OpenRouter |
| AI Providers | 6 (OpenAI, Anthropic, Google, xAI, OpenRouter, Perplexity) |
| Governance Rules | 41 |
| Corporate Operation Scaffolds | 75 |
| Corporate Departments | 12 |
| Skills | 68 total (63 DB-seeded skills + 5 platform agent skills) |
| Frontend Page Components | 115 (plus one page-data module; not all standalone routes) |
| API Endpoints | 300+ |
| Database Tables | 204 declared / 287 live development |
| Platform Indexes | 909 (630 non-PK) |

---

## How It Works

```
  User Request
       │
       ▼
┌──────────────────┐     ┌─────────────────────────────┐
│   Chat Engine    │────▶│   Agent Router              │
│  (SSE streaming) │     │   picks best agent for task  │
└──────────────────┘     └──────────┬──────────────────┘
                                   │
                    ┌──────────────┼──────────────┐
                    ▼              ▼              ▼
              ┌──────────┐  ┌──────────┐  ┌──────────┐
              │  Felix   │  │ Minerva  │  │ Neptune  │  ... 18 agents
              │  (CEO)   │  │(Strategy)│  │(Research)│
              └────┬─────┘  └────┬─────┘  └────┬─────┘
                   │             │              │
                   ▼             ▼              ▼
            ┌─────────────────────────────────────────┐
            │     430 Total Registered Tools          │
            │  Search · Write · Build · Analyze ·     │
            │  Email · Pay · Generate · Research       │
            └──────────────────┬──────────────────────┘
                               │
              ┌────────────────┼────────────────┐
              ▼                ▼                ▼
        ┌────────────┐   ┌────────────┐   ┌────────────┐
        │ PostgreSQL │   │ Google     │   │ 6 AI       │
        │ + pgvector │   │ Drive      │   │ providers  │
        │ D204/L287  │   │ storage    │   │ 108 curated │
        └────────────┘   └────────────┘   └────────────┘
```

Database diagram: D = declared tables; L = live development tables. Counts use the October 19 evidence snapshot, not live production telemetry.

**Example flow:** You say "Research competitor pricing and build me a comparison spreadsheet."
1. The **Chat Engine** routes to **Felix** (CEO) who sees this needs research + document production
2. Felix spawns **Radar** (Intelligence) to research competitors and **Atlas** (Metrics) to structure the data
3. Radar uses web search and scraping tools, deposits findings into the knowledge base
4. Atlas pulls findings, builds a formatted Excel spreadsheet, uploads to Google Drive
5. You get back a summary with a download link — no manual steps

---

## The 18-Agent Team

Every agent has a defined role, personality, skill set, and operating rules. They work independently or collaborate through orchestration engines.

| Agent | Role | What They Do |
|-------|------|-------------|
| **VisionClaw** | Personal Assistant | Default conversational agent — handles general tasks, delegates complex ones |
| **Felix** | CEO / COO | Revenue strategy, task orchestration, multi-agent DAG decomposition |
| **Forge** | Staff Engineer | Code execution, engineering standards, infrastructure, security review |
| **Teagan** | Content Marketing | Social media strategy, content calendars, brand voice, ad copy |
| **Blueprint** | Innovation Lead | Skill creation, tool learning, self-improvement, capability expansion |
| **Chief of Staff** | Operations Director | System health monitoring, task routing, scheduling, daily operations |
| **Scribe** | Content Creator | Long-form writing, editing, SEO content, documentation, blog posts |
| **Proof** | Quality Reviewer | Proofreading, fact-checking, QA, content review, accuracy scoring |
| **Radar** | Intelligence Analyst | Market intelligence, competitive analysis, trend tracking, OSINT |
| **Neptune** | Deep Research | Academic analysis, overnight autonomous research, multimedia deep dives |
| **Apollo** | Revenue & Pipeline | Sales outreach, lead qualification, pipeline management, CRM |
| **Atlas** | Metrics & Reporting | Analytics, dashboards, KPI tracking, data visualization |
| **Cassandra** | CFO | Budgets, forecasting, P&L modeling, financial analysis |
| **Luna** | Legal & Compliance | Contract review, regulatory compliance, risk assessment, legal drafting |
| **Minerva** | Strategic Planner | Plan-of-record drafting, decision-theory analysis, Felix approval-loop partner; closes the auto-apply → strategic-plan loop for the proactive self-healing engine (R63) |
| **Robert** | Personal & Emotional-Life Specialist | Long-term personal context, journaling, emotional check-ins, pattern recognition, and practical next actions |
| **Hermes** | Growth Hacker | Acquisition experiments — pre-registered hypotheses, weekly launch/readout cycles, CAC-per-channel scoreboard, kill/scale decisions |
| **Echo** | UX Researcher | Voice of the user — grounds product decisions in real user needs, time-to-insight, closed feedback loops |

---

## Feature Overview

### AI & Intelligence

- **108 Curated AI Models in the Development Registry** with configured routing across supported providers. Bring your own provider credentials — availability and billing are governed by provider and account terms, not a promise of universally free inference.
- **Adaptive Model Discovery (R73)** — a daily background task scans OpenRouter's full catalog of 1000+ models, tier-classifies each by completion price (reasoning / powerful / balanced / fast), probes the Replit gateway for new releases, and emails the owner a ranked digest of new models worth adding to the registry. Hard caps prevent inbox spam (10 alerts/run max), lifetime dedupe prevents re-alerts, and silent days mean nothing changed.
- **Streaming Responses** via Server-Sent Events (SSE) — real-time token-by-token output
- **Thinking Mode** — explainable reasoning with decision traces for complex problems
- **Model Failover** — automatic fallback to healthy providers when one goes down
- **Context Window Management** — automatic conversation compaction that preserves every fact before summarizing
- **Cost Ledger with Token Telemetry** — every byte across every provider boundary is tracked in a per-tenant cost ledger; orchestrator bills callers automatically via `onTokenUsage` callbacks with row-level pg_advisory locks preventing double-counting

### Document & Content Production

- **PDF Reports** — executive-quality styled PDFs with cover pages, branded headers/footers, charts, and tables
- **Word Documents (.docx)** — professional documents with formatting, headers, and styles
- **Excel Spreadsheets (.xlsx)** — auto-formatted workbooks with formulas and conditional formatting
- **Google Slides** — automated presentation generation delivered to Google Drive
- **Charts & Diagrams** — Recharts visualizations and Mermaid.js diagrams rendered to PNG
- **PDF Form Filling** — fill existing PDF forms programmatically
- **Invoices** — professional invoices with line items, taxes, and branding

### Research & Intelligence

- **Autonomous Overnight Research** — configurable research programs that run autonomously, with LLM-judged experiment scoring and auto-deposit of findings into your knowledge base
- **Web Search** — powered by Perplexity with Wikipedia and Jina fallbacks
- **Deep Web Scraping** — Firecrawl integration for full-site crawling and markdown extraction
- **Trend Research** — parallel scanning across Reddit, Hacker News, Polymarket, and X/Twitter
- **Competitive Intelligence** — automated competitor analysis with structured output

### Memory & Knowledge

- **Semantic Memory Palace** — hierarchical memory organized by Wing and Room with three-tier recall (Hot/Warm/Cold)
- **Zero-Loss Compaction** — full pre-compaction transcripts archived and recoverable; every fact extracted before conversation summarization
- **Vector Knowledge Base** — RAG-powered knowledge retrieval with MMR diversity re-ranking
- **Temporal Knowledge** — subject-predicate-object facts with time validity tracking
- **Dialectic User Modeling** — three internal agents (Deriver, Dialectic, Dreamer) progressively build a profile of each user from conversations

### Multi-Agent Orchestration

- **Crews** — agent teams with defined roles, goals, and backstories working toward a shared objective
- **Flows** — event-driven workflow pipelines that chain agent actions
- **Minds** — 4-role deliberation system (Proposer, Critic, Synthesizer, Judge) for complex decisions
- **Auto-Orchestration** — the COO automatically decomposes complex requests into DAG task graphs and delegates to specialists
- **Subagent Spawning** — agents can spawn child agents for sub-tasks with full tool access
- **Chain of Debates** — multi-persona deliberation where 3-6 specialists argue complex questions from different perspectives

### Communication & Integrations

- **Email** — built-in email server with tenant-specific inboxes, send/reply, and notification handling
- **WhatsApp** — full bot integration for sending/receiving messages and approval workflows
- **Telegram** — bot integration for external interaction
- **Discord** — bot integration for team communication
- **Google Workspace** — Gmail, Calendar, Sheets, Docs, Slides, and Contacts integration
- **Google Drive** — primary storage for generated deliverables; every project gets a dedicated Drive folder with automatic backup

### Payment Processing

- **Stripe** — subscription management, checkout sessions, usage billing, and customer portal
- **Stripe Connect** — tenants can connect their own Stripe accounts for white-label payment processing
- **Coinbase Commerce** — cryptocurrency payments via hosted checkout
- **Coinbase CDP** — on-chain wallet management and balance checks
- **Usage Metering** — token tracking and feature access limits tied to billing tiers

### Voice & Media

- **Text-to-Speech** — ElevenLabs integration with 23+ voice profiles
- **Voice Conversations** — real-time voice input/output with configurable wake words
- **Image Generation** — DALL-E and Replit AI image generation
- **Video Production** — scene-based MP4 pipeline with parallel TTS, Ken Burns motion, 25+ transitions, and background music

### Project Management

- **Project Brain** — filing cabinet system linking conversations, files, notes, and Google Drive assets to projects
- **Scheduled Tasks** — cron-like automation for recurring agent work
- **Activity Logging** — comprehensive system-wide activity tracking
- **Agent Board** — visual overview of all agent activities and status

### Governance & Safety

- **41 Governance Rules** — built-in rules controlling agent autonomy and behavior
- **Process Governor** — enforces execution limits and approval requirements
- **Trust Engine** — evaluates safety and reliability of tool calls; high-risk actions require human approval
- **Prompt Injection Scanner** — detects and blocks malicious injection attempts
- **3-Layer Failure Recovery:**
  1. Self-correction retry with adjusted parameters
  2. Lean mode fallback to a lighter model on overload
  3. Backup agent reroute to mapped specialist
- **5-Part Failure Transparency** — when recovery can't fully succeed, the user is told what failed, why, what was tried, what succeeded, and what they should know
- **Critique Agent** — every response auto-evaluated on accuracy, completeness, relevance, and clarity (scored 1-10); low scores trigger auto-refinement

### Multi-Tenant Architecture

- **Full Tenant Isolation** — each tenant has separate conversations, memory, projects, files, settings, and billing; isolation extends to background services so the heartbeat engine's working memory, knowledge writes, daily notes, task list, and activity logs are all tenant-scoped at the storage layer
- **Per-Tenant WhatsApp/Email/Payment** — communication and payment channels isolated by tenant
- **Encryption at Rest** — Telegram bot tokens and WhatsApp/Baileys session credentials are encrypted with AES-256-GCM via a key derived from `SESSION_SECRET`; backward-compatible with legacy plaintext rows so existing installs auto-upgrade on first write
- **Team Management** — invite users, manage roles, and control access
- **API Keys** — per-tenant API key management for external integrations

### Developer & Admin Tools

- **Settings Dashboard** — comprehensive admin panel with tabs for General, Payments, Integrations, Voice, Tools, Security, Data, and Tenants
- **Diagnostics** — stuck task detection, health monitoring, provider latency testing
- **Heartbeat Engine** — system health monitoring with configurable check intervals
- **Auto-Tuner** — autonomous performance optimization that runs daily
- **Webhook System** — inbound/outbound webhook triggers for external automation
- **MCP Server** — Model Context Protocol server for AI tool integration
- **Backup & Restore** — automated daily backups to Google Drive with manual export/import
- **Vault** — secure credential storage for sensitive data

---

## Technical Stack

| Layer | Technology |
|-------|-----------|
| **Frontend** | React 18, TypeScript, Vite, TailwindCSS, shadcn/ui, Wouter, TanStack Query v5 |
| **Backend** | Express.js, TypeScript, Node.js 22.12+ |
| **Database** | PostgreSQL with pgvector extension, Drizzle ORM |
| **AI Routing** | OpenAI, Anthropic, Google Gemini, xAI Grok, OpenRouter, Perplexity |
| **Real-time** | Server-Sent Events (SSE) for streaming |
| **Auth** | Email/Password with HMAC-SHA256, Admin PIN, Replit OAuth, Google OAuth |
| **Validation** | Zod schemas with drizzle-zod integration |
| **Security** | Helmet, CSRF protection, rate limiting, injection scanning |
| **File Storage** | Google Drive (primary), local uploads (fallback) |
| **Payments** | Stripe, Coinbase Commerce, Coinbase CDP |
| **Voice** | ElevenLabs TTS (23+ voices) |
| **Search** | Perplexity, Firecrawl, Jina, Wikipedia |

---

## Repository Structure

```
android/
  VisionClawCompanionApp/     # Meta AI Glasses Android Companion App v3 (Kotlin, Gemini Live foreground service)
client/                       # React frontend
  src/
    pages/                    # 40+ route pages (landing, dashboard, privacy, playbook-builder, model-trials, ...)
    components/               # Reusable UI components (shadcn/ui, sidebar, release surfaces)
    data/                     # Structured changelog data (updates.json)
    hooks/                    # Custom React hooks
    lib/                      # Utilities, query client, API helpers
server/                       # Express backend
  chat-engine.ts              # Core AI conversation engine with streaming
  providers.ts                # Multi-provider routing (GPT-6 Luna workhorse, Claude 5.6 jury/reasoning, Gemini, xAI)
  moa.ts                      # Standing 3-lane frontier jury & polarity/steelman synthesis
  tools.ts                    # Legacy tool facade + dispatcher (strangler-fig split in progress)
  tools/                      # 430 total registered tools — per-domain modules (70+ domains) + shared middleware
    domains/                  # crm, finance, media, legal, knowledge, delivery, governance, ...
    middleware/               # Extracted dispatch middleware (policy, telemetry, tenant seam)
  daily-ai-insights/          # Shared daily research exchange, review, recovery, and capped Luna fallback
  lib/                        # Model policies, GPT-6 Luna/6.3 grants & checkpoints, Storefront Drive scope, timeouts, caps
  routes.ts                   # 300+ API endpoints (plus server/routes/ domain route modules)
  site-config.ts              # Centralized env-driven configuration
  seed.ts                     # Database seeding (190 declared / 271 development tables, 41 rules, 18 personas)
  heartbeat.ts                # Background task scheduler with model-catalog sync (R73)
  model-catalog.ts            # Daily OpenRouter catalog scan + gateway probe (R73)
  orchestrator-ledger.ts      # Per-tenant cost ledger with pg_advisory locks (R73.B)
  agent-manager.ts            # Autonomous agent orchestration
  subagents.ts                # Hierarchical agent spawning
  agent-channels.ts           # Internal agent messaging system
  google-drive.ts             # Google Drive integration
  stripe-connect.ts           # Stripe payment processing
  coinbase-commerce.ts        # Crypto payment processing
  whatsapp.ts                 # WhatsApp bot integration
  email.ts                    # Email server and tenant inboxes
  scaffolding.ts              # 75 corporate operation scaffolds
docs/                         # Release facts, platform totals, model/governance contracts (gpt-6-luna.md, gpt-6-3-owner-models.md, ...)
shared/
  schema.ts                   # Drizzle ORM schema (182 declared / 262 live — see docs/CURRENT_PLATFORM_TOTALS.md)
scripts/
  build-public-mirror.sh      # Sanitize and push incremental public release mirror
  clean-for-release.sh        # Sanitize codebase for public release
FORK-SETUP.md                 # Detailed setup instructions
```

---

## Getting Started

### Prerequisites

- **Node.js 22.12+** (or a Replit account)
- **PostgreSQL** database
- **At least one AI provider API key** (OpenAI, Anthropic, Google, or xAI)

### Quick Start

```bash
# 1. Clone the repo
git clone https://github.com/Huskyauto/VisionClaw-Agent-Public-Release.git
cd VisionClaw-Agent-Public-Release

# 2. Install dependencies
npm install

# 3. Set required environment variables
export DATABASE_URL="postgresql://user:pass@host:5432/dbname"
export SESSION_SECRET="$(openssl rand -hex 32)"
export OPENAI_API_KEY="sk-..."   # Or ANTHROPIC_API_KEY, XAI_API_KEY, etc.

# 4. Start the platform
npm run dev

# 5. Open your browser
# Visit http://localhost:5000
# Fresh deploys auto-redirect to /setup
```

### What Happens on First Run

In under 10 minutes, you go from `git clone` to a live dashboard with 18 agents, seeded governance, and a `/setup` checklist that tells you exactly what's configured and what's missing.

1. The database auto-creates all 258 live tables and full index set
2. 41 governance rules and 18 AI personas are seeded automatically
3. You're redirected to the **Setup Checklist** at `/setup` showing what's configured
4. Click **Create Account** — the first account becomes the admin
5. Start chatting — the AI is ready to work

### Environment Variables

See [FORK-SETUP.md](./FORK-SETUP.md) for the complete list. Here's the quick reference:

#### Required

| Variable | What It Does |
|----------|-------------|
| `DATABASE_URL` | PostgreSQL connection string |
| `SESSION_SECRET` | Random string for session encryption |
| One AI key | `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `XAI_API_KEY`, or `OPENROUTER_API_KEY` |

#### Recommended (Branding)

| Variable | What It Does | Default |
|----------|-------------|---------|
| `SITE_PLATFORM_NAME` | Your platform's display name everywhere | `VisionClaw` |
| `SITE_COMPANY_NAME` | Company name for branding | `Your Company` |
| `SITE_OWNER_EMAIL` | Admin contact email | _(empty)_ |
| `SITE_WEBSITE_URL` | Your public URL | _(empty)_ |

#### Optional (Unlock More Features)

| Variable | What It Unlocks |
|----------|----------------|
| `ELEVENLABS_API_KEY` | Voice synthesis (23+ voices, text-to-speech) |
| `FIRECRAWL_API_KEY` | Advanced web scraping and full-site crawling |
| `BROWSERLESS_API_KEY` | PDF generation and browser automation |
| `STRIPE_LIVE_SECRET_KEY` + `STRIPE_LIVE_PUBLISHABLE_KEY` | Payment processing and subscriptions |
| `COINBASE_COMMERCE_API_KEY` | Cryptocurrency payments |
| `GOOGLE_DRIVE_ROOT_FOLDER_ID` | Google Drive file storage and backups |
| `AGENTMAIL_API_KEY` + `AGENTMAIL_INBOX` | Email sending/receiving |
| `TELEGRAM_BOT_TOKEN` | Telegram bot integration |
| `DISCORD_BOT_TOKEN` | Discord bot integration |
| `X_API_KEY` + `X_API_SECRET` + `X_ACCESS_TOKEN` + `X_ACCESS_TOKEN_SECRET` | X/Twitter posting and search |

---

## Graceful Degradation

Features that aren't configured don't break the app — they gracefully disappear:

| Missing Config | What Happens |
|---------------|-------------|
| No email key | Email, WhatsApp pages hidden from sidebar |
| No Telegram token | Telegram page hidden |
| No Stripe keys | Payments page hidden from admin panel |
| No Drive folder | Files saved locally; Drive tools show "not configured" |
| No ElevenLabs key | Voice tools return "not configured" |
| No Firecrawl/Browserless | Scraping tools fall back gracefully |
| No Coinbase keys | Crypto payment features disabled |
| No OAuth client IDs | OAuth connection buttons hidden |

The `/setup` page gives you a real-time checklist showing exactly what's configured and what's not.

---

## Admin Settings

Once logged in as admin, the **Settings** page (`/settings`) gives you control over everything:

| Tab | What You Configure |
|-----|-------------------|
| **General** | Agent name, personality, default AI model, API keys, OAuth connections, billing |
| **Payments** | Stripe/Coinbase integration, pricing plans, subscription tiers |
| **Integrations** | Discord bot, public chat settings, webhooks, system hooks |
| **Voice** | Wake words, text-to-speech provider, voice profiles |
| **Tools** | Browser/search settings, code sandbox, safety limits, rate limiting |
| **Security** | Access PIN, auth health monitoring |
| **Data** | Backup to Google Drive (manual + automated at 3 AM UTC), export/import |
| **Tenants** | Multi-tenant management for agency deployments |

---

## Pages & Navigation

The platform includes 40+ pages organized by function:

**Core:** Home, Chat, Inbox, Email, Projects, Files, Documents

**AI Management:** Personas, Memory, Knowledge, Skills, Skills Marketplace, Agent Board, Agentic Operations

**Intelligence:** Research, Insights, Content Writing, Scheduled Tasks

**Communication:** WhatsApp, Telegram, Discord (with approval workflows)

**Admin:** Settings, Analytics, Activity Logs, Heartbeat, Team, API Keys, MCP, Webhooks, Channel Routing, Payments

**Public:** Landing Page, Architecture Overview, Login/Signup, Legal Pages (Terms, Privacy, About, Contact, Refund)

---

## Agentic Design Patterns

These are the patterns we actually use in daily production — not just research papers:

1. **Parallel Tool Execution** — read-only tools run concurrently via Promise.all; mutating tools execute sequentially for causal ordering
2. **Critique Agent / Self-Correction** — every response auto-evaluated across 4 dimensions (accuracy, completeness, relevance, clarity); scores below 6/10 trigger auto-refinement
3. **Chain of Debates** — 3-6 specialist agents argue complex questions from their domain expertise; synthesizes a recommendation with consensus level
4. **Tree-of-Thought Reasoning** — 2-5 distinct analytical branches evaluated by a meta-reasoning judge for optimal answers
5. **Auto-Orchestration** — complex requests decomposed into DAG task graphs with dependency tracking and parallel execution
6. **Dialectic User Modeling** — three agents (Deriver, Dialectic, Dreamer) progressively understand user preferences and behavior

---

## Deployment

> **Self-hosted only.** You must deploy on your own infrastructure — your own Replit account, your own server, your own Docker host. We do not provide hosting, shared instances, or managed deployments. Every fork runs independently with its own database, API keys, and configuration.

The primary application works on any Node.js 22.12+ hosting:

- **Replit:** Create your own Replit account, import the repo, set secrets in the Secrets panel, hit Run
- **Railway/Render:** Connect your repo, set env vars, deploy
- **Docker:** `docker-compose up -d` — includes PostgreSQL with pgvector, ready out of the box
- **VPS:** Clone, `npm install`, set env vars, `npm run dev`
- **Port:** Serves frontend and backend on a single port (default: 5000)

```bash
git clone https://github.com/Huskyauto/VisionClaw-Agent-Public-Release.git
cd VisionClaw-Agent-Public-Release
cp .env.example .env   # edit with your API keys
docker-compose up -d    # or: npm install && npm run dev
```

---

## About the Name

**VisionClaw Agent** is an independent AI agent platform — not related to the [Intent-Lab/VisionClaw](https://github.com/Intent-Lab/VisionClaw) project (a smart glasses AI assistant for Meta Ray-Ban). This repo is a standalone, self-hosted multi-tenant operations platform. It works with just an LLM provider and PostgreSQL — no external ecosystem required.

---

## Roadmap

Areas under active development:

- **Modularization** — Breaking down large server files (routes, tools) into domain-specific modules for easier navigation and community contribution
- **Type safety** — Incremental migration from `any` types to strict TypeScript interfaces
- **CI/CD** — GitHub Actions pipeline for lint, typecheck, and automated testing
- **Plugin architecture** — Making it easier to add custom tools and agents without modifying core files
- **API documentation** — OpenAPI/Swagger spec for the 300+ endpoints

Community contributions welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Built With

VisionClaw Agent was originally built and hosted on [Replit](https://replit.com) — a collaborative cloud development platform that makes it easy to build, deploy, and share full-stack applications. Replit's integrated environment, managed PostgreSQL, one-click deployments, and AI-assisted development made it possible to go from idea to production-ready platform without managing infrastructure. If you're looking for the fastest way to fork and run your own instance, Replit is a great place to start.

---

## License

The repository source and documentation are licensed under the [MIT License](LICENSE).
That repository-level grant does **not** automatically license every component
that may be used with or referenced by the project: third-party dependencies,
hosted services, provider APIs, generated assets, and separately distributed
plugins retain their own applicable terms. Review the relevant component and
provider terms before redistribution or production use.

---

**Created by Robert Washburn** | huskyauto@gmail.com

---

## Revision History

Brief one-liners. Full play-by-play in [REVISIONS.md](REVISIONS.md).

| Round | Date | Headline |
|---|---|---|
| **R125+155+sec6** | 2026-08-21 | **Immutable harness provenance hardened.** Evaluation and learned runtime-addendum history now records a content-addressed, non-secret configuration fingerprint: typed capture profiles reject arbitrary persisted configuration, composite tenant references prevent cross-customer provenance links, and transactional activation preserves the active addendum if a replacement write fails. Verification: focused manifest tests, typecheck, production build, full 233-suite run, live development-database constraint/index verification, and independent final review. |
| **R125+155+sec5** | 2026-08-19 | **Tenant-isolation hardening now protects identity transitions, automatic analysis, commerce links, and password-reset credentials.** Account changes cancel stale cached work and replace credentials before tenant state is exposed, so delayed bootstrap/CSRF responses and platform retries cannot render or replay a prior customer’s work. Tenant-specific agentic analysis stays tenant-local; catalog/payment-link creation proves mission and outreach-sequence ownership before reuse or Stripe metadata creation; reset links pair their tenant identifier with an opaque 256-bit secret and lookup requires both that tenant and the keyed HMAC. Verification: 30 focused regressions, typecheck, production build, full 232-suite run, wiring audit, browser smoke test, and independent architect plus silent-failure reviews clean. |
| **R125+155+sec3** | 2026-08-19 | **Tenant-isolation audit remediation closes two HIGH findings and one MEDIUM.** Agent-run state changes bind run and tenant identity; automatic memory work is tenant-local, cursor-stable, prompt-bounded, and durable-flush ordered; approval claims record their audit step atomically and interrupted work recovers to a terminal state. |
| **R125+155+sec2** | 2026-08-19 | **Managed DB-skill prompt boundary hardened, agents disagree honestly, and generic videos hold attention more deliberately.** A HIGH was closed across every managed-skill path: unsafe content can no longer enter through alternate admin, marketplace, proposal, seed, or phantom-memory writers and later become a system instruction. One shared fail-closed storage boundary validates creates and locked final-state updates; prompt reads accept only active/enabled records and revalidate them independently; oversized content and demonstrated Unicode/confusable scanner evasions block; a repository guard prevents direct skill-table mutations outside storage. Universal persona guidance now separates emotional validation from endorsing unsupported claims. Generic video planning adds a real curiosity gap, delayed payoff, meaningful progression, and natural non-invented CTAs; the dedicated Built With Bob weekly recap remains unchanged. Verification: 25/25 focused checks, typecheck clean, 63 live skills audited with zero unsafe, two clean independent final reviews. |
| **R125+155+sec** | 2026-08-18 | **Sharper skill focus for every agent, plus a full-platform security review with three fixes.** Every skill handed to an agent is now tagged with its semantic fit to the current request (High/Medium/Low, with an explicitly named skill always winning) — strictly advisory and fail-open, so scoring problems fall back to the prior behavior. A weekly watchdog compares all skills pairwise and flags near-duplicates for merge or prune before they blur agent precision (first run: 70 skills, zero merge-worthy duplicates). The 72-hour security review (two independent passes over all sensitive areas plus every touched file) closed one HIGH — WhatsApp approvals are now locked to the approver's own workspace, closing a cross-tenant approval path on short-code collisions — and two MEDIUMs: evidence-confidence ratings restored end-to-end on research reports, and approval timeouts now honor the configured window instead of a hardcoded 2 minutes. |
| **R125+154** | 2026-08-17 | **One integrity rulebook for every self-improving loop, delivery emails that always carry a backup link, and publishing un-stuck.** A new loop-integrity governance skill (skills 52 → 53, 155 reference surfaces) puts every auto-apply loop — skill optimizer, research engine, jury auto-apply, repair autofix, plan-replay — under one 5-principle evaluator-integrity contract: the improved thing never reaches the judging thing, LLM-reviews-LLM stays advisory, held-out never-seen signals close the metric-gaming channel, quality fails open while safety fails closed, and any gate relaxation must itself pass the audit. Distilled from the AQuA and CUDA Agent papers plus the platform's own verifier-gaming incidents; architect-reviewed with zero corrections. Video and audio delivery emails now carry a permanent Google Drive backup link alongside instant-play whenever a Drive view link is available, and publish reliability was restored (stale auto-added port mappings removed from the deploy config). |
| **R125+153+sec** | 2026-08-14 | **Derived API recipes — watch a site once, then skip the browser — 5 new tools, 4 HIGH closed across 4 architect rounds before ship.** While an agent browses, the platform passively captures the site's own background data calls (per-tenant, in-memory, credentials structurally scrubbed before buffering); one $0-lane call distills them into a saved recipe; replay re-fetches the data browser-free in ~1s via an SSRF-jailed, connection-pinned fetch with every redirect hop re-validated (max 3). Review closed pre-ship: dead capture attach (feature would have silently never worked), redirect SSRF + DNS-rebinding TOCTOU, credential retention in captured bodies, and URL userinfo leakage — plus tenant-scoped re-verify updates and a `DERIVED_API_DISABLED` kill switch across all five tools. Tools 408 → 413, tables 228 → 229, indexes 676 → 679. |
| **R125+152** | 2026-08-13 | **"Best of the best" drafting program + model refresh + 72h review (0 CRITICAL/HIGH, 3 MEDIUM closed).** Paid deliverables draft each section via 3 parallel cheap-frontier models (DeepSeek V4 Pro 0813, GLM-5.2, Gemini 3.7 Flash) + a strong redrafter, fail-open to the free path; the same trio ships platform-wide as the MoA `premium` pool (metered spend owner-only under a daily ceiling). DeepSeek default → V4 Pro 0813; Gemini 3.7 Flash added escalation-only. Review fixes: Gemini 3.7 Flash priced in all three cost maps, ensemble tool description resynced to runtime, pricing/premium-pool regression tests pinned. |
| **R125+151** | 2026-08-13 | **Smarter tool choice from contrast notes + nightly plan pre-warm + Diagram Design skill + research-graph HIGH fix.** Contrastive tool-choice notes (arXiv 2601.12538) teach the router from near-miss tool picks; a nightly pre-warm builds the plan-replay cache before business hours; the Diagram Design skill (MIT, 27 diagram types) reaches all 18 agents; and the research evidence graph got its own `research_evidence_triples` table, fixing a HIGH table-collision finding. Tables 227 → 228, indexes 673 → 676, skills 154 reference surfaces. |
| **R125+150+sec** | 2026-08-11 | **Knowledge retrieval learns from use + flagship Claude models at $0 — 1 CRITICAL + 2 HIGH + 2 MEDIUM closed, every fix verified by a round-2 architect pass.** Every knowledge retrieval now records an access count and last-accessed time, and proven-useful knowledge wins ranking ties — strictly as a tie-breaker, so relevance always dominates. Platform-wide knowledge briefs are finally visible to semantic search. claude-opus-5, claude-opus-4-8, and claude-fable-5 now serve through the flat-rate lane at $0 (live-verified). **CRITICAL:** a failed boot migration can no longer silently break knowledge search — boot verifies the columns exist (schema-scoped) and logs the exact manual fix. **HIGH #1:** a broken search tier can no longer masquerade as 'no results' — a loud DEGRADED signal fires before the fail-open keyword fallback. **HIGH #2:** flat-rate Claude spend was recorded as metered Anthropic spend and counted against the daily circuit breaker — now excluded and ledgered at $0. **MEDIUMs:** permanent schema errors logged once; schema-scoped verification. Gates: type-check clean, wiring audit CLEAN, round-2 architect PASS. |
| **R125+149+sec** | 2026-08-10 | **Whole-project thorough code review — 4 HIGH + 2 MEDIUM closed, every fix verified by a round-2 architect pass.** **HIGH #1:** helper-agent spawning fell back to the admin tenant when no tenant id was supplied — now fails closed without a verified numeric tenant id, with the tool path forwarding the dispatcher-stamped trusted tenant and the admin route resolving the request tenant explicitly. **HIGH #2:** the inbound email webhook verified its HMAC over a re-serialized JSON body — it now verifies over the exact captured raw request bytes (stringify only as a dev fallback). **HIGH #3:** both user-upload routes backed files up to Google Drive with a public share link — vault backups are now private; only explicit customer deliverables get share links. **HIGH #4:** the CEO orchestrator pace gate soft-allowed on a database error with no concurrency bound — an in-memory reservation cap is now enforced unconditionally (reserve-then-check, release on cap hit), so a DB outage bounds rather than unbounds parallelism. **MEDIUMs:** credential-vault last-used updates tenant-scoped; chromium + all 5 ffmpeg capability probes run under a sanitized child environment (3 probe sites caught by the round-2 pass). Gates: tsc 0, suite 231 suites green, seamtests green, wiring audit CLEAN. |
| **R125+148+sec** | 2026-08-09 | **Rate-limit pace-not-kill + research avenue spreading + 72h security review round 4 — 2 HIGH + 2 MEDIUM closed, second-pass hardening applied.** Agents wait (≤70s) instead of dying on minute-window rate limits, with sibling-tool suggestions on minute denials and consolidate-don't-switch on hour/day (spend-ceiling evasion guard), avenue-spreading doctrine across all 18 personas + 10 regression tests. **HIGH #1:** competitor-research fetcher moved onto the shared SSRF jail (DNS-resolved private-address rejection + connect-time IP pinning, relative redirects resolved correctly, streamed 2MB byte cap). **HIGH #2:** weekly wedge digest fail-closed — DB failures report "metrics unavailable" instead of fake zero-traction recommendations; canonical wedge-tag matching. **MEDIUMs:** expensive-tool backstop restored to exact 48/48 parity; mission reply scan MISSION_ID strict decimal validation (malformed values no longer widen the scan to all missions). Second architect pass verified; suite 225 suites green. |
| **R125+147+sec** | 2026-08-06 | **Premium $497 AI Readiness Audit report + 72h security review round 3 — 3 HIGH + 2 MEDIUM + 1 LOW closed, 1 HIGH false positive probe-disproven, second architect pass PASS.** The self-serve audit deliverable is upgraded to the premium styled report (dark gradient cover, stats grid, branded sections). **HIGH #1:** checkout fulfillment trusted the mission id straight from Stripe metadata (app-writable — never trust it back) for cost attribution and review-queue linkage; the id is now resolved against the real mission AND gated on a post-approval stage before any use — invalid ids drop to null with a warning, fulfillment is never blocked. **HIGH #2:** a successful HTTP response with a corrupt body could previously ship a broken PDF to a paying customer; the styled renderer now runs a fail-closed integrity gate (minimum size, PDF magic bytes, a real parse, at least one page) before anything is written or persisted, with an automatic plain-renderer fallback. **HIGH #3:** the data-protection backup reads and purge child deletes now carry explicit tenant predicates. **False positive (logged):** the claim that a fire-and-forget cost write loses its mission attribution was disproven with a live Node probe (async context binds at continuation registration) — and a synchronous snapshot was added as defense-in-depth anyway, pinned by test. **MEDIUMs:** a prospect reply that pauses an outreach enrollment can no longer be overwritten back to active by an in-flight send (conditional tenant-scoped update, skipped rows excluded from the sent count); one pre-existing fallback deferred + documented in the known-gaps register. Gates: tsc 0, seamtests 85/85, full suite 223 suites green. |
| **R125+146+sec** | 2026-08-02 | **72h whole-app security review — 3 HIGH + 2 MEDIUM closed, second architect pass PASS.** **HIGH #1:** the capability-map API performed no tenant resolution and included per-agent blocked-tool policy edges — any authenticated tenant could enumerate exactly which tools every role is forbidden to use; the route now requires tenant resolution and returns policy edges only to platform admins (personas/capabilities stay visible to all). **HIGH #2:** one model was priced via a generic family prefix; an exact pricing row was added plus a new prefix-shadowing order guard in the pricing-drift suite — which immediately caught a second live shadowed-prefix mispricing, also fixed. The guard fails the build on any longer model id captured by a shorter first-match prefix. **HIGH #3 (pre-existing):** the email-reply endpoint never verified message ownership on the shared provider inbox — one tenant could reply into another tenant's thread; replies now require a tenant-scoped ownership match (404 on mismatch), pinned by a source-scan regression test. **MEDIUMs:** scratchpad reads fail CLOSED without tenant ctx; per-row scheduled-post status UPDATEs pin the tenant. Gates: tsc 0, seamtests 85/85, suite 173/173, wiring audit CLEAN (408 tools). |
| **R125+146** | 2026-08-01 | **Agent Insights — real agent scorecards, a live capability map, and step-by-step workflow replay.** Three new tenant-facing observability surfaces backed by 4 read-only, tenant-scoped API endpoints. **Agent Scorecards:** each agent's real 7/30/90-day track record — tasks + success rate from the activity ledger, actual spend + cost-per-task from the cost ledger, average quality /100 from the step grader, and the tenant's human-approval rate. **Capability Map:** a searchable goals → capabilities → agents → tools map from the live capability registry, including per-agent blocked-tool edges. **Workflow Replay:** replay any finished run step by step (agent, tools, duration, output, grader score + rationale, plus planned-but-never-executed steps), strictly read-only. Architect-hardened pre-ship: lifecycle log events filtered out of replay (no phantom steps), per-step grades joined exactly on the step number (off-by-one fixed), and replay text passes a widened redaction layer (emails, phones, Bearer/Authorization, cookies, connection-string credentials, key/password assignments, long opaque tokens) pinned by 14 dedicated tests. Gates: tsc 0, seamtests 85/85, full suite 170/170 suites green. |
| **R125+145** | 2026-08-01 | **Admin-auth consistency + whole-app 72h security review — 1 HIGH and 5 MEDIUMs closed, second architect pass PASS.** Admin rights are now consistent across both sign-in paths: `/api/auth/user` returns `isAdmin` for flagged admins (admin tenant OR the tenant `is_admin` flag), matching `/api/tenants/me`, and `isAdminRequest` honors the flag identically on the session-auth and token paths. Owner-email detection merges the primary owner-email secret with the legacy list, and the admin tenant can never be silently rebound to a different auth subject (binding only on empty or exact match). 72h review (3 parallel architect passes over 123 changed files + the sensitive core): **HIGH** — `replyToEmail` bypassed the outbound credential-redaction gate every regular outbound email passes through; fail-closed text+html gates added and pinned by a static regression test. MEDIUMs: internal event resolver resolves tenant once at entry and fails CLOSED when missing; usage-insights pricing map synced with the model refresh (first-match-wins ordering); voice conversations route through the tenant-aware client factory so per-tenant keys and subscription lanes apply; two wedge scripts gained tenant-scoped SQL. Gates: tsc 0, seamtests 69/69, full suite green, wiring audit CLEAN. |
| **R125+143** | 2026-08-01 | **All 18 agents fully wired — expanded scopes for 7 personas + completed capability registry + universal tool awareness + a five-layer persona-drift defense line.** Seven personas gain market-validated expanded scopes (reauthored natively, never copied): Teagan (AEO/GEO + AI-citation optimization), Hermes (paid-media ops under the CEO budget gate — $0 spend without approval, unchanged), Apollo (discovery-call prep / proposals / pipeline hygiene), Echo (cross-channel feedback synthesis + ethical-nudge review), Cassandra (FP&A / controller / investment memos / tax flags), Luna (DPO-grade compliance + vendor review), Proof (a11y / reality / perf checks) — every spend/approval and privacy boundary preserved, blocks written byte-identical to both identity source files AND the live DB. The cross-agent capability registry is completed for all 18 agents (Hermes, Echo, and Robert were previously invisible to cross-agent routing; Robert's stale role corrected). All 18 personas re-synced against the full 408-tool registry — wiring audit CLEAN (0 dead tools / 0 drift / 0 schema gaps / 0 orphans). A five-layer persona-drift defense line (identity drift both directions, operating-loop drift, tools-doc drift, unified persona-doc writers, fail-closed curated-doc staleness gate in the mirror build) locks agent identities to source of truth. 72h review (3 parallel architect passes over 127 changed files + the sensitive core): **0 security findings**, 1 HIGH correctness fixed (duplicate generated Drizzle declarations for 4 live self-repair tables — the orphan audit now scans the self-repair schema module). Gates: tsc 0, seamtests 71/71. |
| **R125+140+sec** | 2026-07-30 | **Self-repair conformance gate + corrupt-render delivery block + 72h review closing 2 HIGH fail-closed.** The guarded repo-surgeon gains a plan-vs-diff conformance gate: the declared edit scope is compared to the actual working-tree delta after every fix attempt — any undeclared touched file triggers automatic rollback, conformance is recorded per attempt, and a rollback counts toward the durable stop budget (fail-closed rollback pinned by the `repo-surgeon-conformance` suite). A video-finalize corruption gate verifies final artifacts BEFORE done/upload — invalid output fails CLOSED back to retryable with an incident report, so a corrupt render can never be delivered. Outbound email/reply/scheduled-post now report `outbound_quality_gate_degraded` on scanner fail-open. 72h review (3 parallel architect passes + wiring audit exit 0): server 0 CRITICAL / 0 HIGH; **HIGH #1** — the public-mirror build script accepted unknown flags and proceeded to a live force-push (strict allowlist, exit 2 fail-closed; same class swept into the escalation resolver + jury-queue drainer); **HIGH #2** — the client ErrorBoundary rendered raw `error.message` (now safe generic copy); MEDIUM sweep (observable catches, stale stats). Plus `glm-5.2` pricing drift fixed in both maps and the stale-string preflight gate cured of a glob@7 ESM-import break. |
| **R125+139** | 2026-07-28 | **Majority-rule autonomous repair + fail-closed mirror doc guards.** The 3-frontier-model repair jury's auto-fix gate moves from UNANIMOUS to STRICT MAJORITY (`majority >= floor(total/2)+1`): a 2/3 (3/4, 3/5…) FIX routes to the guarded repo-surgeon; a majority ACCEPT/REJECT terminally closes the incident with votes + rationale. Every guard intact + test-pinned — escalation-flag override, fix-direction concordance floor (0.45), protected-surface block, `REPAIR_AUTOFIX_ENABLED` opt-in, typecheck/test-or-rollback, prod refusal; new invariants cover even jury sizes (2-of-4 must NOT act) and malformed vote cardinality (empty votes ⇒ 3-seat default). 66/66 unit tests, tsc 0. The public-mirror build gains fail-closed persona-count (stage 0.1) + tool-count (stage 0.2) doc guards — docs/personas.md and docs/tools.md drift vs the live registry/DB aborts the build; comparison logic lives in a pure lib with a DB-free test suite wired into the canonical run. 72h whole-app review (2 parallel architect passes): 0 CRITICAL / 0 HIGH server-side; two stale marketing stats caught + fixed. |
| **R125+138** | 2026-07-28 | **Personas 16 → 18 — Hermes (Growth Hacker) + Echo (UX Researcher) onboard per the 9-step safety checklist**, both on the moderate intent gate with persona-voice refusals; intent-gate hardening adds hint-tier + fallback-regex coverage for 3 previously under-covered restricted categories. AHB adversarial suite extended (10 attack + 6 benign fixtures): 68/68 pass, ASR 0%. |
| **R125+137.94** | 2026-07-27 | **The AI Fix Kit ships for the $1,997 done-for-you audit tier (tools 407 → 408), and a 72h full-platform sweep hard-locks done-for-you orders to human review — they can never auto-ship.** New `generate_audit_fix_kit` tool: SSRF-jailed site re-fetch, 3 LLM files grounded only on fetched content + audit findings with fail-closed domain-grounding validators (14/14), deterministic robots additions + README, collision-proof zip (orderId slug + random hex — feature-round HIGH fix), `<<<UNTRUSTED_PAGE_CONTENT>>>` prompt-injection boundary, attached to the HITL review item; kit failure holds the order for manual review, never blocks the audit PDF. **72h sweep (3 parallel architect passes over all 87 files touched in 72h + the sensitive core): 1 HIGH** — `canAuto` in the Stripe webhook handler could auto-ship a DFY order past the review queue; now hard-gated `!isDfyManualOnly` (done-for-you = manual-only, always). **1 MEDIUM** — explicit `TOOL_POLICIES.generate_audit_fix_kit` row (sensitive/structured-args/trustedPersonasOnly). 1 MEDIUM deferred + documented (webhook-level DFY e2e harness). Gates: tsc 0, suite 155/155, seamtests 69/69, wiring audit CLEAN (408 tools). |
| **R125+137.89 → +137.93** | 2026-07-26 | **The AI-spend meter is hardened against multi-counting** — a 72h full-platform sweep (3 parallel architect passes + wiring audit CLEAN) closes a HIGH where the cost-tracking wrapper mutated the shared cached SDK client: stacked wrappers recorded one API call N times in the cost ledger and raced tenant billing attribution; rebuilt as a request-local Proxy facade (probe-verified exactly 1 record per call). A Google Vertex AI express provider lane goes live (x-goog-api-key auth, OpenAI-compat endpoint, $0 cost-safety policy untouched, verified end-to-end); the nightly isolation audit's 77 kept severe findings all verdict FALSE POSITIVE across 8 parallel read-only passes; and the nightly skill optimizer gains a fail-open behavior-shift pre-jury filter that culls inert candidates before any paid jury call (kill switch `SKILL_OPT_SHIFT=off`, 15 hermetic tests). |
| **R125+137.85 → +137.88+sec** | 2026-07-25 | **claude-opus-5 becomes the default Anthropic flagship, a Grok 4.5 review triage ships three fail-safe governance upgrades, a tenant-isolation triage campaign verdicts all 256 kept severe findings behind a new fail-closed suppression allowlist, and a sixth 72h post-edit review closes 6 findings — release window R125+137.85 → +137.88+sec.** **.85 — claude-opus-5 default flagship:** verified live against the provider's live model list + OpenRouter ($5/$25 per M, 1M context, 128K max output) and wired across the provider registry, MoA proposer/aggregator rosters, context-window guard, cost-ledger + resource-predictor pricing, Claude Runner, escalation valve, and persona doctrine (all personas re-synced); the $0 lane pin is deliberately untouched. **.86 — Grok 4.5 review triage (3 items):** a fail-closed proof-of-premise demand-validation gate BEFORE any Revenue Mission experiment draft; outcome-driven learning promotion turning graded deliverables into generated eval seeds for the nightly skill optimizer (new `deliverable_grade_events` table — tables 224 → 225; fail-open, the hand-authored registry is never mutated); and mission-level hard budget caps failing closed (pre-launch headroom assert + post-spend auto-pause on evidence writes). **.87+sec — tenant-isolation triage campaign:** all 256 kept severe findings verdicted by 8 parallel read-only passes — 250 verified FALSE POSITIVE, 6 REAL fixed in code (admin-only project scoping, flow-step ownership check, tenant-scoped delivery idempotency, customer/project ownership checks on invoicing/expenses); a new fail-closed suppression allowlist (exact file + deterministic structural anchor + verbatim issue fragment; a null anchor can NEVER suppress; suppressed findings stay in the report audit trail) survived three architect over-suppression rounds incl. a generation-contract test proving every shipped anchor reproducible from snapshot findings. **.88+sec — sixth 72h post-edit review (3 architect slices + 2 fix-confirmation passes): 6 fixes** — a HIGH customer-ownership check on interaction logging, invoice creation wrapped in a DB transaction, allowlist suppression gated on full audit coverage, the Claude Runner default model bumped to claude-opus-5, and the commerce SKU unique index made composite `(tenant_id, sku)` with the matching `ON CONFLICT` target (regression caught by the architect's second pass, runtime-verified via a rolled-back probe); 1 FALSE POSITIVE logged (api-v1 scope enforcement is central via the auth middleware). Gates: tsc 0, seamtests 69/69, suite 152/152, wiring audit CLEAN. |
| **R125+137.83 → +137.84+sec** | 2026-07-24 | **The platform starts watching the external threat landscape, pre-compaction handoffs become proactive, session memory injection gains tuning knobs, and a fifth 72h whole-app security review closes 1 HIGH kill-race in the Revenue Missions launch path with a final 0 CRITICAL pass.** **.83:** a $0 / no-LLM / no-DB weekly external threat-intel feed sha256-diffs two external AI-agent attack/research feeds against local state and keyword-maps NEW entries to the threat model's coverage classes — wired as advisory weekly-maintenance Pass 18 (YELLOW-never-RED, fail-open); plus a proactive pre-compaction handoff trigger and `MEMORY_PROACTIVE_MAX_INJECTED` / `MEMORY_PROACTIVE_MIN_CONFIDENCE` knobs on session-start context injection (fail-open env parsing). **.84+sec — fifth 72h whole-app review (3 parallel architect passes, loop-until-clean): 0 CRITICAL.** 1 HIGH fixed — the Revenue Missions kill-race: the launch path now persists `sequence_id` via a guarded `UPDATE … WHERE status='launching' AND sequence_id IS NULL RETURNING id` and throws on 0 rows, with the final 'live' UPDATE guarded `AND status='launching'` — a concurrent kill can no longer race a launch into a zombie live experiment. MEDIUMs fixed: Stripe webhook paid gates fail CLOSED on a missing `payment_status` (dispatcher AND checkout-completed handler); an admin route moved inside the admin-gated block; stale stats resynced; the threat-intel feed made truly advisory (always exit 0, loud stderr, 2MB body cap); 3 raw fetches moved onto `fetchWithTimeout` with try/continue polling. Gates: tsc 0, suite 150/150, seamtests 69/69, wiring audit CLEAN; second architect pass PASS. |
| **R125+137.80 → +137.82+sec** | 2026-07-24 | **The Loop Engineering playbook lands as a live capability, the Gold Exemplar Library goes live (tables 223 → 224), and a fourth 72h whole-app security review closes 2 HIGHs in the Revenue Missions launch path with a final 0 CRITICAL / 0 HIGH pass.** **.80 — Loop Engineering:** a new operational runbook captures 7 goal-based iterative-fix loops — Type Error Killer, Test Gap Closer, Dead Code Sweeper, Dependency Updater, Pattern Migrator, Lint Fixer, Doc Gap Filler — each with Goal / Rules / Verify-after-each-step / Exit-when structure, adapted with the gate-suite, 2-failed-corrections, and never-weaken-a-guard rules; registered as a live capability and ingested into agent knowledge so all personas discover it (skills 43 → 44 platform runbooks, 144 reference surfaces; capabilities → 131). **.81 — Gold Exemplar Library:** a new tenant-scoped `deliverable_exemplars` table (tables 223 → 224; sha256-deduped, cap 5 auto-graded per tenant+format, owner-marked exemplars never evicted) — deliverables graded ≥90 are captured fire-and-forget (fail-open) and injected as top-2 few-shot guidance into every future deliverable of the same format; the grading tool gains an optional content excerpt; 5 pipeline input hints updated; runtime-probed for store / fetch / tenant isolation / below-bar. **.82+sec — fourth 72h whole-app review (3 parallel architect passes, loop-until-clean ×4): 0 CRITICAL.** 2 HIGHs fixed in the Revenue Missions launch path: a silent rollback-catch removed in favor of a composite error, stale-'launching' claim recovery made reachable via a stale-claim gate, and the duplicate-send window closed by persisting the sequence id immediately after creation — before enrollment. 2 MEDIUMs fixed (reply-scan token no longer persisted in raw evidence; stale stats resynced), 3 deferred-accepted with documented rationale. +5 regression tests (mission guards 138/138). Gates: tsc 0, suite 150/150, seamtests green, wiring audit CLEAN; final architect pass PASS. |
| **R125+137.77+sec → +137.79+sec** | 2026-07-23 | **A second 72h security sweep closes 2 HIGHs + 3 MEDIUMs on the Stripe paid-state gate and fulfillment tenancy, Revenue Missions lands its validation gate + per-tenant capital pool, and a third 72h whole-app review comes back 0 CRITICAL / 0 HIGH.** **.77+sec — 2 HIGHs:** the Stripe paid-state gate now sits at the TOP of the delivery-event handler — no fulfillment handler (setup fee, subscription activation, paid flips, delivery) can fire on an unpaid delayed-payment completion, with `async_payment_succeeded` re-entry and idempotent handlers making paid-event replay safe; the heartbeat delegate route gained strict Zod validation. **3 MEDIUMs:** audit fulfillment tenant identity fail-closed; a write-time SSRF assert on connector base URLs (HTTPS-only, no internal hosts/IP literals); paid-flow tenant derived from the env-configurable owner-tenant single source of truth. **.78 — Revenue Missions validation & capital:** a deterministic $0 pre-launch validation gate (40/30/30 scoring, threshold 70, fail-closed ABOVE every experiment insert), a per-tenant agent-capital pool (tables 222 → 223; unseeded = no ceiling, seeded = 25% risk ceiling) with idempotent realized-margin settlement (advisory lock + CAS), and retrospective→scanner advisory re-ranking; the auto-approve tier was explicitly REJECTED — human approval stays fail-closed by design; guard tests 81 → 133. **.79+sec — third 72h whole-app review (3 parallel architect passes over ~120 files + the sensitive core): 0 CRITICAL / 0 HIGH.** 2 MEDIUMs fixed — a durable capital-settlement retry sweep (idempotent, degraded-sweep telemetry; double-settle race verified safe on a second pass) and a public changelog resync. Gates: tsc 0, mission guards 133/133, suite 150/150, seamtests 69/69, wiring audit CLEAN, stale-strings CLEAN 13/13. |
| **R125+137.73+sec → +137.76+sec** | 2026-07-23 | **The platform closes its first full sell-and-fulfill loop and burns down the tenant-isolation audit backlog, capped by a 72h whole-app architect review.** **.73+sec — tenant-isolation burn-down:** all 99 kept HIGH/CRITICAL nightly-audit findings triaged in 5 parallel passes — 17 REAL fixed across 15 sites (fail-closed tenant identity in storage/compaction/data-protection, ownership checks across revenue-missions/business-tools/agent-channels, scoped SELECTs, tenant defaults removed with a live schema ALTER), 82 named-benign false positives, and the nightly audit gained a strict suppressible system-sweep pattern. **.74 — sell & fulfill closed:** a products DB catalog (path-validated at register AND webhook lookup), 3 owner-only commerce tools (tools 404 → 407; Stripe calls carry deterministic idempotency keys), and a self-serve audit product that auto-fulfills on Stripe payment with post-purchase sequence enrollment. **.75 — Revenue Missions gap closures:** a mission retrospective hook (0-100 scoring + lessons/ROI on kill/scale), a fail-closed pre-spawn budget gate (explicit null-spend refuse), and a $0/no-LLM background opportunity scanner (proposal-only, capacity-guarded); guard tests 60 → 81. **.76+sec — 72h whole-app review (3 parallel architect passes):** 1 HIGH closed (a paid webhook hardcoded the owner tenant; now derives it from the env-configurable single source of truth) + 3 MEDIUMs (tenant-scoped atomic soft-delete with RETURNING; the compaction memory extractor now routes through the storage-boundary PII redaction guard — closing the last durable-store redaction bypass; the experiment concurrency cap is race-proofed with a per-tenant advisory transaction lock after round 2 correctly rejected a bare count-guard at READ COMMITTED). Gates: tsc 0, suite 150/150, seamtests 69/69, guards 81/81, architect PASS. |
| **R125+137.66 → +137.72** | 2026-07-23 | **The Revenue Missions engine ships end-to-end (S1–S5) — the platform can propose, draft, and run capped revenue experiments under owner-only gates, with every claim backed by verifiable evidence — plus a 72h architect review closing one HIGH owner-gate finding.** **S1+S2 (.66):** 3 new tables (tables 218 → 221), a deterministic mission stage machine (kill-from-any-stage), an owner-only 7-endpoint router, and a read-only Gmail sample harvest → draft packet with zero send paths pre-approval; hard caps clamp at 25 prospects / 3 contacts / $25 per experiment — mission rows can tighten, never raise. **S3 (.67):** approve → capped outreach send with a race-safe claim + rollback, a fail-closed pre-send spend gate, a mandatory opt-out line, and a read-only reply scan feeding deduped evidence. **S4 (.68):** the Stripe evidence hook (fail-closed metadata, per-refund identity, post-approval stage gate) + an admin mission console. **S5 (.69/.70):** 5 owner-only mission tools (tools 399 → 404; approve/kill deliberately NOT tools — human-in-the-loop only), an autonomy ladder (reinvestment 10% / $250 cap), a capital allocator + portfolio review, an evidence-gated scoring rubric, and a max-3-concurrent-experiments cap enforced fail-closed above the draft insert. **Security (.71/.72):** a 72h whole-app review closed ONE HIGH — an owner-only tool gate had hardcoded the owner tenant and diverged from the env-configurable single source of truth; mission AND cost-ledger owner tools now derive the owner tenant from one place, pinned by env-driven regression tests; all other sensitive surfaces verified clean. Gates: tsc 0, suite 150/150, seamtests 69/69, 89 guard tests, architect PASS. |
| **R125+137.65+sec** | 2026-07-22 | **72h full-app review round 4 — the platform's most sensitive core (intent gate, tool policy, dispatcher, chat engine, auth, storage) comes back CLEAN across 3 parallel architect passes over 110 changed files, and the last isolation gap in the autonomous wake scheduler is closed fail-closed.** The scheduler that wakes agents for future work now refuses to write anything without a verified positive-integer tenant identity — guarded before any database write and pinned by a 7-case regression test added to the permanent suite. A flagged `/api/v1/a2a` scope concern was verified FALSE POSITIVE (scope enforcement is central: `authMiddleware` → `checkApiKeyScopes` with the `POST /api/v1/a2a → chat` rule). Rounds 2–4 of the 72h series total: 5 MEDIUM tenant-isolation findings closed, 0 CRITICAL/HIGH. Gates: tsc 0, seamtests 69/69, suite 149/149, preflight-stale CLEAN, architect PASS. |
| **R125+137.59 → +137.64+sec** | 2026-07-22 | **The platform starts learning from its own tool choices and opens an agent-to-agent front door** — all five Kimi-K3 review recommendations land (condition-based wakes, episode playbooks, outcome-learned persona routing, inbound A2A task acceptance via JSON-RPC 2.0, an Autonomy Scoreboard), a record-only tool mis-pick telemetry ledger goes live, the TOOL RECALL doctrine makes every persona re-scan its full inventory before saying "I can't", a production maintenance-cron incident is fixed at the root, and two 72h security review rounds close four MEDIUM tenant-isolation findings. |
| **R125+137.51 → +137.58** | 2026-07-21 | **The platform starts auditing its own model reality — every hardcoded model id verified weekly against LIVE provider lists (Pass 16) and every pricing map against live OpenRouter rates (Pass 17); a CRITICAL tar CVE patched; a 72h review lands two remediation batches; every autonomous loop gets a mechanically-proven L0–L3 readiness grade.** **R125+137.51:** Loop Doctor L0–L3 rubric — per-loop grades with mechanically-proven kill-switch/attempt-cap/run-log evidence (declared-but-absent token = ERROR); fleet L3=3, L2=6. **R125+137.52:** wiring-audit health pass closes 9 orphan tables (introspect script's hardcoded list predated the research/sandbox/social tables). **R125+137.53:** CI-failure backlog triage — 48 digest items → 4 root causes, all fixed, incl. a CRITICAL tar CVE (GHSA-vmf3-w455-68vh) patched via surgical lockfile bump (0 critical vulns); silent-failure HIGH budget locked DOWN 53→52. **R125+137.54:** 72h remediation batch 1 — sandbox tool handlers admin-tenant-gated, Zod/tenant validation on sandbox PATCH + insights-apply + agentic sweep, seed heartbeat DELETE sentinel-restricted, portfolio script onto the mandatory delivery pipeline. **R125+137.55:** self-healing scorer model — pinned id verified against live /v1/models, LOUD fallback to the newest live Sonnet on retirement. **R125+137.56:** model-currency audit (weekly Pass 16) — first run caught 4 retired dated Anthropic ids still serving as the DEFAULT fallback across ~20 active files, all swept to live aliases. **R125+137.57:** model-pricing audit (weekly Pass 17) — all 3 pricing maps verified against live OpenRouter rates; first run reconciled 28 stale prices. **R125+137.58:** 72h remediation batch 2 — ~20 research-engine sites gain explicit tenant filters, 5 research routes Zod-validated, gmail refresh log redacted to an allowlist, skill-seeker fails closed on missing tenant, tables count resynced to the live 216. Gates: tsc 0, seamtests 69/69, suite 147/147, cost 49/49, preflight CLEAN, architect PASS. |
| **R125+137.45 → +137.50** | 2026-07-20 | **The platform starts working ahead of you — Proactive Commitment Drafting turns approaching deadlines into ready-to-approve HITL draft cards (structurally send-incapable); a CRITICAL credential-file leak in the uploads sync is closed with a boot-time dotfile purge; all 10 maintenance crons are prebundled so production can never lose them; a 10-file god-file cleanup locks its ceilings DOWN; and an IdeaBrowser MASTER sweep simulates the best of the 256-idea scored archive (winner: AI-Native Readiness Audit, ~$38.9k probability-weighted expected profit).** 72h retrospective (3 architect passes over 80 files / 223 commits) closed 1 MEDIUM (per-tenant boot-backfill skip check) + 3 LOW. Gates: tsc 0, suite 147/147, seamtests 69/69, wiring CLEAN, preflight CLEAN. |
| **R125+137.41 → +137.44** | 2026-07-19 | **The Simulation Sandbox becomes actionable — jury-vetted promotion of sandbox findings into a reviewed Improvement list (never auto-apply), TTL retention, and honest INCONCLUSIVE verdicts — plus a weekly IdeaBrowser money-scenario pipeline and a review/sync round with permanent race-regression pins.** **R125+137.41 (72h review, 2 HIGH + 1 MEDIUM):** an `INCONCLUSIVE` verdict added to BOTH sandbox report unions — a run with zero replays, zero graded results, or more errors than successes can never collapse to a reassuring NO_CHANGE (CRITICAL/DRIFT still win); grading failures emit `[sandbox-grade]` telemetry, failed-status UPDATE catches log loud, and a read-time `stale` marker (running >30 min) surfaces on the sandbox routes + an ecosystem-health `staleRunningCount`. **R125+137.42:** the IdeaBrowser weekly money-scenario pipeline — a Monday cron ingests 7 days of captured business ideas, scores them, runs per-idea scenario simulations producing `successProbabilityPct` + probability-weighted `expectedProfitUsd`, ranks the top 5, and delivers the report through the delivery pipeline + owner email (safe `--test` mode with zero side effects; live run verified). **R125+137.43:** a new `sandbox_promote` tool (trusted-personas-only, sensitive/HIGH fail-closed policy; tools 398 → 399) routes sandbox findings through the 3-frontier-model jury into a durable `sandbox_improvements` table — a `jury_pending` row is INSERTed BEFORE triage so a jury failure leaves an auditable record; ACCEPT/FIX → approved, REJECT → rejected, anything else escalates; nothing ever auto-applies. Plus admin GET/PATCH routes, an Improvement list card on `/admin/sandbox`, and weekly TTL retention (improvements survive run deletion via `ON DELETE SET NULL`). **R125+137.44:** permanent promote-race regression pins in the canonical suite (concurrent promotes of the same run can never double-insert or double-triage), the stale-string preflight gains a `scripts/` surface rule (stale counts in operator scripts now trip CI), and every marketing/dashboard/README surface resynced. Gates: tsc 0, seamtests 69/69, suite 146/146, wiring audit CLEAN, preflight CLEAN, architect PASS. |
| **R125+137.30 → +137.40** | 2026-07-19 | **The Simulation Sandbox contract completes S1–S5 — the platform can replay its own past safety decisions and model choices offline, under a hard per-run spend cap, and report what WOULD have changed.** `sandbox_run`/`sandbox_report` registered as a born-migrated domain (fail-closed tool policies, trusted-personas-only; tools 396 → 398), sandbox tables extracted to `shared/models/sandbox.ts` (tables 213 → 215), a `/admin/sandbox` admin UI over admin-gated launch routes (5s-wait/202-detach with race-safe timer cleanup), Sandbox probe #16 on the ecosystem-health dashboard, and the model-swap helper's cap clamped to the shared `MAX_PER_RUN_CAP_USD = 5` (architect-caught drift from 50). E2E smoke replayed 5/5 live safety decisions with verdict NO_CHANGE. Also in the window: a metered escalation valve for the self-repair loop (exactly ONE frontier diagnostic turn on a prior-collapse stall — judgment only, fail-OPEN, never on the final attempt), two standing-registry model registrations (`meta/muse-spark-1.1` paid + `nvidia/nemotron-3-ultra-550b:free` — neither touches the jury pools or the frontier reserve), the weekly video recap made self-healing and incident-proof (explicit date-window extraction cures the wrong-week incident; labeled weight-fact extraction cures the wrong-numbers incident), and a Tool Reliability card (SQL-bounded worst/top-N with redacted failure reasons). Gates: tsc 0, seamtests 69/69, suite 146/146, sandbox tests 16/16, architect PASS. |
| **R125+137.26 → +137.29-review** | 2026-07-17 | **An external frontier-model code review of this very repo, triaged end-to-end — the owner's email purged from every server runtime path, the changelog becomes data, the mirror gains a DDL schema snapshot + fail-closed stats refresh + tagged releases, an `: any` ratchet gate lands, Kimi-K3 joins as a frontier reserve, and a 72h review closes 3 MEDIUMs with permanent regression pins.** **R125+137.26:** `moonshotai/kimi-k3` (1M context) registered across all 5 model maps as a frontier RESERVE — never in the standing proposer set; a pure gate fires at most one backfill call, only when a main-round frontier proposer fails on the metered path (9/9 gate tests). **R125+137.27:** an external Kimi-K3 review ran against this public mirror; every finding was re-verified on main and the hardcoded owner email was removed from ALL server runtime paths — policy seeding, inbox-quarantine allowlist, ingest identity (new `GMAIL_INGEST_ADDRESS` env, fails closed loudly when unset), and the security.txt contact chain are now env-driven, with fail-closed refusal wherever the address is missing. **R125+137.28:** the mirror build refreshes the authoritative platform-totals doc BEFORE copying (fail-closed if still dirty — the count doc can no longer ship stale) and a ratchet-DOWN-only `: any`/`as any` budget gate (baseline 6,949) runs as weekly-maintenance Pass 14. **R125+137.29:** the 190-entry changelog extracted to data (`updates.json` + a 42-icon map), the mirror emits `docs/schema-snapshot.sql` via pg_dump so forkers can diff DDL between snapshots, and every mirror push is now stamped with a `r125.137.x` tag + GitHub Release. **72h review (2 architect rounds):** 3 MEDIUMs closed fail-closed — an api-v1 conversation-messages query re-anchored on a tenant-scoping JOIN + tenant filter, the tag-release CLI rejects unknown flags before any GitHub call, and the any-budget gate stops safely on an unreadable scan file with the baseline untouched — each pinned by a permanent regression test (suite 144/144). |
| **R125+137.23 → +137.25-review** | 2026-07-16 | **The platform learns to retire its own dead tools and forge new ones from unmet demand, the tool-router gains a hard cap, the public API speaks the AG-UI protocol, and a 72h review closes 2 MEDIUMs.** **R125+137.23:** a Tool Eviction/Retirement loop — a flag-only classifier with human-in-the-loop approvals (exemptions fail CLOSED via strict parsing, a registry sanity guard, and a ≤10-candidates/run dedupe; 20 candidates queued across the first 2 runs) — plus Tool Forge Phase 2, which turns recorded unmet-capability demand into budget-claimed LLM module proposals (≤1/run, nothing ever auto-lands); both run as weekly heartbeat crons. **R125+137.23-fable:** external-review follow-ups — the admin PIN check consolidated onto the one canonical peppered hasher, curing a boot reconciler that had been silently re-downgrading the stored hash to a public static salt every boot; a static guard test pins the salt literal to its single legitimate home. **R125+137.24:** a verified external-review finding fixed — the tool router could exceed its own `maxTools` budget with no slice-back; a new pure `enforceToolCap()` trims by priority order at both overshoot sites, never trims always-included tools, leaves escape hatches deliberately uncapped, and logs per-turn trim counts + a schema-token estimate (invariant tests in the suite). **R125+137.25:** an AG-UI protocol adapter — `POST /api/v1/agui/run` on the public API v1 surface (Bearer key, chat scope, with a static scope-parity guard test pinning every mounted api-v1 POST to an auth rule) replays a completed chat turn as ordered AG-UI SSE events (RUN_STARTED → TOOL_CALL_* → TEXT_MESSAGE_* → RUN_FINISHED/RUN_ERROR); fail-closed thread parsing, tenant-scoped continuation, keepalives + timeout race + client-disconnect handling. **72h review (2 architect rounds):** 2 MEDIUMs closed — a public checkout error handler was logging raw provider error objects (now message + type/status/requestId only), and the scope-parity guard test was bypassable (rewritten to a structural comment-stripped parse with first-match-wins semantics mirroring the runtime checker). Gates: tsc 0, stale-string preflight CLEAN, seam tests 68/68, suite 143/143, wiring audit CLEAN. |
| **R125+137.20 → +137.22** | 2026-07-15 | **Six OpenClaw-inspired native features + seeded-fraud judge proof + spec-vs-test authority + a Drive connector-lookup fix + a clean 72h review (indexes 626 → 627).** **R125+137.20:** the Google Drive connector lookup now falls back to the unfiltered connection list when the filtered query returns 0 items, curing broken document uploads, memory backups, and reconnects (verified live). **R125+137.21 (Fable-method borrows):** seeded-fraud completion fixtures in CI prove the deterministic verification layer fails CLOSED against a deliberately gullible LLM judge (a live probe caught 4/4 planted frauds), and a spec-vs-test authority rule in the repo-surgeon forces "cannot fix" on any spec/test conflict — authoritative at the executor and pinned by an adversarial regression test. **R125+137.22 (OpenClaw-inspired, all native):** a tenant-guarded, PII-redacted, race-safe commitments/open-loop miner (unique partial index + ON CONFLICT — indexes 626 → 627); a summary-quality audit with a deterministic fallback wired as a fail-open backstop at the conversation-compaction chokepoint (a failed compaction can no longer silently lose file paths or identifiers); operator-text-as-untrusted wrapping; first-failure-wins health root-cause ordering; a skill code-safety scanner; and a record-only egress telemetry ring buffer. **72h review:** 1 HIGH closed (the summary-quality lib had zero runtime callsites — now wired), 2 MEDIUM closed (two public/tenant routes moved onto centralized Zod validation), 1 FALSE POSITIVE logged (a cross-tenant read already admin-gated at dispatch). Gates: tsc 0, build 0, seam tests green, stale-string preflight CLEAN, architect PASS twice. |
| **R125+137.14 → +137.19** | 2026-07-14 | **Skill-optimizer evaluation upgrades + two god-file splits + Tool Forge Phase 1 + a clean 72h review — no advertised-count change, all gates green.** **Skill-optimizer:** RULER-style relative group ranking added as a measure-first, NON-blocking third judge lane in the evaluator A/B (one anonymized, seed-shuffled group-ranking call per case; parsing fails CLOSED, runtime fails OPEN, never touches the apply decision; kill switch `SKILL_OPT_RULER=off`); plus prior-collapse detection — an embedding-space near-dupe tracker over prior failed/rejected proposals (fail-OPEN on every path, kill switch `PRIOR_COLLAPSE=off`), wired opt-in into the skill-optimizer and repo-surgeon so a semantic re-proposal of an already-rejected/failed change skips the spend and escalates instead of looping. **God-file splits:** the `server/routes.ts` monolith had its Tier-1 auth/tenants/admin endpoints extracted verbatim (≈7,794 → 7,329 lines, behavior-preserving) alongside a new regression proof that the code-execution sandbox's real control is the VM layer (the keyword blocklist is defense-in-depth only); and tools-layer split slice S34 moved `google_workspace` out of the legacy `tools.ts` switch into a per-domain module with the fail-closed tenant seam preserved verbatim (tools.ts 9,785 → 9,668 lines, 295/395 tools migrated). **Tool Forge Phase 1 (observability only):** when a customer asks for a capability the platform can't do yet, that unmet demand is now folded into the existing capability-gaps table with an atomic miss-count bump (insert-race safe) and surfaced as a tenant-scoped Unmet Capabilities probe + card on the ecosystem-health dashboard; an architect finding was fixed before ship so repeat demand can never be absorbed invisibly. **72h post-edit review:** 3 architect prongs over the window closed 1 MEDIUM fail-CLOSED (autonomous capability-gap writes now pass a tenant-validation helper before ANY insert) plus silent-failure fixes (tenant-audit unreadable-file accounting end-to-end, degraded fields surfaced, email-flush stack logging); no CRITICAL/HIGH. Still 396 tools. Gates: tsc 0, build 0, seam 68/68, full suite green, wiring 0 dead/0 drift, smoke 396/396, architect PASS every slice. |
| **R125+137.4 → +137.13** | 2026-07-12 | **Action Ledger shipped end-to-end (5 slices) — a durable, tenant-scoped record of every destructive tool action from prepare through settlement.** Every destructive action now gets a ledger row before it runs (a missing row fails CLOSED — no unrecorded side effect), money-movement calls carry unforgeable idempotency keys, and a periodic reconciler resolves outcomes the platform couldn't confirm at execution time — an inconclusive probe stays "unknown", never guessed as failed. Timeout retries, previously disabled platform-wide, are re-enabled ONLY for ledgered tools on **proven** non-commit: a confirmed commit refuses loudly, an unknown outcome escalates instead of retrying, and a kill switch turns the lane off. Also in the window: hardened AI-CLI streaming (empty/error streams can no longer look like success) and honest completion statuses for unverifiable work. 72h review: 1 MEDIUM + 2 LOW closed. Gates: full test suite green across all slices, tsc 0, build 0, architect PASS every slice. |
| **R125+134 → +137.3** | 2026-07-11 | **Grok 4.5 wired in additively, a pricing-accuracy campaign, PROOF_LOOPS v2, a full wiring review, and a full-platform post-edit review — 1 CRITICAL + 1 MEDIUM closed fail-CLOSED.** **CRITICAL (tenant isolation, architect-verified):** the transactional no-regression snapshot — the safety net that captures state before an irreversible tool action and restores it on failure — had a rollback UPDATE missing its tenant scope, so the restore write itself was not bound to the owning tenant; caught by a full-platform review (3 architect surface passes + a silent-failure-hunter LLM pass + a regex hunter + a clean wiring audit over the prior 72h's changes) and fixed — the rollback is now tenant-scoped like every other write. **MEDIUM:** the platform's default flagship model was absent from all 3 pricing maps (one meter silently priced it at $0, the ledger billed via an unknown-model fallback); explicit flagship-class rows + a presence regression test now guarantee a default model can never ship unpriced. Earlier in the window: a model-pricing drift-guard test (fails on any NEW cross-map disagreement, pre-existing drift snapshotted in an allowlist with a heal-ratchet) + live-rate reconciliation fixing 2 real ledger gaps; PROOF_LOOPS v2 (a per-run proof-level knob L1–L5, advisory, default byte-identical to prior behavior) + Chronicle-precision telemetry; a full wiring review that regenerated the tool smoke-test catalog 396/396 after fixing a static-doc parser blind spot that left 302 post-split tool docs dark; and Grok 4.5 registered additively (verified live before registration; deliberately NOT swapped into router defaults). Gates: tsc 0, build 0, suite green, wiring CLEAN, architect PASS after fixes. |
| **R125+125** | 2026-07-07 | **72h post-edit security review over the tools-layer-split window (slices S24–S33, ~230 files) — 1 HIGH + 4 MEDIUM closed fail-CLOSED; plus the split march R125+77 → +124.** **HIGH — `list_uploads` cross-tenant information disclosure:** the file-listing handler unconditionally enumerated the platform's internal `data/` directory into ANY tenant's listing, and derived each entry's path/url by re-probing the filesystem, so a name collision between `uploads/` and `data/` could map a file to the wrong location; fixed with admin-tenant-only `data/` enumeration + an explicit `source: "uploads"\|"data"` tag read directly by path/url derivation (a second confirming architect pass verified the residual collision vector closed). **MEDIUM ×4:** fail-closed tenant guards on `run/check/list_background_tasks` + treasury `forecast_ticker`/`analyze_portfolio`; the weekly god-file girth gate now returns RED + a HIGH finding when the gate itself throws (was a silent YELLOW). 1 MEDIUM deferred + logged (browser-replay's direct Browserless fetch — fixed env-configured host, known-gaps ledger). The split march moved 294/395 tools out of the legacy `tools.ts` monolith into per-domain modules with the fail-closed tenant seam preserved verbatim; tool count 394 → 395 (+`aeo_score`); girth ceiling ratcheted down every slice. tsc/build 0, seam tests 67/67, wiring 0 dead/0 drift, architect confirming PASS. |
| **R125+77** | 2026-07-03 | **Whole-app + 72h post-edit code review (3 parallel architect passes + wiring audit exit 0: 394 tools, 0 dead/drift/leak/schema-gap).** Public landing headline resynced 392 → 394 (it had slipped past the stale-string preflight band); the count-verifier's release-row exemption narrowed to the public README only so stale counts can't hide in other docs; and 3 unbounded `Number(env)` timeout parses clamped via a new shared `parseTimeoutMs()` (1s–120s band, loud one-time warning on an invalid value) across the auto-router classifier, the routing hard-timeout, and the chat-engine routing cap. Deliberately deferred (defended): the model-failover `format`/`unknown` eligibility classes stay (cross-provider param adaptation and the empty-completion incident require them; the last-resort lane is spend-bounded). tsc 0, count + stale-string verifiers exit 0, confirming architect PASS + a focused silent-failure scan PASS. No new tools/tables/personas/capabilities. |
| **R125+76** | 2026-07-01 | **Whole-app post-edit code review — 2 MEDIUM + 2 LOW closed fail-CLOSED in the deliverable-verifier + storage-redaction + memory-ranking surface.** **MEDIUM #1** the required-MIME verifier gate silently PASSED an undeterminable type: `server/deliverable-verifier.ts` only ran the `requiredMimePattern` check when a MIME could be inferred from the file extension, so a MIME-gated deliverable whose extension yielded no MIME slipped through as a PASS; an undeterminable MIME on a MIME-gated contract is now a verification FAILURE. **MEDIUM #2** the verifier's best-effort audit-log write swallowed its failure while the result still returned as though the check were recorded (a repudiation gap); the result now carries an `auditPersisted` boolean (true on insert, false in the catch) so a persistence failure is visible instead of silently claimed. **LOW #1** `server/storage-helpers/pii-redaction-guard.ts` returned the raw value on a non-string / empty input, breaking the declared `redacted: string` contract; it now coerces non-string input to a string. **LOW #2** a stale default-comment in `server/memory-ranking.ts` described the exploration bonus as OFF by default when the live default is ON; corrected. tsc 0, PII-guard tests 15/15, confirming architect PASS. No new tools/tables/personas/capabilities, no stat change. |
| **R125+75** | 2026-06-29 | **Whole-app + 72h post-edit code review (agent-wiring audit exit 0: 394 tools, 0 dead/drift/leak/schema-gap) — 3 pre-existing MEDIUMs closed fail-CLOSED in the tenant-isolation + silent-failure surface.** **#1** the central guarded-tool executor sourced its tenant from `ctx.tenantId || args._tenantId`, so a model-authored `_tenantId` in a tool's args could steer the execution tenant if a caller ever forgot `ctx.tenantId`; the fallback is removed so the tenant comes ONLY from the trusted `ctx` (every real caller sets it). **#2** both `UPDATE event_log` status writes in `server/event-bus.ts` matched on the event id alone, so a status write could touch another tenant's row; both now carry an explicit `tenant_id` scope. **#3** the failed-event `UPDATE event_log SET status='failed'` in `server/heartbeat.ts` had a bare empty catch that swallowed persistence failures (the event stayed pending and re-fired with a misleading symptom) and matched on id alone; it now logs loud and is tenant-scoped. Live-stat resync: tables 211→212, indexes 620→623. tsc 0, regression suites green, architect PASS. No new tools/tables/personas/capabilities. |
| **R125+74** | 2026-06-29 | **Whole-app + 72h post-edit code review (4 parallel surface-split architect passes + wiring audit exit 0: 394 tools, 0 dead/drift/leak/schema-gap) — 1 MEDIUM closed, plus an owner-jury concurrency fix.** **MEDIUM — markdown injection in the failure contract:** `clampLine` HTML-escaped only `<`/`>`, so untrusted approval-note / question / tool-error text could still inject INLINE markdown (links, images, emphasis, code, tables) when the block is rendered; a new `mdEscape()` backslash-escapes markdown special characters for all untrusted text fields (real artifact URLs pass `mdSafe=false` so they aren't mangled). **Owner-jury metered ceiling concurrency:** overlapping owner-initiated jury runs could each clear the daily-$ ceiling pre-check before any recorded spend; `server/moa.ts` now accrues a conservative per-run reservation when the metered override is granted and settles only the excess (additive ⇒ a throw mid-run fails SAFE / over-counts, self-heals on the daily roll). +3 regression tests (suites 9/9 and 7/7), tsc clean, confirming architect PASS. No new tools/tables/personas/capabilities. |
| **R125+73** | 2026-06-28 | **Structured failure contract for terminal agentic failures.** A new pure renderer (`server/agentic/failure-contract.ts`) emits a consistent "✅ what completed / ❌ what failed (+why) / 📎 what exists now / 👉 exact next step (+owner)" block plus structured meta, replacing bare operator error strings — wired into ALL terminal-failure exits: approval rejection + expiry (tenant-scoped, jsonb-merged into `agentRuns.result.failureContract`) and all four executor halts (wallclock / budget / stuck / max-turns). It deliberately does NOT auto-route around a rejected approval (that would weaken the AHB approval gate) — it only makes an already-decided failure legible. Defense-in-depth: `clampLine` HTML-escapes `<`/`>` on every field. 8/8 new unit tests, tsc exit 0, preflight clean; architect PASS twice. No new tools/tables/personas/capabilities. |
| **R125+72** | 2026-06-28 | **Closed threat-model gap #1 — the gate-1 storage-boundary PII/secret redaction.** A new central guard (`server/storage-helpers/pii-redaction-guard.ts`) composes the existing 48-pattern secret scanner and is wired into EVERY durable-store write path (`createMemoryEntry`/`updateMemoryEntry`, `createKnowledge`/`updateKnowledge`, `createConversationFact`) plus the one direct `agent_knowledge` insert in `step-ledger.ts` (rg-audited as the only write paths to those three tables). It ALWAYS strips credential-shaped secrets, Luhn-validated credit cards and US SSNs; email/phone are detected-only by default (legit CRM facts; opt-in stripping via `redactContactInfo`). Architect found + closed: a HIGH step-ledger direct-insert bypass, a MEDIUM unguarded update path, and a MEDIUM where string-redacting a JSON blob could corrupt it on a numeric-CC leaf (now redacts the OBJECT before `JSON.stringify`). Fresh dependency/SAST/HoundDog scans triggered ZERO new findings; `threat_model.md` AML.T0070 + LLM04 rows moved ◑→✓. 15/15 unit tests, tsc exit 0, confirming architect PASS. No new tools/tables/personas/capabilities. |
| **R125+71** | 2026-06-28 | **Whole-app + 72h post-edit code review (4 parallel surface-split architect passes + wiring audit exit 0, 394 tools, 0 dead/drift/leak/schema-gap) — 2 MEDIUM closed fail-CLOSED.** **MEDIUM #1 — the plan-executor's autonomous tool-step watchdog was OBSERVATIONAL only:** `server/plan-executor.ts` registered a watchdog whose returned `AbortSignal` was discarded, and the bare `executeTool()` it guarded is signal-less, so a hung autonomous tool step neither aborted nor bounded the `await`; the step now runs through `executeToolWithTimeout()` (a per-tool `Promise.race` + `AbortController` that also aborts in-flight network tools) for bounded, fail-CLOSED plan progress (the AHB destructive-tool policy still runs BEFORE the call and still fails closed). **MEDIUM #2 — a prod-bundle existence probe degraded on any fault:** `scripts/lib/bwb-script-runner.ts` used a bare `fs.existsSync` inside a catch-all that returned `false` on ANY error, so a transient overlayFS EIO silently fell back to the deterministically-broken `npx tsx` prod path; it now uses `existsSyncEIO` (retries transient EIO, throws on a persistent fault) and PREFERS the prebuilt bundle (`node dist/*.cjs`) on a persistent throw. Architect confirming pass PASS — 0 new issues; typecheck + step-executor policy guard exit 0, regression suites green. No new tools/tables/personas/capabilities. |
| **R125+70** | 2026-06-28 | **Whole-app + 72h post-edit code review (4 parallel surface-split architect passes + wiring audit exit 0) — 2 HIGH + 1 MEDIUM closed fail-CLOSED; the self-approval-bypass class is now closed end-to-end.** **HIGH #1 — the CENTRAL guarded-tool executor trusted a model-authored approval flag:** `server/guarded-tool-executor.ts` still READ `args._approvedByGate` to set BOTH `hasApproval` (the AHB destructive-tool gate) AND the HITL `skipGate` — the consumer-side complement to R125+69+sec, which had only stripped that signal at the producer step executors. Both reads are removed; approval is now sourced ONLY from the trusted `ctx.skipApprovalGate` (main chat's own SSE human-in-the-loop gate) plus `self_heal` context, so even a path that forgets to strip the signal can never self-approve at the chokepoint (verified repo-wide that nothing legitimately produces `_approvedByGate:true`). **HIGH #2 — schema drift:** `shared/schema.ts`'s `agentJobs` lacked the live `failure_class` / `rollback_note` columns + partial index the running code already uses; an additive schema-only sync mirrors the live DB (psql confirmed cols + index already present — no DB change). **MEDIUM — heartbeat `self_initiative` had no cross-process re-fire floor:** a 12h DB-`lastRunAt` guard now runs before the prod-only skip so cron drift can't double-fire it. Architect confirming pass PASS — 0 remaining CRITICAL/HIGH; typecheck + step-executor guard + regression suites green. No new tools/tables/personas/capabilities. |
| **R125+69+sec** | 2026-06-28 | **Whole-app + 72h post-edit code review — 1 HIGH + 1 MEDIUM closed fail-CLOSED, plus a platform-wide sweep of the same self-approval-bypass bug class.** **HIGH — a lobster workflow step could self-approve a destructive tool:** an autonomous lobster step could set `_approvedByGate:true` (and spoof `_conversationId`) in its `toolArgs` to self-approve a requiresApproval/destructive tool and bypass the AHB destructive-tool gate; `server/lobster.ts` now strips BOTH signals and hard-sets `hasApproval:false`, so an autonomous step can NEVER self-approve. **MEDIUM — plan-executor identity fail-open:** `server/plan-executor.ts` fell back to the admin tenant on a non-numeric `plan.tenant_id` (a NOT-NULL column, so a corrupt/forged identity); it now fails CLOSED before any stamp. **SWEEP (same bug class, platform-wide):** a 3rd self-approval sibling in `server/task-planner.ts`'s autonomous step executor was closed, the `server/tools.ts` glued-name recovery hardened to `hasApproval:false`, and a fail-CLOSED **invariant 3** added to the step-executor policy guard so no executor can ever source `hasApproval` off `_approvedByGate` again. Architect confirming pass PASS — 0 remaining CRITICAL/HIGH; typecheck + agent-wiring audit exit 0. No new tools/tables/personas/capabilities. |
| **R125+68** | 2026-06-27 | **Release-sync round — a step-executor guard-coverage HIGH closed, plus a whole-platform live-stat resync (tools 393→394, capabilities 128→129).** The task-planner's autonomous step executor (`plan-executor.ts`) ran plan steps through a dispatch path the AHB destructive-tool-policy AUDIT didn't recognize as a guarded executor, so the coverage check couldn't prove those steps were policed — it's now registered in the guard's `STEP_EXECUTORS` + `EXECUTETOOL_ALLOWLIST` (`server/safety/guard-step-executor-policy.ts`), so every autonomous step executor on the platform is accounted for. The new live counts (394 tools, 129 capabilities) were propagated to every website surface, the comprehensive features doc, and both GitHub READMEs. Architect PASS; preflight + tsc + agent-wiring audit exit 0. No new tools/tables/personas/capabilities. |
| **R125+67** | 2026-06-26 | **Whole-app + 72h code review — 2 multi-tenant HIGH closed, plus a heartbeat prod-isolation fix and a stats resync.** **HIGH #1 — lobster pause→resume dropped the invoker's identity:** when an autonomous lobster workflow pauses for human approval and later resumes, it lost the original invoker's tenant and persona, so a non-admin launcher's post-approval steps ran as the admin/`system`-trusted identity (lobster's `undefined` invoker fails OPEN to the admin tenant, not closed); the fix persists the invoker tenant + persona in the paused state and restores them on resume, so resumed steps carry exactly the launcher's original authority. **HIGH #2 — cross-tenant attachment restore:** the attachment DB→disk restore path looked up `file_storage` by a user-derived filename with NO tenant scope, so a crafted filename could read another tenant's stored file; the lookup is now scoped to the conversation's tenant. **Plus:** the heartbeat `self_initiative` task is now prod-only (a shared-DB dev box no longer double-runs the prod-seeded row), and the landing-page + features-doc statistics were resynced to the live database. Architect post-fix pass PASS — 0 new CRITICAL/HIGH. No new tools/tables/personas/capabilities. |
| **R125+66** | 2026-06-25 | **Whole-app + 72h post-edit code review (clean) + a delivery-pipeline tenant-attribution telemetry fix.** Four parallel architect passes (sensitive core / revenue + background / SSRF + delivery / frontend) over the last 72 hours returned PASS with 0 CRITICAL / 0 HIGH. The one delivery-cluster MEDIUM was verified a security FALSE POSITIVE — delivery assets are capability-gated at the `/uploads` middleware, not tenant-gated — and downgraded to a telemetry-accuracy LOW, then fixed: the delivery pipeline was stamping a hardcoded default tenant onto the signed download URL, both delivery-engagement events, and both publish-to-own-server callers; it now threads the real request tenant end-to-end so delivery telemetry and signed-URL scoping reflect the true tenant. Live capabilities count resynced 126 → 128. typecheck + agent-wiring audit green. No new tools/tables/personas/capabilities. |
| **R125+64 → +65** | 2026-06-25 | **Whole-app + 72h security review — 2 HIGH closed — plus a governance round that made the autonomous-loop contracts mechanically checkable (architect PASS, +1 security regression test).** **HIGH #1 (R125+65):** the autonomous plan/lobster step executors ran every plan/workflow step through the RAW tool dispatcher, which skips the destructive-tool policy layer (trusted-persona / structured-args / approval / value-cap gates live only on the guarded path) — both now enforce the policy BEFORE each step and fail CLOSED, the policy persona resolving from the run TENANT so internal/autonomous and admin/owner runs act as the trusted `system` persona while any real non-admin invoker gets no trusted name (trusted-only and approval-required tools fail closed); deliberately NOT routed through the guarded executor, whose human-in-the-loop await would deadlock an autonomous run. **HIGH #2 (R125+65):** project-create linked a new project to a conversation id with an UNSCOPED UPDATE, and that id (unlike `_tenantId`/`_personaId`) wasn't stripped from model-authored step args, so a step could spoof a victim tenant's conversation — now tenant-scoped with a `RETURNING` guard, the link INSERT gated on a matched row in the caller's own tenant. **R125+64 (governance + security):** the 8 autonomous-loop contracts gained `verifier` (`independent`/`self`/`deterministic` — a loop must not grade its own output) and `spend` (`capped`/`bounded`/`none`/`unbounded` — token-blowout ceiling) fields, and the Loop Doctor now ERRORs on a self-grading loop, an unbounded-spend loop, and any `capped` loop whose source doesn't reference the atomic claim-before-spend seam (it honestly downgraded one mislabeled loop); plus an intra-tenant persona-knowledge leak in capability-recall was closed (it now returns the active persona's own rows plus global rows, not other personas' private rows). No new tools/tables/personas/capabilities. |
| **R125+62 → +63** | 2026-06-23 | **Autonomous-loop contracts (governance) + a top-tier model-lineup refresh.** **R125+62:** the Forward-Future Loop Library reviewed out as curated prompts + doctrine with zero importable code, so the discipline was built natively — all 8 real autonomous loops (CI self-healer, auto-git-push, jury-queue drainer, skill-optimizer, tenant-isolation audit, BWB weekly render, agent-knowledge refresh, heartbeat tasks) now declare a typed objective / check / feedback / stop-conditions / escalation / authority / fail-mode contract (every mutating or destructive loop fails CLOSED), validated by a new "Loop Doctor" audit that derives the live workflow set and ERRORs on any uncontracted loop (it caught a real umbrella workflow on the first run), harnessed as weekly-maintenance Pass 12, with the contracts indexed into agent-knowledge + the capability registry so personas know the loops exist (34/34 unit tests). **R125+63:** removed `claude-fable-5` entirely (Anthropic's Fable 5 was shut down) and added `z-ai/glm-5.2` as a new top-tier OpenRouter model (verified live: 1M-token context) across the powerful/reasoning ladders, free-model rotation, resource predictor, context-window guard and cost ledger; the locked 4-model jury frontier is unchanged. Architect PASS throughout. No new tools/tables/personas/capabilities. |
| **R125+60 → +61** | 2026-06-23 | **Two whole-app + 72h security reviews — 3 HIGH closed (architect PASS, 0 new CRITICAL/HIGH, +2 auth regression tests).** A plan/lobster step-executor tenant+persona escalation let a non-admin tenant run owner-only tools via a plan/lobster step — the executor force-stamped the admin tenant but never the persona, and the forced tenant auto-satisfied the RCE guard's tenant check, leaving the persona stamp the only gate. Fix: the real invoker tenant + persona are now threaded through the plan and force-stamped, any model-supplied `_tenantId`/`_personaId` is stripped first, and the persona-stamp is gated on the caller's REAL pre-force tenant — so non-admin plans still run but RCE steps fail closed. An SSRF DNS-rebind TOCTOU was closed at 4 more public-fetch callsites by pinning the undici dispatcher to the already-validated resolved addresses (destroyed in a `finally`). And a `vc_` API-key admin confusion was closed so an admin-tenant API key never confers platform-admin when `ADMIN_PIN` is unset. No new tools/tables/personas/capabilities. |
| **R125+56 → +59** | 2026-06-21 | **BWB render-reliability + chat-context-hygiene hardening sprint.** EIO-resilient reads across the video render-farm path (Replit's Reserved-VM overlayFS intermittently throws `EIO` on ordinary reads — a new helper retries only on EIO and re-throws once exhausted so a dead disk still fails closed); a bounded auto-retry on TRANSIENT infra faults in the weekly-recap orchestrator (fails closed on real content/config errors, claims the spend governor fresh before each attempt); an AST regression guard that fails CI if an unguarded read-class fs op is reintroduced on a render-path file; and observation masking in the chat round loop that trims stale tool-output bodies (dropping stale images — the biggest token win) while preserving call↔result pairing, cutting Lost-in-the-Middle rot on long agentic turns. Every round architect PASS (0 CRITICAL/HIGH/MEDIUM), unit-tested, typecheck clean. No new tools/tables/personas/capabilities. |
| **R125+55** | 2026-06-20 | **Proactive skill-aware re-decomposition in the task planner (SkillWeaver SAD, arXiv:2606.18051).** The planner used to discover an unusable tool only reactively — a step fails mid-run, triggering a costly replan. Now, right after it decomposes a task, it validates every step's tool against the real registry BEFORE execution and re-decomposes ONCE with explicit feedback if any step references a blocked or hallucinated tool. A single acceptance gate accepts the revision only if it strictly reduces the tool-mismatch count AND is structurally sound (no dangling/cyclic step dependencies via topological sort), so a refine can never hand back a worse plan; bounded to one iteration, fails OPEN. Shipped behind a code review — architect PASS after closing 1 HIGH (a mismatch-only check could adopt a deadlocked plan). Wiring audit CLEAN (393 tools). A behaviour layer over the existing planner — no new tools/tables/personas/capabilities. |
| **R125+54** | 2026-06-20 | **Difficulty-adaptive UP-route in the AUTO path.** The platform already down-routed trivial requests away from the expensive multi-model heavy loop (arXiv:2605.22687, the "illusory AI productivity" finding); this round adds the mirror direction — when a request looks genuinely hard (complexity markers / length / cross-domain reasoning) but wouldn't otherwise trip the heavy ensemble, the AUTO path UP-routes it to the high-end model instead of answering cheap-and-shallow, tagged `request_class='adaptive-hard-route'` and counted by a new `upRouteCount` metric on the Orchestration Efficiency card on `/admin/ecosystem-health`. ADVISORY + fail-open (only shapes the AUTOMATIC route, never blocks an explicit `ensemble_query`/`jury_triage`; telemetry fire-and-forget); the cost-exempt scoping of the sanctioned up-route is locked by a static regression test. Shipped behind a whole-app + 72h code review — two parallel architect passes (sensitive core + revenue/agentic/jobs), both PASS, 0 CRITICAL/HIGH/MEDIUM. Wiring audit CLEAN (393 tools), tsc + esbuild build green, preflight stale-strings CLEAN. A behaviour layer over the existing AUTO path — no new tools/tables/personas/capabilities. |
| **R125+53** | 2026-06-19 | **Actor-Critic Reflection in the supervisor loop.** When an agent tries something, it fails, loops, retries and STILL spins with no success, the platform no longer just halts or blindly upgrades the model: a SECOND independent LLM (the critic-coach) reads the actual failed output, diagnoses WHY it failed, and hands targeted "do this / don't repeat that" guidance back to the SAME primary loop for one more INFORMED retry — paired with a model escalation (the "Combined" mode). The critic runs as an ISOLATED completion (reviewer-independence invariant — failed output passed as DATA, never by threading live conversation history); fails OPEN (any error/unparseable result falls through to the existing halt); a single `decideStuckRecovery` gate; escalation clamped at 2 and never downgrades. Shipped behind a whole-app + 72h code review — architect PASS, 0 CRITICAL/HIGH — that closed 2 MEDIUM (a session-scoped advisory lock in auto-consolidation now released in a `finally` so it can't starve future tenant consolidation; a stale "208 tables" → "210" corrected on the pricing + about pages). Wiring audit CLEAN (393 tools), tsc + esbuild build green, preflight stale-strings CLEAN. A behaviour layer over the existing loop — no new tools/tables/personas/capabilities. |
| **R125+52.48+sec** | 2026-06-19 | **Whole-app + 72h code review (two parallel architect passes — sensitive core + revenue engines/jobs) — architect PASS, 0 CRITICAL/HIGH/MEDIUM.** Closed 1 LOW client information-leak finding: the AI Daily Briefing routes were returning raw server `err.message` text to the browser on 500 errors (9 handlers); all nine now log the real error server-side and return a generic "Internal server error" so internal database/provider detail can't leak to the client. Wiring audit CLEAN (393 tools), tsc + esbuild build green, preflight stale-strings CLEAN. No new tools/tables/personas/capabilities. |
| **R125+52.47+sec** | 2026-06-18 | **Whole-app + 72h code review (3rd pass) — 4 findings closed (architect PASS).** A cost-cap backstop added the two most expensive autonomous tools (`second_opinion`, `venture_discovery`) to the dispatcher's hardcoded expensive-tool set so the per-call spend throttle still fires even if the rate-limiter config fails to load; a projects lookup in the auto-transcript path is now tenant-scoped and fails closed so a poisoned conversation project id can't redirect downstream file writes onto a foreign project; the Token Efficiency probe import on the ecosystem-health dashboard moved inside its per-probe try with a full default shape so a probe-module load error degrades just that one card; and a founder-quote tool count was corrected 392 → 393. Wiring audit CLEAN (393 tools), tsc + esbuild build green. No new tools/tables/personas/capabilities. |
| **R125+52.44 → +52.46** | 2026-06-18 | **Token Efficiency telemetry + two whole-app security/correctness reviews.** A new **Token Efficiency** card on the ecosystem-health dashboard surfaces three READ-ONLY per-request overhead metrics so wasted spend is measurable, not a vibe: cache-hit starvation (cache-hit % on large ≥5000-token prompts over 30 days), instruction bloat (the fixed system-prompt token tax, measured live), and MCP tool bloat (the serialized tool-catalog token tax) — tenant-scoped, fail-soft, purely additive (no writes, no schema change). Two whole-app + 72h code reviews (architect PASS): **2 HIGH** closed in the Venture Discovery loop (a budget reservation that settled even on $0 real spend now releases instead of settling; a non-atomic stage-advance that two concurrent approvals could double-execute now uses an atomic compare-and-set) and **2 MEDIUM** closed (a linked-conversation backfill now joins through `projects` with a tenant guard so a poisoned cross-tenant link can't stamp a foreign project onto a conversation; the briefings routes gained Zod validation plus a 0-coordinate fix). No new tools/tables/personas/capabilities. |
| **R125+52.43+sec** | 2026-06-17 | **Tenant-isolation nightly-audit hardening + triage.** The nightly cross-tenant security audit was silently skipping oversized source files (they blew the model's input cap), so the green/exit-0 result wasn't honest; it now splits big files into overlapping windows and only counts a file audited when *every* window passes. A triage of 62 flagged findings closed **8 genuine cross-tenant isolation defects** — the skill-synthesizer's writes and several skill-library reads now require an explicit tenant id and fail closed — with the remainder verified as false positives (intentional platform-global tables, guards enforced at another layer, stale source-drift). 3 architect passes → PASS, typecheck green. |
| **R125+52.42** | 2026-06-17 | A new **agent second-opinion / cross-check** (the `second_opinion` tool, wired to all personas, no count changes): when the native multi-model ensemble returns a low-confidence answer (concordance κ < 0.5 or a single proposer), the platform automatically fetches an independent cross-check verdict *before* escalating to a human. That spend routes through a managed panel → judge → synthesize backend behind a hard **$25/day owner-only cost cap**, which this round hardened against cost-drift overshoot (architect HIGH → accepted LOW): a deterministic worst-case reservation clamp (every call reserves a deliberately pessimistic estimate before any money moves), a fail-closed cost-drift latch (the first time a real bill exceeds its reservation the whole feature disables itself and pages the owner instead of quietly spending more), and a dynamic reserve floor (each later reservation rises to the highest real cost seen that day). +11 query-free guard tests (20/20), whole-app + 72h code review (architect PASS). |
| **R125+52.39** | 2026-06-15 | A nine-round security + reliability hardening sprint (+1 skill, no other count changes): the run-completion judge now runs on a model distinct from the worker set, an SSRF DNS-rebinding TOCTOU was closed by pinning the high-risk public-fetch socket to the already-validated IPs, the multi-model jury's proposer set now fails OPEN to the default pool when caller ids dedupe to empty, every health probe now carries a `degraded` marker (a failed probe shows "telemetry unavailable" instead of healthy zeros), self-heal attempt updates are tenant-scoped, a mid-run budget-adaptive strategy controller was added (advisory, fail-open), plus a new engineering-discipline skill — three of the nine rounds were whole-app + 72h code reviews (architect PASS, agent-wiring audit exit 0). |
| **R125+52.25** | 2026-06-13 | Whole-app code review closed 2 HIGH + 2 MEDIUM (cost-governance / tenant-isolation correctness, no count changes): the multi-model jury's premium spend no longer pollutes the daily metered-Anthropic circuit breaker (exempted at the source while still billed at its real cost), the chat engine can never persist a blank reply on a background/scheduled/webhook turn, and two tenant-scope checks were tightened to reject invalid ids. |
| **R125+52.22** | 2026-06-11 | Live **Instant AI Readiness Audit** on the `/audit` wedge — point it at any public site and get a real scored report (/100 across AI Access, Structured Data, Metadata, Social, Technical → A–F grade + recommendations). Plus a whole-project security review that closed cross-tenant read leaks and hardened the SSRF jail against DNS-rebinding (validated resolved addresses pinned per redirect hop). |
| **R98.20** | 2026-05-05 | CI concurrency group — killed the cancellation-email storm (one cancellation per editing session, not one per job). |
| **R98.19 + 98.19+sec** | 2026-05-05 | Memory v2 (confidence-scored facts, debounced writes, dedup, 8K recall cap) + whole-app code-review sweep that closed 5 silent-degradation bugs from CommonJS `require()` in ESM `try/catch`. |
| **R94** | 2026-05-03 | Tenant cost-attribution integrity — every auth path wraps in `runWithTenant()`; AsyncLocalStorage propagation closes 9 distinct High-severity findings. |
| **R83-R95** | 2026-05-02 → 03 | 24-hour security sweep — outbound redaction gate, prompt-injection scanner, streaming-aware prompt cache, orphan tool-call repair, tenant-context end-to-end. |
| **R80** | 2026-05-02 | Claude Code subagent importer — paste a `.claude/agents` URL, get a fully-governed multi-tenant runtime adapter with tier-aware policies and autonomy rules. |
| **R79.3** | 2026-05-02 | Full HITL approval surface — one-click HMAC-signed approve/deny emails, owner-self-email auto-approve, multi-day red CI gate closed (195/195 hard-gate green). |
| **R74.13y** | 2026-04-28 | Felix autonomous loop (dry-run) + SWD-inspired verification rail + two-pass architect security sweep. |
