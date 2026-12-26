/**
 * Bob's ruling (2026-12-26): spending money needs a human approval, and so does
 * a full shell. Everything else the owner runs goes ahead.
 *
 * This is the explicit list of actions that pay, purchase, charge, refund,
 * transfer or otherwise move money. When in doubt, a tool belongs here.
 * Metered API usage (models, media generation, search) is budgeted elsewhere
 * and is not a spend action.
 */
import path from "node:path";
import { restrictedCommand } from "./restricted-exec";

const SPEND_TOOLS: ReadonlySet<string> = new Set([
  "stripe_create_payout",
  "stripe_create_transfer",
  "stripe_refund",
  "coinbase_create_charge",
  "create_payment_link",
  "monid_run", // pays a marketplace per call
  "reveal_secret", // can expose a payment key
  "derived_api_replay", // replays arbitrary site requests, including checkouts
]);
/** Unlisted or future tools whose name says they move money. */
const SPEND_NAME = /(^|_)(pay|payment|payout|purchase|buy|charge|refund|transfer|checkout|withdraw|stripe|coinbase)(_|$)/i;
const NOT_SPEND: ReadonlySet<string> = new Set(["charge_task_force"]); // internal ledger entry only

const SHELL_TOOLS: ReadonlySet<string> = new Set(["exec", "exec_sql", "shell_exec", "run_command"]);
// A best-effort tripwire for shell text that reaches payment services, keys or
// the approval records. It is not a sandbox and can be evaded.
const SHELL_MONEY = /stripe|coinbase|paypal|payout|_(SECRET|KEY|TOKEN)\b|\/proc\/[^\s]*environ|\bprintenv\b|DATABASE_URL|\bpsql\b|agent_approvals|tool_policies/i;

/** Outbound email keeps its existing approval gate, whichever tool sends it. */
const EMAIL_TOOLS: ReadonlySet<string> = new Set(["send_email", "send_bulk_email"]);
/** set_policy writes approval rules, so a model must not run it unapproved. */
const APPROVAL_CONTROL_TOOLS: ReadonlySet<string> = new Set(["set_policy"]);
/** Surfaces driven by outside callers keep the previous approval rules. */
export const EXTERNAL_CHANNELS: ReadonlySet<string> = new Set(["public_chat", "mcp-server", "glasses_gateway"]);

export function isSpendAction(toolName: string, args?: unknown): boolean {
  const name = toolName.trim().toLowerCase();
  if (NOT_SPEND.has(name)) return false;
  if (SPEND_TOOLS.has(name) || SPEND_NAME.test(name)) return true;
  const input = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  if (SHELL_TOOLS.has(name)) return SHELL_MONEY.test(String(input.command ?? input.query ?? input.sql ?? ""));
  // A click or keypress in a signed-in browser can complete a purchase.
  if (name === "stealth_browse_camofox") return ["click", "type"].includes(String(input.action ?? "").toLowerCase());
  return false;
}

/**
 * A call that runs shell text beyond the fixed read-only commands in
 * restricted-exec.ts. It needs the same human decision as a spend.
 */
export function isFullShell(toolName: string, args?: unknown): boolean {
  const name = toolName.trim().toLowerCase();
  const input = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  const action = String(input.action ?? "").toLowerCase();
  if (name === "exec" || name === "exec_command" || name === "shell_exec") {
    const cwd = path.resolve(process.cwd(), String(input.workdir || "."));
    return !!restrictedCommand(input.command as string, cwd).error;
  }
  if (name === "run_command" || name === "slash_command") return action === "run";
  return name === "delegate_task" && String(input.gate_command ?? "").trim() !== "";
}

/** Calls that only a fresh human decision can authorize, on every channel. */
export function needsHumanDecision(toolName: string, args?: unknown): boolean {
  return isSpendAction(toolName, args) || isFullShell(toolName, args);
}

export interface ApprovalScope {
  tenantId?: number;
  invokedVia?: string;
}

/**
 * Whether this call needs a human decision. `previouslyRequired` is what the
 * older policy or risk tier said, still used where the ruling does not reach.
 */
export function humanApprovalRequired(
  toolName: string,
  args: unknown,
  scope: ApprovalScope | undefined,
  previouslyRequired: boolean,
): boolean {
  if (needsHumanDecision(toolName, args)) return true;
  if (!previouslyRequired) return false;
  const owner = Number(process.env.ADMIN_TENANT_ID) || 1;
  if (!scope?.invokedVia || scope.tenantId !== owner || EXTERNAL_CHANNELS.has(scope.invokedVia)) return true;
  const name = toolName.trim().toLowerCase();
  if (EMAIL_TOOLS.has(name) || APPROVAL_CONTROL_TOOLS.has(name)) return true;
  const input = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  return name === "google_workspace" && String(input.service ?? "").toLowerCase() === "gmail" &&
    String(input.action ?? "").toLowerCase() === "send";
}
