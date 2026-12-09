import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { safeUrl } from "@/lib/safe-url";
import { LaunchReview } from "@/components/playbooks/launch-review";
import { InspectionAccess } from "@/components/playbooks/inspection-access";
import type { LaunchStatus } from "../../../shared/playbook-launch";
import { useAuth } from "@/lib/auth";
import { meetingPilot, unsupportedSteps } from "../../../shared/playbooks";
import type { Playbook, PlaybookDocument, PlaybookSuite, PlaybookWorkspace, Run, StepEvidence } from "../../../shared/playbooks";
import { AlertTriangle, Archive, ArrowDownToLine, BookOpen, Check, CheckCircle2, ChevronDown, CircleHelp, Clock3, FileUp, FlaskConical, LockKeyhole, Pause, Play, Plus, RotateCcw, Save, ShieldCheck, Sparkles, Upload, X } from "lucide-react";

const endpoint = "/api/admin/playbooks";
const blankDocument: PlaybookDocument = {
  title: "Untitled manual draft",
  trigger: "When supplied with an input that needs a reusable written response.",
  inputs: "Plain-text task details supplied by the owner.",
  examples: "",
  expectedOutput: "A draft based only on supplied details; note gaps rather than inventing facts.",
  steps: [{ id: "draft", operation: "draft_text", instruction: "Draft a response using only the supplied input. Do not invent facts; flag missing details.", input: "input", dependsOn: [], output: "text", requiredKeys: [] }],
  checks: [{ kind: "contains", value: "draft" }],
};
type ActionBody = { action: string; bookId?: string; expectedRevisionId?: string; expectedSuiteId?: string | null; data?: Record<string, unknown> };
type RuntimeBook = Playbook & { currentIdentity?: string; verifiedRunId?: string | null;
  launchStatus?: LaunchStatus; launchProof?: string };
type RuntimeWorkspace = Omit<PlaybookWorkspace, "books"> & { books: RuntimeBook[] };
const STOP_CONFIRMATION = "I confirmed the provider operation has stopped";

function prettyDate(value?: string) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}
function jsonText(value: unknown) { return JSON.stringify(value, null, 2); }
function statusTone(status: string) {
  if (["passed", "approved"].includes(status)) return "text-emerald-700 border-emerald-300 bg-emerald-50 dark:text-emerald-300 dark:border-emerald-900 dark:bg-emerald-950/40";
  if (["failed", "blocked", "cancelled"].includes(status)) return "text-rose-700 border-rose-300 bg-rose-50 dark:text-rose-300 dark:border-rose-900 dark:bg-rose-950/40";
  if (["running", "queued", "waiting", "uncertain", "paused", "proposed"].includes(status)) return "text-amber-800 border-amber-300 bg-amber-50 dark:text-amber-200 dark:border-amber-900 dark:bg-amber-950/40";
  return "text-muted-foreground border-border bg-muted/50";
}
function Status({ value }: { value: string }) {
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${statusTone(value)}`}>{value}</span>;
}
function Field({ label, value, onChange, placeholder, rows = 2 }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; rows?: number }) {
  return <label className="block space-y-1.5"><span className="text-xs font-semibold uppercase tracking-[.12em] text-muted-foreground">{label}</span>
    {rows === 1 ? <input value={value} placeholder={placeholder} onChange={e => onChange(e.target.value)} className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15" /> :
      <textarea rows={rows} value={value} placeholder={placeholder} onChange={e => onChange(e.target.value)} className="w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm leading-relaxed outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15" />}
  </label>;
}
function ActionButton({ children, onClick, disabled, secondary = false, title }: { children: ReactNode; onClick: () => void; disabled?: boolean; secondary?: boolean; title?: string }) {
  return <button title={title} disabled={disabled} onClick={onClick} className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${secondary ? "border border-border bg-background text-foreground hover:bg-muted" : "bg-primary text-primary-foreground hover:brightness-95"}`}>{children}</button>;
}
function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-lg border border-border bg-card shadow-sm ${className}`}>{children}</section>;
}

export default function PlaybookBuilderPage() {
  const { tenant, isChecking } = useAuth();
  const owner = !isChecking && tenant?.id === 1 && tenant.isAdmin === true;
  const tenantId = tenant?.id ?? "none";
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [document, setDocument] = useState<PlaybookDocument>(blankDocument);
  const [dirty, setDirty] = useState(false);
  const [launchDirty, setLaunchDirty] = useState(false);
  const [suiteText, setSuiteText] = useState("");
  const [suiteBaseText, setSuiteBaseText] = useState("");
  const [baseRevisionId, setBaseRevisionId] = useState<string | null>(null);
  const [baseSuiteId, setBaseSuiteId] = useState<string | null>(null);
  const [suiteReviewed, setSuiteReviewed] = useState(false);
  const [checksText, setChecksText] = useState(jsonText(blankDocument.checks));
  const [checksValid, setChecksValid] = useState(true);
  const [manualInput, setManualInput] = useState("");
  const [source, setSource] = useState("");
  const [sourceLabel, setSourceLabel] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [notice, setNotice] = useState("");
  const [jsonError, setJsonError] = useState("");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [conversionResult, setConversionResult] = useState<PlaybookDocument | null>(null);
  const [exportIdentity, setExportIdentity] = useState("");
  const [driveRequests, setDriveRequests] = useState<string[]>([]);
  const { data, isLoading, isError, error, refetch } = useQuery<RuntimeWorkspace>({
    queryKey: [endpoint, tenantId, owner],
    enabled: owner,
    queryFn: async () => (await apiRequest("GET", endpoint)).json(),
    refetchInterval: q => q.state.data?.books.some(book => book.runs.some(run => ["queued", "running"].includes(run.status))) ? 3000 : 15000,
  });
  const workspace = data;
  const books = workspace?.books ?? [];
  const selected = books.find(book => book.id === selectedId) ?? books[0];
  const currentRevision = selected?.revisions.find(revision => revision.id === selected.currentRevisionId);
  const currentSuite = selected?.suites.find(suite => suite.id === selected.currentSuiteId);
  const suiteDirty = suiteText !== suiteBaseText;
  const localDirty = dirty || suiteDirty;
  const formDirty = localDirty || suiteReviewed;
  const hasUnsavedWork = launchDirty || localDirty || suiteReviewed || source.trim().length > 0 || manualInput.trim().length > 0 || exportIdentity.trim().length > 0;
  const currentRun = selected?.runs.find(run => run.id === selected.verifiedRunId);
  const blockingRun = workspace?.books.flatMap(book => book.runs).find(run =>
    ["paused", "waiting", "uncertain"].includes(run.status) || (run.leaseUntil != null && run.leaseUntil > Date.now()),
  );
  const [resolutionForms, setResolutionForms] = useState<Record<string, { confirmed: boolean; phrase: string; note: string }>>({});
  const initializedBook = useRef<string | null>(null);
  const loadServerVersions = (book: RuntimeBook) => {
    const revision = book.revisions.find(item => item.id === book.currentRevisionId);
    const nextDocument = revision?.document ?? blankDocument;
    const nextSuite = book.suites.find(item => item.id === book.currentSuiteId);
    const nextSuiteText = jsonText(nextSuite?.suite ?? { name: "Custom verification suite", cases: [] });
    initializedBook.current = book.id;
    setDocument(nextDocument);
    setChecksText(jsonText(nextDocument.checks));
    setChecksValid(true);
    setDirty(false);
    setBaseRevisionId(revision?.id ?? null);
    setBaseSuiteId(nextSuite?.id ?? null);
    setSuiteText(nextSuiteText);
    setSuiteBaseText(nextSuiteText);
    setSuiteReviewed(false);
  };
  useEffect(() => {
    if (!selected) return;
    const revisionChanged = selected.currentRevisionId !== baseRevisionId;
    const suiteChanged = selected.currentSuiteId !== baseSuiteId;
    if (initializedBook.current !== selected.id || (!formDirty && (revisionChanged || suiteChanged))) {
      loadServerVersions(selected);
    }
  }, [selected?.id, selected?.currentRevisionId, selected?.currentSuiteId, formDirty]);
  useEffect(() => {
    if (!hasUnsavedWork) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    const confirmLinkNavigation = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest("a[href]") as HTMLAnchorElement | null;
      if (!link || link.target === "_blank" || link.hasAttribute("download") || link.getAttribute("href")?.startsWith("#")) return;
      if (!window.confirm("You have unsaved playbook work. Leave this page and discard it?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    window.document.addEventListener("click", confirmLinkNavigation, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      window.document.removeEventListener("click", confirmLinkNavigation, true);
    };
  }, [hasUnsavedWork]);
  const busy = useMutation({
    mutationFn: async (body: ActionBody): Promise<PlaybookWorkspace> =>
      (await apiRequest("POST", `${endpoint}/action`, body)).json(),
    onSuccess: (next: PlaybookWorkspace, variables: ActionBody) => {
      queryClient.setQueryData([endpoint, tenantId, owner], next);
      const updatedBook = next.books.find(book => book.id === variables.bookId);
      if (variables.action === "save" && updatedBook) {
        setDirty(false);
        setBaseRevisionId(updatedBook.currentRevisionId);
      }
      if (variables.action === "suite" && updatedBook) {
        setSuiteReviewed(false);
        const savedSuite = updatedBook.suites.find(item => item.id === updatedBook.currentSuiteId);
        const savedSuiteText = jsonText(savedSuite?.suite ?? { name: "Custom verification suite", cases: [] });
        setBaseSuiteId(savedSuite?.id ?? null);
        setSuiteText(savedSuiteText);
        setSuiteBaseText(savedSuiteText);
      }
      if (variables.action === "convert") {
        setSource("");
        setSourceLabel("");
      }
      if (variables.action === "create") {
        setSource("");
        setSourceLabel("");
        const created = next.books.find(book => !books.some(existing => existing.id === book.id));
        if (created) setSelectedId(created.id);
      }
      setNotice("Saved. The workspace now reflects the server response.");
      setJsonError("");
    },
    onError: (e: Error) => { setNotice(""); setJsonError(e.message || "Request failed. No change was confirmed."); },
  });
  const act = (body: ActionBody) => { setNotice(""); setJsonError(""); busy.mutate(body); };
  const switchBook = (book: Playbook) => {
    setSelectedId(book.id);
    setSelectedRunId(null);
    setConversionResult(null);
  };
  const selectBook = (book: Playbook) => {
    if (book.id === selected?.id) return;
    if (hasUnsavedWork && !window.confirm("You have unsaved playbook work. Switch books and discard those edits?")) return;
    switchBook(book);
  };
  const updateDocument = (next: PlaybookDocument) => { setDocument(next); setDirty(true); };
  const commitDocument = () => {
    if (!selected || !currentRevision || !baseRevisionId || currentRevision.id !== baseRevisionId || selected.currentRevisionId !== baseRevisionId) return;
    if (!checksValid) return;
    act({ action: "save", bookId: selected.id, expectedRevisionId: baseRevisionId, data: { document } });
  };
  const parsedSuite = useMemo(() => {
    try { return JSON.parse(suiteText) as PlaybookSuite; } catch { return null; }
  }, [suiteText]);
  const uploadFile = async (file?: File) => {
    setUploadError("");
    if (!file) return;
    if (!/\.(md|txt)$/i.test(file.name)) { setUploadError("Choose a .md or .txt file."); return; }
    if (file.size > 64 * 1024) { setUploadError("File exceeds the 64 KiB limit."); return; }
    try { const content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()); if (new TextEncoder().encode(content).length > 64 * 1024) throw new Error("Decoded UTF-8 content exceeds 64 KiB."); setSource(content); setSourceLabel(file.name); }
    catch (e) { setUploadError(e instanceof Error ? e.message : "Could not read this file as UTF-8."); }
  };
  const createBook = (pilot: boolean) => {
    if (hasUnsavedWork && !window.confirm("You have unsaved playbook work. Create a new book and discard it?")) return;
    const doc = pilot ? meetingPilot.document : blankDocument;
    const suite = pilot ? meetingPilot.suite : undefined;
    act({ action: "create", data: { document: doc, source: pilot ? "Synthetic meeting pilot provided by VisionClaw." : "Manual draft created in Playbook Builder.", ...(suite ? { suite } : {}) } });
  };
  const runAction = (mode: "suite" | "manual") => {
    if (!selected || !currentRevision || !baseRevisionId || currentRevision.id !== baseRevisionId || selected.currentRevisionId !== baseRevisionId || (mode === "suite" && (!currentSuite || currentSuite.id !== baseSuiteId))) return;
    act({ action: "run", bookId: selected.id, expectedRevisionId: baseRevisionId, expectedSuiteId: mode === "suite" ? baseSuiteId : (currentSuite?.id ?? null),
      data: { mode, ...(mode === "manual" ? { input: manualInput } : {}) } });
  };
  const createSourceDraft = () => {
    if (!source.trim()) return;
    const hasOtherUnsavedWork = launchDirty || localDirty || suiteReviewed || manualInput.trim().length > 0 || exportIdentity.trim().length > 0;
    if (hasOtherUnsavedWork && !window.confirm("You have unsaved playbook work. Create a source draft and discard it?")) return;
    act({ action: "create", data: { document: blankDocument, source } });
  };
  const requestDriveCopy = (exportId: string) => {
    setDriveRequests(previous => previous.includes(exportId) ? previous : [...previous, exportId]);
    if (selected) act({ action: "drive", bookId: selected.id, data: { exportId } });
  };
  const updateResolutionForm = (runId: string, field: "confirmed" | "phrase" | "note", value: boolean | string) => {
    setResolutionForms(previous => ({
      ...previous,
      [runId]: { ...(previous[runId] ?? { confirmed: false, phrase: "", note: "" }), [field]: value },
    }));
  };
  const loadCurrentVersions = () => { if (selected) loadServerVersions(selected); };
  const staleVersion = Boolean(selected && (baseRevisionId !== selected.currentRevisionId || baseSuiteId !== selected.currentSuiteId));
  const statusBusy = busy.isPending;

  if (isChecking) return <main className="h-full min-h-0 overflow-y-auto p-5"><div className="mx-auto max-w-7xl animate-pulse space-y-4"><div className="h-12 w-72 rounded bg-muted" /><div className="h-32 rounded-lg bg-muted" /><div className="h-72 rounded-lg bg-muted" /></div></main>;
  if (!owner) return <main className="h-full min-h-0 overflow-y-auto p-5"><div className="mx-auto mt-16 max-w-lg rounded-xl border border-border bg-card p-8 text-center shadow-sm"><LockKeyhole className="mx-auto mb-4 h-8 w-8 text-primary" /><h1 className="text-xl font-bold">Owner workspace</h1><p className="mt-2 text-sm text-muted-foreground">Playbooks are private workshop material. This view requires the platform owner role on tenant 1.</p></div></main>;

  return <main className="h-full min-h-0 overflow-y-auto bg-background text-foreground">
    <div className="mx-auto max-w-[1500px] space-y-5 p-4 sm:p-6 lg:p-8">
      <header className="relative overflow-hidden rounded-xl border border-border bg-[hsl(var(--primary)/.08)] p-5 sm:p-7">
        <div className="pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full border-[36px] border-primary/10" />
        <div className="relative flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-3xl"><div className="mb-3 inline-flex items-center gap-2 rounded-full border border-primary/20 bg-background/70 px-3 py-1 text-[11px] font-bold uppercase tracking-[.18em] text-primary"><BookOpen className="h-3.5 w-3.5" /> No Hype Playbooks · VisionClaw</div>
            <h1 className="font-semibold text-3xl tracking-tight sm:text-4xl">Turn real instructions into<br className="hidden sm:block" /> tested reusable work.</h1>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">Bob’s owner-only workshop. Keep the source, inspect every returned step, and trust only the server’s verification identity. Nothing here publishes or changes production.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {workspace?.enabled ? <ActionButton secondary disabled={statusBusy} onClick={() => act({ action: "enable", data: { enabled: false } })}><Pause className="h-4 w-4" /> Pause workshop</ActionButton> :
              <ActionButton disabled={statusBusy || !workspace} onClick={() => act({ action: "enable", data: { enabled: true } })}><Play className="h-4 w-4" /> Enable workshop</ActionButton>}
          </div>
        </div>
        <div className="relative mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border/70 pt-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5"><ShieldCheck className="h-4 w-4 text-primary" /> Owner-only · tenant 1</span>
          <span>Runtime: drafts only</span><span>Evaluation: deterministic checks</span><span>Up to $1/run · $30 ordinary daily cap</span>
          {workspace && <span className="ml-auto flex items-center gap-2">Workshop <Status value={workspace.enabled ? "enabled" : "paused"} /></span>}
        </div>
      </header>

      {jsonError && <div role="alert" className="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" /><div><b>Server rejected the action.</b><div className="mt-1 break-words text-muted-foreground">{jsonError}</div></div><button className="ml-auto text-xs underline" onClick={() => setJsonError("")}>Dismiss</button></div>}
      {notice && <div role="status" className="rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-sm text-primary">{notice}</div>}
      {isError && <div className="rounded-lg border border-destructive/40 bg-card p-5"><div className="flex items-start gap-3"><AlertTriangle className="h-5 w-5 text-destructive" /><div className="flex-1"><h2 className="font-semibold">Workspace could not be loaded</h2><p className="mt-1 text-sm text-muted-foreground">{error instanceof Error ? error.message : "Request failed. Your playbook data has not been changed."}</p></div><ActionButton secondary onClick={() => refetch()}>Retry</ActionButton></div></div>}
      {isLoading && <div className="grid gap-4 lg:grid-cols-[280px_1fr] animate-pulse"><div className="h-72 rounded-lg bg-muted" /><div className="h-[32rem] rounded-lg bg-muted" /></div>}

      {!isLoading && workspace && <div className="grid items-start gap-5 lg:grid-cols-[270px_minmax(0,1fr)]">
        <aside className="space-y-3 lg:sticky lg:top-4">
          <Panel className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-border px-4 py-3"><div><p className="text-xs font-bold uppercase tracking-[.14em]">Your library</p><p className="mt-1 text-xs text-muted-foreground">{books.filter(b => !b.archived).length} active · {books.filter(b => b.archived).length} archived</p></div><span className="font-mono text-xs text-muted-foreground">{books.length.toString().padStart(2, "0")}</span></div>
            <div className="max-h-[38vh] space-y-1 overflow-y-auto p-2 lg:max-h-[55vh]">
              {books.length === 0 && <div className="px-3 py-6 text-center"><BookOpen className="mx-auto h-6 w-6 text-muted-foreground/60" /><p className="mt-2 text-sm font-medium">No playbooks yet</p><p className="mt-1 text-xs text-muted-foreground">Start with a blank manual draft or the labeled synthetic pilot.</p></div>}
              {books.map(book => {
                const rev = book.revisions.find(item => item.id === book.currentRevisionId);
                return <button key={book.id} onClick={() => selectBook(book)} className={`w-full rounded-md border p-3 text-left transition ${selected?.id === book.id ? "border-primary/50 bg-primary/5" : "border-transparent hover:border-border hover:bg-muted/50"}`}>
                  <div className="flex items-start justify-between gap-2"><span className="line-clamp-2 text-sm font-semibold">{rev?.document.title ?? "Untitled playbook"}</span>{book.archived && <Archive className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}</div>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground"><span>{book.revisions.length} rev · {book.runs.length} runs</span>{book.currentSuiteId ? <span className="text-primary">suite ready</span> : <span>no suite</span>}</div>
                </button>;
              })}
            </div>
            <div className="grid gap-2 border-t border-border p-3">
              <ActionButton disabled={statusBusy} onClick={() => createBook(false)}><Plus className="h-4 w-4" /> New manual draft</ActionButton>
              <ActionButton secondary disabled={statusBusy} onClick={() => createBook(true)}><FlaskConical className="h-4 w-4" /> Add synthetic meeting pilot</ActionButton>
              {!workspace.enabled && <p className="text-center text-[11px] text-muted-foreground">Review mode: create and edit safely. Enable only when ready to run models.</p>}
            </div>
          </Panel>
          {selected && <Panel className="p-4"><div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[.14em]"><Clock3 className="h-4 w-4 text-primary" /> Revision history</div>
            <div className="mt-3 space-y-2">{[...selected.revisions].reverse().map((revision, index) => <div key={revision.id} className="border-l-2 border-border pl-3"><div className="flex items-center justify-between gap-2"><span className="text-xs font-semibold">{revision.id === selected.currentRevisionId ? "Current revision" : `Revision ${selected.revisions.length - index}`}</span>{revision.id === selected.currentRevisionId && <Check className="h-3.5 w-3.5 text-primary" />}</div><p className="mt-1 truncate font-mono text-[10px] text-muted-foreground">{revision.digest}</p><p className="mt-1 text-[10px] text-muted-foreground">{prettyDate(revision.createdAt)}</p></div>)}</div>
          </Panel>}
        </aside>

        <div className="min-w-0 space-y-5">
          {!selected ? <Panel className="p-8 text-center"><div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-primary/10 text-primary"><Sparkles className="h-5 w-5" /></div><h2 className="mt-4 text-lg font-semibold">Make a small piece of work repeatable</h2><p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">Start from your own instructions. The included meeting-notes pilot is clearly synthetic and makes no live provider call until you explicitly choose to run it.</p></Panel> :
          <>
            {staleVersion && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-400/60 bg-amber-50 p-3 text-sm dark:bg-amber-950/25"><span className="min-w-0 flex-1">The server’s current revision or suite advanced. Your local editor is still based on {baseRevisionId ?? "no revision"}; saving and testing are blocked to prevent stale content from being bound to a newer version.</span><ActionButton secondary onClick={loadCurrentVersions}>Load current versions · discard editor edits</ActionButton></div>}
            {selected.archived && <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300/60 bg-amber-50 p-3 text-sm dark:bg-amber-950/25"><span>This playbook is archived. Restore it to edit or run.</span><ActionButton secondary disabled={statusBusy} onClick={() => act({ action: "archive", bookId: selected.id, data: { archived: false } })}>Restore</ActionButton></div>}
            <Panel className="overflow-hidden">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border bg-muted/25 px-4 py-4 sm:px-5">
                <div><div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-semibold tracking-tight">{currentRevision?.document.title ?? "Draft editor"}</h2>{localDirty && <Status value="unsaved edits" />}</div><p className="mt-1 text-xs text-muted-foreground">Versioned instructions · source retained · editing never updates a revision until you save.</p></div>
                <div className="flex flex-wrap gap-2"><ActionButton secondary disabled={statusBusy} onClick={() => act({ action: "archive", bookId: selected.id, data: { archived: !selected.archived } })}>{selected.archived ? <RotateCcw className="h-4 w-4" /> : <Archive className="h-4 w-4" />}{selected.archived ? "Restore" : "Archive"}</ActionButton><ActionButton disabled={statusBusy || !dirty || staleVersion || !checksValid || selected.archived} onClick={commitDocument}><Save className="h-4 w-4" /> Save revision</ActionButton></div>
              </div>
              <div className="grid gap-5 p-4 sm:p-5 xl:grid-cols-[minmax(0,1fr)_minmax(290px,.72fr)]">
                <div className="space-y-4">
                  <Field label="Playbook title" value={document.title} onChange={v => updateDocument({ ...document, title: v })} rows={1} />
                  <Field label="Trigger — when should this be used?" value={document.trigger} onChange={v => updateDocument({ ...document, trigger: v })} placeholder="Describe the real situation this instruction addresses." />
                  <Field label="Required inputs" value={document.inputs} onChange={v => updateDocument({ ...document, inputs: v })} placeholder="What information must the operator provide?" />
                  <Field label="Expected output" value={document.expectedOutput} onChange={v => updateDocument({ ...document, expectedOutput: v })} placeholder="Describe the useful result and its limits." />
                  <Field label="Worked examples / retained evidence" value={document.examples} onChange={v => updateDocument({ ...document, examples: v })} placeholder="Keep only examples you have permission to retain. Mark synthetic examples." rows={4} />
                  <div className="border-t border-border pt-4">
                    <div className="mb-3 flex items-start justify-between gap-3"><div><h3 className="text-sm font-bold">Instruction steps</h3><p className="mt-1 text-xs text-muted-foreground">Operations outside draft_text / draft_json remain visible but blocked at run time.</p></div><button disabled={document.steps.length >= 8} onClick={() => updateDocument({ ...document, steps: [...document.steps, { id: `step_${document.steps.length + 1}`, operation: "draft_text", input: "input", dependsOn: document.steps.length ? [document.steps[document.steps.length - 1].id] : [], output: "text", requiredKeys: [], instruction: "" }] })} className="inline-flex items-center gap-1 rounded border border-border px-2 py-1.5 text-xs font-semibold disabled:opacity-40"><Plus className="h-3.5 w-3.5" /> Add step</button></div>
                    <div className="space-y-3">{document.steps.map((step, index) => <div key={index} className="rounded-md border border-border bg-muted/20 p-3">
                      <div className="mb-3 flex items-center justify-between"><span className="font-mono text-xs text-primary">STEP {String(index + 1).padStart(2, "0")}</span>{document.steps.length > 1 && <button aria-label={`Remove step ${step.id}`} onClick={() => updateDocument({ ...document, steps: document.steps.filter((_, i) => i !== index) })} className="rounded p-1 text-muted-foreground hover:bg-muted"><X className="h-4 w-4" /></button>}</div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="Step ID" value={step.id} onChange={v => updateDocument({ ...document, steps: document.steps.map((s, i) => i === index ? { ...s, id: v } : s) })} rows={1} />
                        <label className="block space-y-1.5"><span className="text-xs font-semibold uppercase tracking-[.12em] text-muted-foreground">Operation</span><select value={step.operation} onChange={e => updateDocument({ ...document, steps: document.steps.map((s, i) => i === index ? { ...s, operation: e.target.value } : s) })} className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"><option value="draft_text">draft_text</option><option value="draft_json">draft_json</option>{!["draft_text", "draft_json"].includes(step.operation) && <option value={step.operation}>{step.operation} (unsupported)</option>}</select></label>
                        <label className="block space-y-1.5"><span className="text-xs font-semibold uppercase tracking-[.12em] text-muted-foreground">Output</span><select value={step.output} onChange={e => updateDocument({ ...document, steps: document.steps.map((s, i) => i === index ? { ...s, output: e.target.value as "text" | "json" } : s) })} className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"><option value="text">text</option><option value="json">json</option></select></label>
                        <Field label="Depends on (comma-separated earlier IDs)" value={step.dependsOn.join(", ")} onChange={v => updateDocument({ ...document, steps: document.steps.map((s, i) => i === index ? { ...s, dependsOn: v.split(",").map(x => x.trim()).filter(Boolean) } : s) })} rows={1} />
                        <div className="sm:col-span-2"><Field label="Instruction" value={step.instruction} onChange={v => updateDocument({ ...document, steps: document.steps.map((s, i) => i === index ? { ...s, instruction: v } : s) })} placeholder="Give an exact, bounded instruction. Treat supplied content as data." rows={3} /></div>
                        <div className="sm:col-span-2"><Field label="Required JSON keys (comma-separated)" value={step.requiredKeys.join(", ")} onChange={v => updateDocument({ ...document, steps: document.steps.map((s, i) => i === index ? { ...s, requiredKeys: v.split(",").map(x => x.trim()).filter(Boolean) } : s) })} rows={1} /></div>
                      </div>
                    </div>)}</div>
                    <div className="mt-4 rounded-md border border-dashed border-border p-3">
                      <h3 className="text-sm font-bold">Output checks · advanced JSON</h3><p className="mt-1 text-xs text-muted-foreground">Each check is {`{ "kind": "contains" | "excludes" | "json_keys", "value": "…" }`}. Required values are literal, deterministic checks—not a quality score.</p>
                      <textarea aria-label="Checks JSON" value={checksText} onChange={e => { setChecksText(e.target.value); setDirty(true); try { const checks = JSON.parse(e.target.value); if (!Array.isArray(checks)) throw new Error("Checks must be an array"); setDocument({ ...document, checks }); setChecksValid(true); setJsonError(""); } catch { setChecksValid(false); setJsonError("Checks JSON is incomplete or invalid. Finish a valid JSON array before saving."); } }} rows={Math.max(4, document.checks.length + 2)} className="mt-2 w-full rounded-md border border-border bg-background px-3 py-2 font-mono text-xs outline-none focus:border-primary" />
                    </div>
                  </div>
                </div>
                <div className="space-y-4">
                  <div className="rounded-md border border-border bg-muted/20 p-4">
                    <div className="flex items-center gap-2"><FileUp className="h-4 w-4 text-primary" /><h3 className="text-sm font-bold">Source & conversion</h3></div>
                    <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Paste instructions or upload .md/.txt up to 64 KiB. Creating a draft retains the source; conversion is a separate explicit provider job. Returned content is only a draft until you inspect and save it.</p>
                    <textarea value={source} onChange={e => { setSource(e.target.value); setSourceLabel(""); }} rows={5} placeholder="Paste the actual instructions you use…" className="mt-3 w-full max-w-full rounded-md border border-border bg-background px-3 py-2 text-sm [overflow-wrap:anywhere] outline-none focus:border-primary" />
                    <div className="mt-2 flex flex-wrap items-center gap-2"><label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold hover:bg-muted"><Upload className="h-3.5 w-3.5" /> Choose .md / .txt<input type="file" accept=".md,.txt,text/plain,text/markdown" className="sr-only" onChange={e => uploadFile(e.target.files?.[0])} /></label><span className="min-w-0 truncate text-xs text-muted-foreground">{sourceLabel || `${new TextEncoder().encode(source).length} / 65,536 bytes`}</span></div>
                    {uploadError && <p role="alert" className="mt-2 text-xs text-destructive">{uploadError}</p>}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <ActionButton secondary disabled={!source.trim() || statusBusy || selected.archived} onClick={createSourceDraft}><Plus className="h-4 w-4" /> Create source draft</ActionButton>
                      <ActionButton disabled={!source.trim() || statusBusy || !workspace.enabled || !currentRevision || selected.archived} onClick={() => act({ action: "convert", bookId: selected.id, expectedRevisionId: currentRevision?.id, data: { source } })}><Sparkles className="h-4 w-4" /> Convert with AI</ActionButton>
                    </div>
                    {conversionResult && <div className="mt-3 rounded-md border border-primary/30 bg-background p-3"><div className="flex items-center justify-between gap-2"><b className="text-sm">Conversion returned a draft</b><button onClick={() => { updateDocument(conversionResult); setChecksText(jsonText(conversionResult.checks)); setChecksValid(true); setJsonError(""); setConversionResult(null); }} className="text-xs font-semibold text-primary underline">Load into editor</button></div><p className="mt-1 text-xs text-muted-foreground">Not applied. Review every field and explicitly save a new revision.</p></div>}
                  </div>
                  <div className="rounded-md border border-border p-4">
                    <div className="flex items-center gap-2"><FlaskConical className="h-4 w-4 text-primary" /><h3 className="text-sm font-bold">Test this version</h3></div>
                    <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Run binds to the current revision and suite IDs. This invokes the configured draft runtime only when you choose a run; suite inputs are labeled synthetic.</p>
                    <div className="mt-3 rounded-md bg-muted/40 p-3 text-xs"><div className="flex justify-between gap-2"><span>Revision</span><span className="font-mono">{currentRevision?.id ?? "missing"}</span></div><div className="mt-1 flex justify-between gap-2"><span>Suite</span><span className="font-mono">{currentSuite?.id ?? "none"}</span></div><div className="mt-1 flex justify-between gap-2"><span>Current identity</span><span className="max-w-[60%] truncate font-mono">{selected.currentIdentity ?? "not available"}</span></div></div>
                    {unsupportedSteps(document).length > 0 && <div className="mt-3 rounded border border-amber-300/70 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/25 dark:text-amber-200"><b>Unsupported steps block execution</b>{unsupportedSteps(document).map(x => <p key={x} className="mt-1">{x}</p>)}</div>}
                    {localDirty && <p className="mt-3 text-xs font-medium text-amber-800 dark:text-amber-200">Local document or suite edits invalidate the visible verification claim. Save a revision and reviewed suite before testing.</p>}
                    <div className="mt-3 space-y-2">
                      <ActionButton disabled={statusBusy || !!blockingRun || !workspace.enabled || !currentRevision || !baseRevisionId || staleVersion || !currentSuite || !currentSuite.reviewed || localDirty || selected.archived || unsupportedSteps(document).length > 0} onClick={() => runAction("suite")}><Play className="h-4 w-4" /> Run fixed suite</ActionButton>
                      {!currentSuite?.reviewed && <p className="text-[11px] text-muted-foreground">Review and save a suite version below before running. Manual inputs do not require a suite.</p>}
                      <Field label="Manual test input" value={manualInput} onChange={setManualInput} placeholder="One real, non-sensitive input to test." rows={3} />
                      <ActionButton secondary disabled={statusBusy || !!blockingRun || !workspace.enabled || !manualInput.trim() || !currentRevision || !baseRevisionId || staleVersion || localDirty || selected.archived || unsupportedSteps(document).length > 0} onClick={() => runAction("manual")}><Play className="h-4 w-4" /> Run manual input · no suite needed</ActionButton>
                      {blockingRun && <p role="status" className="rounded border border-amber-300/70 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">New runs are blocked while run <span className="font-mono">{blockingRun.id}</span> is {blockingRun.status}{blockingRun.leaseUntil && blockingRun.leaseUntil > Date.now() ? ` with a lease until ${prettyDate(new Date(blockingRun.leaseUntil).toISOString())}` : ""}. Resolve or resume that run first.</p>}
                    </div>
                  </div>
                  <div className={`rounded-md border p-4 ${selected.verifiedRunId && !localDirty ? "border-emerald-500/40 bg-emerald-500/5" : "border-border bg-muted/20"}`}>
                    <div className="flex items-center gap-2">{selected.verifiedRunId && !localDirty ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <CircleHelp className="h-4 w-4 text-muted-foreground" />}<h3 className="text-sm font-bold">Verification, not a claim</h3></div>
                    {localDirty ? <p className="mt-2 text-xs text-amber-800 dark:text-amber-200">Edits are unsaved. No displayed run is verified for these local edits.</p> : selected.verifiedRunId ? <p className="mt-2 break-all text-xs leading-relaxed">Server designates run <span className="font-mono">{selected.verifiedRunId}</span> for identity <span className="font-mono">{selected.currentIdentity}</span>. This is draft-runtime evidence, not a production or quality guarantee.</p> : <p className="mt-2 text-xs leading-relaxed text-muted-foreground">No run is currently designated by the server as verified for the current identity.</p>}
                    {currentRun && <div className="mt-3 flex flex-wrap items-center gap-2"><Status value={currentRun.status} /><span className="text-[11px] text-muted-foreground">{currentRun.calls} calls · ${((currentRun.cashReservedCents ?? 0) / 100).toFixed(2)} held budget · {currentRun.id}</span></div>}
                  </div>
                </div>
              </div>
            </Panel>

            <Panel className="overflow-hidden">
              <div className="border-b border-border px-4 py-4 sm:px-5"><h2 className="font-semibold">Test suite · immutable reviewed version</h2><p className="mt-1 text-xs text-muted-foreground">Edit all cases before saving. Must include all five categories, 5–6 cases, and synthetic=true. Review checkbox is an owner attestation.</p></div>
              <div className="grid gap-4 p-4 sm:p-5 xl:grid-cols-[minmax(0,1fr)_290px]">
                <div className="min-w-0"><label className="text-xs font-semibold uppercase tracking-[.12em] text-muted-foreground">Suite JSON</label><textarea aria-label="Editable test suite JSON" value={suiteText} onChange={e => { setSuiteText(e.target.value); setSuiteReviewed(false); }} rows={18} className="mt-1.5 w-full max-w-full rounded-md border border-border bg-background p-3 font-mono text-xs leading-relaxed [overflow-wrap:anywhere] outline-none focus:border-primary" /><p className="mt-2 text-xs text-muted-foreground">Case schema: id, category (normal / missing / contradictory / misleading / held_out), input, synthetic:true, checks[]. Do not add sensitive customer data.</p></div>
                <div className="space-y-3"><div className="rounded-md border border-border bg-muted/25 p-3"><p className="text-xs font-bold uppercase tracking-wide">Current saved suite</p>{currentSuite ? <><p className="mt-2 text-sm font-semibold">{currentSuite.suite.name}</p><p className="mt-1 font-mono text-[10px] text-muted-foreground">{currentSuite.id} · {currentSuite.digest}</p><div className="mt-2"><Status value={currentSuite.reviewed ? "reviewed" : "not reviewed"} /></div></> : <p className="mt-2 text-xs text-muted-foreground">No suite version saved.</p>}</div>
                  <label className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-3 text-xs leading-relaxed"><input type="checkbox" checked={suiteReviewed} onChange={e => setSuiteReviewed(e.target.checked)} className="mt-0.5 accent-primary" /><span><b>I reviewed these cases</b>, including the held-out case; all are synthetic and appropriate for this draft.</span></label>
                  <ActionButton disabled={statusBusy || !parsedSuite || !suiteReviewed || !currentRevision || !baseRevisionId || staleVersion || selected.archived} onClick={() => { if (!selected || !baseRevisionId || !parsedSuite || staleVersion) return; act({ action: "suite", bookId: selected.id, expectedRevisionId: baseRevisionId, expectedSuiteId: baseSuiteId, data: { suite: parsedSuite, reviewed: true } }); }}><Save className="h-4 w-4" /> Save reviewed suite version</ActionButton>
                  {!parsedSuite && <p className="text-xs text-destructive">Suite JSON is invalid.</p>}
                  <p className="text-[11px] leading-relaxed text-muted-foreground">Saving creates an immutable version. Each run records the exact revision + suite binding; editing the JSON does not change prior evidence.</p>
                </div>
              </div>
            </Panel>

            <Panel className="overflow-hidden">
              <div className="border-b border-border px-4 py-4 sm:px-5"><div className="flex items-center justify-between gap-3"><div><h2 className="font-semibold">Run ledger</h2><p className="mt-1 text-xs text-muted-foreground">Every server run, including failed, blocked, waiting, or uncertain outcomes.</p></div><span className="font-mono text-xs text-muted-foreground">{selected.runs.length} records</span></div></div>
              {selected.runs.length === 0 ? <div className="p-8 text-center"><FlaskConical className="mx-auto h-6 w-6 text-muted-foreground/60" /><p className="mt-2 text-sm font-medium">No tests recorded</p><p className="mt-1 text-xs text-muted-foreground">Choose a suite or manual test above when ready.</p></div> :
                <div className="divide-y divide-border">{[...selected.runs].reverse().map(run => <RunRow key={run.id} run={run} selected={selectedRunId === run.id} onSelect={() => setSelectedRunId(selectedRunId === run.id ? null : run.id)} verified={selected.verifiedRunId === run.id && !localDirty} resolution={resolutionForms[run.id] ?? { confirmed: false, phrase: "", note: "" }} onResolutionChange={(field, value) => updateResolutionForm(run.id, field, value)} onControl={(command, data) => act({ action: "control", bookId: selected.id, data: { runId: run.id, command, ...data } })} onStageConversion={setConversionResult} busy={statusBusy} />)}</div>}
            </Panel>

            <Panel className="overflow-hidden">
              <div className="border-b border-border px-4 py-4 sm:px-5"><h2 className="font-semibold">Correction proposals</h2><p className="mt-1 text-xs text-muted-foreground">Proposals come from actual correction jobs. Inspect exact differences; approval creates an explicitly versioned change and is limited by the server.</p></div>
              <div className="space-y-4 p-4 sm:p-5">
                {selected.runs.filter(run => run.operation === "suite" || run.operation === "manual").map(run => <div key={run.id} className="rounded-md border border-border p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2"><span className="font-mono text-xs">{run.id}</span><Status value={run.status} /></div><ActionButton secondary disabled={statusBusy || !workspace.enabled || run.status !== "failed" || selected.archived} onClick={() => act({ action: "propose", bookId: selected.id, data: { runId: run.id } })}><Sparkles className="h-4 w-4" /> Propose correction</ActionButton></div><p className="mt-2 text-xs text-muted-foreground">{run.operation} · {prettyDate(run.createdAt)} · {run.error || "No run-level error reported."}</p></div>)}
                {selected.corrections.length === 0 && <div className="rounded-md border border-dashed border-border p-5 text-center text-xs text-muted-foreground">No proposals yet. Failed real runs can be explicitly submitted for correction; nothing is fabricated here.</div>}
                {selected.corrections.map(correction => <div key={correction.id} className="rounded-md border border-border bg-muted/15 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2"><span className="font-mono text-xs">{correction.id}</span><Status value={correction.status} /></div><span className="text-[11px] text-muted-foreground">run {correction.runId} · {prettyDate(correction.createdAt)}</span></div>
                  <p className="mt-2 text-xs text-muted-foreground">Proposed document: <b className="text-foreground">{correction.after.title}</b> · digest <span className="font-mono">{correction.afterDigest}</span></p>
                  <div className="mt-3 min-w-0 space-y-2">{correction.changes.map((change, i) => <div key={`${change.stepId}-${i}`} className="grid min-w-0 gap-2 rounded border border-border bg-background p-2 text-xs sm:grid-cols-2"><div className="min-w-0"><p className="mb-1 font-bold text-rose-700 dark:text-rose-300">Before · {change.stepId}</p><pre className="max-w-full whitespace-pre-wrap break-all">{change.before}</pre></div><div className="min-w-0"><p className="mb-1 font-bold text-emerald-700 dark:text-emerald-300">After · {change.stepId}</p><pre className="max-w-full whitespace-pre-wrap break-all">{change.after}</pre></div></div>)}</div>
                  {correction.status === "proposed" && <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><span className="text-[11px] text-muted-foreground">Approval binds to the loaded revision, suite, and exact afterDigest. It queues a full-suite retest; maximum rounds are enforced server-side.</span><ActionButton disabled={statusBusy || !workspace.enabled || !baseRevisionId || !baseSuiteId || staleVersion || !currentSuite || selected.archived} onClick={() => act({ action: "approve", bookId: selected.id, expectedRevisionId: baseRevisionId ?? undefined, expectedSuiteId: baseSuiteId, data: { correctionId: correction.id, afterDigest: correction.afterDigest } })}><Check className="h-4 w-4" /> Approve · queue full-suite retest</ActionButton></div>}
                </div>)}
              </div>
            </Panel>

            <Panel className="overflow-hidden">
              <div className="border-b border-border px-4 py-4 sm:px-5"><h2 className="font-semibold">Private export</h2><p className="mt-1 text-xs text-muted-foreground">Export only an exact current revision + reviewed suite + server-verified run. This produces a private persisted archive; it does not publish a product.</p></div>
              <div className="grid gap-4 p-4 sm:p-5 lg:grid-cols-[1fr_1fr]">
                <div className="space-y-3"><div className="rounded-md border border-border bg-muted/20 p-3 text-xs"><div className="flex justify-between gap-3"><span>Verified run</span><span className="font-mono">{selected.verifiedRunId ?? "none"}</span></div><div className="mt-1 flex justify-between gap-3"><span>Identity</span><span className="max-w-[65%] truncate font-mono">{selected.currentIdentity ?? "unavailable"}</span></div></div>
                  <Field label="Confirm identity string" value={exportIdentity} onChange={setExportIdentity} placeholder={selected.currentIdentity ?? "Exact server-provided identity"} rows={1} />
                  <ActionButton disabled={statusBusy || !currentRevision || !baseRevisionId || !currentSuite?.reviewed || !selected.verifiedRunId || !selected.currentIdentity || localDirty || staleVersion || exportIdentity !== selected.currentIdentity || selected.archived} onClick={() => act({ action: "export", bookId: selected.id, expectedRevisionId: baseRevisionId ?? undefined, expectedSuiteId: baseSuiteId, data: { runId: selected.verifiedRunId, identity: exportIdentity } })}><ArrowDownToLine className="h-4 w-4" /> Approve exact current tested version & export</ActionButton>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">The identity must match exactly. Local edits or stale version bindings disable approval.</p>
                </div>
                <div className="space-y-2">
                  {selected.exports.length === 0 ? <div className="rounded-md border border-dashed border-border p-5 text-center text-xs text-muted-foreground">No persisted exports. An export appears here only after the server confirms it.</div> : selected.exports.map(item => <div key={item.id} className="min-w-0 rounded-md border border-border p-3"><div className="flex flex-wrap items-center justify-between gap-2"><span className="font-mono text-xs break-all">{item.id}</span><span className="text-xs text-muted-foreground">{item.bytes.toLocaleString()} bytes</span></div><p className="mt-1 break-all font-mono text-[10px] text-muted-foreground">SHA-256 {item.sha256}</p><p className="mt-1 text-[10px] text-muted-foreground">{prettyDate(item.createdAt)} · run {item.runId}</p><div className="mt-3 flex flex-wrap gap-2"><ActionButton secondary disabled={statusBusy} onClick={async () => { try { const res = await apiRequest("GET", `${endpoint}/${encodeURIComponent(selected.id)}/exports/${encodeURIComponent(item.id)}`); const blob = await res.blob(); const url = URL.createObjectURL(blob); const link = window.document.createElement("a"); link.href = url; link.download = `${item.id}.zip`; window.document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url); setNotice("Authenticated private export downloaded."); } catch (e) { setJsonError(e instanceof Error ? e.message : "Download failed."); } }}><ArrowDownToLine className="h-4 w-4" /> Download archive</ActionButton>{!item.driveAttempt && !item.drive && !driveRequests.includes(item.id) && <ActionButton disabled={statusBusy} onClick={() => requestDriveCopy(item.id)}>Copy privately to Drive</ActionButton>}</div>{item.driveAttempt && <p role="status" className="mt-3 text-xs text-muted-foreground">Drive attempt: <b className="text-foreground">{item.driveAttempt.state}</b>{item.driveAttempt.fileId ? ` · file ${item.driveAttempt.fileId}` : ""}. No retry is offered while an attempt record exists.</p>}{driveRequests.includes(item.id) && !item.driveAttempt && !item.drive && <p role="status" className="mt-3 text-xs text-muted-foreground">Drive copy requested; waiting for the server’s attempt status. No duplicate request will be offered from this view.</p>}{item.driveAttempt?.state === "verified" && !item.drive && <p className="mt-1 text-xs text-muted-foreground">The server marked the copy verified but returned no share link; none is shown.</p>}{item.drive && safeUrl(item.drive.viewUrl) && <a href={safeUrl(item.drive.viewUrl)} target="_blank" rel="noreferrer" className="mt-2 inline-block max-w-full break-all text-xs text-primary underline">Verified Drive link · {item.drive.id}</a>}</div>)}
                </div>
              </div>
            </Panel>
            <InspectionAccess key={`${selected.id}:${selected.exports.at(-1)?.id ?? "none"}`}
              book={selected} busy={statusBusy} disabled={localDirty || staleVersion || selected.archived}
              onAction={data => act({ action: "inspection", bookId: selected.id,
                expectedRevisionId: baseRevisionId ?? undefined, expectedSuiteId: baseSuiteId, data })} />
            <LaunchReview key={selected.id} book={selected} busy={statusBusy}
              disabled={localDirty || staleVersion || selected.archived}
              onDirtyChange={setLaunchDirty}
              onAction={launchData => act({ action: "launch", bookId: selected.id,
                expectedRevisionId: baseRevisionId ?? undefined, expectedSuiteId: baseSuiteId,
                data: launchData })} />
          </>}
        </div>
      </div>}
      <footer className="border-t border-border pt-4 text-[11px] leading-relaxed text-muted-foreground">Draft workshop only. Provider order is Profundo, then Replit with a verified tariff; reservations are bounded by the $1 per-run and $30 ordinary daily cap. Tests and exports are not production deployment or proof of general capability. Receipts and usage may be unavailable.</footer>
    </div>
  </main>;
}

  function RunRow({ run, selected: isSelected, onSelect, verified, resolution, onResolutionChange, onControl, onStageConversion, busy }: {
    run: Run;
    selected: boolean;
    onSelect: () => void;
    verified: boolean;
    resolution: { confirmed: boolean; phrase: string; note: string };
    onResolutionChange: (field: "confirmed" | "phrase" | "note", value: boolean | string) => void;
    onControl: (command: "pause" | "cancel" | "resume" | "confirm_stopped", data?: Record<string, unknown>) => void;
    onStageConversion: (document: PlaybookDocument) => void;
    busy: boolean;
  }) {
    const hasUnexpiredLease = run.leaseUntil != null && run.leaseUntil > Date.now();
    const canConfirmStopped = resolution.confirmed && resolution.phrase === STOP_CONFIRMATION && resolution.note.trim().length >= 10 && resolution.note.length <= 2000;
    return <div><button onClick={onSelect} className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left hover:bg-muted/30"><div className="flex min-w-0 flex-wrap items-center gap-2"><span className="font-mono text-xs text-muted-foreground">{run.id}</span><Status value={run.status} /><span className="text-xs font-semibold">{run.operation}</span><span className="text-[11px] text-muted-foreground">{prettyDate(run.createdAt)}</span>{verified && <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"><ShieldCheck className="h-3.5 w-3.5" /> server verified</span>}</div><div className="flex items-center gap-3 text-[11px] text-muted-foreground"><span>{run.calls} calls</span><span>${((run.cashReservedCents ?? 0) / 100).toFixed(2)} held</span><ChevronDown className={`h-4 w-4 transition-transform ${isSelected ? "rotate-180" : ""}`} /></div></button>
      {isSelected && <div className="space-y-3 border-t border-border bg-muted/15 p-4">
        {["queued", "running", "paused", "waiting"].includes(run.status) && <div className="flex flex-wrap gap-2">{["paused", "waiting"].includes(run.status) ? <ActionButton disabled={busy} secondary onClick={() => onControl("resume")}><Play className="h-4 w-4" /> Resume run</ActionButton> : <ActionButton disabled={busy} secondary onClick={() => onControl("pause")}><Pause className="h-4 w-4" /> Pause</ActionButton>}<ActionButton disabled={busy} secondary onClick={() => onControl("cancel")}><X className="h-4 w-4" /> Cancel run</ActionButton></div>}
        {run.status === "uncertain" && <div className="space-y-3 rounded-md border border-amber-400/60 bg-amber-50 p-4 dark:bg-amber-950/25">
          <div><h3 className="text-sm font-bold">Resolve an uncertain provider operation</h3><p className="mt-1 text-xs leading-relaxed">Only confirm after you have independently checked that this provider operation has stopped. This cancels the uncertain run; it will not replay work or certify unknown output.</p></div>
          {hasUnexpiredLease ? <p role="status" className="rounded border border-amber-400/50 bg-background/70 p-2 text-xs">The run still has a lease until {run.leaseUntil ? prettyDate(new Date(run.leaseUntil).toISOString()) : "an unknown time"}. Resolution is unavailable until the lease expires.</p> : <>
            <label className="flex items-start gap-2 text-xs leading-relaxed"><input type="checkbox" checked={resolution.confirmed} onChange={e => onResolutionChange("confirmed", e.target.checked)} className="mt-0.5 accent-primary" /><span>I personally confirmed through the provider or operational evidence that the operation has stopped.</span></label>
            <label className="block space-y-1.5"><span className="text-xs font-semibold">Type this exact confirmation phrase</span><span className="block select-all rounded border border-border bg-background px-2 py-1.5 font-mono text-xs">{STOP_CONFIRMATION}</span><input aria-label="Exact stopped-operation confirmation" autoComplete="off" value={resolution.phrase} onChange={e => onResolutionChange("phrase", e.target.value)} placeholder="Type the phrase exactly" className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary" /></label>
            <label className="block space-y-1.5"><span className="text-xs font-semibold">Evidence note · 10–2,000 characters</span><textarea aria-label="Evidence note for stopped provider operation" minLength={10} maxLength={2000} value={resolution.note} onChange={e => onResolutionChange("note", e.target.value)} placeholder="Describe what you checked, when, and the evidence that the provider operation stopped." rows={3} className="w-full max-w-full rounded-md border border-border bg-background px-3 py-2 text-sm [overflow-wrap:anywhere] outline-none focus:border-primary" /><span className="text-[10px] text-muted-foreground">{resolution.note.length} / 2,000 · at least 10 characters</span></label>
            <ActionButton disabled={busy || !canConfirmStopped} onClick={() => onControl("confirm_stopped", { confirmation: resolution.phrase, note: resolution.note.trim() })}><Check className="h-4 w-4" /> Confirm stopped · cancel uncertain run</ActionButton>
          </>}
        </div>}
        {run.error && <div className="rounded border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive"><b>Run error:</b> {run.error}</div>}
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-muted-foreground"><span>Revision {run.revisionId}</span><span>Suite {run.suiteId ?? "manual / none"}</span><span>Identity {run.identity}</span><span>Parent {run.parentId}</span></div>
        {run.operation === "convert" && <ConversionEvidence run={run} onApply={onStageConversion} />}
        {run.steps.length === 0 ? <p className="text-xs text-muted-foreground">No step evidence returned yet.</p> : <div className="space-y-2">{run.steps.map(step => <Evidence key={step.key} step={step} />)}</div>}
      </div>}</div>;
  }

function Evidence({ step }: { step: StepEvidence }) {
  return <div className="rounded-md border border-border bg-background p-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2"><span className="font-mono text-xs font-semibold">{step.stepId}</span><Status value={step.phase} /><span className="text-[10px] text-muted-foreground">case {step.caseId}</span></div><span className="text-[10px] text-muted-foreground">{step.elapsedMs != null ? `${step.elapsedMs} ms` : "elapsed unavailable"}</span></div>
    {step.output !== undefined && <pre className="mt-3 max-h-72 max-w-full overflow-auto whitespace-pre-wrap break-all rounded bg-muted/40 p-3 text-xs leading-relaxed">{step.output}</pre>}
    {step.lateResponse && <div className="mt-3 rounded border border-amber-500/40 p-3 text-xs"><b>Late response retained · not verified</b><p className="mt-1">{step.lateResponse.note}</p><pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all">{step.lateResponse.output}</pre><p className="mt-1 text-muted-foreground">{step.lateResponse.receivedAt}</p></div>}
    {step.receipt && <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-2 text-[10px] text-muted-foreground"><span>{step.receipt.route} · {step.receipt.modelStatus === "reported" ? `served model reported: ${step.receipt.model}` : step.receipt.modelStatus === "unavailable" ? `requested model: ${step.receipt.requestedModel ?? step.receipt.model} · served model unavailable` : `model field: ${step.receipt.model} · model status not provided`}</span><span>input {step.receipt.inputTokens ?? "n/a"} / output {step.receipt.outputTokens ?? "n/a"} tokens</span><span>{step.receipt.usageStatus === "reported" ? `$${(step.receipt.cashCents / 100).toFixed(2)} reported` : "usage unavailable"}</span></div>}
    {step.checks && <div className="mt-2 space-y-1">{step.checks.map((check, i) => <div key={`${check.label}-${i}`} className={`flex items-center gap-2 text-xs ${check.passed ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}>{check.passed ? <CheckCircle2 className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}{check.label} · {check.passed ? "passed" : "failed"}</div>)}</div>}
  </div>;
}
function ConversionEvidence({ run, onApply }: { run: Run; onApply: (doc: PlaybookDocument) => void }) {
  const auxiliary = run.auxiliary as { document?: PlaybookDocument; warnings?: string[] } | undefined;
  return <div className="rounded-md border border-primary/20 bg-primary/5 p-3"><p className="text-xs font-bold">Conversion job · {run.status}</p>{run.error && <p className="mt-1 text-xs text-destructive">{run.error}</p>}
    {auxiliary?.warnings?.map((warning, i) => <p key={i} className="mt-1 text-xs text-amber-800 dark:text-amber-200">Warning: {warning}</p>)}
    {auxiliary?.document ? <div className="mt-2 flex flex-wrap items-center justify-between gap-2"><span className="text-xs">{auxiliary.document.title} · {auxiliary.document.steps.length} steps</span><button onClick={() => onApply(auxiliary.document!)} className="text-xs font-semibold text-primary underline">Stage as draft for review</button></div> : <p className="mt-1 text-xs text-muted-foreground">No converted document returned.</p>}
  </div>;
}
