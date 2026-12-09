// A distinct trusted owner executable, not a flag accepted by generic renders.
import { ADMIN_TENANT_ID } from "../server/tenant-constants";
import { withTenantContext } from "../server/lib/tenant-context";
import { withProtectedWorkflowQuota } from "../server/lib/protected-workflow-quota";
import { runBwbGithubCli } from "./bwb-render-github";

void withTenantContext({ tenantId: ADMIN_TENANT_ID, source: "background-job" }, () =>
  withProtectedWorkflowQuota("bwb-weekly", runBwbGithubCli));
