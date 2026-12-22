import { AGENTS, LIMITS, ROOT, VERSION, localSlot, parseReport, sha, type Report } from "./core";
import { discover, emptyCursor } from "./intake";
import {
  assertOwner,
  canAttemptLunaFallback,
  createStore,
  LUNA_FALLBACK_MODEL,
  wouldExhaustRecovery,
  type ReviewStore,
  type SavedReview,
} from "./store";
import { createDrive, type ReviewDrive } from "./drive";
import {
  collectEvidence,
  estimateLunaFallbackMaxCostUsd,
  fileFailureMarker,
  readCapabilities,
  renderReview,
  sectionExcerptLimit,
  sourceUrls,
  synthesize,
  synthesizeWithLunaFallback,
  type Capability,
  type Evidence,
  type FailureMarkerInput,
} from "./review";
import { isProductionRuntime } from "../lib/runtime-env";
import { isGpt6LunaDisabled } from "../lib/gpt-6-luna";
import { SynthesisRejected } from "./recovery";

interface Options { smoke?: boolean; scheduled?: boolean }
interface Dependencies {
  store?: ReviewStore; drive?: ReviewDrive; now?: () => Date;
  evidence?: (urls: string[]) => Promise<Evidence[]>;
  capabilities?: () => Promise<Capability[]>; synthesize?: typeof synthesize;
  synthesizeLunaFallback?: typeof synthesizeWithLunaFallback;
  onExhausted?: (args: FailureMarkerInput & { drive: ReviewDrive }) => Promise<{ outputId?: string } | void>;
}

export async function runReview(tenant: number, opts: Options = {}, deps: Dependencies = {}) {
  assertOwner(tenant);
  const slot = localSlot(deps.now?.() ?? new Date());
  if (opts.scheduled && (!isProductionRuntime() || !slot.due)) return { status: "not_due" };
  if (!opts.scheduled && !opts.smoke) throw new Error("Manual research runs are not enabled; use the bounded smoke");
  const store = deps.store ?? createStore(tenant, opts.smoke);
  const token = await store.claim(slot.day);
  if (!token) return { status: "paused_or_already_admitted" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIMITS.minutes * 60_000);
  timer.unref();
  const check = async () => {
    controller.signal.throwIfAborted();
    await store.check(token);
  };
  let stage = "drive_connection";
  try {
    const drive = deps.drive ?? await createDrive(tenant, controller.signal, work => store.effect(token, work));
    const deliverPrepared = async (id: number) => {
      const prepared = await store.review(id);
      if (!prepared.folderId) {
        stage = "date_folder";
        prepared.folderId = await drive.dateFolder(prepared.day);
        await store.attachDelivery(token, id, { folderId: prepared.folderId });
      }
      if (!prepared.outputId) {
        stage = "allocate_output";
        prepared.outputId = await drive.allocate();
        await store.attachDelivery(token, id, { outputId: prepared.outputId });
      }
      stage = "upload_readback";
      await check();
      await drive.deliver(prepared);
      await check();
      await store.complete(token, id);
      return { status: prepared.status, reviewId: id, outputId: prepared.outputId };
    };
    const state = await store.read();
    if (state.active?.reviewId) {
      return { ...await deliverPrepared(state.active.reviewId), recovered: true };
    }
    stage = "discovery";
    const cursor = state.cursor;
    // A carried sweep can have listed the month before today's folder existed.
    // Probe today afresh, rather than waiting another day to restart that sweep.
    // The probe navigates root → month → day by name lookups, never by listing:
    // the root holds ~500 children, so listing it alone exhausts any listing
    // budget before the day folder is reached. Each lookup is one targeted
    // query, and the day-folder listing spends the probe's own page budget
    // (LIMITS.probePages), separate from the historical sweep's cap, which
    // keeps its full LIMITS.pages. Historical work is never reset.
    const fresh = emptyCursor();
    fresh.folders = [];
    const monthId = await drive.findFolder(ROOT, slot.day.slice(0, 7));
    const dayId = monthId === undefined ? undefined : await drive.findFolder(monthId, slot.day);
    if (monthId !== undefined && dayId !== undefined) {
      fresh.visited.push(monthId, dayId);
      fresh.folders = [{ id: dayId }];
      await discover(fresh, async (...args) => {
        await check();
        return drive.list(...args);
      }, LIMITS.probePages, async () => {
        const ids = new Set(fresh.pending.map(file => file.id));
        cursor.pending = [...fresh.pending, ...cursor.pending.filter(file => !ids.has(file.id))];
        await store.save(token, { cursor });
      }, slot.day);
    }
    if (!cursor.folders.length && !cursor.pending.length) {
      const next = emptyCursor(); next.sweep = cursor.sweep + 1;
      Object.assign(cursor, next);
    }
    await discover(cursor, async (...args) => { await check(); return drive.list(...args); },
      LIMITS.pages, async () => store.save(token, { cursor }));

    const warnings: string[] = [...(cursor.gaps ?? []), ...(fresh.gaps ?? [])].map(gap =>
      `${gap.id}: listing coverage gap (${gap.reason}); stale continuation retired, no report marked processed`);
    if (fresh.folders.length) warnings.push("Today's priority listing is incomplete within the priority page budget; missing contributors are not proof of absent uploads");
    const reports: Report[] = [];
    let bytes = 0, reads = 0;
    const streamed = { remaining: LIMITS.bytes };
    // Examine only the initial queue, so a deferred entry cannot spin this run.
    const pending = [...cursor.pending].sort((a, b) =>
      Number(b.name.startsWith(`${slot.day}__`)) - Number(a.name.startsWith(`${slot.day}__`)));
    for (const f of pending) {
      await check();
      const prior = state.inventory[f.id];
      // Drive's checksum is byte-derived, not a filename/mtime shortcut.
      if (prior?.checksum && f.md5Checksum === prior.checksum) {
        cursor.pending = cursor.pending.filter(p => p.id !== f.id);
        continue;
      }
      if (reads >= LIMITS.reports || bytes >= LIMITS.bytes || streamed.remaining <= 0) break;
      reads++;
      try {
        stage = "report_read_parse";
        const before = streamed.remaining;
        const text = await drive.read(f, Math.min(LIMITS.bytes - bytes, before), streamed);
        if (Buffer.byteLength(text) > LIMITS.bytes - bytes) throw new Error("Combined text budget exceeded");
        // Injectable transports also obey the host budget even if they do not stream.
        if (streamed.remaining === before) streamed.remaining -= Buffer.byteLength(text);
        bytes += Buffer.byteLength(text);
        const r = parseReport(f, text);
        if (state.uncertainInputs?.some(p => p.digest === r.digest)) {
          warnings.push(`${f.id}: prior synthesis outcome uncertain; identical bytes will not be automatically retried`);
          cursor.pending = cursor.pending.filter(p => p.id !== f.id);
          continue;
        }
        // Always verify actual bytes if provider checksum did not prove a match.
        if (prior?.digest === r.digest) {
          cursor.pending = cursor.pending.filter(p => p.id !== f.id);
          continue;
        }
        if (prior && prior.digest !== r.digest) warnings.push(`${f.id}: changed bytes under an existing file ID; previous review ${prior.reviewId} retained`);
        reports.push(r);
      } catch (e) {
        // No processed receipt is written. Removing from this sweep prevents
        // one bad report starving the backlog; subsequent sweeps rediscover it.
        const message = e instanceof Error ? e.message : "";
        const category = message.startsWith("Google Drive HTTP") ? message :
          /budget|bounds/i.test(message) ? "text budget exceeded" :
          /metadata conflict/i.test(message) ? "filename/protocol/revision conflict" :
          /ancestry|outside|changed/i.test(message) ? "scope or file identity changed" : "malformed or unreadable report";
        warnings.push(`${f.id}: ${category}; not processed and will be rediscovered`);
        cursor.pending = cursor.pending.filter(p => p.id !== f.id);
      }
    }
    const conflicts = new Set<string>();
    for (const r of reports) {
      const peers = reports.filter(p => p.id !== r.id && p.reportId === r.reportId && p.revision === r.revision);
      const previous = Object.entries(state.inventory).filter(([id, p]) =>
        id !== r.id && p.reportId === r.reportId && p.revision === r.revision);
      if (peers.some(p => p.digest !== r.digest) || previous.some(([, p]) => p.digest !== r.digest)) conflicts.add(r.id);
    }
    for (const id of conflicts) {
      warnings.push(`${id}: conflicting file IDs claim the same report/revision with different bytes; no promotion or processed receipt`);
      cursor.pending = cursor.pending.filter(p => p.id !== id);
    }
    const valid = reports.filter(r => !conflicts.has(r.id));
    const known = [...valid, ...Object.values(state.inventory)];
    const superseded = valid.filter(r => known.some(p => p.reportId === r.reportId && p.revision > r.revision));
    const supersededIds = new Set(superseded.map(r => r.id));
    // Preserve original Drive files and older receipts, but do not synthesize
    // an obsolete revision alongside its validated correction.
    cursor.pending = cursor.pending.filter(f => !supersededIds.has(f.id));
    const eligible = valid.filter(r => !supersededIds.has(r.id));
    for (const report of eligible.filter(report => report.status !== "complete")) {
      warnings.push(`Contributor coverage: ${report.id} research status ${report.status}; incomplete research is not a complete advisory review`);
    }
    const unique = eligible.filter((r, i, all) => all.findIndex(p => p.digest === r.digest) === i);
    for (const r of unique) {
      if (r.sections.some(s => s.length > sectionExcerptLimit(unique.length))) {
        warnings.push(`${r.id}: synthesis saw bounded section excerpts; omitted text is not verified`);
      }
    }
    await store.save(token, { cursor, errors: warnings.slice(0, 100) });
    const selectedIds = new Set(eligible.map(report => report.id));
    const residual = cursor.pending.filter(file => !selectedIds.has(file.id));
    if (residual.length || cursor.folders.length) {
      warnings.push(`Backlog: ${residual.length} known files and ${cursor.folders.length} listing continuations; sweep ${cursor.sweep} incomplete`);
    }
    // Contributor availability covers retained receipts too, not only today's newly changed inputs.
    const available = [...Object.values(state.inventory), ...eligible].filter(r => r.date === slot.day).map(r => r.agent);
    const missing = AGENTS.filter(agent => !available.includes(agent));
    let evidence: Evidence[] = [], capabilities: Capability[] = [];
    let synthesis: Awaited<ReturnType<typeof synthesize>> = {
      sections: Array.from({ length: 5 }, () => opts.smoke
        ? "Transport-only smoke: no news claim or research conclusion was evaluated."
        : "No new valid report was available in this bounded pass. No fresh verified development is asserted."),
      candidates: [], deferred: [],
    };
    let lunaFallbackSaved: SavedReview["lunaFallback"];
    if (unique.length && !opts.smoke) {
      await check();
      stage = "source_evidence";
      evidence = await (deps.evidence ?? collectEvidence)(sourceUrls(unique));
      if (!evidence.some(e => e.digest)) warnings.push("No cited source was retrieved successfully; report claims remain unverified");
      stage = "existing_capabilities";
      capabilities = await (deps.capabilities ?? readCapabilities)();
      await check();
      await store.reserveModel(token, eligible.map(r => ({ id: r.id, digest: r.digest })));
      stage = "synthesis";
      const guardedDispatch = <T>(work: () => Promise<T>) =>
        store.effect(token, async () => { controller.signal.throwIfAborted(); return work(); });
      try {
        synthesis = await (deps.synthesize ?? synthesize)(
          tenant, unique, evidence, capabilities, controller.signal, guardedDispatch,
        );
      } catch (synthErr) {
        if (
          !(synthErr instanceof SynthesisRejected) ||
          controller.signal.aborted ||
          !wouldExhaustRecovery(state, slot.day, synthErr.attempts)
        ) {
          throw synthErr;
        }
        const at = (deps.now?.() ?? new Date()).toISOString();
        const estMaxCost = estimateLunaFallbackMaxCostUsd(unique, evidence, capabilities);
        const capCheck = canAttemptLunaFallback(state, slot.day, estMaxCost);
        if (isGpt6LunaDisabled()) {
          await store.recordLunaFallback?.({
            day: slot.day,
            fallback: LUNA_FALLBACK_MODEL,
            attempted: false,
            succeeded: false,
            tokensIn: 0,
            tokensOut: 0,
            costUsd: 0,
            spentTodayUsd: capCheck.spentTodayUsd,
            outcome: "skipped_disabled",
            at,
          });
          throw new SynthesisRejected([
            ...synthErr.attempts,
            { lane: "openai_direct", outcome: "skipped_disabled", model: LUNA_FALLBACK_MODEL, origin: "openai_direct" },
          ], synthErr.retryAfterMs);
        }
        if (!capCheck.allowed) {
          await store.recordLunaFallback?.({
            day: slot.day,
            fallback: LUNA_FALLBACK_MODEL,
            attempted: state.lunaFallback?.day === slot.day ? state.lunaFallback.attempted : false,
            succeeded: false,
            tokensIn: 0,
            tokensOut: 0,
            costUsd: 0,
            spentTodayUsd: capCheck.spentTodayUsd,
            outcome: "skipped_daily_cap",
            at,
          });
          throw new SynthesisRejected([
            ...synthErr.attempts,
            { lane: "openai_direct", outcome: "skipped_daily_cap", model: LUNA_FALLBACK_MODEL, origin: "openai_direct" },
          ], synthErr.retryAfterMs);
        }
        if (deps.synthesize && !deps.synthesizeLunaFallback) {
          // Offline test injected a mocked free-lane synthesizer without a Luna
          // fallback double; never reach out to live OpenAI credentials here.
          throw new SynthesisRejected([
            ...synthErr.attempts,
            { lane: "openai_direct", outcome: "unavailable_before_dispatch", model: LUNA_FALLBACK_MODEL, origin: "openai_direct" },
          ], synthErr.retryAfterMs);
        }
        // Mark single daily attempt before dispatch so even an abrupt crash cannot replay.
        await store.recordLunaFallback?.({
          day: slot.day,
          fallback: LUNA_FALLBACK_MODEL,
          attempted: true,
          succeeded: false,
          tokensIn: 0,
          tokensOut: 0,
          costUsd: 0,
          spentTodayUsd: capCheck.spentTodayUsd,
          outcome: "in_flight",
          at,
        });
        try {
          const fallback = await (deps.synthesizeLunaFallback ?? synthesizeWithLunaFallback)(
            tenant, unique, evidence, capabilities, controller.signal, guardedDispatch,
          );
          const spentTodayUsd = Number((capCheck.spentTodayUsd + fallback.costUsd).toFixed(6));
          await store.recordLunaFallback?.({
            day: slot.day,
            fallback: LUNA_FALLBACK_MODEL,
            attempted: true,
            succeeded: true,
            tokensIn: fallback.tokensIn,
            tokensOut: fallback.tokensOut,
            cachedTokensIn: fallback.cachedTokensIn,
            cacheWriteTokens: fallback.cacheWriteTokens,
            costUsd: fallback.costUsd,
            spentTodayUsd,
            outcome: "completed",
            at,
          });
          lunaFallbackSaved = {
            fallback: LUNA_FALLBACK_MODEL,
            tokensIn: fallback.tokensIn,
            tokensOut: fallback.tokensOut,
            cachedTokensIn: fallback.cachedTokensIn,
            cacheWriteTokens: fallback.cacheWriteTokens,
            costUsd: fallback.costUsd,
          };
          synthesis = {
            sections: fallback.sections,
            candidates: fallback.candidates,
            deferred: fallback.deferred,
            synthesisExecution: [
              ...synthErr.attempts,
              { lane: "openai_direct", outcome: "completed", model: LUNA_FALLBACK_MODEL, origin: "openai_direct" },
            ],
          };
        } catch (fallbackErr: any) {
          if (controller.signal.aborted) throw fallbackErr;
          const outcome =
            fallbackErr?.code === "SHARED_AI_BUDGET_UNAVAILABLE" && fallbackErr?.reason === "daily_cap"
              ? "skipped_shared_cap" as const
              : fallbackErr?.code === "LUNA_DISABLED"
                ? "skipped_disabled" as const
                : "failed" as const;
          const preDispatchSkip = outcome === "skipped_shared_cap" || outcome === "skipped_disabled";
          const retainedCostUsd = preDispatchSkip
            ? 0
            : (typeof fallbackErr?.estimatedCostUsd === "number" && Number.isFinite(fallbackErr.estimatedCostUsd) && fallbackErr.estimatedCostUsd > 0
                ? fallbackErr.estimatedCostUsd
                : 0.25);
          await store.recordLunaFallback?.({
            day: slot.day,
            fallback: LUNA_FALLBACK_MODEL,
            attempted: !preDispatchSkip,
            succeeded: false,
            tokensIn: 0,
            tokensOut: 0,
            costUsd: retainedCostUsd,
            spentTodayUsd: Number((capCheck.spentTodayUsd + retainedCostUsd).toFixed(6)),
            outcome,
            at,
          });
          throw new SynthesisRejected([
            ...synthErr.attempts,
            { lane: "openai_direct", outcome, model: LUNA_FALLBACK_MODEL, origin: "openai_direct" },
          ], synthErr.retryAfterMs);
        }
      }
      synthesis.candidates = synthesis.candidates.map(c => ({
        ...c, evidenceHash: sha(JSON.stringify({ candidate: c.evidenceHash,
          root: ROOT, version: VERSION, inputs: eligible.map(r => ({ id: r.id, digest: r.digest, revision: r.revision, protocol: r.protocol })) })),
      }));
      warnings.push(...synthesis.deferred);
    }
    const markdown = renderReview({
      day: slot.day, reports: eligible, evidence, capabilities, ...synthesis, missing, warnings, smoke: !!opts.smoke,
    });
    await check();
    // Persist paid/completed intellectual work BEFORE any folder/API allocation.
    stage = "prepare_review";
    const saved: SavedReview = {
      day: slot.day, markdown, digest: sha(markdown), outputId: "", folderId: "",
      inputs: eligible.map(r => ({
        id: r.id, name: r.name, digest: r.digest, checksum: r.checksum, protocol: r.protocol,
        reportId: r.reportId, revision: r.revision, date: r.date, agent: r.agent,
      })),
      evidence, candidates: synthesis.candidates, missing,
      synthesisExecution: synthesis.synthesisExecution,
      ...(lunaFallbackSaved ? { lunaFallback: lunaFallbackSaved } : {}),
      status: opts.smoke ? "smoke_verified" : !eligible.length ? warnings.length ? "input_errors_or_backlog" : "no_new_reports" :
        warnings.length || missing.length || evidence.some(e => !e.digest) ? "partial" : "reviewed_advisory",
      liveScheduled: !!opts.scheduled && isProductionRuntime(), smoke: !!opts.smoke,
    };
    const reviewId = await store.prepare(token, saved);
    return { ...await deliverPrepared(reviewId), root: ROOT, version: VERSION };
  } catch (e) {
    if (stage === "synthesis" && e instanceof SynthesisRejected && !controller.signal.aborted) {
      await store.deferRejected(token, e.attempts, e.retryAfterMs);
      const deferred = await store.read();
      let failureMarkerOutputId = deferred.recovery?.failureMarkerOutputId;
      if (deferred.last?.status === "providers_exhausted" && !opts.smoke && !failureMarkerOutputId) {
        try {
          const markerDrive = deps.drive ?? await createDrive(tenant, controller.signal, work => store.effect(null, work));
          const markerInput: FailureMarkerInput = {
            day: slot.day,
            attempts: deferred.recovery!.attempts,
            rounds: deferred.recovery!.rounds,
            detail: deferred.last.detail,
            at: deferred.last.at,
          };
          const filed = deps.onExhausted
            ? await deps.onExhausted({ ...markerInput, drive: markerDrive })
            : await fileFailureMarker(markerDrive, markerInput);
          if (filed?.outputId) {
            failureMarkerOutputId = filed.outputId;
            await store.recordFailureMarker?.(slot.day, filed.outputId);
          }
        } catch (markerErr) {
          console.warn("[daily-ai-insights] Failed to file exhaustion Drive marker:", markerErr instanceof Error ? markerErr.message : String(markerErr));
        }
      }
      return { status: deferred.last!.status, retryAt: deferred.recovery!.nextAt,
        rejectedRounds: deferred.recovery!.rounds, attempts: deferred.recovery!.attempts,
        ...(failureMarkerOutputId ? { failureMarkerOutputId } : {}) };
    }
    // Store only a bounded diagnostic, not provider response bodies/credentials.
    const message = e instanceof Error ? e.message : "";
    const known = /^(Google Drive HTTP \d+|Output byte read-back failed|Output identity\/parent mismatch|Daily insights paused or lease lost|Synthesis admission already consumed|Conflicting date folders|Drive response exceeded byte budget)$/.test(message);
    const category = known ? message : e instanceof SyntaxError ? "invalid_json_or_synthesis" :
      e instanceof Error && e.name === "ZodError" ? "synthesis_contract_rejected" :
      controller.signal.aborted ? "run_deadline_or_abort" :
      typeof (e as any)?.status === "number" ? `upstream_http_${Number((e as any).status)}` : "operation_failed";
    await store.fail(token, `${stage}: ${category}; diagnostic ${sha(message).slice(0, 12)}; prepared review retained when available`);
    throw e;
  } finally { clearTimeout(timer); controller.abort(); }
}
