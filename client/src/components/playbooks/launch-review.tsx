import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AlertTriangle, ArrowDownToLine, Check, CircleHelp, LockKeyhole, RefreshCw, ShieldCheck } from "lucide-react";
import type { Playbook } from "../../../../shared/playbooks";
import { offerPlanSchema } from "../../../../shared/playbook-launch";
import type { LaunchStatus, OfferPlan } from "../../../../shared/playbook-launch";

type LaunchBook = Playbook & { launchStatus?: LaunchStatus; launchProof?: string };
type LaunchReviewProps = {
  book: LaunchBook;
  busy: boolean;
  disabled?: boolean;
  onAction: (data: Record<string, unknown>) => void;
  onDirtyChange?: (dirty: boolean) => void;
};

type PlanDraft = {
  title: string;
  buyer: string;
  problem: string;
  outcome: string;
  listingWords: string;
  prerequisites: string;
  limitations: string;
  licenseAndSupport: string;
  price: string;
  platformsText: string;
};

type ReviewDraft = { outcome: string; accuracy: string; usability: string; rights: string };
type PlatformDraft = { platform: string; environment: string; evidence: string; passed: boolean };
const APPROVAL_PHRASE = "I approve this exact offer and price";
const APPROVAL_BLOCKER = "Approve the exact offer, package and USD price.";
const QUALITY_BLOCKER = "Record a passing human outcome, accuracy, usability and rights review.";
const TEXT_LIMIT = 6000;
const NOTE_LIMIT = 2000;

const blankPlan: PlanDraft = {
  title: "", buyer: "", problem: "", outcome: "", listingWords: "", prerequisites: "",
  limitations: "", licenseAndSupport: "", price: "", platformsText: "",
};
const blankReview: ReviewDraft = { outcome: "", accuracy: "", usability: "", rights: "" };
const blankPlatform = (platform = ""): PlatformDraft => ({ platform, environment: "", evidence: "", passed: true });

function planToDraft(plan?: OfferPlan): PlanDraft {
  if (!plan) return { ...blankPlan };
  return {
    title: plan.title, buyer: plan.buyer, problem: plan.problem, outcome: plan.outcome,
    listingWords: plan.listingWords, prerequisites: plan.prerequisites, limitations: plan.limitations,
    licenseAndSupport: plan.licenseAndSupport, price: (plan.priceCents / 100).toFixed(2),
    platformsText: plan.platforms.join("\n"),
  };
}

function parsePrice(value: string): number | null {
  const clean = value.trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(clean)) return null;
  const [whole, fraction = ""] = clean.split(".");
  const cents = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  return Number.isSafeInteger(cents) && cents >= 0 && cents <= 100000 ? cents : null;
}

function centsText(value?: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "Price not set";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value / 100);
}

function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-lg border border-border bg-card shadow-sm ${className}`}>{children}</section>;
}

function Field({ label, value, onChange, placeholder, rows = 2, maxLength = NOTE_LIMIT, type = "text" }: {
  label: string; value: string; onChange: (value: string) => void; placeholder?: string;
  rows?: number; maxLength?: number; type?: "text" | "number";
}) {
  return <label className="block min-w-0 space-y-1.5">
    <span className="text-xs font-semibold uppercase tracking-[.12em] text-muted-foreground">{label}</span>
    {rows === 1 ? <input aria-label={label} type={type} value={value} maxLength={maxLength} placeholder={placeholder}
      onChange={event => onChange(event.target.value)}
      className="min-h-11 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15" /> :
      <textarea aria-label={label} rows={rows} value={value} maxLength={maxLength} placeholder={placeholder}
        onChange={event => onChange(event.target.value)}
        className="w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm leading-relaxed outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15" />}
    {rows !== 1 && <span className="block text-right text-[10px] text-muted-foreground">{value.length}/{maxLength}</span>}
  </label>;
}

function ActionButton({ children, onClick, disabled, secondary = false, title }: {
  children: ReactNode; onClick: () => void; disabled?: boolean; secondary?: boolean; title?: string;
}) {
  return <button type="button" title={title} disabled={disabled} onClick={onClick}
    className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${secondary ? "border border-border bg-background text-foreground hover:bg-muted" : "bg-primary text-primary-foreground hover:brightness-95"}`}>
    {children}
  </button>;
}

export function LaunchReview({ book, busy, disabled = false, onAction, onDirtyChange }: LaunchReviewProps) {
  const savedPlan = book.launch?.plan;
  const savedPlanText = useMemo(() => JSON.stringify(savedPlan ?? null), [savedPlan]);
  const version = book.launch?.version ?? 0;
  // Freeze the subject being reviewed, not just the editable offer version.
  // Polling may advance export/suite/review targets without a launch write.
  const identity = JSON.stringify([book.id, version, book.currentRevisionId, book.currentSuiteId,
    book.launchStatus?.exportId, book.exports.find(e => e.id === book.launchStatus?.exportId)?.sha256,
    book.launchStatus?.qualityTarget, book.launchStatus?.targetDigest]);
  const [plan, setPlan] = useState<PlanDraft>(() => planToDraft(savedPlan));
  const [basePlanText, setBasePlanText] = useState(savedPlanText);
  const [baseIdentity, setBaseIdentity] = useState(identity);
  const [review, setReview] = useState<ReviewDraft>(blankReview);
  const [qualityPass, setQualityPass] = useState(true);
  const [qualityAttested, setQualityAttested] = useState(false);
  const [platform, setPlatform] = useState<PlatformDraft>(() => blankPlatform(savedPlan?.platforms[0] ?? ""));
  const [platformAttested, setPlatformAttested] = useState(false);
  const [approvalText, setApprovalText] = useState("");
  const [notice, setNotice] = useState("");
  const [localError, setLocalError] = useState("");
  const [planError, setPlanError] = useState("");
  const planDirty = JSON.stringify(plan) !== JSON.stringify(planToDraftFromText(basePlanText));
  const platformDirty = Boolean(platform.environment.trim() || platform.evidence.trim() || platformAttested ||
    !platform.passed || platform.platform !== (savedPlan?.platforms[0] ?? ""));
  const qualityDirty = Boolean(Object.values(review).some(value => value.trim()) || qualityAttested || !qualityPass);
  const dirty = planDirty || platformDirty || qualityDirty || Boolean(approvalText.trim());
  const identityStale = identity !== baseIdentity;
  const planChangedOnServer = savedPlanText !== basePlanText;
  const stale = identityStale || planChangedOnServer;
  const status = book.launchStatus;
  const hasPlan = Boolean(savedPlan);
  const priceCents = parsePrice(plan.price);
  const parsedPlatforms = plan.platformsText.split("\n").map(value => value.trim()).filter(Boolean);
  const planCandidate = {
    title: plan.title.trim(), buyer: plan.buyer.trim(), problem: plan.problem.trim(),
    outcome: plan.outcome.trim(), listingWords: plan.listingWords.trim(),
    prerequisites: plan.prerequisites.trim(), limitations: plan.limitations.trim(),
    licenseAndSupport: plan.licenseAndSupport.trim(), priceCents: priceCents ?? -1,
    platforms: parsedPlatforms,
  };
  const planValidation = offerPlanSchema.safeParse(planCandidate);
  const canSavePlan = !busy && !disabled && !book.archived && planDirty && !stale && planValidation.success;
  const exportId = status?.exportId;
  const selectedPlatformExists = Boolean(savedPlan?.platforms.includes(platform.platform));
  const platformReady = Boolean(exportId && selectedPlatformExists && platform.environment.trim().length >= 10 &&
    platform.evidence.trim().length >= 10 && platformAttested && !stale && !planDirty);
  const qualityTarget = status?.qualityTarget;
  const qualityNotesReady = Object.values(review).every(value => value.trim().length >= 10);
  const blockers = status?.blockers ?? [];
  const qualityPrerequisitesReady = blockers.filter(blocker => blocker !== QUALITY_BLOCKER && blocker !== APPROVAL_BLOCKER).length === 0;
  const qualityReady = Boolean(qualityTarget && qualityPrerequisitesReady && qualityNotesReady && qualityAttested && !stale && !planDirty);
  const approvalBlockers = blockers.filter(blocker => blocker !== APPROVAL_BLOCKER);
  const targetDigest = status?.targetDigest;
  const persistedReport = typeof book.launchProof === "string" ? book.launchProof : "";
  const approvalReady = Boolean(targetDigest && approvalBlockers.length === 0 && !stale && !planDirty &&
    approvalText === APPROVAL_PHRASE && !book.archived);

  const onDirtyRef = useRef(onDirtyChange);
  onDirtyRef.current = onDirtyChange;
  useEffect(() => { onDirtyRef.current?.(dirty); }, [dirty]);

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty]);

  function updatePlan(field: keyof PlanDraft, value: string) {
    setPlan(previous => ({ ...previous, [field]: value }));
    setPlanError("");
    setLocalError("");
  }
  function reloadSavedPlan() {
    setPlan(planToDraft(savedPlan));
    setBasePlanText(savedPlanText);
    setBaseIdentity(identity);
    setPlanError("");
    setLocalError("");
    setReview({ ...blankReview });
    setQualityPass(true);
    setQualityAttested(false);
    setPlatform(blankPlatform(savedPlan?.platforms[0] ?? ""));
    setPlatformAttested(false);
    setApprovalText("");
    setNotice("Loaded the current saved launch version. Local plan, review and attestation notes were discarded.");
  }
  function savePlan() {
    if (!canSavePlan || !planValidation.success) return;
    setLocalError("");
    setNotice("");
    onAction({ operation: "plan", version, plan: planValidation.data as OfferPlan });
  }
  function recordPlatform() {
    if (!platformReady || !exportId) return;
    setLocalError("");
    setNotice("");
    onAction({
      operation: "platform", version, platform: platform.platform, exportId, passed: platform.passed,
      environment: platform.environment.trim(), evidence: platform.evidence.trim(), attested: true,
    });
  }
  function recordQuality() {
    if (!qualityReady || !qualityTarget) return;
    setLocalError("");
    setNotice("");
    onAction({
      operation: "quality", version, targetDigest: qualityTarget, passed: qualityPass,
      outcome: review.outcome.trim(), accuracy: review.accuracy.trim(), usability: review.usability.trim(),
      rights: review.rights.trim(), attested: true,
    });
  }
  function approve() {
    if (!approvalReady || !targetDigest) return;
    setLocalError("");
    setNotice("");
    onAction({ operation: "approve", version, targetDigest, confirmation: APPROVAL_PHRASE });
  }
  function withdraw() {
    if (busy || book.archived) return;
    setLocalError("");
    setNotice("");
    onAction({ operation: "withdraw", version });
  }
  function downloadReport() {
    if (!persistedReport) return;
    const blob = new Blob([persistedReport], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement("a");
    anchor.href = url;
    anchor.download = `private-launch-report-${book.id}.txt`;
    window.document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <div className="space-y-4">
    <Panel className="overflow-hidden">
      <div className="border-b border-border bg-primary/[.06] p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-2xl">
            <div className="mb-2 inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.16em] text-primary"><LockKeyhole className="h-3.5 w-3.5" /> Private workshop · owner review</div>
            <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">Make the offer match the work.</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">Write the exact package a buyer would see. Readiness and every execution note remain explicit; nothing here publishes or runs work for you.</p>
          </div>
          <div className="flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs text-muted-foreground">
            <span>Record v{version}</span>
            {status ? <span className={`rounded-full border px-2 py-0.5 font-semibold ${status.ready ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-amber-300 bg-amber-50 text-amber-900"}`}>Saved status: {status.ready ? "ready" : "in progress"}</span> : <span>readiness unavailable</span>}
          </div>
        </div>
        {dirty && <p className="mt-3 text-xs font-medium text-amber-900">Unsaved local edits or review notes are present; saved readiness does not include them.</p>}
        {busy && <div role="status" className="mt-4 h-1.5 overflow-hidden rounded-full bg-primary/10"><div className="h-full w-1/3 animate-pulse rounded-full bg-primary" /><span className="sr-only">Saving launch review</span></div>}
      </div>

      {stale && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
        <span className="min-w-0 flex-1">A newer launch version or saved plan arrived. Your local form was kept; actions tied to it are paused.</span>
        <ActionButton secondary disabled={busy} onClick={reloadSavedPlan}><RefreshCw className="h-4 w-4" /> Reload saved version · discard local notes</ActionButton>
      </div>}
      {(localError || planError) && <div role="alert" className="flex items-start gap-2 border-b border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{localError || planError}</span></div>}
      {notice && <div role="status" className="border-b border-primary/20 bg-primary/5 px-4 py-2 text-sm text-primary">{notice}</div>}

      <div className="grid gap-0 xl:grid-cols-[minmax(0,1.15fr)_minmax(300px,.85fr)]">
        <div className="space-y-5 p-4 sm:p-5">
          <section className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div><h3 className="font-semibold">01 / Offer plan</h3><p className="mt-1 text-xs text-muted-foreground">These exact words and cents are saved as a versioned plan.</p></div>
              {dirty && <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-900">unsaved local work</span>}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Offer title" value={plan.title} onChange={v => updatePlan("title", v)} placeholder="Example: Clear meeting decisions, owners, and dates" rows={1} maxLength={120} />
              <Field label="Who is this for?" value={plan.buyer} onChange={v => updatePlan("buyer", v)} placeholder="Example: A small team lead working from meeting notes" rows={1} />
              <Field label="Buyer’s problem" value={plan.problem} onChange={v => updatePlan("problem", v)} placeholder="Example: Follow-ups get lost after a busy meeting" />
              <Field label="Concrete outcome" value={plan.outcome} onChange={v => updatePlan("outcome", v)} placeholder="Example: A reviewable list of decisions and assigned actions" />
              <div className="sm:col-span-2"><Field label="Exact listing words" value={plan.listingWords} onChange={v => updatePlan("listingWords", v)} placeholder="Example: Paste the honest description a buyer would read. State what it does and does not do." rows={5} maxLength={TEXT_LIMIT} /></div>
              <Field label="Prerequisites" value={plan.prerequisites} onChange={v => updatePlan("prerequisites", v)} placeholder="Example: The operator supplies the source notes and checks names." />
              <Field label="Limitations" value={plan.limitations} onChange={v => updatePlan("limitations", v)} placeholder="Example: It does not verify facts or send messages." />
              <div className="sm:col-span-2"><Field label="License and support" value={plan.licenseAndSupport} onChange={v => updatePlan("licenseAndSupport", v)} placeholder="Example: Describe permitted use, updates, and what support is actually included." /></div>
              <Field label="Price · USD" value={plan.price} onChange={v => updatePlan("price", v)} placeholder="Example: 24.00" rows={1} type="text" maxLength={16} />
              <Field label="Platforms · one per line" value={plan.platformsText} onChange={v => updatePlan("platformsText", v)} placeholder={"Example: Local desktop\nExample: Hosted workspace"} rows={3} maxLength={400} />
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">Price accepts whole cents only (for example, 12 or 12.50), from $0.00 to $1,000.00. No rounding is applied. Platform names must be unique, with 1–5 entries.</p>
            {plan.price.trim() && priceCents === null && <p role="alert" className="text-xs font-medium text-destructive">Enter a clean USD amount with at most two decimal places. No currency symbol or rounding.</p>}
            {!planValidation.success && dirty && <ul className="list-inside list-disc space-y-1 text-xs text-destructive">
              {planValidation.error.issues.slice(0, 4).map((issue, index) => <li key={`${issue.path.join(".")}-${index}`}>{issue.message}</li>)}
            </ul>}
            <div className="flex flex-wrap items-center gap-2">
              <ActionButton disabled={!canSavePlan} onClick={savePlan}><Check className="h-4 w-4" /> Save offer plan</ActionButton>
              {dirty && <ActionButton secondary disabled={busy} onClick={reloadSavedPlan}>Discard all local notes</ActionButton>}
              {!hasPlan && <span className="text-xs text-muted-foreground">No saved offer yet.</span>}
            </div>
          </section>

          <section className="space-y-4 border-t border-border pt-5">
            <div><h3 className="font-semibold">02 / Platform execution note</h3><p className="mt-1 text-xs leading-relaxed text-muted-foreground">Record what you personally did with the exact downloaded package. This is an owner attestation, not independent verification. A failed result is useful evidence too.</p></div>
            {!exportId ? <div className="rounded-md border border-dashed border-border bg-muted/20 p-3 text-sm text-muted-foreground">Blocked: no current export ID is available in the saved launch status. No test can be attached without it.</div> :
              <div className="rounded-md border border-border bg-muted/20 p-3 text-xs text-muted-foreground">Current package export: <code className="break-all font-mono text-foreground">{exportId}</code></div>}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5"><span className="text-xs font-semibold uppercase tracking-[.12em] text-muted-foreground">Platform from saved plan</span>
                <select aria-label="Platform from saved plan" value={platform.platform} onChange={event => {
                  setPlatform(blankPlatform(event.target.value));
                  setPlatformAttested(false);
                }} className="min-h-11 w-full rounded-md border border-border bg-background px-3 text-sm" disabled={!savedPlan?.platforms.length}>
                  <option value="">Choose a saved platform</option>{savedPlan?.platforms.map(name => <option key={name} value={name}>{name}</option>)}
                </select>
              </label>
              <Field label="Actual environment / model" value={platform.environment} onChange={v => setPlatform(previous => ({ ...previous, environment: v }))} placeholder="Example: OS, app version, model name and configuration" rows={2} />
              <div className="sm:col-span-2"><Field label="Evidence notes" value={platform.evidence} onChange={v => setPlatform(previous => ({ ...previous, evidence: v }))} placeholder="Example: What you ran, what you observed, and where it differed. Do not claim an independent check." rows={3} /></div>
            </div>
            <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-border p-3 text-sm"><input type="checkbox" checked={platform.passed} onChange={event => setPlatform(previous => ({ ...previous, passed: event.target.checked }))} className="mt-0.5 h-4 w-4 accent-primary" /><span><b>My result passed.</b><span className="mt-0.5 block text-xs text-muted-foreground">Uncheck to record a failed execution.</span></span></label>
            <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-border p-3 text-sm"><input type="checkbox" checked={platformAttested} onChange={event => setPlatformAttested(event.target.checked)} className="mt-0.5 h-4 w-4 accent-primary" /><span>I personally executed this exact export in the environment named above and these notes are accurate.</span></label>
            <ActionButton disabled={!platformReady || busy || disabled || book.archived} onClick={recordPlatform}>Record platform note</ActionButton>
          </section>

          <section className="space-y-4 border-t border-border pt-5">
            <div><h3 className="font-semibold">03 / Human quality review</h3><p className="mt-1 text-xs leading-relaxed text-muted-foreground">Review the current quality target yourself. Each note needs a substantive observation. The target digest must be supplied by the server.</p></div>
            {!qualityTarget ? <div className="rounded-md border border-dashed border-border bg-muted/20 p-3 text-sm text-muted-foreground">Blocked: no quality target digest is available.</div> :
              <p className="break-all rounded-md border border-border bg-muted/20 p-3 font-mono text-[11px] text-muted-foreground">Review target: {qualityTarget}</p>}
            <div className="space-y-3">
              <Field label="Outcome — what happened?" value={review.outcome} onChange={v => setReview(previous => ({ ...previous, outcome: v }))} placeholder="Example: The result matched the stated goal, except…" />
              <Field label="Accuracy — what was correct or wrong?" value={review.accuracy} onChange={v => setReview(previous => ({ ...previous, accuracy: v }))} placeholder="Example: Names and dates were preserved; one owner was omitted." />
              <Field label="Usability — could the intended buyer use it?" value={review.usability} onChange={v => setReview(previous => ({ ...previous, usability: v }))} placeholder="Example: The action list is readable, but unresolved items need clearer labeling." />
              <Field label="Rights — what did you check?" value={review.rights} onChange={v => setReview(previous => ({ ...previous, rights: v }))} placeholder="Example: Source material is mine to use; no third-party assets were included." />
            </div>
            <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-border p-3 text-sm"><input type="checkbox" checked={qualityPass} onChange={event => setQualityPass(event.target.checked)} className="mt-0.5 h-4 w-4 accent-primary" /><span><b>Review passes.</b><span className="mt-0.5 block text-xs text-muted-foreground">Uncheck to record a failed review with your notes.</span></span></label>
            <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-border p-3 text-sm"><input type="checkbox" checked={qualityAttested} onChange={event => setQualityAttested(event.target.checked)} className="mt-0.5 h-4 w-4 accent-primary" /><span>I personally reviewed this target and stand behind these notes and result.</span></label>
            {!qualityPrerequisitesReady && <p className="text-xs text-amber-900">Blocked until the current suite passes and every saved platform has a successful exact-package test.</p>}
            <ActionButton disabled={!qualityReady || busy || disabled || book.archived} onClick={recordQuality}>Record quality review</ActionButton>
          </section>
        </div>

        <aside className="space-y-4 border-t border-border bg-muted/20 p-4 sm:p-5 xl:border-l xl:border-t-0">
          <section>
            <div className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-primary" /><h3 className="font-semibold">04 / Approval gate</h3></div>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">Approval binds to the exact server target digest. It does not publish the offer, collect payment, or prove that anyone executed the package.</p>
            <div className="mt-4 space-y-3 rounded-md border border-border bg-background p-3">
              <h4 className="text-xs font-bold uppercase tracking-[.12em] text-muted-foreground">Exact saved offer preview</h4>
              {savedPlan ? <>
                <p className="text-lg font-semibold">{savedPlan.title}</p>
                <p className="text-sm leading-relaxed">{savedPlan.listingWords}</p>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-sm"><span className="font-semibold">{centsText(savedPlan.priceCents)}</span><span className="text-xs text-muted-foreground">Platforms: {savedPlan.platforms.join(", ")}</span></div>
              </> : <p className="text-sm text-muted-foreground">No saved listing to approve.</p>}
            </div>
            <div className="mt-4">
              <h4 className="text-xs font-bold uppercase tracking-[.12em] text-muted-foreground">Current blocker list</h4>
              {blockers.length ? <ul className="mt-2 space-y-2">{blockers.map((blocker, index) => <li key={`${index}-${blocker}`} className="flex gap-2 rounded-md border border-amber-300/70 bg-amber-50 p-2.5 text-sm text-amber-950"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{blocker}</span></li>)}</ul> :
                <p className="mt-2 rounded-md border border-border bg-background p-3 text-sm text-muted-foreground">The server reports no blockers.</p>}
            </div>
            {approvalBlockers.length === 0 && blockers.length > 0 && <p className="mt-2 text-xs text-muted-foreground">Only an owner-approval blocker remains; it is resolved by the approval action.</p>}
            {!targetDigest && <p className="mt-3 text-xs font-medium text-amber-900">Approval unavailable: the server has not supplied a target digest.</p>}
            <Field label="Type the exact approval phrase" value={approvalText} onChange={setApprovalText} placeholder={APPROVAL_PHRASE} rows={1} maxLength={80} />
            <div className="mt-3 flex flex-wrap gap-2">
              <ActionButton disabled={!approvalReady || busy || disabled} onClick={approve}>Approve this exact offer</ActionButton>
              <ActionButton secondary disabled={busy || book.archived} onClick={withdraw}>Withdraw approval</ActionButton>
            </div>
            {book.archived && <p className="mt-2 text-xs text-muted-foreground">Archived playbooks cannot be approved or withdrawn here.</p>}
          </section>

          <section className="border-t border-border pt-4">
            <div className="flex items-start gap-2"><CircleHelp className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><div><h3 className="font-semibold">Saved readiness report</h3><p className="mt-1 text-xs leading-relaxed text-muted-foreground">Private report contains the offer and owner notes. Plain text only; it reflects saved server state, not unsaved edits.</p></div></div>
            {persistedReport ? <pre className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">{persistedReport}</pre> :
              <div className="mt-3 rounded-md border border-dashed border-border bg-background p-3 text-sm text-muted-foreground">No persisted readiness report is available from the server yet. This panel will not invent one from partial data.</div>}
            <div className="mt-3 flex flex-wrap gap-2">
              <ActionButton secondary disabled={!persistedReport} onClick={downloadReport}><ArrowDownToLine className="h-4 w-4" /> Download private report</ActionButton>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">Status and blockers shown above are the server’s saved report. No tests, payment, readiness, or execution are simulated by this screen.</p>
          </section>
        </aside>
      </div>
      {disabled && <div className="border-t border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">Launch actions are currently disabled by the parent workspace.</div>}
    </Panel>
  </div>;
}

function planToDraftFromText(serialized: string): PlanDraft {
  try {
    const value = JSON.parse(serialized) as OfferPlan | null;
    return planToDraft(value ?? undefined);
  } catch {
    return { ...blankPlan };
  }
}

