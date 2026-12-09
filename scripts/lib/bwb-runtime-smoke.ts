import { mkdtempSync, writeFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { currentTenantId, withTenantContext } from "../../server/lib/tenant-context";
import { ADMIN_TENANT_ID } from "../../server/tenant-constants";
import { resolveInputPath } from "../../server/video-editor";
import { getFfmpegPath, getFfprobePath } from "../../server/lib/ffmpeg-paths";
import { sanitizeSpawnEnv } from "../../server/safety/spawn-env-guard";
import { protectedWorkflowFor } from "../../server/lib/protected-workflow-quota";

/**
 * Fixed-fixture local readiness only. No Drive, DB, transcription, render,
 * checkpoints or delivery. Run through the real standalone worker entry.
 */
export async function verifyBwbWorkerRuntime(): Promise<void> {
  if (currentTenantId() !== ADMIN_TENANT_ID) throw new Error("Recap worker owner context is missing");
  if (protectedWorkflowFor(ADMIN_TENANT_ID) !== "bwb-weekly") throw new Error("Recap worker quota scope is missing");
  const root = mkdtempSync(join(tmpdir(), "bwb-media-probe-"));
  try {
    const fixture = join(root, "daily.m4a");
    writeFileSync(fixture, "offline media authorization fixture", { mode: 0o600 });
    await Promise.resolve();
    if ((await resolveInputPath(fixture)).filePath !== realpathSync(fixture)) {
      throw new Error("Recap worker could not authorize its local media fixture");
    }
    let denied = false;
    await withTenantContext({ tenantId: ADMIN_TENANT_ID + 1, source: "background-job" }, async () => {
      if (protectedWorkflowFor(ADMIN_TENANT_ID)) throw new Error("Recap quota scope leaked across tenants");
      try { await resolveInputPath(fixture); } catch { denied = true; }
    });
    if (!denied || currentTenantId() !== ADMIN_TENANT_ID) {
      throw new Error("Recap worker media scope isolation failed");
    }
    for (const binary of [getFfmpegPath(), getFfprobePath()]) {
      const probe = spawnSync(binary, ["-version"], {
        env: sanitizeSpawnEnv(process.env), stdio: "ignore", timeout: 8_000,
      });
      if (probe.error || probe.status !== 0) throw new Error("Recap media binary cannot start");
    }
    console.log("[bwb-runtime] LOCAL_RUNTIME_CONFIRMED");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
