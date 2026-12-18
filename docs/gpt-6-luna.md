# GPT-6 Luna (`gpt-6-luna`)

`gpt-6-luna` is VisionClaw's **general metered workhorse** on OpenAI direct Standard tier (`service_tier: "default"`). It is **not owner-only**: any authorized metered caller or tenant with OpenAI credentials can use it, subject to the shared $30 UTC-day paid-AI spend cap and the fail-closed kill switch.

## Verified model facts

- **Model ID**: `gpt-6-luna`
- **Provider / tier**: OpenAI direct (`https://api.openai.com/v1`), Standard tier (`service_tier: "default"`)
- **Short-context rates (≤ 272K input)**:
  - Input: **$0.10 / 1M tokens**
  - Cached input read: **$0.01 / 1M tokens** (10% of input)
  - Cache write: **$0.125 / 1M tokens** (1.25× input)
  - Output: **$0.50 / 1M tokens**
- **Long-context multipliers (> 272K input)**: **2× input**, **1.5× output** across the full request
- **Limits**:
  - Context window guard: **1,050,000 tokens**
  - Max output tokens: **128,000 tokens**
- **Reasoning effort**: supports `none`, `low`, `medium`, `high`, `xhigh`, `max`
- **Spend cap**: subject to the shared **$30 UTC-day aggregate paid-AI cap** (`aggregate_ai_spend_reservations`)
- **Kill switch**: `OPENAI_GPT_6_LUNA_DISABLED=1` fails closed at model discovery, client resolution, and dispatch

## Felix default dispatch & rollback switch

- When no override is set, owner Felix defaults to `gpt-6-luna` via OpenAI direct at `reasoning_effort: "high"`.
- **Owner rollback switch**: set `FELIX_LUNA_DEFAULT_DISABLED=1` to restore Felix's previous Profundo/Replit default (`gpt-5.6-luna` / `gpt-5.6-sol` with `gpt-5.4` fallback) immediately with no code change.
- Explicit model selections, GPT-6.3 Astra grant/checkpoint precedence, owner-only model gates elsewhere, Felix identity/tools, and the `send_email` approval gate remain unchanged.

## Daily AI Insights Review post-exhaustion fallback

- Daily AI Insights Review keeps both non-metered lanes (`replit/gpt-5.4`, `profundo/claude-sonnet-5`) first and second across all 6 daily free-lane recovery rounds.
- Only after a day's free-lane recovery rounds are exhausted does Review attempt **at most one** `gpt-6-luna` synthesis call, bounded by:
  - A hard **$0.25/day** fallback cap persisted in Review state (`state.lunaFallback`), and
  - The shared **$30 UTC-day** paid-AI cap.
- On fallback success, Review renders, files to Drive, and reads back normally while recording `fallback: "gpt-6-luna"`, tokens, and cost in state and marking `fallbackUsed: true` in the day's history entry.
- On fallback failure or cap skip, the day ends in `providers_exhausted` with the single Drive failure marker and the `gpt-6-luna` outcome appended with origin `openai_direct`.

## Working-lane migration & one-switch rollbacks

Every moved default group keeps an owner-controlled one-switch rollback that restores its prior assignment without code changes:

- **Felix default**: `FELIX_LUNA_DEFAULT_DISABLED=1` → restores `gpt-5.6-luna` / `gpt-5.6-sol` (Profundo) + `gpt-5.4` (Replit).
- **General chat, non-Felix persona, and tenant defaults** (`DEFAULT_CHAT_MODEL_ID`): `CHAT_LUNA_DEFAULT_DISABLED=1` → restores `gpt-5.6-luna`.
- **Subagent worker defaults**: `SUBAGENT_LUNA_DEFAULT_DISABLED=1` → restores tier auto-routing + `gemini-2.5-flash` fallback.
- **Working digest / extraction / classification / summarization jobs** (`runLlmTask`, session fact extractor, memory relationship classifier, reply classification, compaction, paper ingest image summary, commitments extraction): `WORKING_JOBS_LUNA_DEFAULT_DISABLED=1` → restores each job's prior default (`gemini-2.5-flash` or `gpt-5.4`).
- **Completion / evaluator grading**: `EVALUATOR_LUNA_DEFAULT_DISABLED=1` → restores `gemini-2.5-flash`. Artifact-backed completion evidence is required (metadata-only `"done"` claims without produced work-product/artifact evidence are rejected).
- **Multi-lane scheduled-job post-exhaustion fallback** (`project-model-recovery`, `tenant-audit-fallback`, $0.25/day default cap, single daily attempt after free/flat exhaustion): `SCHEDULED_LUNA_FALLBACK_DISABLED=1` (or global `OPENAI_GPT_6_LUNA_DISABLED=1`) disables the paid fallback.

## Generalized decision checkpoints (`gpt-6.2-astra`)

`evaluateConsequentialActionCheckpoint` and `classifyConsequentialAction` (in `server/lib/felix-gpt-6-3-checkpoint.ts`, wired fail-closed into `server/guarded-tool-executor.ts`) reuse `DEFAULT_DECISION_CHECKPOINT_MODEL_ID` (`gpt-6.2-astra`) and the owner-visible audit log to gate four agent-initiated consequential action classes:
1. Publish / republish (`publish_social_post`, `schedule_cross_platform_post`, `bwb_weekly_build` with `autopublish: true`, `findings_publish`, `deploy_to_railway`, `publish_app` / `republish`).
2. Spend above existing configured per-action (`TOOL_POLICIES.maxValue`) or daily (`resolveDailyCapUsd`) budget caps.
3. Currently ungated outbound sends (`whatsapp` send, `send_sms`, `send_bulk_email`, `deliver_product`, `sessions_send`, `google_workspace` `gmail.send`) — leaving Felix's `send_email` approval gate intact and untouched.
4. Destructive file or database actions (`delete_*`, `bulk_delete`, `scraped_pages_delete`, `apply_procedure_edit`, `rollback_procedure_edit`, `google_workspace` delete/clear, destructive `exec` / `exec_sql` commands).

Anything other than an exact `"proceed"` verdict (`"stop"`, `"proceed-with-changes"`, malformed verdict, or error) halts execution fail-closed and records an owner-visible audit entry.
