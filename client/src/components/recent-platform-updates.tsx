import { Link } from "wouter";
import { ArrowRight, Sparkles } from "lucide-react";
import { CURRENT_SOURCE_RELEASE } from "./prepublication-notice";
import releaseFacts from "../../../docs/release-facts.json";

const updates = [
  {
    title: "Weekly recap reliability and a Friday readiness email",
    business: "The weekly recap starts from the usual prompt, keeps real numbers such as blood sugar readings, and cuts a stray figure instead of giving up. A Friday email reports whether what Saturday's build depends on is reachable.",
    technical: "Command-first launch admission, source-grounded non-weight numbers in the weight guard, salvage of the best draft, and a read-only Friday check sent through verified owner Gmail with a dated message key.",
  },
  {
    title: "Spend-only approval and a restricted shell",
    business: "Your assistant asks before spending money, running a full shell, sending email or changing approval rules, and otherwise gets on with the work.",
    technical: "Owner-tenant spend classification, read-only shell allowlist without approval, atomic daily allowance for declared amounts, and owner-key approval routes that are off until the key is configured.",
  },
  {
    title: "Task ledger, Agent Hub and direct jury lanes",
    business: "Delegated work counts as done only when its file actually opens, Felix can read Agent Hub messages, and the owner jury calls each model company directly.",
    technical: "task_ledger with Drive verification and a shared JSON mirror, Felix-only agent_hub tool, and JURY_DIRECT_LANES for OpenAI, Anthropic and xAI.",
  },
  {
    title: "Claude Opus 5.6 & GPT-6.3 Astra Standing Jury + Sonnet 5.6 Reasoning (GPT-6 Luna Workhorse Preserved)",
    business: "Complex multi-model jury reviews now pair Claude Opus 5.6 (Direct Anthropic) and GPT-6.3 Astra (Direct OpenAI) with DeepSeek V4 Pro, and deep reasoning or coding tasks route to Claude Sonnet 5.6—while GPT-6 Luna remains the primary workhorse for everyday chat, Felix, subagents, classification, and routine automation.",
    technical: "Wired claude-opus-5-6 ($4/$20 per 1M, 1M ctx, 128K out) and gpt-6.3-astra ($8/$40 per 1M) onto the standing 3-lane frontier jury (Openference DeepSeek V4 Pro, Direct OpenAI GPT-6.3 Astra, Direct Anthropic Claude Opus 5.6) and claude-sonnet-5-6 ($2/$10 per 1M) on the explicit-owner reasoning tier and auto-router reasoning/coding categories, with automatic temperature/top_p/top_k stripping, CLAUDE_SONNET_56_REASONING_DISABLED=1 kill switch, and baseline fast/balanced tiers untouched.",
  },
  {
    title: "GPT-6 Luna Main Workhorse, Owner GPT-6.3 Controls & Consequential-Action Checkpoints",
    business: "Everyday assistant work runs on fast, low-cost GPT-6 Luna, while high-stakes agent actions pass through an independent decision checkpoint before spending money, changing system state, or executing irreversible operations.",
    technical: "Combines direct OpenAI gpt-6-luna working defaults (chat-model-default, felix-model-policy, goal-contract, Daily AI Insights fallback) with explicit owner-only GPT-6.3 grants (felix-gpt-6-3-grant) and independent gpt-6.2-astra consequential-action checkpoints (felix-gpt-6-3-checkpoint) that fail closed on budget-lookup errors and isolate untrusted tool evidence.",
  },
  {
    title: "Meta AI Glasses Android Companion App v3 & Screen-Lock Continuity",
    business: "The Android Companion App for Meta AI Glasses keeps hands-free voice and glasses camera sessions running smoothly even after locking your phone, paired with dedicated camera/audio/display privacy disclosures at /privacy.",
    technical: "Ships android/VisionClawCompanionApp v0.3.0 (foreground session service for screen-lock continuity, VisionClaw launcher icons, release-channel signing config, malformed base-URL guards, toolCallCancellation/send-failure logging, and API-key redaction in WebSocket error status messages) alongside verified /v1/glasses/* gateway routes.",
  },
  {
    title: "December 21 Cross-App Code Review & Security Hardening",
    business: "A full-platform and 7-day code review tightened owner-only AI spend boundaries, fixed the Settings Anthropic API key health check, hardened high-stakes action checkpoints against prompt injection and budget-lookup failures, and improved fallback cost accounting.",
    technical: "Closed 2 HIGH, 3 MEDIUM, and 1 LOW findings: required explicit owner tenantId on metered claude-sonnet-5-6 reasoning (no undefined fallback), counted metered Direct Anthropic jury spend against the shared Anthropic daily breaker (llm.anthropic), decrypted and validated stored Anthropic DB keys in Test All Keys (removing a dead 502 retry), failed closed on checkpoint budget-lookup errors with <untrusted_evidence> framing, retained conservative post-dispatch spend on failed Daily AI Insights Luna fallback calls, and redacted ?key= in Android WS error strings.",
  },
  {
    title: "Owner Playbook Builder & Inspection Tools",
    business: "The owner workshop at /admin/playbook-builder turns plain-text instructions into versioned drafts with reviewed synthetic test suites, retained run ledgers, exact correction approvals, and private archive exports—without auto-publishing or activating global skills.",
    technical: "Adds owner-only Playbook Builder routes, signed exact-run queue handoffs, immutable revision/suite bindings, private Drive export verification, and playbook-inspection domain tools. Authoring and review work even while model execution is disabled; parent $1/165-call and provider limits remain.",
  },
  {
    title: "Weekly Recap Reliability & Whole-Operation Drive Deadlines",
    business: "Weekly recap jobs now honor cancellation across the whole worker without losing saved checkpoints, require explicit launch intent in owner chat so maintenance or read-only prompts never trigger paid builds, and reuse completed clips, transcripts, images, and render runs after restarts.",
    technical: "Combines cooperative whole-worker cancel with PID-reuse guards (bwb-cancel), bounded affirmative owner-chat intent admission (bwb-web-chat-intent), crash-restart asset reuse preventing duplicate GitHub farm dispatches, and whole-operation Drive auth/upload/download deadlines without replaying uncertain uploads.",
  },
  {
    title: "Advisory Owner Spend Notices, Model Trials & Guarded Lenovo Recovery",
    business: "Owners receive a daily UTC cost breakdown and deduplicated rapid-growth alerts through verified Gmail without pausing active work, alongside manual owner model trials (GLM 5.4, MiniMax M4, GPT-6.2 Sol/Astra, CheaperInference) and an interactive Lenovo recovery checklist.",
    technical: "Production health ticks observe agent_cost_ledger with durable dedupe claims and a production-only disable switch. Guarded Lenovo recovery requires explicit stop confirmations and exact snapshot matching under the shared inference lock. Owner model trials and CheaperInference discovery preserve reservation and no-uncertain-replay bounds.",
  },
  {
    title: "December 9 Cross-App Code Review & Security Hardening",
    business: "An application-wide code review tightened Drive file sharing and metadata access, restricted shared browser screenshots to platform admins, fixed Playbook Builder link safety and editing glitches, and hardened timeout and budget-overrun accounting.",
    technical: "Enforced requireTenantDriveFileAccess on google_drive share/info and scoped non-admin status probes, gated /api/browser/screenshots/global/:filename to platform admins, added safeUrl() and stable step keys in Playbook Builder, guarded Playbook/Legion timeout promises against unhandled rejections, wired retainAggregateAiObservedOverrun into runCheaperBudgeted, fixed outreach spread precedence, and normalized empty tool_name in spend-notice SQL. Scoped review is not whole-platform certification.",
  },
  {
    title: "Mellum background work with a verified Spark backup",
    business: "Owner-approved Lenovo processing turns screened runbooks into source-backed reference material on an enabled overnight schedule. Your questions and interactive troubleshooting stay on the main assistant route; broader routine compaction remains separately gated.",
    technical: "Direct Lenovo remains primary. The installed Spark relay completed a real production arithmetic probe on the exact approved Mellum model, with token usage and ledger accounting confirmed. The minute schedule is enabled; actual outage-triggered switching is not proven. Unknown generation outcomes never authorize automatic replay.",
  },
  {
    title: "Daily AI Insights and source-bound release checks",
    business: "Connected research agents can share daily reports and separate reviews without automatically adopting suggestions. Current dashboards and documentation distinguish measured features from ideas and unfinished work.",
    technical: "Portable release verification runs against exact source candidates on GitHub, not stale receipts. Source pushes and application deployment are separate. Optional connection-alert emails retain their own activation gate.",
  },
  {
    title: "Safer source fetching and undo-policy failures",
    business: "Structured page extraction refuses unsafe connections before contacting them. If required undo-policy checks are unavailable, the attempted action stops rather than proceeding without verified protection.",
    technical: "The extraction caller now uses the shared DNS-pinned HTTPS fetch boundary and refuses redirects before contact. Snapshot-policy plumbing errors fail closed at pre-dispatch. Both old failures were reproduced in offline fixtures; this is not whole-platform or production certification.",
  },
  {
    title: "Delivered apps open separately from your workspace",
    business: "Self-contained HTML apps can still open from a Play link. The preview no longer shares your signed-in workspace's browser storage or can make background requests to the workspace. Download remains available.",
    technical: "The HTML Play response now uses an opaque-origin browser sandbox. Inline JavaScript and CSS and browser downloads remain supported; the preview cannot make background requests or load remote resources. Signed-link and file-ownership checks are unchanged.",
  },
  {
    title: "Website Audit: layout second opinion",
    business: "The owner can request an optional GLM 5.4 second opinion on a public or synthetic screenshot and related CSS. It suggests what to check, without editing or publishing the website.",
    technical: "The opt-in Website Audit panel sends only the public or synthetic screenshot and CSS the owner explicitly submits. It uses a capped GLM 5.4 advisory request, returns verification steps, and does not run proposed code.",
  },
  {
    title: "Lower-cost option for routine owner work",
    business: "Included model routes still go first. For routine owner work that needs the paid fallback, GPT-6 Luna can be preferred when it meets the existing pricing rules. This is not a new charge or default for customers.",
    technical: "Optional CheaperInference GPT-6 Luna selection is limited to owner fast/balanced paid fallback after included lanes. Live-catalog discount, list and reserve-rate comparison, authorization and budget checks still apply; pins and advanced tiers are unchanged.",
  },
  {
    title: "Web research and private slide delivery",
    business: "Existing web research tools can collect more pages from supported public sites. Slides created with a customer's Google connection stay under that account's sharing settings rather than being made public by default.",
    technical: "Existing Firecrawl tools now use v2 with bounded pagination and cancellation. Crawl depth counts URL path segments, not link hops. Tenant-created Slides require Google account access, and memory edits cannot change record ownership.",
  },
  {
    title: "Finished but Not Billed: HVAC billing review",
    business: "The proposed $175 manual pilot helps an HVAC office find completed jobs that may need a billing check. The owner workbench accepts up to 30 coded jobs, flags holds and conflicting records, and exports a handoff for office review. No checkout or invoices are sent.",
    technical: "The owner-only Business Pilot Tools workbench validates bounded CSV inputs locally and exports review status without storing or uploading batch records. A missing match is not billing authorization; no payment or accounting integrations were added.",
  },
  {
    title: "Working context with references to the original conversation",
    business: "A later conversation can pick up relevant goals, decisions, corrections and next steps from authorized prior work. What the assistant reported remains distinct from what the user said or what the system verified.",
    technical: "The existing extraction call records bounded pointers to persisted message excerpts. Retrieval revalidates tenant, persona, project, message revision and tombstones; existing consolidation compacts pointers. No weight training, separate model call or execution authority is added.",
  },
  {
    title: "More owner model choices and bounded local memory work",
    business: "The owner can choose GPT-6.2 Sol or Astra for an appropriate job. An explicitly requested jury can use the configured frontier panel, while optional local memory assistance handles smaller internal jobs. Availability and task quality depend on configuration and evidence.",
    technical: "Manual GPT-6.2 selection and the optional direct-owner DeepSeek V4 Pro / GPT-6.2 Sol / Fable 5.2 jury remain separate from automatic defaults. The opt-in jury respects the subscription-first path and metered reservations. Bounded local memory tasks use configured local lanes, not wider tenant access.",
  },
  {
    title: "Backup confidentiality and safer release preparation",
    business: "Backup routines check who can access the approved destination. Source publishing and app rollout remain separate; a Railway startup repair was verified in isolated staging, not certified across production.",
    technical: "Backup uploads reject ambiguous or non-private effective permissions. Snapshot preparation checks the publishing workspace before cleanup and sets a retained-size budget. Isolated Railway staging has separate startup and schema evidence; neither source sync nor that evidence establishes production parity.",
  },
  {
    title: "Current account checks for MCP keys",
    business: "A previously issued MCP key no longer grants access when its owning account is disabled. If the platform cannot verify current account activity, it does not accept the key.",
    technical: "Modern MCP bearer verification joins the key to its current active tenant in one authorization lookup before constructing the request's MCP server. This is a focused safeguard, not a completed tenant audit.",
  },
  {
    title: "Subscription, memory and finished-video integrity repairs",
    business: "An old paid checkout is no longer enough to reactivate a canceled subscription. Memory replacement saves the new fact before retiring the old one, and force-cancel preserves finished video jobs. These are source changes, not evidence of production rollout.",
    technical: "Current subscription status/customer/price checks cover activation and both subscription webhook upgrade paths. MCP replacement and successor linking share one database transaction; force-cancel updates only active statuses. The MCP persona catalog column and Hono advisories are corrected. Source review and bounded local checks do not clear incomplete tenant auditing or staged RLS.",
  },
  {
    title: "Demo Studio and integrated interface-quality guidance",
    business: "The owner sidebar now opens Demo Studio: author steps, add screenshots, preview playback, save/reopen a project file and export an offline HTML walkthrough. Walkthroughs are labeled reconstructions, not live recordings. Drafts require an explicit project download.",
    technical: "The existing build_html_app tool accepts the same validated demo contract and renders without a model call. Shared escaping, bounded raster data, sandboxed previews and deterministic timeline seeking keep the output self-contained. Ordinary HTML generation now always requests mobile/keyboard access, difficult-data handling, recovery states and motion restraint. Server validation is static DOM analysis, not JavaScript execution proof.",
  },
  {
    title: "Reliability review and clearer account boundaries",
    business: "Recent repairs cover model selection in Settings, Memory navigation and account ownership checks. Scheduled wake-ups now save their event and handoff together; uncertain old outcomes require review instead of blind retries. Provider diagnostics are owner-only. Not every journey has been verified.",
    technical: "November 6 changes enforce explicit tenant scope for insight recovery, channels, research projects, agent parent runs, wakes and task forces. Wake event insertion and schedule completion are now atomic, with central bus hooks preserved. Old ambiguous firing claims fail visibly; downstream delivery is not exactly-once. Provider health requires the current platform-admin role. Audit coverage remains incomplete.",
  },
  {
    title: "Engineering Q&A and a current feature inventory",
    business: "The owner-only Engineering Q&A menu offers 19 source-linked comparisons, search, filters and private notes. Both landing views, the dashboard, navigation and repository guides now share the current source summary and dated inventory.",
    technical: "Owner notes use tenant-scoped persistence and stale-write protection; they remain literal reference text, not agent instructions. Static metadata and the PWA manifest track the measured registry. No new tools, customer permissions or automatic workflows are introduced by this reconciliation.",
  },
  {
    title: "Webhook follow-ups stay with the right conversation",
    business: "Supported issue and pull-request follow-ups keep their tenant-bound conversation instead of starting over. Disabled, reassigned or invalid bindings are refused rather than mixed into another conversation.",
    technical: "Persistent trigger/configuration/repository/item bindings use row-locked allocation and bounded capacity. Generic events keep separate trigger context. A new binding column needs publication schema reconciliation; rollback preserves stored bindings. No event deduplication or concurrent-turn serialization claim.",
  },
  {
    title: "Read-only run confirmation",
    business: "Confirmation in the sidebar checks saved workflow evidence and links to the matching Replay run. It does not replay actions, rerun jobs or turn a successful tool call into proof of a business outcome.",
    technical: "Tenant-scoped bounded history/detail reads, identity-bound assessment, visible retrieval errors and source-bound offline acceptance receipts. Unsupported journeys and missing outcome evidence remain unverified; confirmation grants no release approval.",
  },
  {
    title: "Harness diagnosis and bounded prompt trials",
    business: "Harness diagnosis prioritizes recurring failures before proposing improvements. Optional prompt compaction is a development trial, not proven savings or automatic model promotion.",
    technical: "Training-only recurrence priorities retain existing independent activation gates. Schema-whitespace compaction is opt-in for internal owner plan steps; missing evidence restores the baseline. Synthetic model comparisons do not establish live task gains.",
  },
  {
    title: "Every selected daily upload gets reviewed",
    business: "Weekly recap preparation includes every selected daily upload, including longer recordings. Source material is not discarded just to keep the recap short.",
    technical: "Drive discovery and transcription remove the short-clip duration ceiling. Transcription and planning identities bind the complete selected source set, including cached results; finished recaps and out-of-window filenames remain excluded.",
  },
  {
    title: "PDF ownership and payment evidence safeguards",
    business: "PDF editing and inspection require files owned by the requesting account. Mission payment evidence remains tied to the correct mission and refund identity. Focused checks are not certification of every payment or customer journey.",
    technical: "Tenant-owned stored bytes guard PDF fill/edit/inspection and header images; output names are generated. Mission payment links bind PaymentIntent metadata, validate cached linkage and use bounded exact-parent/session recovery without relaxing owner, stage or refund-ID gates.",
  },
  {
    title: "Safer coding documentation and scoped release checks",
    business: "Coding agents verify documentation against working code without treating legacy bugs as permission to ignore security or owner decisions. Release checks report exactly what they tested; the broader tenant audit remains incomplete.",
    technical: "Aligned engineering instructions preserve tenant, payment, approval and budget boundaries, report encountered discrepancies and avoid unrelated rewrites. Source-bound targeted regressions, type/surface/domain/build checks and independent review are distinct from whole-repository clearance or publication approval.",
  },
  {
    title: "Business health and saved re-scans",
    business: "The owner-only manual workbench turns supplied operating totals into five indicators, saved baselines and period comparisons. Missing information stays Unknown; it does not invent a business health score.",
    technical: "Tenant-scoped private history, bounded inputs and dependency-safe deletion. Semantic request IDs prevent duplicate saves and reject conflicting reuse. Felix and Forge use the same guarded owner-invoked business_pilot contract.",
  },
  {
    title: "Release readiness and Governance evidence",
    business: "Two owner-only pilots organize six release evidence areas and six governance controls, including dates, references and gaps. Human review remains necessary: a report is not certification, legal advice or permission to publish.",
    technical: "Deterministic manual evidence inventories with freshness policies, explicit limitations and durable report history. Source documents and implementation assertions are not independently verified; background workers receive no owner authority.",
  },
  {
    title: "Cost/routing estimates without automatic changes",
    business: "The owner can compare supplied token usage, prices and quality evidence. Qualified potential savings require current evidence. The pilot estimates costs; it never changes production routing or proves application-wide budget enforcement.",
    technical: "Bounded manual pricing/usage inputs, explicit unknowns and a separate quality-evidence gate. Owner provider fallbacks retain their own opt-in, reservations and ceilings; the report grants no spend, retry or routing authority.",
  },
  {
    title: "Website readiness with source evidence",
    business: "Website audits include five read-only checks for services, area/hours, pricing or quotes, inquiry links and missing next-step information. Finding a booking link does not prove a booking works.",
    technical: "Reuses homepage evidence and inspects at most two explicitly linked same-origin information pages with pinned retrieval and strict byte/time limits. No scripts, form submission, customer information or live-agent benchmark.",
  },
  {
    title: "Company report packages and narrated audio",
    business: "Company report workflows combine sourced research, detailed business recommendations, readable deliverables and narrated audio. Full report completion requires its audio; retained artifacts support recovery without calling unfinished delivery a success.",
    technical: "Bounded report compilation, section-linked evidence and review, retained compiler-response recovery, child-process hard deadlines and narrative-safe audio segmentation. Provider entitlements, cost controls and delivery verification still apply.",
  },
  {
    title: "Alert logs kept private to the owner",
    business: "The owner's alert archive retains operational notifications for review. It stays separate from ordinary customer files and does not prove an email reached the inbox.",
    technical: "Owner-only alert routes and a reserved private archive. Company report package PDFs are excluded from generic file lists, reads, deletion, agent recovery and upload/download fallbacks; dedicated owner download authorization remains required.",
  },
  {
    title: "Outcome-first briefings and delivery checks",
    business: "Briefings emphasize decisions, evidence, unknowns and next steps. Cost audits distinguish receipt-backed deliveries from incomplete work; a receipt is not customer acceptance or proof of inbox delivery.",
    technical: "Existing-tenant outcome aggregates, artifact postflight validation and customer backchecks preserve authority receipts and exact output identity. Period-wide costs are labeled proxies, not attributed workflow profit or measured savings.",
  },
  {
    title: "Video packaging linked to actual evidence",
    business: "Video workflows connect titles, descriptions and packaging to the actual narrative and supplied facts. Packaging does not independently authorize rendering, paid retries or public posting.",
    technical: "Shared Built With Bob packaging and weekly-render evidence preserve source figures and narration constraints. Report, delivery and paid-stream recovery retain bounded attempts and explicit uncertainty.",
  },
  {
    title: "Stock and crypto paper simulations",
    business: "Treasury's owner-only pilot compares historical stock, Bitcoin, Ethereum and Solana strategies with explicit fees, slippage and a benchmark. It does not place trades or promise returns.",
    technical: "Historical daily-bar replay with causal next-open fills, frozen trend/reversion/breakout/RSI presets, persisted equity/fill evidence and optional Jev shadow review. No broker connection, real-money orders or automatic strategy promotion.",
  },
  {
    title: "Optional AgentID sign-in",
    business: "Configured installations can offer AgentID alongside existing human sign-in. Agent accounts have limited access and do not become administrators.",
    technical: "OIDC identity validation, state/nonce/PKCE, session rotation and token-expiry enforcement. Reserved agent identities use non-admin trial tenants; credentials and an exact opt-in flag are required. Authenticated live expiry and cross-tenant behavior are not independently certified.",
  },
  {
    title: "Personal support with Robert",
    business: "Robert is a dedicated specialist for journaling, emotional check-ins, recognizing personal patterns and choosing practical next steps. Shared installation defaults do not include private owner history.",
    technical: "Name-based persona synchronization retains existing environment-local identities. Clean-install tests preserve canonical planner/orchestrator identities independently of the configured generalist name.",
  },
  {
    title: "Clearer model choices and cost controls",
    business: "Owner workflows prefer Luna for routine work and Sol for demanding work, with authorized fallbacks. An optional CheaperInference paid lane has its own shared $20-per-day cap—not a platform-wide spending guarantee.",
    technical: "Requested, resolved and provider-reported models are separate evidence fields. The owner-only paid fallback uses reserve-before-spend accounting and exact opt-in; selected image operations share the lane cap. No new automatic paid retry or guaranteed serving floor.",
  },
  {
    title: "More reliable long-running conversations",
    business: "Progress checks can detect stalled replies; compacted conversations retain recent corrections and cancellations. Approval recovery keeps uncertain work visible instead of blindly repeating it.",
    technical: "OpenClaw-inspired native adaptations add SSE progress deadlines, separately budgeted recent context, correction-aware compaction and renewable fenced approval leases. Prepared-history comparisons are advisory, not provider cache-hit or billing proof.",
  },
  {
    title: "Safer files, approvals and repair evidence",
    business: "Stronger checks keep customer files, owner controls and background work tied to the right account. Proposed code changes still need trustworthy evidence; a diagnostic panel is not a completed verification.",
    technical: "Tenant-bound storage/Drive operations, owner-only voice-wake controls with UI cache masking, task-owned watchdog events and scoped approval writes. Workspace source snapshots and verifier receipts are implemented; production capacity and successful live completion remain unverified.",
  },
  {
    title: "Muse advisory coordination and setup guidance",
    business: "Muse can contribute advisory context through the owner's configured workflow. The integration is partial: a queued message does not prove a reply arrived. The Cue/Felix guide explains setup, not a new active integration.",
    technical: "Owner advisory outbox/poll coordination retains pending/unconfirmed states; correlated cross-conversation reply ingestion and subscription usage are not proven. No new Cue ingress/outbox route or expanded credential-sharing permission is advertised.",
  },
  {
    title: "Current source, portable builds and research discipline",
    business: "Source documentation and repository checks distinguish available features from pilots and research. HERMES and parallel-agent worktree ideas remain references, not newly installed agent swarms.",
    technical: "Public npm tarballs, Node 22.22+ and classified public-test inventory support portable builds. Append-only sanitized mirror history preserves private/public boundaries. REA informed native AST import checks; REA itself, HERMES and worktree orchestration were not installed.",
  },
  {
    title: "More reliable multi-model decisions",
    business: "Owner-requested juries can investigate any topic, retain successful answers and recover failed seats without pretending a substitute was the original model.",
    technical: "Subscription-first, identity-pinned owner jury recovery; preserved seat-owned evidence; bounded Standard Compute fallback. Native paid exceptions keep pre-dispatch reservations and kill switches.",
  },
  {
    title: "Restricted GitHub Copilot chat",
    business: "The owner can explicitly ask Felix or Forge to consult Copilot. This is a chat-only connection, not autonomous access to files, code or customer data.",
    technical: "Official SDK in a fresh isolated subprocess; trusted owner-authored question only; durable 20-attempt daily quota, one concurrent call, 120-second hard deadline and no retries or fallback.",
  },
  {
    title: "Scoped Haiku 5.5 content drafts",
    business: "The existing content-repurposing operation uses Haiku 5.5 at fixed medium effort for eligible paid requests. It drafts content without posting or scheduling it.",
    technical: "Task-only native Anthropic adapter with trusted tenant identity, conservative admission, observed-usage accounting and no paid retry. Automatic effort changes remain shadow-only.",
  },
  {
    title: "New model selection and availability watch",
    business: "Muse Spark 1.3 is registered for selection. A daily OpenRouter watch can add eligible Reflection Beam listings when they appear; Beam is not available yet.",
    technical: "Spark 1.3 pricing/context maps; Beam admission requires supported text modality and valid token rates, refuses request fees, atomically persists pricing and activates the registry. No default or jury promotion.",
  },
  {
    title: "Evidence-backed research and safer recovery",
    business: "Research-first income discovery keeps source quotations and separates evidence from proposals. Missing evidence or failed providers remain visibly incomplete.",
    technical: "Candidate-owned source receipts, preserved failed-attempt metadata, no post-timeout paid retries, scoped Google credentials and fenced scheduled Gmail sends. REA informed a parser-based CI import check, not a new runtime toolkit.",
  },
  {
    title: "Access controls and security maintenance",
    business: "Export of owner-managed skill prompts is now owner-only. Dependency patches and regression checks strengthen the existing tenant and spending boundaries.",
    technical: "Admin export gate, existing Drive ancestry checks regression-verified, Beam metered-cost persistence and compatible dependency patches. Review coverage and remaining findings are documented, not presented as blanket certification.",
  },
];

export function RecentPlatformUpdates({ technical = false }: { technical?: boolean }) {
  return (
    <section id="section-recent-updates" className="max-w-6xl mx-auto px-6 py-12 scroll-mt-24" aria-labelledby="recent-platform-title" data-testid={technical ? "technical-recent-updates" : "business-recent-updates"}>
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <Sparkles className="h-5 w-5 text-primary" aria-hidden="true" />
        <h2 id="recent-platform-title" className="text-2xl font-bold">Recent platform updates</h2>
        <span className="rounded bg-cyan-600 text-white px-2 py-1 text-xs font-semibold">{CURRENT_SOURCE_RELEASE}</span>
      </div>
      <p className="text-sm text-muted-foreground mb-6">
        Counts reflect the {releaseFacts.releaseDate} development inventory.
        Integration access, account allowances and feature flags still apply.
        These notes describe the source, not a guarantee that every option is enabled on this deployment.
      </p>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {updates.map(update => (
          <article key={update.title} className="rounded-xl border bg-card p-5">
            <h3 className="font-semibold mb-2">{update.title}</h3>
            <p className="text-sm text-muted-foreground leading-relaxed">{technical ? update.technical : update.business}</p>
          </article>
        ))}
      </div>
      <Link href="/updates" className="inline-flex items-center gap-2 text-sm text-primary font-medium mt-5">
        Read the full change history <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </section>
  );
}
