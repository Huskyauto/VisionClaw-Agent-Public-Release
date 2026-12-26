/**
 * Friday readiness note for the Built With Bob weekly recap (Bob, December 26).
 * Every Friday from 9 AM Chicago the published app checks what the Saturday
 * build depends on and emails the owner the result, good or bad. Read-only
 * apart from that email: it starts no build and buys no media.
 */
import { resolveOwnerEmail } from "./lib/owner-email";
import { isProductionRuntime } from "./lib/runtime-env";
import { withTenantContext } from "./lib/tenant-context";
import { ADMIN_TENANT_ID } from "./tenant-constants";

export interface FridayCheck {
  label: string;
  /** false = needs attention before Saturday */
  ok: boolean;
  detail: string;
}

type Probe = [label: string, run: () => Promise<string>];

/** A probe returns its good-news line or throws the reason it needs attention. */
export async function runProbes(probes: Probe[], timeoutMs = 90_000): Promise<FridayCheck[]> {
  return Promise.all(probes.map(async ([label, run]) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("the check timed out")), timeoutMs);
      });
      return { label, ok: true, detail: await Promise.race([run(), deadline]) };
    } catch (e: any) {
      return { label, ok: false, detail: String(e?.message || e).replace(/\s+/g, " ").slice(0, 300) };
    } finally {
      clearTimeout(timer);
    }
  }));
}

export function chicagoClock(now: Date): { day: string; weekday: string; hour: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago", weekday: "short", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(now).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, weekday: parts.weekday, hour: Number(parts.hour) };
}

export function isFridayCheckDue(now: Date): boolean {
  const clock = chicagoClock(now);
  return clock.weekday === "Fri" && clock.hour >= 9;
}

export function composeFridayNote(checks: FridayCheck[], notes: string[], day: string) {
  const bad = checks.filter((c) => !c.ok);
  const subject = bad.length
    ? `Built With Bob Friday check ${day}: ${bad.length} item(s) need attention`
    : `Built With Bob Friday check ${day}: ready for Saturday`;
  const text = [
    bad.length
      ? "Please look at the items marked NEEDS ATTENTION before Saturday's recap."
      : "Everything checked is working. Send your usual weekly prompt on Saturday.",
    "",
    ...checks.map((c) => `${c.ok ? "OK" : "NEEDS ATTENTION"} - ${c.label}: ${c.detail}`),
    ...(notes.length ? ["", "Good to know:", ...notes.map((n) => `- ${n}`)] : []),
    "",
    "If Saturday's build fails, send the same prompt again, and do not republish while a video is building.",
    "This check does not render a test video, so it cannot rule out an outage on the day.",
  ].join("\n");
  return { subject, text };
}

async function httpOk(url: string, headers: Record<string, string>, what: string): Promise<string> {
  const response = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(20_000) });
  void response.body?.cancel().catch(() => undefined);
  if (!response.ok) throw new Error(`${what} answered HTTP ${response.status}`);
  return `${what} is reachable`;
}

export async function collectFridayChecks(now = new Date()) {
  const { day } = chicagoClock(now);
  const githubToken = process.env.GITHUB_PERSONAL_ACCESS_TOKEN_2 || process.env.GITHUB_TOKEN || "";
  const checks = await runProbes([
    ["Builder setup", async () => {
      const { preflightWeeklyRecap } = await import("../scripts/lib/bwb-recap-preflight");
      const { getBwbWeight } = await import("./lib/bwb-weight");
      const { FISH_VOICE_BOB_DIRECT } = await import("./lib/fish-voice-ids");
      const weight = await getBwbWeight();
      const report = preflightWeeklyRecap({
        ...weight, renderBackend: "github", haveGithubPat: !!githubToken,
        voiceId: process.env.BWB_VOICE || FISH_VOICE_BOB_DIRECT,
      });
      if (!report.ok) throw new Error(report.summary);
      return "preflight passed";
    }],
    ["Daily clips in Drive", async () => {
      const { discoverWeeklyDriveClips } = await import("../scripts/lib/drive-discover");
      const clips = await discoverWeeklyDriveClips({ anchorDate: day });
      if (!clips.length) throw new Error("no dated clips found for this week yet");
      return `${clips.length} clip(s) found for this week so far`;
    }],
    ["Render service", async () => {
      const { checkBwbFarmReadiness } = await import("../scripts/lib/bwb-farm-readiness");
      await checkBwbFarmReadiness(githubToken, process.env.GH_RENDER_REPO || "Huskyauto/VisionClaw-Agent");
      return "the GitHub render workflow is active";
    }],
    ["Script writer", async () => {
      const { hasGeminiHydrogenKey, HYDROGEN_MODEL } = await import("./lib/gemini-hydrogen");
      const { runLlmTask } = await import("./llm-task");
      const model = process.env.WEEKLY_MODEL || (hasGeminiHydrogenKey() ? HYDROGEN_MODEL : "claude-opus-5");
      const result = await runLlmTask({
        prompt: 'Return the JSON object {"ready": true}.', model, requiresTools: false,
        maxTokens: 2_000, timeoutMs: 60_000, tenantId: ADMIN_TENANT_ID,
      });
      if (!result.success) throw new Error(`${model} did not answer (${result.error || "no response"}); backup writers would be tried`);
      return `${model} answered`;
    }],
    ["Your voice", async () => {
      const key = process.env.FISH_AUDIO_API_KEY;
      if (!key) throw new Error("the Fish Audio key is missing");
      const { FISH_VOICE_BOB_DIRECT } = await import("./lib/fish-voice-ids");
      return httpOk(`https://api.fish.audio/model/${FISH_VOICE_BOB_DIRECT}`, { Authorization: `Bearer ${key}` }, "Fish Audio with your voice");
    }],
    ["Transcription", async () => {
      const key = process.env.ELEVENLABS_API_KEY;
      if (!key) throw new Error("the ElevenLabs key is missing");
      return httpOk("https://api.elevenlabs.io/v1/models", { "xi-api-key": key }, "ElevenLabs");
    }],
  ]);

  const notes: string[] = [];
  try {
    const { checkWeeklyPublishReadiness } = await import("./bwb-publish-preflight");
    const publish = await checkWeeklyPublishReadiness(ADMIN_TENANT_ID);
    const off = [!publish.youtube.ready && "YouTube", !publish.facebook.ready && "Facebook"].filter(Boolean);
    if (off.length) notes.push(`${off.join(" and ")} not connected, so approving the video will not post it there. Download it and upload by hand.`);
  } catch {
    notes.push("Publishing connections could not be checked.");
  }
  return { day, checks, notes };
}

export async function sendFridayNote(now = new Date()): Promise<{ subject: string; text: string; messageId: string }> {
  return withTenantContext({ tenantId: ADMIN_TENANT_ID, source: "cron" }, async () => {
    const to = resolveOwnerEmail();
    if (!to) throw new Error("no owner email is configured");
    const { day, checks, notes } = await collectFridayChecks(now);
    const note = composeFridayNote(checks, notes, day);
    const { sendOwnerEmailVerified } = await import("./lib/owner-delivery-email");
    const { messageId } = await sendOwnerEmailVerified({
      tenantId: ADMIN_TENANT_ID, to, ...note, stableMessageKey: `bwb-friday-check-${day}`,
    });
    return { ...note, messageId };
  });
}

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;
let sentDay = "";

export function startBwbFridayCheckScheduler(): void {
  if (timer || !isProductionRuntime()) return;
  const tick = async () => {
    const now = new Date();
    const { day } = chicagoClock(now);
    if (running || sentDay === day || !isFridayCheckDue(now)) return;
    running = true;
    try {
      // The dated message key stops a restart from sending a second copy.
      await sendFridayNote(now);
      sentDay = day;
    } catch (e: any) {
      console.error(`[bwb-friday-check] not delivered, will retry: ${e?.message || e}`);
    } finally {
      running = false;
    }
  };
  timer = setInterval(() => { void tick(); }, 60 * 60 * 1000);
  timer.unref();
  setTimeout(() => { void tick(); }, 3 * 60 * 1000).unref();
  console.log("[bwb-friday-check] scheduled: Fridays from 9 AM Chicago");
}
