/**
 * Implementer-run acceptance checks for the task ledger (real Drive, this
 * environment's database, no model calls). Usage:
 *   npx tsx scripts/task-ledger-acceptance.ts duplicate
 *   npx tsx scripts/task-ledger-acceptance.ts forced-fallback
 *   npx tsx scripts/task-ledger-acceptance.ts sweep
 */
import { sql } from "drizzle-orm";
import { db } from "../server/db";
import { dbLedgerStore, fileOnce, publishMirror, mirrorFileName } from "../server/lib/task-ledger";

const mode = process.argv[2];
if (mode === "duplicate") {
  const request = { tenantId: 1, fileName: `ledger-acceptance-duplicate-${new Date().toISOString().slice(0, 10)}.md`, content: "Ledger duplicate filing check.\n" };
  const first = await fileOnce(request);
  const second = await fileOnce(request);
  console.log("DUPLICATE", JSON.stringify({ first, second, same: JSON.stringify(first) === JSON.stringify(second) }));
  const { driveJson } = await import("../server/google-drive");
  const found = await driveJson(`/drive/v3/files?q=${encodeURIComponent(`name = '${request.fileName}' and trashed = false`)}&fields=files(id)`);
  console.log("COPIES", found.files.length);
} else if (mode === "forced-fallback") {
  const { executePlan } = await import("../server/ceo-orchestrator");
  const step = (taskId: number, persona: string, description: string, dependsOn: number[]) =>
    ({ taskId, assignedPersona: persona, description, dependsOn, requiredSkillType: "analysis", status: "pending" as const, toolChain: ["read_file"] });
  let calls = 0;
  const done = await executePlan({
    id: `plan_${Date.now()}_move2`, objective: "Ledger acceptance: forced final-step failure", status: "planning",
    createdAt: Date.now(), conversationId: 0, tenantId: 1, warRoom: {}, callerDepth: 0,
    steps: [step(1, "Radar", "Gather test fact ALPHA", []), step(2, "Atlas", "Gather test fact BRAVO", []), step(3, "Scribe", "Final synthesis", [1, 2])],
  }, undefined, { processMessage: (async () => {
    if (++calls > 2) throw new Error("Forced final-step failure (acceptance test)");
    return { response: `Staged output ${calls}: ${"test fact gathered. ".repeat(10)}`, toolsUsed: [] };
  }) as any });
  console.log("FALLBACK", JSON.stringify({ planId: done.id, status: done.status, fallback: done.fallbackDeliverable, issue: done.verificationIssue }));
  console.log("LEDGER", JSON.stringify(await dbLedgerStore.get(1, `plan:${done.id}`)));
} else if (mode === "sweep") {
  const { runTaskWatchdog } = await import("../server/lib/task-watchdog");
  // Observe only: no Felix rerun and no Spark message from a manual check.
  console.log("SWEEP", JSON.stringify(await runTaskWatchdog({ rerun: async () => false, escalate: async () => {} })));
  const rows: any = await db.execute(sql`SELECT task_key, status, verified, retry_count, output_link FROM task_ledger WHERE kind IN ('storefront_slot','dependency_gate') ORDER BY task_key`);
  console.log("ROWS", JSON.stringify(rows.rows || rows));
} else {
  console.error("mode: duplicate | forced-fallback | sweep");
  process.exit(2);
}
await publishMirror();
console.log("MIRROR", mirrorFileName());
setTimeout(() => process.exit(0), 3000);
