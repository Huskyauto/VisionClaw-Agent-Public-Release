import assert from "node:assert/strict";
import test from "node:test";
import { CronExpressionParser } from "cron-parser";
import { computeNextRecurringRun } from "../../server/lib/recurring-next-run";

test("weekly recurring mail uses the requested Chicago schedule, not an hourly fallback", () => {
  const next = computeNextRecurringRun("0 7 * * 1", new Date("2026-10-04T12:00:00Z"));
  assert.equal(next.toISOString(), "2026-10-05T12:00:00.000Z");
});

test("invalid schedules fail rather than becoming unsolicited hourly mail", () => {
  assert.throws(() => computeNextRecurringRun("not a schedule", new Date("2026-10-04T12:00:00Z")));
});

test("Chicago daylight-saving changes preserve the requested local time", () => {
  assert.equal(
    computeNextRecurringRun("0 7 * * 1", new Date("2026-10-31T12:00:00Z")).toISOString(),
    "2026-11-02T13:00:00.000Z",
  );
});

test("daily morning work does not skip the spring-forward contribution and review date", () => {
  for (const [cron, from, expected] of [
    ["0 6 * * *", "2027-03-13T12:00:01Z", "2027-03-14T11:00:00.000Z"],
    ["0 8 * * *", "2027-03-13T14:00:01Z", "2027-03-14T13:00:00.000Z"],
  ]) {
    assert.equal(computeNextRecurringRun(cron, new Date(from)).toISOString(), expected);
  }
});

test("contribution and review each remain once per Chicago date across two years", () => {
  const calendar = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit",
  });
  for (const hour of [6, 8]) {
    let from = new Date("2026-12-01T20:00:00Z");
    for (let day = 0; day < 740; day++) {
      const next = computeNextRecurringRun(`0 ${hour} * * *`, from);
      assert.ok(next > from);
      assert.equal(Date.parse(calendar.format(next)) - Date.parse(calendar.format(from)), 86_400_000);
      assert.equal(new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Chicago", hour: "numeric", hourCycle: "h23",
      }).format(next), String(hour).padStart(2, "0"));
      from = new Date(next.getTime() + 1);
    }
  }
});

test("gap, repeated-hour and non-daily cron behavior stays with the installed parser", () => {
  for (const cron of ["30 0 * * *", "30 1 * * *", "30 2 * * *", "0 8 * * 1", "*/15 * * * *"]) {
    for (const date of ["2027-03-13T18:00:00Z", "2027-11-07T06:30:00Z"]) {
      const from = new Date(date);
      const expected = CronExpressionParser.parse(cron, { currentDate: from, tz: "America/Chicago" }).next().toDate();
      assert.equal(computeNextRecurringRun(cron, from).toISOString(), expected.toISOString());
    }
  }
});