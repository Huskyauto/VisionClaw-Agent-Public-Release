import { sql } from "drizzle-orm";
import { db } from "../db";
import { emptyWorkspace, type PlaybookWorkspace } from "../../shared/playbooks";
import { owner, PlaybookError, shaBytes } from "./core";

export interface ArtifactBytes { id: string; bookId: string; data: Buffer; sha256: string }
export interface Repository {
  update<T>(tenant: number, fn: (state: PlaybookWorkspace) => T,
    artifact?: ArtifactBytes): Promise<T>;
  artifact(tenant: number, bookId: string, id: string): Promise<ArtifactBytes>;
}
/** Dedicated table, transaction lock and explicit tenant filters on every access.
 * No generic files, vector index, static uploads or agent-memory transport. */
export const repository: Repository = {
  async update(tenant, fn, artifact) {
    owner(tenant);
    return db.transaction(async tx => {
      await tx.execute(sql`SET LOCAL statement_timeout = '8s'`);
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`playbooks:${tenant}`}))`);
      const result: any = await tx.execute(sql`SELECT state FROM playbook_workspaces WHERE tenant_id=${tenant}`);
      const state = result.rows[0]?.state ?? emptyWorkspace();
      const before = JSON.stringify(state);
      if (state.version !== 1 || !Array.isArray(state.books)) throw new PlaybookError("Invalid stored workspace", 500);
      const value = fn(state);
      const json = JSON.stringify(state);
      if (Buffer.byteLength(json) > 16 * 1024 * 1024)
        throw new PlaybookError("Workspace retention capacity reached; retained evidence was not removed");
      if (artifact) {
        if (shaBytes(artifact.data) !== artifact.sha256 || artifact.data.length > 8 * 1024 * 1024)
          throw new PlaybookError("Artifact identity or size validation failed", 500);
        await tx.execute(sql`INSERT INTO playbook_artifacts(id,tenant_id,book_id,sha256,data)
          VALUES(${artifact.id},${tenant},${artifact.bookId},${artifact.sha256},${artifact.data.toString("base64")})`);
      }
      if (before !== json) await tx.execute(sql`INSERT INTO playbook_workspaces(tenant_id,state) VALUES(${tenant},${json}::jsonb)
        ON CONFLICT(tenant_id) DO UPDATE SET state=EXCLUDED.state,updated_at=now()`);
      return structuredClone(value);
    });
  },
  async artifact(tenant, bookId, id) {
    owner(tenant);
    const result: any = await db.execute(sql`SELECT data,sha256 FROM playbook_artifacts
      WHERE tenant_id=${tenant} AND book_id=${bookId} AND id=${id}`);
    const row = result.rows[0];
    if (!row) throw new PlaybookError("Export not found", 404);
    const data = Buffer.from(row.data, "base64");
    if (shaBytes(data) !== row.sha256) throw new PlaybookError("Stored export failed integrity verification", 500);
    return { id, bookId, data, sha256: row.sha256 };
  },
};
