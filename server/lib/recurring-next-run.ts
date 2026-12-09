import { CronExpressionParser } from "cron-parser";

/** Use the installed parser's API and never silently replace a schedule. */
export function computeNextRecurringRun(cron: string, from = new Date()): Date {
  const next = CronExpressionParser.parse(cron, {
    currentDate: from,
    tz: "America/Chicago",
  }).next().toDate();
  const daily = /^(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+\*$/.exec(cron.trim());
  // The installed parser can skip the spring-forward date when finding a
  // fixed daily time after the gap. Reverse-search recovers that occurrence.
  // Do not change its gap/fold semantics for 00:00–02:59 or non-daily cron.
  if (daily && Number(daily[2]) >= 3) {
    const previous = CronExpressionParser.parse(cron, {
      currentDate: next,
      tz: "America/Chicago",
    }).prev().toDate();
    if (previous > from && previous < next) return previous;
  }
  return next;
}