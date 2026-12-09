import { db } from "../db";
import { sql } from "drizzle-orm";
import { ADMIN_TENANT_ID } from "../tenant-constants";
import { getRevenueWorkspace } from "./revenue-idea-catalog";
import { SPARK_REPLIT_KNOWLEDGE } from "../../shared/spark-replit-business-programs";
import { redactObjectForStorage } from "../storage-helpers/pii-redaction-guard";

const OWNER_TENANT_ID = ADMIN_TENANT_ID;
const POINTER_NOTE =
  "Workspace created in project-assets/customer-revenue-launchpad. Five offer briefs, the first-proof runbook, and the report-only learning ledger are ready for owner review. This setup does not send outreach, create customers, collect payment, or start fulfillment.";

export type CustomerRevenueLaunchpadSeedResult = {
  projectId: number | null;
  created: boolean;
  pointerNoteCreated: boolean;
  skippedDueToConcurrentSeed: boolean;
};

/**
 * Idempotently provisions the owner-only Customer Revenue Launchpad project.
 * It creates no contacts, messages, payments, delivery work, or customer PII.
 */
export async function seedCustomerRevenueLaunchpad(
  database: Pick<typeof db, "transaction"> = db
): Promise<CustomerRevenueLaunchpadSeedResult> {
  return seedOwnerRevenueWorkspace("customer-revenue-launchpad", database);
}

export async function seedSparkReplitBusinessOpportunities(
  database: Pick<typeof db, "transaction"> = db
): Promise<CustomerRevenueLaunchpadSeedResult> {
  return seedOwnerRevenueWorkspace("spark-replit-income", database);
}

async function seedOwnerRevenueWorkspace(
  key: "customer-revenue-launchpad" | "spark-replit-income",
  database: Pick<typeof db, "transaction">
): Promise<CustomerRevenueLaunchpadSeedResult> {
  const workspace = getRevenueWorkspace(key);
  const PROJECT_NAME = workspace.parentProjectName;
  const DESCRIPTION = workspace.parentProjectDescription;
  const TAGS = workspace.parentProjectTags;
  const pointer = key === "customer-revenue-launchpad" ? POINTER_NOTE
    : "Five Spark + Replit business launch kits are ready in this project's revenue-idea cards. Read each brief and use Work on this idea to draft an internal working session. Demand and prices remain hypotheses; no outreach, customers, payments or fulfillment are activated. Source: project-assets/spark-replit-business-opportunities/README.md";
  return database.transaction(async (tx) => {
    // Projects has no tenant/name uniqueness constraint. Serialize this exact
    // seed so concurrent runs cannot each create a matching owner workspace.
    // Do not delay application boot when a sibling instance already owns it.
    const lockResult = await tx.execute(
      sql`SELECT pg_try_advisory_xact_lock(hashtext(${PROJECT_NAME})) AS acquired`
    );
    const lock = ((lockResult as any).rows || lockResult)[0];
    if (lock?.acquired !== true && lock?.acquired !== "t") {
      return {
        projectId: null,
        created: false,
        pointerNoteCreated: false,
        skippedDueToConcurrentSeed: true,
      };
    }

    const ownerResult = await tx.execute(sql`
      SELECT id
      FROM tenants
      WHERE id = ${OWNER_TENANT_ID}
      LIMIT 1
    `);
    const owner = ((ownerResult as any).rows || ownerResult)[0];
    if (!owner?.id) {
      throw new Error(`Refusing to seed launchpad: canonical owner tenant ${OWNER_TENANT_ID} does not exist`);
    }

    const existingResult = await tx.execute(sql`
      SELECT id
      FROM projects
      WHERE tenant_id = ${OWNER_TENANT_ID} AND name = ${PROJECT_NAME}
      ORDER BY id
    `);
    const existingRows = (existingResult as any).rows || existingResult;
    if (existingRows.length > 1) {
      throw new Error("Refusing to seed launchpad: duplicate owner projects already exist");
    }

    let projectId: number;
    let created = false;
    if (existingRows[0]?.id) {
      projectId = Number(existingRows[0].id);
    } else {
      const inserted = await tx.execute(sql`
        INSERT INTO projects (name, description, status, customer_name, customer_email, tags, tenant_id)
        VALUES (
          ${PROJECT_NAME},
          ${DESCRIPTION},
          'active',
          NULL,
          NULL,
          ${`{${TAGS.map((tag) => `"${tag}"`).join(",")}}`}::text[],
          ${OWNER_TENANT_ID}
        )
        RETURNING id
      `);
      const row = ((inserted as any).rows || inserted)[0];
      if (!row?.id) throw new Error("Launchpad project insert returned no id");
      projectId = Number(row.id);
      created = true;
    }

    const existingNotesResult = await tx.execute(sql`
      SELECT id
      FROM project_notes
      WHERE project_id = ${projectId} AND note = ${pointer}
      ORDER BY id
    `);
    const existingNotes = (existingNotesResult as any).rows || existingNotesResult;
    if (existingNotes.length > 1) {
      throw new Error("Refusing to seed launchpad: duplicate pointer notes already exist");
    }

    const pointerNoteCreated = existingNotes.length === 0;
    if (pointerNoteCreated) {
      await tx.execute(sql`
        INSERT INTO project_notes (project_id, note, author)
        VALUES (${projectId}, ${pointer}, 'seed-customer-revenue-launchpad')
      `);
    }

    const verification = await tx.execute(sql`
      SELECT id, customer_name, customer_email
      FROM projects
      WHERE id = ${projectId} AND tenant_id = ${OWNER_TENANT_ID}
    `);
    const verified = ((verification as any).rows || verification)[0];
    if (!verified || verified.customer_name !== null || verified.customer_email !== null) {
      throw new Error("Launchpad verification failed: missing project or customer fields are not NULL");
    }

    if (key === "spark-replit-income") {
      // Reusing the canonical project must preserve its folder/deep-link identity.
      // Add only required tags; retain any owner-added tags and other metadata.
      const requiredTags = `{${TAGS.map(tag => `"${tag}"`).join(",")}}`;
      await tx.execute(sql`
        UPDATE projects
        SET tags = ARRAY(
          SELECT DISTINCT tag FROM unnest(COALESCE(tags, '{}'::text[]) || ${requiredTags}::text[]) AS tag
        )
        WHERE id = ${projectId} AND tenant_id = ${OWNER_TENANT_ID}
          AND NOT (COALESCE(tags, '{}'::text[]) @> ${requiredTags}::text[])
      `);
      // The workspace transaction lock also serializes these owner-only titles.
      // This is deterministic reference ingestion, not model/embedding generation.
      const entries = JSON.stringify(redactObjectForStorage(SPARK_REPLIT_KNOWLEDGE).redacted);
      await tx.execute(sql`
        UPDATE agent_knowledge k
        SET content = e.content, updated_at = NOW(), embedding = NULL, embedding_vec = NULL
        FROM jsonb_to_recordset(${entries}::jsonb) AS e(title text, content text)
        WHERE k.tenant_id = ${OWNER_TENANT_ID} AND k.persona_id IS NULL
          AND k.title = e.title AND k.source = 'internal_capability'
          AND k.content IS DISTINCT FROM e.content
      `);
      await tx.execute(sql`
        INSERT INTO agent_knowledge (tenant_id, persona_id, title, content, category, priority, source)
        SELECT ${OWNER_TENANT_ID}, NULL, e.title, e.content, 'internal_capability', 1, 'internal_capability'
        FROM jsonb_to_recordset(${entries}::jsonb) AS e(title text, content text)
        WHERE NOT EXISTS (
          SELECT 1 FROM agent_knowledge k
          WHERE k.tenant_id = ${OWNER_TENANT_ID} AND k.persona_id IS NULL AND k.title = e.title
        )
      `);
    }

    return { projectId, created, pointerNoteCreated, skippedDueToConcurrentSeed: false };
  });
}