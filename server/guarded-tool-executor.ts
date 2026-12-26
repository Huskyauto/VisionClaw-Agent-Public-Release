import { executeToolWithTimeout } from "./tools";
import { tenantAccessAllowed } from "./lib/owner-only-access";
import { checkToolRateLimitPaced, reserveDriveToolUsage, recordToolUsage, rateLimitAlternatesHint } from "./tool-rate-limiter";
import { getPersonaBlockedTools } from "./tool-router";

import { logSilentCatch } from "./lib/silent-catch";
import { shouldSkipApprovalGate, trustedExecFlags } from "./safety/trusted-exec-stamp";
import type { CmmcAuthoritativeSourceLock } from "./lib/tool-routing-context";
import { isToolAllowedInModelRound, snapshotAllowedToolNames, trustedConversationScope } from "./lib/model-tool-authorization";
import { authorizePilotInvocation } from "./lib/business-pilot-invocation";
import { resolveToolPersonaId } from "./tools/invocation-authority";
import type { DecisionCheckpointDeps } from "./lib/felix-gpt-6-3-checkpoint";
export type InvokedVia =
  | "main_chat"
  | "public_chat"
  | "chat_engine"
  | "auto-route"
  | "glasses_gateway"
  | "treasury_route"
  | "self_heal"
  | "system";

export interface GuardedExecContext {
  /** Explicit host service authority, never derived from task arguments. */
  actor?: "persona" | "external" | "system";
  internalPurpose?: string;
  /** Host-only cancellation, never sourced from model arguments. */
  signal?: AbortSignal;
  tenantId: number;
  conversationId?: number;
  personaRole?: string;
  /**
   * The persona's NAME (e.g. "Forge"), distinct from personaRole/title
   * (e.g. "Staff Engineer"). The destructive-tool trust gate
   * (TRUSTED_PERSONA_NAMES + extraAllowedPersonas) keys on the NAME, so
   * callers with a real persona MUST pass this. Passing the role here
   * wrongly blocks trusted personas (Forge/Felix) from their own tools.
   */
  personaName?: string;
  /** Authenticated conversation persona identity, never model arguments. */
  personaId?: number;
  /** Host-owned scope, never copied out of model-authored arguments. */
  projectId?: number;
  allowedPaths?: string[];
  invokedVia: InvokedVia;
  /** When true, allows tenantId fallback to admin tenant (1). Required for "system" / "self_heal". */
  allowSystemFallback?: boolean;
  /**
   * R74.13z-quint+7 SECURITY (Tier-1 #8): set true when the caller has
   * already run its own approval flow (main_chat does this in routes.ts).
   * Every other dispatcher (glasses, chat_engine, treasury, scheduled jobs,
   * felix, lobster) leaves this false so the in-executor fallback gate
   * fires for mutating + high-risk tools.
   */
  skipApprovalGate?: boolean;
  /**
   * Set by chat-engine only for Felix's own API-v1 turn on the owner tenant.
   * Spend actions may then use an owner-decided agent_approvals row.
   */
  humanApprovalRoute?: boolean;
  /**
   * The owner answered a confirmation prompt for this exact call. Set only by the
   * web chat flow. For spend, skipApprovalGate alone is not a human decision.
   */
  humanConfirmed?: boolean;
  /**
   * Server-owned source constraint derived from trusted conversation history.
   * Never read this from model-authored tool arguments.
   */
  authoritativeSourceLock?: CmmcAuthoritativeSourceLock;
  /** Exact server-owned tool names supplied to this model round; [] means no tools. */
  allowedToolNames?: readonly string[];
  /**
   * Trusted request-local notification fired after every policy/rate/HITL gate
   * passes and immediately before the underlying tool dispatch begins.
   */
  onDispatch?: () => void;
  /** Optional test/caller-injected decision-checkpoint dependencies (dispatcher + audit sink). */
  decisionCheckpointDeps?: DecisionCheckpointDeps;
}

const CMMC_SAM_LOCKED_TOOLS = new Set([
  "browser",
  "stealth_browse",
  "stealth_browse_camofox",
  "web_search",
  "web_fetch",
  "deep_research",
  "delegate_task",
  "introspect_tools",
]);

const CMMC_MODE_TOOL: Record<CmmcAuthoritativeSourceLock, string> = {
  cmmc_sam_exact: "lookup_sam_exact_company",
  cmmc_sam_batch: "lookup_sam_company_cage",
  cmmc_sam_discovery: "discover_cmmc_prospects",
};

// R63.17 — Only "system" gets implicit admin fallback. Everything else (including
// self_heal) must either pass an explicit tenantId or set allowSystemFallback:true.
// Reasoning:
//   - public_chat: untrusted external; must resolve tenant from slug/token.
//   - self_heal: single caller (agentic/self-heal.ts) already passes tenantId
//     explicitly AND now sets allowSystemFallback for the rare case where it
//     can't. Removing it from the implicit set means any future self_heal-tagged
//     caller that forgets a tenantId gets rejected loudly instead of writing
//     silently to admin tenant 1.
//   - system: pure internal scheduled jobs that have no tenant context by design.
const SYSTEM_INVOKERS: Set<InvokedVia> = new Set(["system"]);

// R63.9: Rate-limited tracking-failure logger (one warning per stage+tool per 5min)
// to surface silent breakage without flooding logs.
// Map is bounded — when it exceeds MAX size we drop oldest half. Prevents
// unbounded growth if tool names ever become high-cardinality (e.g. dynamic).
const _TRACKING_MAP_MAX = 500;
const _trackingFailureSeen = new Map<string, number>();
function _logTrackingFailure(stage: string, toolName: string, err: any): void {
  const key = `${stage}:${toolName}`;
  const now = Date.now();
  const last = _trackingFailureSeen.get(key) || 0;
  if (now - last < 5 * 60 * 1000) return;

  // Bounded eviction: when full, drop the oldest half.
  if (_trackingFailureSeen.size >= _TRACKING_MAP_MAX) {
    const sorted = [..._trackingFailureSeen.entries()].sort((a, b) => a[1] - b[1]);
    for (let i = 0; i < Math.floor(sorted.length / 2); i++) {
      _trackingFailureSeen.delete(sorted[i][0]);
    }
  }

  _trackingFailureSeen.set(key, now);
  const msg = err?.message || String(err);
  console.warn(`[guarded-exec] tracking failure: stage=${stage} tool=${toolName} err=${msg.slice(0, 200)}`);
}

export async function executeGuardedTool(
  toolName: string,
  args: Record<string, any>,
  ctx: GuardedExecContext,
): Promise<any> {
  const hasModelToolRoster = Object.prototype.hasOwnProperty.call(ctx, "allowedToolNames");
  const modelAllowedToolNames = snapshotAllowedToolNames(hasModelToolRoster, ctx.allowedToolNames);
  if (!isToolAllowedInModelRound(toolName, modelAllowedToolNames)) {
    console.warn(`[guarded-exec] model tool roster blocked tool=${toolName} via=${ctx.invokedVia}`);
    return {
      error: `Tool '${toolName}' was not authorized for this model round.`,
      blocked: true,
      reason: "model_tool_not_authorized",
    };
  }
  const scopedArgs = hasModelToolRoster
    ? { ...args, ...trustedConversationScope(ctx.conversationId, true) }
    : args;
  let resolvedPersonaId: number | undefined;
  try {
    resolvedPersonaId = await resolveToolPersonaId({
      actor: ctx.actor ?? "persona", personaId: ctx.personaId, personaName: ctx.personaName,
    }, async () => {
      const { storage } = await import("./storage");
      return storage.getPersonas();
    });
  } catch {
    return { error: "Trusted persona identity could not be resolved; no execution.", blocked: true };
  }

  // SECURITY (R125+75): tenant is sourced ONLY from the trusted execution
  // context, NEVER from caller/model-authored args. Every current call site
  // (chat_engine, main_chat, public_chat, self_heal, repo_surgeon,
  // glasses_gateway) sets ctx.tenantId explicitly; lobster/plan-executor/
  // task-planner deliberately do NOT route through here. Reading args._tenantId
  // as a fallback would let a model emit `_tenantId` in toolArgs to steer a
  // cross-tenant execution if a future caller ever forgot ctx.tenantId. Drop it
  // and fail CLOSED below — same "stop the consumer reading the caller field"
  // pattern used for _approvedByGate.
  let tenantId = ctx.tenantId;
  if (!tenantId) {
    if (SYSTEM_INVOKERS.has(ctx.invokedVia) || ctx.allowSystemFallback) {
      tenantId = 1;
      console.warn(`[guarded-exec] tenant=fallback(1) tool=${toolName} via=${ctx.invokedVia}`);
    } else {
      console.error(`[guarded-exec] REJECTED: missing tenantId for tool=${toolName} via=${ctx.invokedVia}`);
      return { error: `Missing tenant context for tool '${toolName}'. Refusing to execute.` };
    }
  }

  if (!tenantAccessAllowed(tenantId)) {
    return { error: "This application is reserved for its owner", blocked: true, reason: "owner_only" };
  }
  const requiredCmmcTool = ctx.authoritativeSourceLock ? CMMC_MODE_TOOL[ctx.authoritativeSourceLock] : undefined;
  const wrongCmmcMode = requiredCmmcTool
    && ["lookup_sam_exact_company", "lookup_sam_company_cage", "discover_cmmc_prospects"].includes(toolName)
    && toolName !== requiredCmmcTool;
  if (requiredCmmcTool && (CMMC_SAM_LOCKED_TOOLS.has(toolName) || wrongCmmcMode)) {
    console.warn(`[guarded-exec] CMMC source lock blocked tool=${toolName} via=${ctx.invokedVia} tenant=${tenantId}`);
    return {
      error: `Tool '${toolName}' is blocked for this SAM.gov request. Use '${requiredCmmcTool}' as selected from the user's trusted conversation context; do not substitute another SAM mode, introspection, delegation, browser, search, fetch, or deep research.`,
      blocked: true,
      reason: "cmmc_authoritative_source_lock",
    };
  }

  if (ctx.personaRole) {
    try {
      const blocked = getPersonaBlockedTools(ctx.personaRole);
      if (blocked.has(toolName)) {
        console.warn(`[guarded-exec] BLOCKED: tool=${toolName} persona=${ctx.personaRole} via=${ctx.invokedVia}`);
        return { error: `Tool '${toolName}' is not allowed for persona '${ctx.personaRole}'. Try a different tool.` };
      }
    } catch (_silentErr) { logSilentCatch("server/guarded-tool-executor.ts", _silentErr); }
  }

  // Spend and full-shell calls on the Felix API route can be approved only by a row the
  // owner decided on the approve screen. Nothing in args can influence this.
  let humanApproval: { id: number; target: import("./agentic/approvals").ToolApprovalTarget } | null = null;
  let approvalTarget: import("./agentic/approvals").ToolApprovalTarget | null = null;
  if (ctx.humanApprovalRoute === true && ctx.skipApprovalGate !== true && ctx.conversationId) {
    try {
      const approvals = await import("./agentic/approvals");
      const { needsHumanDecision } = await import("./safety/spend-tools");
      if (needsHumanDecision(toolName, args)) {
        approvalTarget = { tenantId, toolName, conversationId: ctx.conversationId, args: { ...args } };
        const id = await approvals.findApprovedToolApproval(approvalTarget);
        if (id !== null) humanApproval = { id, target: approvalTarget };
      }
    } catch (e: any) {
      console.error(`[guarded-exec] approval lookup failed for ${toolName}: ${e?.message} — staying blocked`);
    }
  }

  // Spend runs on a human decision or within the standing allowance. The
  // allowance is reserved just before dispatch, below.
  const { isSpendAction } = await import("./safety/spend-tools");
  const spend = isSpendAction(toolName, args);
  const humanDecided = humanApproval !== null ||
    (ctx.skipApprovalGate === true && (!spend || ctx.humanConfirmed === true));
  let useAllowance = false;
  if (spend && !humanDecided) {
    const { fitsAllowance } = await import("./safety/spend-allowance");
    useAllowance = await fitsAllowance(toolName, args, { tenantId, invokedVia: ctx.invokedVia });
  }

  // R75.B — DESTRUCTIVE TOOL POLICY (AHB defense, action boundary). Even if
  // a stylistically-obfuscated jailbreak slipped past the intent gate and
  // convinced the LLM to emit a harmful tool call, this layer rejects it
  // structurally: free-text args, unapproved value caps, untrusted personas,
  // missing approval rows. Fail-CLOSED.
  try {
    const { enforceToolPolicy } = await import("./safety/destructive-tool-policy");
    const policyResult = await enforceToolPolicy(toolName, scopedArgs, {
      tenantId,
      personaId: resolvedPersonaId ?? null,
      // Trust gate keys on the persona NAME (e.g. "Forge"), NOT the role/title
      // (e.g. "Staff Engineer"). Prefer the explicit name; fall back to role
      // only when a caller hasn't supplied a name (system/glasses/self_heal).
      personaName: ctx.personaName ?? ctx.personaRole,
      invokedVia: ctx.invokedVia,
      // SECURITY: approval is sourced ONLY from the trusted execution context
      // (ctx.skipApprovalGate — set by main_chat's own SSE-streamed HITL gate —
      // or an owner-decided approvals row looked up above),
      // NEVER from caller/model-authored args. Nothing in the repo legitimately
      // produces `_approvedByGate: true`; reading it here would let a model emit
      // it in toolArgs to self-approve a destructive tool. Fail-CLOSED.
      hasApproval: humanDecided || useAllowance,
    });
    if (policyResult.action === "block") {
      const message = `Blocked by destructive-tool policy: ${policyResult.reason}`;
      if (approvalTarget && !humanApproval && policyResult.reason?.includes("requires a fresh agent_approvals row")) {
        try {
          const { requestToolApproval } = await import("./agentic/approvals");
          const approvalId = await requestToolApproval(approvalTarget);
          if (approvalId !== null) {
            return {
              error: `${message}. Approval request #${approvalId} is waiting for Bob on the Tool Approvals page. After he approves it, repeat the identical call in this thread. Do not work around this.`,
              approvalId,
            };
          }
        } catch (e: any) {
          console.error(`[guarded-exec] could not queue approval for ${toolName}: ${e?.message}`);
        }
      }
      return { error: message };
    }
  } catch (e: any) {
    // Fail-closed: policy module errors must not allow destructive calls through.
    console.error(`[guarded-exec] tool-policy errored for ${toolName}: ${e.message} — failing closed`);
    return { error: `Destructive-tool policy check failed for '${toolName}'. Refusing to execute.` };
  }

  // Paced check: when only the per-minute window is full, wait once (≤70s)
  // for a slot instead of failing the call — Felix's research runs were dying
  // on web_fetch 8/8-per-minute here while the dispatcher middleware already
  // paced. Hour/day ceilings still hard-deny.
  const rateCheck = toolName === "google_drive"
    ? await reserveDriveToolUsage(tenantId, ctx.signal)
    : await checkToolRateLimitPaced(tenantId, toolName, ctx.signal);
  if (ctx.signal?.aborted) return { error: "Trusted execution deadline exceeded before dispatch" };
  if (!rateCheck.allowed) {
    console.warn(`[guarded-exec] RATE LIMITED: tool=${toolName} tenant=${tenantId} via=${ctx.invokedVia} reason=${rateCheck.reason}`);
    return { error: `RATE LIMITED: ${rateCheck.reason}${rateLimitAlternatesHint(toolName, rateCheck.window)}` };
  }
  if (toolName !== "google_drive") recordToolUsage(tenantId, toolName);

  // R74.13z-quint+7 SECURITY (Tier-1 #8): unified approval gate. main_chat
  // already runs its own (richer, SSE-streamed) gate and passes
  // skipApprovalGate=true. Every other dispatcher relies on this fallback —
  // so glasses voice, chat_engine, treasury, scheduled jobs, felix, lobster
  // all hit HITL for high-risk and confirmation-required tools. Self-heal
  // is exempt because it runs in a constrained sandbox already.
  //
  // SECURITY: the self-heal exemption is sourced ONLY from the trusted
  // execution context (ctx.invokedVia === "self_heal", set by the self-heal
  // supervisor), NEVER from a model-authored `args._selfHeal`. Tool args are
  // model-authored — reading `_selfHeal` from them let a jailbroken model emit
  // `_selfHeal:true` in toolArgs to skip requestToolConfirmation() for
  // high-risk / confirmation-required tools. Same "stop the consumer reading
  // the caller field" pattern as _approvedByGate / _tenantId above. Fail-CLOSED.
  const skipGate = shouldSkipApprovalGate(ctx);
  let trustedApprovalGranted = humanDecided || useAllowance;
  if (!skipGate) {
    try {
      const { classifyToolRisk, requestToolConfirmation, recordMutation } = await import("./tool-mutation");
      const risk = classifyToolRisk(toolName, scopedArgs, { tenantId, invokedVia: ctx.invokedVia });
      if (risk.isMutating) {
        recordMutation({
          timestamp: new Date().toISOString(),
          tenantId,
          toolName,
          riskLevel: risk.riskLevel,
          args: scopedArgs,
          conversationId: ctx.conversationId,
        });
      }
      if (risk.requiresConfirmation && !humanApproval && !useAllowance) {
        const { confirmationId, promise } = requestToolConfirmation(
          toolName,
          scopedArgs,
          risk.riskLevel,
          ctx.conversationId,
          tenantId,
        );
        console.log(`[guarded-exec] HITL gate fired: tool=${toolName} via=${ctx.invokedVia} tenant=${tenantId} conf=${confirmationId}`);
        const approved = await promise;
        if (!approved) {
          console.log(`[guarded-exec] HITL DENIED: tool=${toolName} via=${ctx.invokedVia} conf=${confirmationId}`);
          return {
            denied: true,
            error: `Tool '${toolName}' requires human approval and was denied (or timed out). Action not executed.`,
          };
        }
        console.log(`[guarded-exec] HITL APPROVED: tool=${toolName} via=${ctx.invokedVia} conf=${confirmationId}`);
        trustedApprovalGranted = true;
      }
    } catch (gateErr: any) {
      console.error(`[guarded-exec] approval gate error for ${toolName}: ${gateErr?.message || gateErr}`);
      // Fail closed on gate plumbing failure for high-risk tools — better to
      // miss one legitimate run than to silently bypass approval.
      return { error: `Approval gate failure: ${gateErr?.message || "unknown"}` };
    }
  }

  // Generalized fail-closed decision checkpoint (`gpt-6.2-astra` + owner-visible
  // audit log) for the four consequential action classes: publish/republish,
  // over-budget spend, currently ungated outbound sends (leaving Felix
  // `send_email` approval gate intact), and destructive file/database actions.
  try {
    const { classifyConsequentialAction, evaluateConsequentialActionCheckpoint } = await import(
      "./lib/felix-gpt-6-3-checkpoint"
    );
    let spentTodayUsd: number | undefined;
    let dailyCapUsd: number | undefined;
    const hasSpendArg =
      scopedArgs &&
      typeof scopedArgs === "object" &&
      (scopedArgs.estimatedUsd !== undefined ||
        scopedArgs.amountUsd !== undefined ||
        scopedArgs.budgetUsd !== undefined);
    let budgetLookupFailed = false;
    if (hasSpendArg) {
      try {
        const { checkAutonomousBudget } = await import("./agentic/autonomous-budget");
        const budgetStatus = await checkAutonomousBudget({ tenantId, label: `checkpoint:${toolName}` });
        if (Number.isFinite(budgetStatus.spentUsd)) spentTodayUsd = budgetStatus.spentUsd;
        if (Number.isFinite(budgetStatus.capUsd) && budgetStatus.capUsd > 0) dailyCapUsd = budgetStatus.capUsd;
      } catch (_budgetErr) {
        budgetLookupFailed = true;
        logSilentCatch("server/guarded-tool-executor.ts", _budgetErr);
      }
    }
    const consequential = classifyConsequentialAction(toolName, scopedArgs, {
      tenantId,
      spentTodayUsd,
      dailyCapUsd,
    }) ?? (hasSpendArg && (budgetLookupFailed || spentTodayUsd === undefined)
      ? {
          actionClass: "over_budget_spend" as const,
          reason: "Daily spend lookup unavailable for spend-bearing tool call (fail-closed checkpoint)",
          proposedBudget: { maxTokens: 4096, maxCostUsd: 0.25 },
        }
      : null);
    if (consequential) {
      const gateResult = await evaluateConsequentialActionCheckpoint(
        {
          actionClass: consequential.actionClass,
          action: toolName,
          evidence: {
            toolName,
            reason: consequential.reason,
            invokedVia: ctx.invokedVia,
            personaName: ctx.personaName ?? ctx.personaRole ?? null,
            args: scopedArgs,
          },
          proposedBudget: consequential.proposedBudget,
          tenantId,
          personaId: resolvedPersonaId ?? null,
          callerIdentity: `${ctx.invokedVia}:${ctx.personaName ?? ctx.personaRole ?? "agent"}`,
        },
        ctx.decisionCheckpointDeps,
      );
      if (!gateResult.allowed) {
        return {
          blocked: true,
          halted: true,
          actionClass: gateResult.actionClass,
          checkpointVerdict: gateResult.verdict?.verdict ?? "stop",
          error: gateResult.haltedReason || `Halted by decision checkpoint for '${toolName}'.`,
        };
      }
    }
  } catch (checkpointErr: any) {
    console.error(`[guarded-exec] decision checkpoint errored for ${toolName}: ${checkpointErr?.message || checkpointErr} — failing closed`);
    return {
      blocked: true,
      halted: true,
      error: `Decision checkpoint failed for '${toolName}' (fail-closed). Action not executed.`,
    };
  }

  const startedAt = Date.now();
  let result: any;
  try {
    // R70-G (architect-fix): never mutate caller's args — would leak _tenantId
    // across calls if the same args object is reused with a different ctx.
    // Build a fresh copy with the canonical tenantId from THIS call's context.
    //
    // R74.13z-quint+7 SECURITY (Tier-1 #1): every code path that reaches
    // executeGuardedTool is by definition NOT the owner running the command
    // directly — it's main_chat / glasses_gateway / kernel / felix / scheduled
    // jobs / self_heal. Stamp `_invokedByModel: true` so owner-only tools
    // (exec, delete_*, etc.) refuse the call. The narrow self-heal escape
    // hatch still works because we re-stamp `_selfHeal` from the TRUSTED ctx
    // below — exec / lobster check `_selfHeal` explicitly before running.
    //
    // SECURITY: `_selfHeal` is derived ONLY from ctx.invokedVia (trusted),
    // and the override after the spread DELIBERATELY clobbers any model-authored
    // `args._selfHeal`. Without this, a jailbroken model could emit
    // `_selfHeal:true` in toolArgs to satisfy the `params._selfHeal !== true`
    // owner-gate bypass in tools.ts (exec ~12714, lobster ~13446), since the
    // spread would otherwise carry the forged value straight through. The
    // destructive-tool policy already fail-closes exec for untrusted personas,
    // but this keeps the owner-gate from trusting a caller-supplied field.
    const execArgs = {
      ...scopedArgs,
      _skipTracking: true,
      _rateLimitChecked: true,
      // Trusted underscore flags spread LAST so they clobber any model-forged
      // _tenantId / _invokedByModel / _invokedVia / _selfHeal in the caller args.
      ...trustedExecFlags(ctx, tenantId),
      // Conversation scope is also server-owned for model calls. Internal
      // calls without a roster retain their established direct-call arguments.
      ...trustedConversationScope(ctx.conversationId, hasModelToolRoster),
    };
    if (toolName === "business_pilot" || toolName === "inspect_playbook_package") {
      // No model-authored channel, identity or boolean can authorize pilot access.
      Object.assign(execArgs, { _personaId: ctx.personaId, _conversationId: ctx.conversationId });
      authorizePilotInvocation(execArgs, {
        tenantId: ctx.tenantId, personaId: ctx.personaId,
        conversationId: ctx.conversationId, invokedVia: ctx.invokedVia,
      });
    }
    if (ctx.signal?.aborted) throw new Error("Trusted execution cancelled before dispatch");
    if (humanApproval) {
      const { consumeToolApproval } = await import("./agentic/approvals");
      if (!(await consumeToolApproval(humanApproval.id, humanApproval.target))) {
        return { error: `Approval #${humanApproval.id} is no longer usable; no execution.`, blocked: true };
      }
    }
    if (useAllowance) {
      const { reserveAllowance } = await import("./safety/spend-allowance");
      // Another call may have used the day's room since the check above.
      if (!(await reserveAllowance(toolName, execArgs, { tenantId, invokedVia: ctx.invokedVia, conversationId: ctx.conversationId }))) {
        const approvalId = approvalTarget
          ? await (await import("./agentic/approvals")).requestToolApproval(approvalTarget) : null;
        return {
          error: `The standing spend allowance has no room for this call; it was not executed.${approvalId !== null ? ` Approval request #${approvalId} is waiting for Bob.` : ""}`,
          blocked: true,
        };
      }
    }
    ctx.onDispatch?.();
    result = await executeToolWithTimeout(toolName, execArgs, {
      tenantId, actor: ctx.actor ?? "persona", invokedVia: ctx.invokedVia,
      internalPurpose: ctx.internalPurpose,
      personaId: resolvedPersonaId, personaName: ctx.personaName ?? ctx.personaRole,
      conversationId: ctx.conversationId,
      projectId: ctx.projectId, allowedPaths: ctx.allowedPaths,
      approvalGranted: trustedApprovalGranted,
      rateLimitChecked: true, skipTracking: true,
    });
  } catch (err: any) {
    result = { error: err?.message || "Tool execution failed" };
  }
  const durationMs = Date.now() - startedAt;

  if (tenantId) {
    const hasError = result && typeof result === "object" && (result as any).error;
    // R63.9: Replaced silent .catch(() => {}) with rate-limited warnings.
    // tool_performance had 0 rows for weeks because every failure here was eaten.
    // If TOOL_TRACKING_DISABLED=1, skip entirely (kill switch).
    if (process.env.TOOL_TRACKING_DISABLED !== "1") {
      import("./skill-evolution").then(({ trackToolExecution }) => {
        trackToolExecution(
          tenantId,
          toolName,
          !hasError,
          durationMs,
          hasError ? String((result as any).error).slice(0, 200) : undefined,
        ).catch(err => _logTrackingFailure("trackToolExecution", toolName, err));
      }).catch(err => _logTrackingFailure("import skill-evolution", toolName, err));

      if (!hasError) {
        import("./agentic/cost-ledger").then(({ recordCost }) => {
          recordCost({
            tenantId,
            toolName,
            model: (scopedArgs as any)?.model,
            tokensIn: result?.usage?.prompt_tokens || result?.tokensIn,
            tokensOut: result?.usage?.completion_tokens || result?.tokensOut,
            operation: ctx.invokedVia,
            // R125+14 fix: attribute spend to the invoking persona so the
            // department_budgets enforcement sweep has real per-department totals
            // (department is derived from personaId inside recordCost).
            personaId: (ctx as any).personaId ?? null,
          }).catch(err => _logTrackingFailure("recordCost", toolName, err));
        }).catch(err => _logTrackingFailure("import cost-ledger", toolName, err));
      }
    }
  }

  return result;
}
