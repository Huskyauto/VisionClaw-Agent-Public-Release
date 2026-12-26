import { sql } from "drizzle-orm";
import { pgTable, serial, integer, text, boolean, timestamp, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core";

/** One durable entry per delegated task, scheduled slot or filed deliverable. */
export const taskLedger = pgTable("task_ledger", {
  id: serial("id").primaryKey(),
  tenantId: integer("tenant_id").notNull(),
  taskKey: text("task_key").notNull(),
  kind: text("kind").notNull(),
  ownerAgent: text("owner_agent").notNull(),
  dueAt: timestamp("due_at", { withTimezone: true }),
  status: text("status").notNull().default("assigned"),
  outputLink: text("output_link"),
  outputFileId: text("output_file_id"),
  verified: boolean("verified").notNull().default(false),
  fallbackAssembled: boolean("fallback_assembled").notNull().default(false),
  retryCount: integer("retry_count").notNull().default(0),
  missReason: text("miss_reason"),
  escalatedAt: timestamp("escalated_at", { withTimezone: true }),
  receipt: jsonb("receipt"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`now()`),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`now()`),
}, (t) => ({
  tenantKeyUnique: uniqueIndex("uidx_task_ledger_tenant_key").on(t.tenantId, t.taskKey),
  tenantCreatedIdx: index("idx_task_ledger_tenant_created").on(t.tenantId, t.createdAt),
}));

/** What the owner digest has already reported, so unchanged items are not repeated. */
export const digestDeliveredItems = pgTable("digest_delivered_items", {
  id: serial("id").primaryKey(),
  tenantId: integer("tenant_id").notNull(),
  itemKey: text("item_key").notNull(),
  stateHash: text("state_hash").notNull(),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }).notNull().default(sql`now()`),
}, (t) => ({
  tenantItemUnique: uniqueIndex("uidx_digest_delivered_tenant_item").on(t.tenantId, t.itemKey),
}));
