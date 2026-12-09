import { sql } from "drizzle-orm";
import { ADMIN_TENANT_ID } from "../tenant-constants";
import { PROTECTED_LEDGER_PATTERN } from "./protected-workflow-quota";
import type { OwnerSpendNotice, SpendNoticeRow } from "./owner-spend-notices";

// Same inert-state storage convention as Spark relay alerts. Never runnable work.
const KIND = "owner_spend_notice";
interface Executor { execute(query: ReturnType<typeof sql>): Promise<any> }
interface Database extends Executor {
  transaction<T>(fn: (tx: Executor) => Promise<T>): Promise<T>;
}
function rows(result: any): any[] {
  const value = result?.rows ?? result;
  if (!Array.isArray(value)) throw Error("Invalid owner spend query result");
  return value;
}

export function createOwnerSpendNoticeStore(db: Database) {
  return {
    async observe(now: Date): Promise<SpendNoticeRow[]> {
      const midnight = new Date(now);
      midnight.setUTCHours(0, 0, 0, 0);
      const yesterday = new Date(midnight.getTime() - 86_400_000);
      return db.transaction(async tx => {
        await tx.execute(sql`SET LOCAL statement_timeout = '5000ms'`);
        // Explicit owner tenant, including trusted protected-quota attribution.
        // Ledger created_at is timestamp WITHOUT timezone; bind ISO UTC explicitly.
        const result = await tx.execute(sql`
          WITH periods(name, start_at, end_at) AS (VALUES
            ('yesterday', ${yesterday.toISOString()}::timestamp, ${midnight.toISOString()}::timestamp),
            ('today', ${midnight.toISOString()}::timestamp, ${now.toISOString()}::timestamp),
            ('last-hour', ${new Date(now.getTime() - 3_600_000).toISOString()}::timestamp, ${now.toISOString()}::timestamp),
            ('prior-hour', ${new Date(now.getTime() - 7_200_000).toISOString()}::timestamp,
              ${new Date(now.getTime() - 3_600_000).toISOString()}::timestamp)
          )
          SELECT p.name AS period, COALESCE(NULLIF(BTRIM(l.tool_name),''),'unattributed') AS adapter, COALESCE(NULLIF(l.model,''),'unattributed') AS model,
            CASE WHEN l.operation ~ ${PROTECTED_LEDGER_PATTERN}
              THEN split_part(split_part(l.operation,'|',1),'/',2) ELSE 'ordinary' END AS workflow,
            SUM(l.cost_usd::numeric)::text AS dollars, COUNT(*)::int AS calls
          FROM agent_cost_ledger l JOIN periods p
            ON l.created_at >= p.start_at AND l.created_at < p.end_at
          WHERE l.tenant_id = ${ADMIN_TENANT_ID}
          GROUP BY 1,2,3,4
        `);
        return rows(result);
      });
    },
    async claim(notice: OwnerSpendNotice): Promise<boolean> {
      return db.transaction(async tx => {
        await tx.execute(sql`SET LOCAL statement_timeout = '5000ms'`);
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`owner-spend-notice:${ADMIN_TENANT_ID}`}))`);
        const prior = rows(await tx.execute(sql`
          SELECT id FROM agent_jobs WHERE tenant_id=${ADMIN_TENANT_ID} AND kind=${KIND}
            AND payload->>'key'=${notice.key} LIMIT 1
        `));
        if (prior.length) return false;
        await tx.execute(sql`
          INSERT INTO agent_jobs (tenant_id,kind,status,payload,max_attempts)
          VALUES (${ADMIN_TENANT_ID},${KIND},'relay_worker',
            ${JSON.stringify({ ...notice, outcome: "claimed" })}::jsonb,1)
        `);
        return true;
      });
    },
    async finish(key: string, outcome: "verified" | "uncertain"): Promise<void> {
      await db.transaction(async tx => {
        await tx.execute(sql`SET LOCAL statement_timeout = '5000ms'`);
        const updated = rows(await tx.execute(sql`
          UPDATE agent_jobs SET payload=jsonb_set(payload,'{outcome}',${JSON.stringify(outcome)}::jsonb)
          WHERE tenant_id=${ADMIN_TENANT_ID} AND kind=${KIND}
            AND payload->>'key'=${key} AND payload->>'outcome'='claimed' RETURNING id
        `));
        if (updated.length !== 1) throw Error("Owner spend notice receipt was not persisted");
      });
    },
  };
}
