/** An item already reported in a digest is not repeated unless it changed. */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { ADMIN_TENANT_ID } from "../tenant-constants";

/** Forgotten after this long, so a new identical incident is not hidden forever. */
export const DEDUPE_MEMORY_DAYS = 30;

const STAMPS = /\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z?)?|(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} \w{3} \d{4}( \d{2}:\d{2})?/g;
const hash = (text: string) => createHash("sha256").update(text.replace(STAMPS, "").replace(/\s+/g, " ").trim()).digest("hex");

export interface DigestIdentity { itemKey: string; stateHash: string }
export const digestIdentity = (identity: string, state: string): DigestIdentity => ({ itemKey: hash(identity), stateHash: hash(state) });

export interface DeliveredStore {
  states(keys: string[]): Promise<Map<string, string>>;
  save(items: DigestIdentity[]): Promise<void>;
}

export const dbDeliveredStore: DeliveredStore = {
  async states(keys) {
    const { db } = await import("../db");
    const result: any = await db.execute(sql`SELECT item_key, state_hash FROM digest_delivered_items
      WHERE tenant_id = ${ADMIN_TENANT_ID} AND delivered_at > now() - make_interval(days => ${DEDUPE_MEMORY_DAYS})
        AND item_key IN (${sql.join(keys.map((k) => sql`${k}`), sql`, `)})`);
    return new Map((result.rows || result).map((r: any) => [r.item_key, r.state_hash]));
  },
  async save(items) {
    const { db } = await import("../db");
    for (const item of items) {
      await db.execute(sql`INSERT INTO digest_delivered_items (tenant_id, item_key, state_hash)
        VALUES (${ADMIN_TENANT_ID}, ${item.itemKey}, ${item.stateHash})
        ON CONFLICT (tenant_id, item_key) DO UPDATE SET state_hash = EXCLUDED.state_hash, delivered_at = now()`);
    }
  },
};

/** Fails open: if history cannot be read, everything is reported. */
export async function selectUnreported<T>(items: T[], identify: (item: T) => DigestIdentity, store: DeliveredStore = dbDeliveredStore) {
  const identified = items.map((item) => ({ item, id: identify(item) }));
  let seen = new Map<string, string>();
  try {
    if (identified.length) seen = await store.states(identified.map((x) => x.id.itemKey));
  } catch (error) {
    console.warn(`[digest-dedupe] history unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }
  const batch = new Set<string>();
  const fresh = identified.filter(({ id }) => {
    const key = id.itemKey + id.stateHash;
    if (seen.get(id.itemKey) === id.stateHash || batch.has(key)) return false;
    batch.add(key);
    return true;
  });
  return {
    items: fresh.map((x) => x.item),
    suppressed: items.length - fresh.length,
    markDelivered: () => store.save(fresh.map((x) => x.id)).catch((error) =>
      console.warn(`[digest-dedupe] could not record delivery: ${error instanceof Error ? error.message : String(error)}`)),
  };
}
