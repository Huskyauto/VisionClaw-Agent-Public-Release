/** Narrow, idempotent development provisioning; never runs a full persona seed. */
import { seedSparkReplitBusinessOpportunities } from "../server/lib/customer-revenue-launchpad-seed";
import { ensureOpportunityCatalog } from "../server/lib/income-opportunities";
import { ADMIN_TENANT_ID } from "../server/tenant-constants";

if (process.env.NODE_ENV === "production") throw Error("Use the normal authorized application startup in production");
try {
  const result = await seedSparkReplitBusinessOpportunities();
  if (result.skippedDueToConcurrentSeed) throw Error("Another startup holds the workspace lock; provisioning is not confirmed");
  await ensureOpportunityCatalog(ADMIN_TENANT_ID);
  console.log("[spark-replit-business] provisioned owner workspace and opportunity catalog", result);
  process.exit(0);
} catch (error) {
  console.error("[spark-replit-business] provisioning failed", error);
  process.exit(1);
}
