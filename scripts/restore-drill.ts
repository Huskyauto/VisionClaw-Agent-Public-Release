/**
 * Development-only restore drill: loads a full-export JSON into a DISPOSABLE
 * local PostgreSQL database that already has the schema.
 *   npx tsx scripts/restore-drill.ts <export.json> <postgres://…@127.0.0.1/db>
 * It never creates, patches or invents rows, and refuses any non-local target.
 */
import { readFileSync } from "node:fs";
import { getTableColumns, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "../shared/schema";

const [file, target] = process.argv.slice(2);
if (!file || !target) throw new Error("usage: restore-drill <export.json> <local database url>");
const host = new URL(target).hostname;
if (!["127.0.0.1", "localhost"].includes(host) || target === process.env.DATABASE_URL)
  throw new Error("Restore drill only writes to a disposable local database");

// Foreign-key order: tenants and personas come before the rows that use them.
const PLAN = [
  ["tenants", schema.tenants], ["personas", schema.personas], ["conversations", schema.conversations],
  ["messages", schema.messages], ["memoryEntries", schema.memoryEntries], ["knowledge", schema.agentKnowledge],
  ["settings", schema.agentSettings], ["skills", schema.skills], ["dailyNotes", schema.dailyNotes],
  ["providerKeys", schema.providerKeys], ["heartbeatTasks", schema.heartbeatTasks],
  ["heartbeatLogs", schema.heartbeatLogs], ["conversationTemplates", schema.conversationTemplates],
  ["customTools", schema.customTools], ["experiments", schema.experiments],
  ["deliveryLogs", schema.deliveryLogs], ["fileManifest", schema.fileStorage],
] as const;

const data = JSON.parse(readFileSync(file, "utf8"));
const pool = new pg.Pool({ connectionString: target });
const db = drizzle(pool);

const planned = new Set<string>(PLAN.map(([key]) => key));
const unknown = Object.keys(data).filter(k => !planned.has(k) && !["exportedAt", "version", "tableCounts"].includes(k));
const present = new Set((await pool.query("select tablename from pg_tables where schemaname='public'")).rows.map(r => r.tablename));
const missing = PLAN.filter(([, table]) => !present.has(getTableName(table))).map(([key]) => key);
if (unknown.length || missing.length)
  throw new Error(`Export keys without a table: ${[...unknown, ...missing].join(", ")}`);

let failed = 0;
for (const [key, table] of PLAN) {
  const rows: any[] = [data[key]].flat().filter(Boolean);
  const dates = Object.entries(getTableColumns(table)).filter(([, c]: any) => c.dataType === "date").map(([n]) => n);
  for (const row of rows) for (const name of dates) if (typeof row[name] === "string") row[name] = new Date(row[name]);
  let inserted = 0;
  const errors = new Map<string, number>();
  for (let i = 0; i < rows.length; i += 200) {
    const batch = rows.slice(i, i + 200);
    try { await db.insert(table as any).values(batch); inserted += batch.length; }
    catch {
      for (const row of batch) {
        try { await db.insert(table as any).values(row); inserted++; }
        catch (e: any) { const m = String(e.cause?.message ?? e.message); errors.set(m, (errors.get(m) ?? 0) + 1); }
      }
    }
  }
  failed += rows.length - inserted;
  console.log(`RESTORE | ${key} | ${getTableName(table)} | ${rows.length} | ${inserted} |`);
  for (const [message, count] of errors) console.log(`RESTORE-ERROR | ${key} | ${count} | ${message}`);
}
console.log(`RESTORE rows not inserted: ${failed}`);
await pool.end();
process.exit(0);
