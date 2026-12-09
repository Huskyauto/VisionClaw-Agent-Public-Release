import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle, ArrowDownToLine, AudioLines, Check, CircleDollarSign, FileAudio2,
  Image as ImageIcon, Loader2, LockKeyhole, RefreshCw, ShieldAlert, Sparkles,
} from "lucide-react";
import { Link } from "wouter";
import { useAuth } from "@/lib/auth";
import { authFetch } from "@/lib/queryClient";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type TrialKind = "image" | "transcription";
type Quality = "low" | "high";

interface TrialModel {
  id: string;
  label: string;
  kind: TrialKind;
}

interface TrialAvailability {
  available: boolean;
  paidPaused: boolean;
  models: TrialModel[];
}

interface TrialResult {
  kind: TrialKind;
  requestedModel: string;
  servedModel: string | null;
  generationId: string | null;
  costUsd: number;
  billingStatus: "settled" | "held";
  imageDataUrl?: string;
  text?: string;
}

type TrialPayload =
  | { requestId: string; kind: "image"; prompt: string; quality: Quality }
  | { requestId: string; kind: "transcription"; audio: string };

interface ApiError {
  error?: string;
  requestId?: string;
}

interface Attempt {
  payload: TrialPayload;
  operationId: number;
}

function freshRequestId() {
  return crypto.randomUUID();
}

async function readApiError(response: Response): Promise<ApiError> {
  try {
    return await response.json() as ApiError;
  } catch {
    return { error: `Request could not be completed (${response.status}).` };
  }
}

function parseCanonicalWav(buffer: ArrayBuffer): { durationSeconds: number; base64: string } {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (
    buffer.byteLength < 44 ||
    ascii(0, 4) !== "RIFF" ||
    view.getUint32(4, true) !== buffer.byteLength - 8 ||
    ascii(8, 12) !== "WAVE" ||
    ascii(12, 16) !== "fmt " ||
    view.getUint32(16, true) !== 16 ||
    ascii(36, 40) !== "data"
  ) {
    throw new Error("Choose the exact canonical WAV envelope: RIFF + 16-byte fmt + data, with no extra chunks.");
  }
  const dataBytes = view.getUint32(40, true);
  const isPcm16kMono16 =
    view.getUint16(20, true) === 1 &&
    view.getUint16(22, true) === 1 &&
    view.getUint32(24, true) === 16000 &&
    view.getUint32(28, true) === 32000 &&
    view.getUint16(32, true) === 2 &&
    view.getUint16(34, true) === 16;
  if (!isPcm16kMono16 || dataBytes !== buffer.byteLength - 44) {
    throw new Error("Audio must be canonical PCM: 16 kHz, mono, 16-bit WAV with a matching data length.");
  }
  const bytesPerSecond = 16000 * 1 * 2;
  const durationSeconds = dataBytes / bytesPerSecond;
  if (dataBytes === 0 || dataBytes % 2 !== 0 || durationSeconds > 300) {
    throw new Error("Audio must contain sound and be no longer than five minutes.");
  }

  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return { durationSeconds, base64: btoa(binary) };
}

function formatDuration(seconds: number) {
  const wholeSeconds = Math.round(seconds);
  const minutes = Math.floor(wholeSeconds / 60);
  const remainder = wholeSeconds % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function downloadText(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ModelTrialsPage() {
  const { tenant, isChecking } = useAuth();
  const isPlatformAdmin = tenant?.id === 1 && tenant?.isAdmin === true;
  const [kind, setKind] = useState<TrialKind>("image");
  const [prompt, setPrompt] = useState("");
  const [quality, setQuality] = useState<Quality>("low");
  const [audio, setAudio] = useState<{ base64: string; name: string; duration: number } | null>(null);
  const [audioError, setAudioError] = useState("");
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [requestId, setRequestId] = useState(freshRequestId);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<TrialResult | null>(null);
  const [failure, setFailure] = useState<{ message: string; unknown: boolean; requestId: string } | null>(null);
  const operationRef = useRef(0);
  const audioLoadRef = useRef(0);
  const busyRef = useRef(false);

  const availability = useQuery<TrialAvailability>({
    queryKey: ["/api/admin/model-trials"],
    enabled: isPlatformAdmin,
    queryFn: async () => {
      const response = await authFetch("/api/admin/model-trials", { method: "GET" });
      if (!response.ok) {
        const body = await readApiError(response);
        throw new Error(body.error || `Could not load model availability (${response.status}).`);
      }
      return response.json() as Promise<TrialAvailability>;
    },
  });

  const hasStarted = pending || !!result || !!failure;
  const imageModel = availability.data?.models.find((model) => model.kind === "image");
  const transcriptionModel = availability.data?.models.find((model) => model.kind === "transcription");
  const costEstimate = quality === "low" ? "$0.0075" : "$0.015";
  const formReady = kind === "image"
    ? prompt.trim().length > 0
    : !!audio && !loadingAudio;
  const canSubmit = !!availability.data?.available
    && !availability.data.paidPaused
    && formReady
    && confirmed
    && !hasStarted;

  function startNewTrial() {
    if (hasStarted && !window.confirm("Start a fresh trial? The previous output only exists in this page and may be lost. If its outcome is unknown, this will not replay it; save the request ID for reconciliation first.")) return;
    operationRef.current += 1;
    audioLoadRef.current += 1;
    setLoadingAudio(false);
    setRequestId(freshRequestId());
    setResult(null);
    setFailure(null);
    setConfirmed(false);
  }

  async function sendAttempt(currentAttempt: Attempt) {
    if (busyRef.current) return;
    busyRef.current = true;
    setPending(true);
    setFailure(null);
    const operationId = currentAttempt.operationId;
    try {
      const response = await authFetch("/api/admin/model-trials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(currentAttempt.payload),
      });
      if (operationRef.current !== operationId) return;
      if (!response.ok) {
        const body = await readApiError(response);
        setFailure({
          message: body.error || `Trial was rejected (${response.status}).`,
          unknown: response.status === 503,
          requestId: currentAttempt.payload.requestId,
        });
        return;
      }
      const data = await response.json() as TrialResult;
      if (operationRef.current === operationId) setResult(data);
    } catch (error) {
      if (operationRef.current === operationId) {
        setFailure({
          message: error instanceof Error ? error.message : "The request ended without a confirmed response.",
          unknown: true,
          requestId: currentAttempt.payload.requestId,
        });
      }
    } finally {
      if (operationRef.current === operationId) {
        busyRef.current = false;
        setPending(false);
      }
    }
  }

  function submitTrial() {
    if (!canSubmit || busyRef.current) return;
    const model = kind === "image" ? imageModel : transcriptionModel;
    if (!model) return;
    const cost = kind === "image" ? costEstimate : "maximum $0.01 (up to $0.10/hour for five minutes)";
    if (!window.confirm(`Confirm one paid ${model.label} trial. ${kind === "image" ? `Estimated cost: ${cost}; maximum $0.03.` : `Transcription ceiling: ${cost}.`} Continue?`)) return;
    const payload: TrialPayload = kind === "image"
      ? { requestId, kind: "image", prompt: prompt.trim(), quality }
      : { requestId, kind: "transcription", audio: audio!.base64 };
    const nextAttempt = { payload, operationId: ++operationRef.current };
    setResult(null);
    setFailure(null);
    void sendAttempt(nextAttempt);
  }

  async function loadAudio(file?: File) {
    const loadId = ++audioLoadRef.current;
    setAudio(null);
    setAudioError("");
    if (!file) {
      setLoadingAudio(false);
      return;
    }
    if (file.size > 9_600_044) {
      setLoadingAudio(false);
      setAudioError("WAV file exceeds the five-minute PCM size limit of 9,600,044 bytes.");
      return;
    }
    setLoadingAudio(true);
    try {
      const parsed = parseCanonicalWav(await file.arrayBuffer());
      if (audioLoadRef.current === loadId) {
        setAudio({ base64: parsed.base64, name: file.name, duration: parsed.durationSeconds });
      }
    } catch (error) {
      if (audioLoadRef.current === loadId) {
        setAudioError(error instanceof Error ? error.message : "Could not read this WAV file.");
      }
    } finally {
      if (audioLoadRef.current === loadId) setLoadingAudio(false);
    }
  }

  if (isChecking) {
    return <div className="p-6"><div className="h-24 animate-pulse rounded-xl bg-muted" /></div>;
  }
  if (!isPlatformAdmin) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center p-6">
        <Card className="max-w-md border-border/70">
          <CardContent className="flex items-center gap-3 p-6">
            <LockKeyhole className="h-5 w-5 text-muted-foreground" />
            <div><p className="font-semibold">Platform administrator access required</p><p className="text-sm text-muted-foreground">This page is not available for this account.</p></div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-background">
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 md:px-8 md:py-9">
        <header className="relative overflow-hidden rounded-2xl border border-primary/20 bg-primary/[0.055] p-6 md:p-8">
          <div className="absolute -right-10 -top-14 h-56 w-56 rounded-full border-[28px] border-primary/[0.06]" aria-hidden="true" />
          <div className="relative flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
            <div className="max-w-2xl">
              <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-primary">
                <Sparkles className="h-4 w-4" /> Platform admin · controlled trial
              </div>
              <h1 className="text-3xl font-semibold tracking-tight text-foreground md:text-4xl">Model trials</h1>
              <p className="mt-3 max-w-xl text-sm leading-6 text-muted-foreground">
                Explicitly test one image or transcription request. Nothing runs in the background, and existing chat defaults stay untouched.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge variant="outline" className="bg-background/70">One request per trial</Badge>
              <Badge variant="outline" className="bg-background/70">No auto-replay</Badge>
            </div>
          </div>
        </header>

        <Card className="border-amber-500/25 bg-amber-500/[0.045]">
          <CardContent className="flex gap-3 p-4 md:p-5">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" />
            <div className="space-y-1">
              <p className="font-medium">Paid media calls require your confirmation</p>
              <p className="text-sm leading-5 text-muted-foreground">
                Results remain only in this page’s memory. Download anything you need before leaving. If the connection fails after submission, the outcome may be unknown—do not replay it automatically; keep the request ID for reconciliation.
              </p>
              <p className="text-sm text-muted-foreground">
                M4 is selected in the existing <Link href="/chat" className="font-medium text-primary underline underline-offset-4">owner chat model selector</Link>, not in these trial forms.
              </p>
            </div>
          </CardContent>
        </Card>

        {availability.isLoading && (
          <div className="grid gap-4 md:grid-cols-2" aria-label="Loading model availability">
            <div className="h-32 animate-pulse rounded-xl bg-muted" />
            <div className="h-32 animate-pulse rounded-xl bg-muted" />
          </div>
        )}
        {availability.isError && (
          <Card className="border-destructive/30">
            <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex gap-3"><AlertCircle className="h-5 w-5 shrink-0 text-destructive" /><div><p className="font-medium">Could not load trial availability</p><p className="text-sm text-muted-foreground">{availability.error instanceof Error ? availability.error.message : "Please try again."}</p></div></div>
              <Button variant="outline" onClick={() => availability.refetch()}><RefreshCw className="mr-2 h-4 w-4" />Try again</Button>
            </CardContent>
          </Card>
        )}
        {availability.data && (
          <>
            <div className="grid gap-4 md:grid-cols-[1fr_0.82fr]">
              <Card className="border-border/70">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between gap-3">
                    <CardTitle className="text-base">Trial availability</CardTitle>
                    <Badge variant={availability.data.available && !availability.data.paidPaused ? "default" : "secondary"}>
                      {availability.data.paidPaused ? "Paid trials paused" : availability.data.available ? "Available" : "Unavailable"}
                    </Badge>
                  </div>
                  <CardDescription>Availability is read-only until you submit a trial.</CardDescription>
                </CardHeader>
                <CardContent className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-border/70 bg-muted/30 p-3">
                    <div className="mb-2 flex items-center gap-2 text-muted-foreground"><ImageIcon className="h-4 w-4" /><span className="text-xs font-medium uppercase tracking-wide">Images</span></div>
                    <p className="font-medium">{imageModel?.label || "Not listed"}</p>
                    <p className="mt-1 break-all font-mono text-[11px] text-muted-foreground">{imageModel?.id || "No image model available"}</p>
                  </div>
                  <div className="rounded-lg border border-border/70 bg-muted/30 p-3">
                    <div className="mb-2 flex items-center gap-2 text-muted-foreground"><AudioLines className="h-4 w-4" /><span className="text-xs font-medium uppercase tracking-wide">Transcription</span></div>
                    <p className="font-medium">{transcriptionModel?.label || "Not listed"}</p>
                    <p className="mt-1 break-all font-mono text-[11px] text-muted-foreground">{transcriptionModel?.id || "No transcription model available"}</p>
                  </div>
                </CardContent>
              </Card>
              <Card className="border-border/70">
                <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><CircleDollarSign className="h-4 w-4 text-primary" />Spend guardrails</CardTitle><CardDescription>One image, one 1K PNG. Never an unattended run.</CardDescription></CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <div className="flex justify-between gap-3"><span className="text-muted-foreground">Image · low</span><span className="font-mono">$0.0075</span></div>
                  <div className="flex justify-between gap-3"><span className="text-muted-foreground">Image · high</span><span className="font-mono">$0.015</span></div>
                  <div className="mt-3 border-t border-border pt-3 text-xs leading-5 text-muted-foreground">Image ceiling: $0.03 per trial. Transcription ceiling: $0.01 total (up to $0.10/hour for a maximum five-minute file). Actual cost and billing status are shown in the response.</div>
                </CardContent>
              </Card>
            </div>

            <div className="grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
              <Card className="border-border/70">
                <CardHeader>
                  <div className="flex items-center justify-between gap-3">
                    <div><CardTitle className="text-lg">Prepare a trial</CardTitle><CardDescription className="mt-1">Your request stays local until you submit.</CardDescription></div>
                    <Button variant="outline" size="sm" onClick={startNewTrial} disabled={pending}><RefreshCw className="mr-2 h-3.5 w-3.5" />New trial</Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/50 p-1">
                    <button type="button" onClick={() => setKind("image")} disabled={hasStarted} className={`flex min-h-10 items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors disabled:cursor-not-allowed ${kind === "image" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}><ImageIcon className="h-4 w-4" />FLUX 3.1 image</button>
                    <button type="button" onClick={() => setKind("transcription")} disabled={hasStarted} className={`flex min-h-10 items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors disabled:cursor-not-allowed ${kind === "transcription" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}><FileAudio2 className="h-4 w-4" />MAI Transcribe 2.5</button>
                  </div>

                  {kind === "image" ? (
                    <div className="space-y-4">
                      <div className="space-y-2"><Label htmlFor="trial-prompt">Image prompt</Label><Textarea id="trial-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} disabled={hasStarted} maxLength={1200} placeholder="Describe one image to generate…" className="min-h-28 resize-y" /><p className="text-right text-xs text-muted-foreground">{prompt.length}/1,200 characters</p></div>
                      <fieldset disabled={hasStarted} className="space-y-2">
                        <legend className="text-sm font-medium">Image quality</legend>
                        <div className="grid grid-cols-2 gap-2">
                          {(["low", "high"] as Quality[]).map((value) => <button type="button" key={value} onClick={() => setQuality(value)} className={`rounded-lg border p-3 text-left transition-colors ${quality === value ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}><span className="block text-sm font-medium capitalize">{value}</span><span className="mt-1 block font-mono text-xs text-muted-foreground">{value === "low" ? "$0.0075" : "$0.015"} · max $0.03</span></button>)}
                        </div>
                      </fieldset>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="rounded-lg border border-dashed border-border p-4">
                        <Label htmlFor="trial-audio" className="mb-2 flex items-center gap-2"><FileAudio2 className="h-4 w-4 text-primary" />Local WAV file</Label>
                        <input id="trial-audio" type="file" accept=".wav,audio/wav,audio/x-wav" disabled={hasStarted || loadingAudio} onChange={(event) => void loadAudio(event.target.files?.[0])} className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-primary/10 file:px-3 file:py-2 file:text-sm file:font-medium file:text-primary" />
                        <p className="mt-3 text-xs leading-5 text-muted-foreground">Exact canonical PCM WAV only: 44-byte RIFF header with 16-byte fmt chunk followed directly by data; 16 kHz, mono, 16-bit; maximum 5:00 and 9,600,044 bytes. No ancillary, chunked, or extensible WAV. File processing stays in your browser until you submit; the server also validates duration.</p>
                      </div>
                      {loadingAudio && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Reading audio locally…</p>}
                      {audio && <p className="flex items-center gap-2 text-sm text-primary"><Check className="h-4 w-4" />{audio.name} · {formatDuration(audio.duration)} · ready</p>}
                      {audioError && <p role="alert" className="text-sm text-destructive">{audioError}</p>}
                    </div>
                  )}

                  <div className="rounded-lg border border-border/70 bg-muted/25 p-3">
                    <div className="mb-2 flex items-center gap-2"><Checkbox id="trial-paid-confirm" checked={confirmed} onCheckedChange={(checked) => setConfirmed(checked === true)} disabled={hasStarted} /><Label htmlFor="trial-paid-confirm" className="cursor-pointer text-sm leading-5">I understand this submits a paid trial and may incur a charge.</Label></div>
                    <p className="break-all font-mono text-[11px] text-muted-foreground">Request ID: {requestId}</p>
                  </div>
                  {availability.data.paidPaused && <p className="text-sm text-amber-700 dark:text-amber-400">Trials are paused by the platform. Submission is disabled.</p>}
                  {!availability.data.available && <p className="text-sm text-muted-foreground">The trial service is unavailable right now.</p>}
                  <Button className="w-full" onClick={submitTrial} disabled={!canSubmit || pending}>
                    {pending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Submitting once…</> : <><Sparkles className="mr-2 h-4 w-4" />Confirm and submit paid trial</>}
                  </Button>
                  {failure && (
                    <div role="alert" className={`rounded-lg border p-3 ${failure.unknown ? "border-amber-500/30 bg-amber-500/[0.06]" : "border-destructive/30 bg-destructive/[0.04]"}`}>
                      <p className="font-medium">{failure.unknown ? "Outcome not confirmed" : "Trial request was not accepted"}</p>
                      <p className="mt-1 text-sm text-muted-foreground">{failure.message}</p>
                      <p className="mt-2 break-all font-mono text-xs text-muted-foreground">Reconciliation request ID: {failure.requestId}</p>
                      {failure.unknown ? <p className="mt-2 text-xs font-medium text-amber-800 dark:text-amber-300">No replay was sent. This request ID may already have a durable reservation or charge. Do not submit it again; use New trial only when you are ready to create a distinct request.</p> : <p className="mt-2 text-xs text-muted-foreground">This request was rejected. Preserve this ID for reference; use New trial to create another explicit request.</p>}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="min-h-72 border-border/70">
                <CardHeader><CardTitle className="text-lg">Trial output</CardTitle><CardDescription>Returned media and transcript are not persisted here.</CardDescription></CardHeader>
                <CardContent>
                  {pending ? <div className="space-y-3"><div className="h-40 animate-pulse rounded-lg bg-muted" /><div className="h-4 w-3/4 animate-pulse rounded bg-muted" /><div className="h-4 w-1/2 animate-pulse rounded bg-muted" /><p className="text-xs text-muted-foreground">Waiting for one response. Closing this page will discard any returned output.</p></div>
                    : result ? <div className="space-y-4">
                      <div className="flex flex-wrap gap-2"><Badge variant="outline">{result.billingStatus === "settled" ? "Billing settled" : "Billing held"}</Badge><Badge variant="secondary">{result.kind === "image" ? "Image" : "Transcript"}</Badge></div>
                      <dl className="space-y-2 rounded-lg bg-muted/35 p-3 text-sm">
                        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1"><dt className="text-muted-foreground">Requested model</dt><dd className="break-all font-mono text-xs">{result.requestedModel}</dd></div>
                        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1"><dt className="text-muted-foreground">Served model</dt><dd className="text-right text-xs">{result.servedModel || "Not reported — independent serving identity is not established"}</dd></div>
                        <div className="flex flex-wrap justify-between gap-x-4"><dt className="text-muted-foreground">Actual reported cost</dt><dd className="font-mono">${Number(result.costUsd).toFixed(4)}</dd></div>
                        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1"><dt className="text-muted-foreground">Generation ID</dt><dd className="break-all text-right font-mono text-xs">{result.generationId || "Not supplied"}</dd></div>
                      </dl>
                      <p className="text-xs leading-5 text-muted-foreground">This is a model-trial response, not evidence of independently verified live serving identity. Requested and served identity are reported separately.</p>
                      {result.kind === "image" && result.imageDataUrl?.startsWith("data:image/png;base64,") ? <div className="space-y-2"><img src={result.imageDataUrl} alt="Generated 1K PNG trial output" className="max-h-80 w-full rounded-lg border border-border/70 bg-muted object-contain" /><a href={result.imageDataUrl} download="visionclaw-model-trial.png" className="inline-flex items-center gap-2 text-sm font-medium text-primary underline underline-offset-4"><ArrowDownToLine className="h-4 w-4" />Download PNG</a></div>
                        : result.kind === "transcription" && typeof result.text === "string" ? <div className="space-y-3"><div className="max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-border/70 bg-muted/25 p-4 text-sm leading-6">{result.text || "No words were returned."}</div><Button variant="outline" size="sm" onClick={() => downloadText(result.text || "", "visionclaw-transcript.txt")}><ArrowDownToLine className="mr-2 h-4 w-4" />Download transcript</Button></div>
                          : <p className="rounded-lg border border-amber-500/30 bg-amber-500/[0.05] p-3 text-sm text-muted-foreground">Response metadata arrived, but the expected downloadable media was not included.</p>}
                    </div>
                    : failure?.unknown ? <div className="flex h-48 flex-col items-center justify-center text-center"><AlertCircle className="mb-3 h-7 w-7 text-amber-700 dark:text-amber-400" /><p className="font-medium">No confirmed output</p><p className="mt-1 max-w-xs text-sm text-muted-foreground">Keep the reconciliation ID shown beside the form. This request will not be replayed.</p></div>
                      : <div className="flex h-48 flex-col items-center justify-center text-center"><ImageIcon className="mb-3 h-7 w-7 text-muted-foreground/60" /><p className="font-medium">Your result will appear here</p><p className="mt-1 max-w-xs text-sm text-muted-foreground">Nothing is generated until you choose a file or prompt, confirm the paid trial, and submit.</p></div>}
                </CardContent>
              </Card>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
