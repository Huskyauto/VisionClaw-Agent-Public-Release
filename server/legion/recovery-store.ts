import { createHash } from "node:crypto";
import { LegionRecoveryRefused, type RecoveryReceipt } from "./recovery";
import { DIRECT_RESERVATION_KIND, RELAY_JOB_KIND } from "./spark-relay-contract";

interface Connection {
  query(text: string, values?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
  release(destroy?: boolean): void;
}
interface Pool { connect(): Promise<Connection> }
const AUDIT_KIND = "legion_owner_recovery";

/** Only called from the authenticated owner control, never from tool dispatch.
 * The existing physical-device advisory lock is shared with both transports. */
export function createLegionRecoveryStore(pool: Pool, environment: "production" | "development", timeoutMs = 15_000) {
  /** Bound the entire checkout/transaction/acknowledgement, not just server SQL.
   * Destroy on expiry; late completions cannot dispatch another statement. */
  async function transaction<T>(readOnly: boolean, action: (client: Pick<Connection, "query">) => Promise<T>): Promise<T> {
    let client: Connection | undefined;
    let expired = false, discarded = false, released = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = performance.now() + timeoutMs;
    const unknown = new Error("Recovery database outcome unconfirmed; inspect the saved recovery audit before another action");
    const release = (destroy: boolean) => {
      if (!client || released) return;
      released = true;
      try { client.release(destroy); }
      catch { console.warn("[legion-recovery] connection cleanup unconfirmed; operator inspection required"); }
    };
    const expire = () => { expired = true; release(true); return unknown; };
    const work = (async () => {
      client = await pool.connect();
      if (expired || performance.now() >= deadline) throw expire();
      const checked = { query: async (text: string, values?: unknown[]) => {
        if (expired || performance.now() >= deadline) throw expire();
        const result = await client!.query(text, values);
        if (expired || performance.now() >= deadline) throw expire();
        return result;
      } };
      try {
        await checked.query(readOnly ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN");
        await checked.query("SET LOCAL statement_timeout='5s'");
        if (!readOnly) await checked.query("SET LOCAL lock_timeout='2s'");
        const result = await action(checked);
        await checked.query("COMMIT");
        return result;
      } catch (primary) {
        if (!expired) {
          try { await checked.query("ROLLBACK"); }
          catch {
            discarded = true;
            console.warn("[legion-recovery] rollback unconfirmed; connection discarded, original failure retained");
          }
        }
        throw primary;
      } finally { release(discarded || expired); }
    })();
    try {
      return await Promise.race([work, new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(expire()), timeoutMs);
      })]);
    } finally { clearTimeout(timer); }
  }
  async function load(client: Pick<Connection, "query">, lock: boolean) {
    const identity = (await client.query(`SELECT holder,updated_at::text AS updated_at
      FROM legion_node_states WHERE tenant_id=1 AND environment=$1${lock ? " FOR UPDATE" : ""}`,
    [environment])).rows[0];
    if (!identity) throw new LegionRecoveryRefused("No existing connection identity to recover");
    const reservations = (await client.query(`SELECT id,kind,status,
      payload->>'environment' AS environment,payload->>'requestId' AS request_id,
      result IS NOT NULL AS has_result,started_at::text AS started_at FROM agent_jobs WHERE tenant_id=1
      AND kind IN ($1,$2) AND status IN ('relay_running','relay_claimed','relay_uncertain')
      ORDER BY id LIMIT 21${lock ? " FOR UPDATE" : ""}`,
    [DIRECT_RESERVATION_KIND, RELAY_JOB_KIND])).rows;
    if (reservations.length > 20) throw new LegionRecoveryRefused("Too many blocked requests; operator inspection required");
    const snapshot = createHash("sha256").update(JSON.stringify([environment, identity, reservations])).digest("hex");
    return { identity, reservations, snapshot };
  }
  return {
    async inspect() {
      return transaction(true, async client => {
        const state = await load(client, false);
        const audit = (await client.query(`SELECT id,created_at FROM agent_jobs
          WHERE tenant_id=1 AND kind=$1 AND payload->>'environment'=$2 ORDER BY id DESC LIMIT 1`,
        [AUDIT_KIND, environment])).rows[0];
        return { environment, snapshot: state.snapshot, identityHeld: state.identity.holder !== null,
          reservations: state.reservations.map(row => ({
            id: row.id as number, status: row.status as string, environment: row.environment as string,
            hasSavedResult: row.has_result === true,
          })),
          lastRecovery: audit ? { id: audit.id as number, createdAt: audit.created_at as string } : null };
      });
    },
    async recover(expectedSnapshot: string): Promise<RecoveryReceipt> {
      return transaction(false, async client => {
        const slot = await client.query("SELECT pg_try_advisory_xact_lock(872631,1) AS acquired");
        if (slot.rows[0]?.acquired !== true)
          throw new LegionRecoveryRefused("Lenovo admission is busy; locks retained");
        const state = await load(client, true);
        if (state.snapshot !== expectedSnapshot)
          throw new LegionRecoveryRefused("Connection or request changed; inspect again before recovery");
        if (state.reservations.some(row => row.status !== "relay_uncertain" || row.environment !== environment))
          throw new LegionRecoveryRefused("An active or other-environment request still needs reconciliation");
        if (state.reservations.some(row => row.has_result === true))
          throw new LegionRecoveryRefused("A saved result requires reconciliation before release");
        const ids = state.reservations.map(row => row.id as number);
        if (state.identity.holder === null && ids.length === 0)
          throw new LegionRecoveryRefused("No blocked state remains; do not repeat recovery");
        if (state.identity.holder !== null) {
          const cleared = await client.query(`UPDATE legion_node_states SET holder=NULL,updated_at=NOW()
            WHERE tenant_id=1 AND environment=$1 AND holder=$2 AND updated_at::text=$3`,
          [environment, state.identity.holder, state.identity.updated_at]);
          if (cleared.rowCount !== 1) throw new LegionRecoveryRefused("Connection identity changed; locks retained");
        }
        if (ids.length) {
          const released = await client.query(`UPDATE agent_jobs SET status='relay_released',
            rollback_note='Owner attested earlier server instances and Lenovo stopped; original outcome unknown',
            completed_at=NOW() WHERE tenant_id=1 AND id=ANY($1::int[])
            AND kind IN ($2,$3) AND payload->>'environment'=$4 AND status='relay_uncertain' RETURNING id`,
          [ids, DIRECT_RESERVATION_KIND, RELAY_JOB_KIND, environment]);
          if (released.rowCount !== ids.length) throw new LegionRecoveryRefused("Request changed; locks retained");
        }
        const audit = await client.query(`INSERT INTO agent_jobs
          (tenant_id,kind,status,payload,result,max_attempts,started_at,completed_at)
          VALUES (1,$1,'succeeded',$2::jsonb,$3::jsonb,1,NOW(),NOW()) RETURNING id`,
        [AUDIT_KIND, JSON.stringify({ environment, snapshot: expectedSnapshot }),
          JSON.stringify({ releasedRequestIds: ids, abandonedRequests: state.reservations,
            originalOutcome: "unknown",
            evidenceBasis: "owner-attested-prior-stop-and-current-supervisor-stop",
            generationSubmitted: false, encryptedIdentityPreserved: true })]);
        const auditId = audit.rows[0]?.id;
        if (!Number.isSafeInteger(auditId)) throw Error("Recovery audit unavailable");
        return { auditId, releasedRequestIds: ids };
      });
    },
  };
}
