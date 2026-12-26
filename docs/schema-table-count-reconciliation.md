# How many tables: reconciliation (2026-12-26)

| Count | Value | Taken from | At (UTC) |
|---|---|---|---|
| Declared in `shared/schema.ts` itself (`pgTable(`) | 202 | repository | 2026-12-26 |
| Declared through `shared/schema.ts` re-exports of `shared/models/*` | 249 | repository | 2026-12-26 |
| `information_schema.tables`, excluding system schemas | 317 (287 in `public`, 0 views) | production database (read-only) | 11:46:26 |
| `information_schema.tables`, excluding system schemas | 317 (287 in `public`, 0 views) | development database | 11:46:26 |

Query: `select table_schema, table_name, table_type from information_schema.tables where table_schema not in ('pg_catalog','information_schema')`.

Say "202" only for the single file. For "how many tables are live", use the database count above and its date.

Declared in `schema.ts` but absent from production: reasoned_review_evidence. Absent from development: reasoned_review_evidence.

Attribution is by searching the repo for the `CREATE TABLE` statement; it shows where a table is defined, not who ran it.

## Named difference: in a database but not among the 202

| Table | Type | Where | Source |
|---|---|---|---|
| _system.replit_database_migrations_v1 | BASE TABLE | production only | platform schema `_system` |
| drizzle.__drizzle_migrations | BASE TABLE | dev only | platform schema `drizzle` |
| public.agent_capital | BASE TABLE | both | declared in `shared/models/revenue-missions.ts` (re-exported by schema.ts) |
| public.agent_evals | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.archive_rescue_orders | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.audit_leads | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.audit_reports | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.autonomous_budget_claims | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.browser_workflows | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.calendar_feeds | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.cmmc_assessment_invitations | BASE TABLE | both | declared in `shared/models/cmmc.ts` (re-exported by schema.ts) |
| public.cmmc_assessment_snapshots | BASE TABLE | both | declared in `shared/models/cmmc.ts` (re-exported by schema.ts) |
| public.cmmc_assessments | BASE TABLE | both | declared in `shared/models/cmmc.ts` (re-exported by schema.ts) |
| public.cmmc_report_exports | BASE TABLE | both | declared in `shared/models/cmmc.ts` (re-exported by schema.ts) |
| public.commerce_products | BASE TABLE | both | declared in `shared/models/commerce.ts` (re-exported by schema.ts) |
| public.commercial_research_opportunities | BASE TABLE | both | declared in `shared/models/commercial-research-frontier.ts` (re-exported by schema.ts) |
| public.contact_submissions | BASE TABLE | both | raw SQL: `server/routes.ts` |
| public.contracts | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.council_verdicts | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.crew_agents | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.crew_flows | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.crew_tasks | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.customer_interactions | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.delegation_scratchpad | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.digest_delivered_items | BASE TABLE | both | declared in `shared/models/task-ledger.ts` (re-exported by schema.ts) |
| public.episode_playbooks | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.falsified_routes | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.flow_steps | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.graph_memory | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.graph_memory_links | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.hvac_missed_call_workspaces | BASE TABLE | both | declared in `shared/models/hvac-missed-call-recovery.ts` (re-exported by schema.ts) |
| public.inbox_classifications | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.income_opportunities | BASE TABLE | both | declared in `shared/models/income-opportunities.ts` (re-exported by schema.ts) |
| public.jury_drain_ledger | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.jury_experiences | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.key_value_store | BASE TABLE | both | raw SQL: `server/seed.ts` |
| public.knowledge_nudges | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.knowledge_triples | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.kpi_metrics | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.loop_graph_edges | BASE TABLE | both | declared in `shared/models/loop-portfolio.ts` (re-exported by schema.ts) |
| public.loop_outcome_events | BASE TABLE | both | declared in `shared/models/loop-portfolio.ts` (re-exported by schema.ts) |
| public.marketing_calendar | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.marketing_results | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.mcp_api_keys | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.message_feedback | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.mind_events | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.mind_tickets | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.minds | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.mission_evidence | BASE TABLE | both | declared in `shared/models/revenue-missions.ts` (re-exported by schema.ts) |
| public.mission_experiments | BASE TABLE | both | declared in `shared/models/revenue-missions.ts` (re-exported by schema.ts) |
| public.pending_deliveries | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.pipeline_stage_artifacts | BASE TABLE | both | declared in `shared/models/self-repair.ts` (re-exported by schema.ts) |
| public.plan_replay_cache | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.presenter_slide_images | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.procedure_edits | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.procedure_evolution_runs | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.repair_incidents | BASE TABLE | both | declared in `shared/models/self-repair.ts` (re-exported by schema.ts) |
| public.repo_surgeon_attempts | BASE TABLE | both | declared in `shared/models/self-repair.ts` (re-exported by schema.ts) |
| public.research_evidence_triples | BASE TABLE | both | raw SQL: `server/knowledge-graph.ts` |
| public.research_experiments | BASE TABLE | both | declared in `shared/models/research.ts` (re-exported by schema.ts) |
| public.research_programs | BASE TABLE | both | declared in `shared/models/research.ts` (re-exported by schema.ts) |
| public.research_schedules | BASE TABLE | both | declared in `shared/models/research.ts` (re-exported by schema.ts) |
| public.research_sessions | BASE TABLE | both | declared in `shared/models/research.ts` (re-exported by schema.ts) |
| public.revenue_missions | BASE TABLE | both | declared in `shared/models/revenue-missions.ts` (re-exported by schema.ts) |
| public.sandbox_improvements | BASE TABLE | both | declared in `shared/models/sandbox.ts` (re-exported by schema.ts) |
| public.sandbox_results | BASE TABLE | both | declared in `shared/models/sandbox.ts` (re-exported by schema.ts) |
| public.sandbox_runs | BASE TABLE | both | declared in `shared/models/sandbox.ts` (re-exported by schema.ts) |
| public.scheduled_posts | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.sculptor_sessions | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.security_scan_results | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.self_heal_attempts | BASE TABLE | both | declared in `shared/models/self-repair.ts` (re-exported by schema.ts) |
| public.sessions | BASE TABLE | both | declared in `shared/models/auth.ts` (re-exported by schema.ts) |
| public.skill_rag_decisions | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.smart_enrichment_reports | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.social_connections | BASE TABLE | both | raw SQL: `server/social-publisher.ts` |
| public.social_posts | BASE TABLE | both | raw SQL: `server/social-publisher.ts` |
| public.sprint_contracts | BASE TABLE | both | declared in `shared/models/operational-learning.ts` (re-exported by schema.ts) |
| public.storefront_checkout_hits | BASE TABLE | both | raw SQL: `server/storefront-rate-limit-store.ts` |
| public.task_ledger | BASE TABLE | both | declared in `shared/models/task-ledger.ts` (re-exported by schema.ts) |
| public.tool_optimizations | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.tool_performance | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.treasury_paper_runs | BASE TABLE | both | declared in `shared/models/treasury-paper.ts` (re-exported by schema.ts) |
| public.user_profiles | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| public.users | BASE TABLE | both | declared in `shared/models/auth.ts` (re-exported by schema.ts) |
| public.webhook_events | BASE TABLE | both | raw SQL: `server/webhook-dedupe.ts` |
| public.webhook_trigger_events | BASE TABLE | both | raw SQL: `server/webhook-triggers.ts` |
| public.webhook_triggers | BASE TABLE | both | raw SQL: `server/webhook-triggers.ts` |
| public.wellbeing_interventions | BASE TABLE | both | declared in `shared/schema-orphans.ts` (not re-exported by schema.ts) |
| stripe._managed_webhooks | BASE TABLE | both | platform schema `stripe` |
| stripe._migrations | BASE TABLE | both | platform schema `stripe` |
| stripe._sync_status | BASE TABLE | both | platform schema `stripe` |
| stripe.accounts | BASE TABLE | both | platform schema `stripe` |
| stripe.active_entitlements | BASE TABLE | both | platform schema `stripe` |
| stripe.charges | BASE TABLE | both | platform schema `stripe` |
| stripe.checkout_session_line_items | BASE TABLE | both | platform schema `stripe` |
| stripe.checkout_sessions | BASE TABLE | both | platform schema `stripe` |
| stripe.coupons | BASE TABLE | both | platform schema `stripe` |
| stripe.credit_notes | BASE TABLE | both | platform schema `stripe` |
| stripe.customers | BASE TABLE | both | platform schema `stripe` |
| stripe.disputes | BASE TABLE | both | platform schema `stripe` |
| stripe.early_fraud_warnings | BASE TABLE | both | platform schema `stripe` |
| stripe.events | BASE TABLE | both | platform schema `stripe` |
| stripe.features | BASE TABLE | both | platform schema `stripe` |
| stripe.invoices | BASE TABLE | both | platform schema `stripe` |
| stripe.payment_intents | BASE TABLE | both | platform schema `stripe` |
| stripe.payment_methods | BASE TABLE | both | platform schema `stripe` |
| stripe.payouts | BASE TABLE | both | platform schema `stripe` |
| stripe.plans | BASE TABLE | both | platform schema `stripe` |
| stripe.prices | BASE TABLE | both | platform schema `stripe` |
| stripe.products | BASE TABLE | both | platform schema `stripe` |
| stripe.refunds | BASE TABLE | both | platform schema `stripe` |
| stripe.reviews | BASE TABLE | both | platform schema `stripe` |
| stripe.setup_intents | BASE TABLE | both | platform schema `stripe` |
| stripe.subscription_items | BASE TABLE | both | platform schema `stripe` |
| stripe.subscription_schedules | BASE TABLE | both | platform schema `stripe` |
| stripe.subscriptions | BASE TABLE | both | platform schema `stripe` |
| stripe.tax_ids | BASE TABLE | both | platform schema `stripe` |
