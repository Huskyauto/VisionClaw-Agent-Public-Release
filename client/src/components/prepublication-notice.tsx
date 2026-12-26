import facts from "../../../docs/release-facts.json";

export const CURRENT_SOURCE_RELEASE = "R141";
export const SOURCE_UPDATE_SUMMARY = `${CURRENT_SOURCE_RELEASE} — December 26, 2026 source update: a more reliable Built With Bob weekly recap with a Friday readiness email, spend-only approval for the owner, a task ledger with verified filing, Felix access to Agent Hub, and an owner jury on direct company APIs.`;
export const DEVELOPMENT_PLATFORM_SUMMARY =
  `${facts.metrics.registeredTools} total registered tools; ` +
  `${facts.metrics.declaredTables} declared / ${facts.metrics.liveTables} live development tables; ` +
  `${facts.metrics.platformIndexes} platform indexes (${facts.metrics.nonPrimaryKeyIndexes} non-PK); ` +
  `${facts.metrics.activeCapabilities} capabilities; ${facts.metrics.totalSkills} platform skills; ` +
  `${facts.metrics.activePersonas} personas; ${facts.metrics.coreRegistryModels} curated models; ` +
  `${facts.metrics.governanceRules} governance rules. Development evidence, not production telemetry.`;
export const CURRENT_PLATFORM_DESCRIPTION =
  `${SOURCE_UPDATE_SUMMARY} ${DEVELOPMENT_PLATFORM_SUMMARY} ` +
  "Scoped evidence is not whole-platform certification. " +
  "December 26 changes: approval is required for owner spending, full shell, outbound email and approval-rule changes; unapproved shell commands are read-only. " +
  "December 21 cross-app review closed 2 HIGH, 3 MEDIUM, and 1 LOW findings: required explicit owner tenant identity on metered Claude Sonnet 5.6 reasoning (closing an undefined-tenant bypass), counted metered Direct Anthropic jury calls against the shared Anthropic daily breaker (llm.anthropic), fixed Test All Keys Anthropic DB-key decryption and explicit validation while removing a dead 502 retry loop, hardened consequential-action checkpoints to fail closed on budget-lookup errors and frame untrusted tool arguments against prompt injection, retained conservative post-dispatch spend on failed Daily AI Insights Luna fallback calls without burning the daily attempt on pre-dispatch skips, and scrubbed API key query parameters from Android companion WebSocket error messages. " +
  "December 9 cross-app review hardened tenant Drive share/info/status access, admin-only global screenshots, Playbook Builder link validation and UI state, Playbook/Legion timeout rejection handling, CheaperInference overrun accounting, outreach tenant-context precedence, Drive upload deadline state preservation, and owner spend-notice SQL normalization. " +
  "Owner Playbook Builder (/admin/playbook-builder) provides private drafts, reviewed synthetic suites, retained run evidence, exact correction approvals, private exports and inspection tools without global skill activation. " +
  "Weekly recap reliability repairs add cooperative whole-worker cancellation, affirmative owner-chat launch intent, offline crash-restart asset reuse, and whole-operation Drive transfer deadlines without replaying uncertain uploads. " +
  "Advisory owner cost notices summarize previous-UTC-day recorded usage and deduplicated rapid-growth warnings via verified owner Gmail without changing caps or pausing work; guarded Lenovo recovery and manual owner model trials keep explicit owner approval gates. " +
  "Structured source extraction now uses the shared DNS-pinned HTTPS fetch boundary and refuses redirects before they can reach a private destination. Snapshot-policy failure refuses dispatch instead of bypassing undo requirements. " +
  "Owner-approved Lenovo background processing handles screened runbook work, not conversational answers or interactive troubleshooting. " +
  "Direct Lenovo remains primary; the production Spark relay completed a fixed arithmetic check with the approved Mellum model, measured tokens and confirmed accounting. " +
  "The overnight runbook schedule is enabled; broad routine compaction and optional connection-alert emails have separate opt-ins. " +
  "Daily AI Insights provides a shared research exchange; submissions and reviewer feedback do not authorize automatic adoption. " +
  "Portable release checks run against exact source candidates on GitHub; source publication is separate from application deployment. " +
  "Delivered HTML previews run separately from the signed-in workspace. " +
  "When enabled, owner-only Website Audit can send a public or synthetic screenshot and CSS to GLM 5.4 for a layout second opinion, not an automatic fix. " +
  "GPT-6 Luna is an optional owner fast/balanced paid fallback when catalog prices qualify; included routes take priority. " +
  "Modern MCP key authentication also requires the owning account to remain active. " +
  "The Finished but Not Billed workbench compares coded HVAC records in the browser for office review; it does not issue invoices or collect payment. " +
  "Working context recalls exact, authorized excerpts from saved conversations, not new instructions or approvals. " +
  "Explicit owner model options and separate, opt-in jury routing retain the existing budget and authorization rules. " +
  "The optional legacy MCP path now checks current account activity for cached and global owner keys and refuses authorization-store failures. " +
  "Failed remote logout no longer retains local identity or private query data; remote session revocation still requires server confirmation. " +
  "Authenticated Skills navigation reaches the workspace; private-mode public pages do not offer inaccessible contact or purchase forms. " +
  "November 6 corrections tighten tenant-scoped insight recovery, channel writes, research references and agent-run ownership. " +
  "Settings model selection and Memory navigation received focused repairs; provider health is platform-admin-only. " +
  "Engineering Q&A provides 19 source-linked comparisons and private owner notes; reference text grants no tool authority. " +
  "Webhook follow-ups preserve tenant-bound issue/PR conversation context. Saved-run confirmation is read-only and does not replay actions. " +
  "Harness diagnosis prioritizes recurring failures; schema compaction is an opt-in development trial, not proven cost savings. " +
  "Weekly video discovery reviews every selected daily upload without a short-clip duration ceiling. " +
  "PDF input ownership and mission payment association have focused source corrections; coding documentation preserves security and current owner authority. " +
  "The owner-only AI Stack Decision Review preparation package contains eight documents, including a $350 price hypothesis; " +
  "customer-specific fulfillment remains manual, with no checkout or public product launch. " +
  "Full company-package continuation and review remain in development; final report/audio delivery proof is pending. " +
  "Development updates cover chat disconnect and quota recovery, Gmail reconnect navigation, and tenant-audit checkpoint continuity. " +
  "Focused production checks verified five guarded business pilots on October 19, not the whole platform. " +
  "Focused offline regressions cover disabled-tenant authorization and per-hop app-side DNS pinning; the wider tenant audit remains degraded and incomplete. " +
  "A successful development journey, source change or saved provider cooldown is not production proof or a provider-uptime guarantee. " +
  "Muse advisory coordination remains partial; owner integrations require their own setup. " +
  "Production verifier completion and an application-wide aggregate metered-AI budget remain unverified.";
