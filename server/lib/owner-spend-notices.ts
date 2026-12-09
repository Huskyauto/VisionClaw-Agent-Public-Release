/** Pure reporting over existing ledger attribution. Never used for admission. */
export interface SpendNoticeRow {
  period: "yesterday" | "today" | "last-hour" | "prior-hour";
  /** Recorded provider/adapter (tool_name), NOT independent served-provider proof. */
  adapter: string;
  model: string;
  workflow: string;
  dollars: string;
  calls: number;
}
export interface OwnerSpendNotice {
  key: string;
  subject: string;
  text: string;
}

export function ownerSpendNoticesEnabled(env: Record<string, string | undefined>): boolean {
  return env.NODE_ENV === "production" && (env.OWNER_SPEND_NOTICES_ENABLED ?? "1") === "1";
}

const money = (n: number) => `$${n.toFixed(2)}`;
const label = (s: string) => s.replace(/[\r\n\t\u0000-\u001f\u007f]/g, " ").slice(0, 160);
const caveat = [
  "Recorded ledger usage estimates, not card top-ups or invoices. External balances, subscriptions, fees and unrecorded charges are not reconciled here.",
  "Provider/adapter labels are ledger tool_name values; model labels are recorded attribution, not independent remote served-model proof.",
  "No work was stopped. Owner/protected-workflow exceptions, provider access, paid pauses and uncertain holds are unchanged.",
].join("\n");

export function buildOwnerSpendNotices(input: { now: Date; rows: SpendNoticeRow[] }): OwnerSpendNotice[] {
  if (!Number.isFinite(input.now.getTime()) || !Array.isArray(input.rows)) throw Error("Invalid spend snapshot");
  for (const r of input.rows) {
    if (!["yesterday", "today", "last-hour", "prior-hour"].includes(r.period) ||
      typeof r.dollars !== "string" || !/^\d+(?:\.\d+)?$/.test(r.dollars) ||
      !Number.isFinite(Number(r.dollars)) || !Number.isSafeInteger(r.calls) || r.calls < 0 ||
      [r.adapter, r.model, r.workflow].some(v => typeof v !== "string" || !v))
      throw Error("Invalid spend telemetry; notice suppressed");
  }
  const day = new Date(input.now);
  day.setUTCDate(day.getUTCDate() - 1);
  const yesterday = day.toISOString().slice(0, 10);
  const daily = input.rows.filter(r => r.period === "yesterday");
  const total = (rows: SpendNoticeRow[]) => {
    const sum = rows.reduce((s, r) => s + Number(r.dollars), 0);
    if (!Number.isFinite(sum)) throw Error("Invalid spend total");
    return sum;
  };
  const breakdown = (rows: SpendNoticeRow[]) => {
    const sorted = rows.slice().sort((a, b) => Number(b.dollars) - Number(a.dollars));
    const lines = sorted.slice(0, 12)
      .map(r => `${label(r.adapter)} / ${label(r.model)} / ${label(r.workflow)}: ${money(Number(r.dollars))} (${r.calls} records)`);
    if (sorted.length > 12) lines.push(`Other ${sorted.length - 12} groups: ${money(total(sorted.slice(12)))}.`);
    return lines.join("\n") || "No recorded usage.";
  };
  const notices: OwnerSpendNotice[] = [{
    key: `owner-spend:daily:${yesterday}`,
    subject: `[COST] Recorded owner usage — ${yesterday} UTC`,
    text: [
      `Daily owner cost summary: ${yesterday} UTC (complete calendar day).`,
      `Recorded total: ${money(total(daily))}.`,
      "Provider/adapter / model / trusted workload (largest 12 groups):",
      breakdown(daily),
      caveat,
    ].join("\n\n"),
  }];
  const recent = input.rows.filter(r => r.period === "last-hour");
  const prior = total(input.rows.filter(r => r.period === "prior-hour"));
  const current = total(recent);
  if (current >= 10 && current >= 2 * prior && current - prior >= 5) {
    notices.push({
      key: `owner-spend:growth:${input.now.toISOString().slice(0, 10)}`,
      subject: "[COST WARNING] Rapid recorded paid-spend growth",
      text: [
        `As of ${input.now.toISOString()}: last 60 minutes ${money(current)} versus preceding 60 minutes ${money(prior)}.`,
        `Today UTC recorded total: ${money(total(input.rows.filter(r => r.period === "today")))} (partial day).`,
        "Advisory trigger: at least $10/hour, at least twice the preceding hour, and at least $5 higher. Not a new spending cap or an invoice forecast.",
        "Recent provider/adapter / model / trusted workload (largest 12 groups):",
        breakdown(recent),
        caveat,
      ].join("\n\n"),
    });
  }
  return notices;
}

export interface OwnerSpendNoticeDependencies {
  permitted(): boolean;
  observe(now: Date): Promise<SpendNoticeRow[]>;
  /** Atomic durable claim before any external delivery; never reclaimed automatically. */
  claim(notice: OwnerSpendNotice): Promise<boolean>;
  finish(key: string, outcome: "verified" | "uncertain"): Promise<void>;
  send(notice: OwnerSpendNotice): Promise<void>;
}

/** Best effort observation. Never throw into, pause or modify owner work. */
export async function runOwnerSpendNotices(now: Date, deps: OwnerSpendNoticeDependencies) {
  try {
    if (!deps.permitted()) return { failed: false };
    const notices = buildOwnerSpendNotices({ now, rows: await deps.observe(now) });
    for (const notice of notices) {
      if (!deps.permitted()) break;
      if (!await deps.claim(notice)) continue;
      let outcome: "verified" | "uncertain" = "uncertain";
      try {
        if (!deps.permitted()) throw Error("Spend notice permission revoked");
        await deps.send(notice);
        outcome = "verified";
      } catch {
        // Includes accepted-but-unverified delivery. Never reset a claim or resend.
        outcome = "uncertain";
      }
      await deps.finish(notice.key, outcome);
      if (outcome === "uncertain") return { failed: true };
    }
    return { failed: false };
  } catch {
    return { failed: true };
  }
}
