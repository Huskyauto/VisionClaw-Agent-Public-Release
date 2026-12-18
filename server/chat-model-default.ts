import { GPT_6_LUNA_MODEL_ID, isGpt6LunaDisabled } from "./lib/gpt-6-luna";

export const LEGACY_CHAT_MODEL_ID = "gpt-5.6-luna";
export const LEGACY_CHAT_MODEL_LABEL = "GPT-5.6 Luna";
export const HIGH_END_WORK_MODEL_ID = "gpt-5.6-sol";

export const LEGACY_SUBAGENT_FALLBACK_MODEL_ID = "gemini-2.5-flash";
export const LEGACY_LLM_TASK_MODEL_ID = "gemini-2.5-flash";
export const LEGACY_EXTRACTOR_MODEL_ID = "gemini-2.5-flash";
export const LEGACY_WORKING_JOB_MODEL_ID = "gpt-5.4";

/**
 * Owner-controlled one-switch rollback for general chat, persona, and tenant
 * working-lane defaults. Unset (default) routes to `gpt-6-luna` via OpenAI
 * direct; exact `CHAT_LUNA_DEFAULT_DISABLED=1` restores `gpt-5.6-luna`.
 */
export function isChatLunaDefaultEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.CHAT_LUNA_DEFAULT_DISABLED !== "1" && !isGpt6LunaDisabled(env);
}

export function getDefaultChatModelId(
  env: Record<string, string | undefined> = process.env,
): string {
  return isChatLunaDefaultEnabled(env) ? GPT_6_LUNA_MODEL_ID : LEGACY_CHAT_MODEL_ID;
}

export function getDefaultChatModelLabel(
  env: Record<string, string | undefined> = process.env,
): string {
  return isChatLunaDefaultEnabled(env) ? "GPT-6 Luna" : LEGACY_CHAT_MODEL_LABEL;
}

/**
 * Owner-controlled one-switch rollback for subagent worker default selection.
 * Unset (default) routes routine subagent workers to `gpt-6-luna`; exact
 * `SUBAGENT_LUNA_DEFAULT_DISABLED=1` restores tier auto-routing + `gemini-2.5-flash` fallback.
 */
export function isSubagentLunaDefaultEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.SUBAGENT_LUNA_DEFAULT_DISABLED !== "1" && !isGpt6LunaDisabled(env);
}

export function getSubagentDefaultModelId(
  env: Record<string, string | undefined> = process.env,
): string {
  return isSubagentLunaDefaultEnabled(env)
    ? GPT_6_LUNA_MODEL_ID
    : LEGACY_SUBAGENT_FALLBACK_MODEL_ID;
}

/**
 * Owner-controlled one-switch rollback for working-lane digest, extraction,
 * classification, and summarization jobs. Unset (default) routes to `gpt-6-luna`;
 * exact `WORKING_JOBS_LUNA_DEFAULT_DISABLED=1` restores each job's previous default.
 */
export function isWorkingJobsLunaDefaultEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.WORKING_JOBS_LUNA_DEFAULT_DISABLED !== "1" && !isGpt6LunaDisabled(env);
}

export function getWorkingJobModelId(
  legacyModelId: string = LEGACY_WORKING_JOB_MODEL_ID,
  env: Record<string, string | undefined> = process.env,
): string {
  return isWorkingJobsLunaDefaultEnabled(env) ? GPT_6_LUNA_MODEL_ID : legacyModelId;
}

export const DEFAULT_CHAT_MODEL_ID = getDefaultChatModelId();
export const DEFAULT_CHAT_MODEL_LABEL = getDefaultChatModelLabel();
