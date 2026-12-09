import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openFarmRecovery } from "../../scripts/lib/bwb-farm-recovery";

test("a dispatched farm operation survives restart, and missing or ambiguous receipts pause", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "farm-resume-"));
  const options = { videoId: "fixture", owner: "fixture", repo: "private", request: { scenes: ["exact"] }, root };
  const saved: string[] = [];
  const recovery = { async json(name: string) { saved.push(name); } } as any;
  try {
    const first = openFarmRecovery({ ...options, recovery });
    assert.equal(first.retained, null);
    await first.dispatched("fixture-job");
    assert.throws(() => openFarmRecovery({ ...options, recovery }), /BWB recovery paused:.*receipt/);
    await first.received({ runId: 123, jobId: "fixture-job" });
    assert.equal(openFarmRecovery({ ...options, recovery }).retained?.runId, 123);
    assert.throws(() => openFarmRecovery({ ...options, request: { scenes: ["changed"] }, recovery }), /BWB recovery paused/);
    const receipt = path.join(root, "generated-artifacts/bwb-restored/fixture/github-run.json");
    fs.writeFileSync(receipt, JSON.stringify([{ runId: 123 }, { runId: 124 }]));
    assert.throws(() => openFarmRecovery({ ...options, recovery }), /BWB recovery paused/);
    for (const malformed of [null, false, {}, { runId: 0 }]) {
      fs.writeFileSync(receipt, JSON.stringify(malformed));
      assert.throws(() => openFarmRecovery({ ...options, recovery }), /BWB recovery paused/);
    }
    assert.deepEqual(saved, ["farm-dispatch.json", "github-run.json"]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
