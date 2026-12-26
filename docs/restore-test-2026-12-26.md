# Isolated backup restore test, 2026-12-26

**Result: FAIL as a stand-alone restore. PASS once stub tenant rows were added for messages.**

- Backup: `__admin-visionclaw-backup-2026-12-26T03-02-41.json`, Drive time 2026-12-26T03:03:12.870Z, 531,165,344 bytes, MD5 verified, owner-only access verified.
- Target: throwaway local PostgreSQL 16 cluster (not development, not production). Deleted afterwards, with the download.
- Schema: `drizzle-kit export` of `shared/schema.ts` (249 public tables after migrations), then `migrations/0095` to `0116`. Expected errors: 0112 objects already existed; 0099 rolled back because raw-SQL table `graph_memory` is absent.
- Elapsed: download, split and schema about 3 minutes; row import 58 seconds.

| Export key | Table | Expected | Inserted |
|---|---|---|---|
| personas | personas | 18 | 18 |
| conversations | conversations | 1228 | 1228 |
| messages | messages | 3964 | 0, then 3964 with stub tenants |
| memoryEntries | memory_entries | 8292 | 8292 |
| knowledge | agent_knowledge | 11813 | 11813 |
| settings | agent_settings | 1 | 1 |
| skills | skills | 57 | 57 |
| dailyNotes | daily_notes | 462 | 407 |
| providerKeys | provider_keys | 7 | 7 (keys redacted by design) |
| heartbeatTasks | heartbeat_tasks | 40 | 37 |
| heartbeatLogs | heartbeat_logs | 500 | 500 (export keeps the newest 500 only) |
| conversationTemplates | conversation_templates | 10 | 10 |
| customTools | custom_tools | 2 | 2 |
| experiments | experiments | 2 | 2 |
| deliveryLogs | delivery_logs | 115 | 115 (newest 200 only) |
| fileManifest | file_storage | 651 | 0 |

Errors, verbatim:

- messages (3964): `insert or update on table "messages" violates foreign key constraint "messages_tenant_id_tenants_id_fk"`
- daily_notes (55): `null value in column "tenant_id" of relation "daily_notes" violates not-null constraint`
- heartbeat_tasks (3): `null value in column "tenant_id" of relation "heartbeat_tasks" violates not-null constraint`
- file_storage (651): `null value in column "original_name" of relation "file_storage" violates not-null constraint`

Read test (app storage layer): conversation 1246 with 2 messages, memory entry 8309, persona 2 (Felix). All returned.

## What the backup cannot restore

1. No `tenants` table. Tenants 1, 7, 1228, 1420 and 1421 had to be stubbed.
2. No file contents; the file list alone cannot be loaded.
3. Only 16 record sets are exported, out of about 250 tables.
4. Provider keys are redacted; embeddings are not in the safe column projections.
5. Some daily notes and scheduled tasks carry no tenant and are rejected by the current schema.

## Addendum: fix brief v1.1, Section 1 (stopped, no re-run)

**Verdict: the clean restore stays FAIL. Stop condition reached.**

- The Dec 26 export has no tenant records. `getAllDataForExport()` in
  `server/storage.ts` has no tenants key, and the restore above had to stub
  tenants 1, 7, 1228, 1420 and 1421 for `messages`. An importer may not invent
  them, so this file cannot restore cleanly.
- The v1.1 brief describes the file-list failure as a missing table. The recorded
  error is different: `file_storage` rows were rejected because the export omits
  `original_name` (only id, filename, mimeType, size and createdAt are selected),
  so 0 of 651 ever loaded.
- The v1.0 importer was not retained. It was not rebuilt.
- Fixing this needs a change to the backup producer (tenant records and the
  missing required columns) and a new backup file. Daily notes and scheduled
  tasks without a tenant would also need a rule. Neither is in the v1.1 scope.

## v1.2: exporter fixed, clean restore re-run (development data)

**Verdict: PASS for a development export. A production export is not yet proven.**

- Changes: the export now includes `tenants` (credentials and access tokens are
  nulled) and every `file_storage` column except the bytes (adds `originalName`,
  `tenantId`, `storageKey`, `driveUrl`, `isPublic`).
- Source: a fresh export from the **development** database at
  2026-12-26T15:03:33Z, 438,160,941 bytes, MD5 `4fc5a9c3158860369700c18cbfaf0783`.
  It was not uploaded to Drive, so no production backup was rotated out.
- Target: a throwaway local PostgreSQL 16 with pgvector; deleted afterwards.
  Schema from `drizzle-kit export` plus `migrations/0095` to `0116`. The same two
  schema-step errors as before: 0099 (raw table `graph_memory` absent) and 0112
  (objects already exist). No manual step and no stand-in row.
- Importer: `scripts/restore-drill.ts`. Elapsed about 50 seconds.

| Export key | Expected | Inserted |
|---|---|---|
| tenants | 8 | 8 |
| personas | 18 | 18 |
| conversations | 393 | 393 |
| messages | 699 | 699 |
| memoryEntries | 822 | 822 |
| knowledge | 19712 | 19712 |
| settings | 1 | 1 |
| skills | 63 | 63 |
| dailyNotes | 61 | 61 |
| providerKeys | 8 | 8 |
| heartbeatTasks | 48 | 48 |
| heartbeatLogs | 15 | 15 |
| conversationTemplates | 10 | 10 |
| customTools | 0 | 0 |
| experiments | 0 | 0 |
| deliveryLogs | 180 | 180 |
| fileManifest | 619 | 619 |

Read test (app storage layer): conversation 3501 with 4 of 4 messages, memory
entry 5745 and persona Felix returned.

**Known gap for production** (read-only query, 2026-12-26): 55 `daily_notes` and
3 `heartbeat_tasks` rows have no tenant and will be rejected by the current
schema. Production had 17 tenants, 4,024 messages and 652 files, no message
without a tenant row and no file without a filename. Re-run the drill on the
first backup taken after publishing. File bytes are still not in the export.
