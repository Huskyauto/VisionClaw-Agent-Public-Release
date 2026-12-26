/**
 * Sweeps the task ledger against due times. A first miss reopens the task once;
 * a second marks it unavailable or failed and puts it in Spark's queue.
 * Runs from the heartbeat in production (TASK_LEDGER_WATCHDOG_ENABLED=1 elsewhere).
 */
import { sql } from "drizzle-orm";
import { ADMIN_TENANT_ID } from "../tenant-constants";
import { dbLedgerStore, ledgerEnabled, publishMirror, verifyArtifact, type LedgerStore, type TaskEntry, type Verifier } from "./task-ledger";
import { getChicagoClock } from "./storefront-slot-watchdog";

const REOPEN_GRACE_MS = 30 * 60_000;

export interface Slot { id: string; owner: string; dueMinutes: number; matches: RegExp; jobId?: number }
const slotName = (who: string) => new RegExp(`^\\d{4}-\\d{2}-\\d{2}__${who}.*\\.md$`, "i");
export const SLOTS: readonly Slot[] = [
  { id: "felix-ideas", owner: "Felix", dueMinutes: 7 * 60 + 5, matches: slotName("felix__ideas__storefront-build__v\\d+"), jobId: 11533 },
  { id: "felix-review", owner: "Felix", dueMinutes: 8 * 60 + 30, matches: slotName("felix__review__storefront-build__v\\d+"), jobId: 11534 },
  { id: "visionclaw-review", owner: "VisionClaw Review", dueMinutes: 7 * 60 + 35, matches: /^\d{4}-\d{2}-\d{2}.*visionclaw[-_]review.*\.md$/i },
  { id: "replit-agent", owner: "Replit Agent", dueMinutes: 7 * 60 + 5, matches: slotName("replit(-agent)?__") },
];

/** Dependabot close-out, checked against GitHub and package-lock on 2026-12-25. */
export const DEPENDENCY_GATE = [
  { key: "dependabot:30", link: "https://github.com/Huskyauto/VisionClaw-Agent/pull/30", note: { state: "closed unmerged 2026-12-18", package: "stripe", installed: "20.4.1" } },
  { key: "dependabot:28", link: "https://github.com/Huskyauto/VisionClaw-Agent/pull/28", note: { state: "closed unmerged 2026-12-18", package: "vite", installed: "7.3.8" } },
];

/** Minutes after Chicago midnight, expressed as an instant on the given date. */
export function chicagoInstant(date: string, minutes: number): Date {
  const guess = Date.parse(`${date}T00:00:00Z`) + (minutes + 6 * 60) * 60_000;
  const seen = getChicagoClock(new Date(guess));
  const drift = (seen.date === date ? seen.minutesSinceMidnight : seen.minutesSinceMidnight + (seen.date > date ? 1440 : -1440)) - minutes;
  return new Date(guess - drift * 60_000);
}

export interface SlotFile { fileId: string; folderId: string }
export interface WatchdogDeps {
  now?: Date;
  store?: LedgerStore;
  verify?: Verifier;
  findSlotFile?: (slot: Slot, date: string) => Promise<SlotFile | null>;
  rerun?: (slot: Slot) => Promise<boolean>;
  escalate?: (message: string) => Promise<void>;
  mirror?: () => Promise<void>;
}

const findInDrive = async (slot: Slot, date: string): Promise<SlotFile | null> => {
  const { resolveStorefrontDayFolder } = await import("./storefront-drive-scope");
  const folder = await resolveStorefrontDayFolder({ chicagoDate: date, tenantId: ADMIN_TENANT_ID, createIfMissing: true });
  if (!folder.ok || !folder.dayFolderId) throw new Error(folder.error || "day folder unavailable");
  const { listDriveFiles } = await import("../google-drive");
  const listing = await listDriveFiles({ tenantId: ADMIN_TENANT_ID, folderId: folder.dayFolderId, pageSize: 100 });
  if (!listing.success) throw new Error(listing.error || "day folder listing failed");
  const file = (listing.files || []).find((f: any) =>
    f.id && String(f.name).startsWith(date) && slot.matches.test(f.name) && !/fallback|no-submission/i.test(f.name) && Number(f.size || 0) >= 40);
  return file ? { fileId: file.id!, folderId: folder.dayFolderId } : null;
};

/** Makes the existing approved Felix schedule due again, unless it is mid-run. */
const rerunFelix = async (slot: Slot): Promise<boolean> => {
  if (!slot.jobId) return false;
  const { db } = await import("../db");
  const result: any = await db.execute(sql`
    UPDATE agent_knowledge
    SET content = jsonb_set(content::jsonb, '{nextRunAt}', to_jsonb(to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))::text,
        updated_at = NOW()
    WHERE id = ${slot.jobId} AND tenant_id = ${ADMIN_TENANT_ID} AND category = 'recurring_message'
      AND content::jsonb->>'status' = 'active'
      AND (content::jsonb->'lastDelivery'->>'attemptedAt' IS NULL
        OR (content::jsonb->'lastDelivery'->>'attemptedAt')::timestamptz < now() - interval '20 minutes')
    RETURNING id`);
  return (result.rows || result).length === 1;
};

const tellSpark = async (message: string) => {
  const { sendSparkMessage } = await import("../spark-line");
  await sendSparkMessage(ADMIN_TENANT_ID, 2, message);
};

export async function runTaskWatchdog(deps: WatchdogDeps = {}) {
  const { now = new Date(), store = dbLedgerStore, verify = verifyArtifact, findSlotFile = findInDrive,
    rerun = rerunFelix, escalate = tellSpark, mirror = publishMirror } = deps;
  const summary = { filed: 0, reopened: [] as string[], escalated: [] as string[], errors: [] as string[] };
  if (!ledgerEnabled(ADMIN_TENANT_ID)) return summary;
  const tenantId = ADMIN_TENANT_ID;
  const clock = getChicagoClock(now);

  for (const gate of DEPENDENCY_GATE) {
    await store.assign({ tenantId, taskKey: gate.key, kind: "dependency_gate", ownerAgent: "Replit Agent", status: "filed",
      outputLink: gate.link, receipt: gate.note });
  }
  for (const slot of SLOTS) {
    await store.assign({ tenantId, taskKey: `storefront:${clock.date}:${slot.id}`, kind: "storefront_slot", ownerAgent: slot.owner,
      status: "assigned", dueAt: chicagoInstant(clock.date, slot.dueMinutes) });
  }

  const newlyEscalated: TaskEntry[] = [];
  for (const task of await store.list(tenantId, 3)) {
    if (task.kind === "dependency_gate" || task.kind === "filing" || task.status === "filed") continue;
    const [, date, slotId] = task.kind === "storefront_slot" ? task.taskKey.split(":") : [];
    const slot = SLOTS.find((s) => s.id === slotId);
    const patch = async (values: Parameters<LedgerStore["update"]>[2]) => {
      await store.update(tenantId, task.taskKey, values);
      Object.assign(task, values);
    };
    try {
      if (slot) {
        const file = await findSlotFile(slot, date);
        const checked = file && await verify(file.fileId, file.folderId);
        if (checked?.ok) {
          await patch({ status: "filed", verified: true, outputFileId: file!.fileId, outputLink: `https://drive.google.com/file/d/${file!.fileId}/view` });
          summary.filed++;
          continue;
        }
      }
      if (task.escalatedAt || !task.dueAt || task.dueAt > now) continue;
      const reason = slot ? "no verified file in the day folder by the due time"
        : task.status === "failed" ? task.missReason || "run failed" : "not finished by the due time";
      // A run that already failed cannot be reopened (only slots can be rerun),
      // and relabelling it as late would erase why it failed.
      const settled = !slot && task.status === "failed";
      if (task.retryCount === 0 && !settled) {
        const restarted = slot ? await rerun(slot) : false;
        await patch({ retryCount: 1, status: "assigned", dueAt: new Date(now.getTime() + REOPEN_GRACE_MS),
          missReason: `${reason}; ${restarted ? "rerun started" : "reopened, no automatic rerun"}`.slice(0, 300) });
        summary.reopened.push(task.taskKey);
        console.warn(`[task-watchdog] missed ${task.taskKey}: ${reason} (retry 1, rerun=${restarted})`);
      } else {
        await patch({ status: slot ? "unavailable" : "failed", escalatedAt: now,
          missReason: (settled ? reason : `second miss: ${reason}`).slice(0, 300) });
        summary.escalated.push(task.taskKey);
        newlyEscalated.push(task);
      }
    } catch (error) {
      summary.errors.push(`${task.taskKey}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200));
    }
  }

  if (newlyEscalated.length) {
    const lines = newlyEscalated.slice(0, 20).map((t) => `- ${t.ownerAgent}: ${t.taskKey} (${t.status})`);
    try {
      await escalate(`Task ledger: ${newlyEscalated.length} task(s) missed twice.\n${lines.join("\n")}`);
    } catch (error) {
      // The mirror's attention_queue still lists them.
      summary.errors.push(`escalation message failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200));
    }
  }
  await mirror();
  return summary;
}
