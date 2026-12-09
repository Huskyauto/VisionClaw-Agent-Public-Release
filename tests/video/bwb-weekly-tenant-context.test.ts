import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { currentTenantId, withTenantContext } from "../../server/lib/tenant-context";
import { ADMIN_TENANT_ID } from "../../server/tenant-constants";
import { protectedWorkflowFor, withProtectedWorkflowQuota } from "../../server/lib/protected-workflow-quota";
import { resolveInputPath } from "../../server/video-editor";
import * as bwbCancel from "../../server/lib/bwb-cancel";

// Execute the actual standalone entry, with synthetic environment and all
// provider/Drive/DB modules denied. Exercise the real ALS and media path guard.
async function runEntry(direct: boolean) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bwb-context-"));
  const clip = path.join(root, "daily.m4a");
  fs.writeFileSync(clip, "synthetic audio");
  let seenTenant: number | null = null;
  let authorized = false;
  let discoveries = 0;
  let quotaScope: string | undefined;
  const errors: string[] = [];
  let finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });
  const nodeRequire = createRequire(import.meta.url);
  const source = fs.readFileSync("scripts/build-bwb-weekly.ts", "utf8");
  const { code } = transformSync(source, { loader: "ts", format: "cjs", logLevel: "silent" });
  const unexpected = () => { throw new Error("Unexpected live dependency in offline entry fixture"); };
  try {
    runInNewContext(code, {
      module: { exports: {} }, exports: {},
      require(id: string) {
        if (id.startsWith("node:")) {
          if (id === "node:child_process") return { spawnSync: unexpected };
          return nodeRequire(id);
        }
        if (id.endsWith("/tenant-context")) return { withTenantContext, currentTenantId };
        if (id.endsWith("/protected-workflow-quota")) return { withProtectedWorkflowQuota };
        if (id.endsWith("/tenant-constants")) return { ADMIN_TENANT_ID };
        if (id.endsWith("/bwb-job-progress")) return { setBwbPhase: async () => {}, bumpBwbHeartbeat: async () => {}, readBwbCancelState: async () => "active" };
        if (id.endsWith("/bwb-cancel")) return bwbCancel;
        if (id === "./lib/drive-discover") return {
          async discoverWeeklyDriveClips() {
            discoveries++;
            await Promise.resolve();
            seenTenant = currentTenantId();
            quotaScope = protectedWorkflowFor(ADMIN_TENANT_ID);
            const resolved = await resolveInputPath(clip);
            authorized = resolved.filePath === fs.realpathSync(clip);
            throw new Error("offline fixture stopped before provider work");
          },
        };
        return new Proxy({}, { get: () => unexpected });
      },
      process: {
        env: {
          BWB_RUN_AS_MAIN: direct ? "1" : "0",
          BWB_WEEK_START: "2026-11-22", BWB_WEEK_END: "2026-11-28",
          // Caller configuration must not reassign platform ownership.
          ADMIN_TENANT_ID: "27",
        },
        argv: ["node", "/fixture/not-the-builder.cjs"],
        on() {}, off() {}, removeListener() {},
        exit(code: number) { errors.push(`exit ${code}`); finish(); },
      },
      setInterval: () => ({ unref() {} }),
      clearInterval() {},
      console: { log() {}, warn() {}, error(...args: unknown[]) { errors.push(args.join(" ")); } },
    });
    if (direct) await finished;
    else await Promise.resolve();
    return { seenTenant, authorized, discoveries, errors, quotaScope };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("standalone weekly builder establishes canonical owner context across async media work", async () => {
  assert.equal(currentTenantId(), null);
  const result = await runEntry(true);
  assert.equal(result.seenTenant, ADMIN_TENANT_ID, result.errors.join("\n"));
  assert.equal(result.authorized, true, result.errors.join("\n"));
  assert.equal(result.discoveries, 1);
  assert.equal(result.quotaScope, "bwb-weekly");
  assert.ok(result.errors.some(message => message.includes("offline fixture stopped")));
  assert.equal(currentTenantId(), null, "owner scope must not leak outside the builder");
});

test("importing the weekly builder neither runs it nor grants an owner scope", async () => {
  const result = await runEntry(false);
  assert.equal(result.discoveries, 0);
  assert.equal(result.seenTenant, null);
  assert.equal(currentTenantId(), null);
});

test("weekly tool launch authorization cannot reassign the owner through environment settings", () => {
  const source = fs.readFileSync("server/tools.ts", "utf8");
  const start = source.indexOf('case "bwb_weekly_build": {');
  const end = source.indexOf('const { spawn } = await import("node:child_process")', start);
  assert.ok(start > 0 && end > start, "fixture must exercise the real pre-spawn guard");
  const guard = new Function("params", "process", "TOOL_ADMIN_TENANT_ID",
    source.slice(start + 'case "bwb_weekly_build": {'.length, end) + "\nreturn { authorized: true };");
  const syntheticProcess = { env: { ADMIN_TENANT_ID: "27" } };
  assert.match(guard({ _tenantId: 27 }, syntheticProcess, ADMIN_TENANT_ID).error, /restricted to the owner tenant/);
  assert.equal(guard({ _tenantId: ADMIN_TENANT_ID }, syntheticProcess, ADMIN_TENANT_ID).authorized, true);
  assert.match(guard({}, syntheticProcess, ADMIN_TENANT_ID).error, /not authorized/);
});
