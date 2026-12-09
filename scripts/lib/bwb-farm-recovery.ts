import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { existsSyncEIO, readFileSyncEIO, writeFileSyncEIO } from "./eio-read";
import type { BwbRecovery } from "./bwb-drive-recovery";

/** Local state and owner-private restored inventories use the same location.
 * Never infer permission to dispatch from a lost/invalid receipt. */
export function openFarmRecovery(options: {
  videoId: string; owner: string; repo: string; request: unknown;
  recovery?: BwbRecovery; root?: string;
}) {
  const { videoId, owner, repo, recovery } = options;
  if (!recovery) return {
    retained: null,
    async dispatched(_jobId: string) {},
    async received(_receipt: { runId: number; jobId: string }) {},
  };
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(videoId)) throw new Error("Invalid farm recovery identity");
  const directory = path.join(options.root ?? process.cwd(), "generated-artifacts/bwb-restored", videoId);
  const requestHash = createHash("sha256").update(JSON.stringify(options.request)).digest("hex");
  const pause = (): never => { throw new Error("BWB recovery paused: farm receipt missing, ambiguous or mismatched; reconcile the existing run before rendering"); };
  function read(name: string): any {
    const file = path.join(directory, name);
    if (!existsSyncEIO(file)) return null;
    try { return JSON.parse(readFileSyncEIO(file, "utf8")); } catch { return pause(); }
  }
  const valid = (value: any) => value && !Array.isArray(value) &&
    value.owner === owner && value.repo === repo && value.requestHash === requestHash &&
    typeof value.jobId === "string" && /^[A-Za-z0-9_-]+$/.test(value.jobId);
  const dispatch = recovery ? read("farm-dispatch.json") : null;
  const receipt = recovery ? read("github-run.json") : null;
  const priorRequest = recovery ? read("farm-request.json") : null;
  const hasPriorState = ["farm-dispatch.json", "github-run.json", "farm-request.json"]
    .some(name => existsSyncEIO(path.join(directory, name)));
  if (hasPriorState) {
    if (!valid(dispatch) || !valid(receipt) || dispatch.jobId !== receipt.jobId ||
        !Number.isSafeInteger(receipt.runId) || receipt.runId <= 0) pause();
    if (existsSyncEIO(path.join(directory, "farm-request.json")) &&
        createHash("sha256").update(JSON.stringify(priorRequest)).digest("hex") !== requestHash) pause();
  }
  async function save(name: string, value: unknown) {
    if (!recovery) return;
    fs.mkdirSync(directory, { recursive: true });
    // Persist uncertainty before the remote write; a failed backup must stop
    // progression, not allow a later attempt to dispatch again.
    writeFileSyncEIO(path.join(directory, name), JSON.stringify(value));
    await recovery.json(name, value);
  }
  return {
    retained: receipt as { runId: number; jobId: string } | null,
    dispatched: (jobId: string) => save("farm-dispatch.json", { owner, repo, requestHash, jobId }),
    received: ({ runId, jobId }: { runId: number; jobId: string }) =>
      save("github-run.json", { owner, repo, requestHash, runId, jobId,
        runUrl: `https://github.com/${owner}/${repo}/actions/runs/${runId}` }),
  };
}
