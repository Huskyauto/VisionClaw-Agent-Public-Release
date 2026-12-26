import test from "node:test";
import assert from "node:assert/strict";
import { composeFridayNote, isFridayCheckDue, runProbes } from "../../server/bwb-friday-check";

test("the check is due on Friday from 9 AM Chicago only", () => {
  assert.equal(isFridayCheckDue(new Date("2027-01-01T14:59:00Z")), false); // 8:59 AM Friday
  assert.equal(isFridayCheckDue(new Date("2027-01-01T15:00:00Z")), true);
  assert.equal(isFridayCheckDue(new Date("2027-01-02T03:00:00Z")), true); // still Friday night
  assert.equal(isFridayCheckDue(new Date("2027-01-02T15:00:00Z")), false);
});

test("a failed or hung probe is reported and the note still goes out", async () => {
  const checks = await runProbes([
    ["Good", async () => "fine"],
    ["Broken", async () => { throw new Error("login expired"); }],
    ["Hung", () => new Promise<string>(() => undefined)],
  ], 20);
  assert.deepEqual(checks.map((c) => c.ok), [true, false, false]);
  const note = composeFridayNote(checks, ["YouTube is not connected."], "2027-01-01");
  assert.match(note.subject, /2 item\(s\) need attention/);
  assert.match(note.text, /NEEDS ATTENTION - Broken: login expired/);
  assert.match(note.text, /YouTube is not connected/);
  assert.match(composeFridayNote([checks[0]], [], "2027-01-01").subject, /ready for Saturday/);
});
