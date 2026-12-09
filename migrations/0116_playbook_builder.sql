-- Development schema only. Managed production schema is applied by owner Publish.
-- No existing rows require backfill. Rollback after disabling the feature:
-- DROP TABLE playbook_artifacts; DROP TABLE playbook_workspaces;
CREATE TABLE IF NOT EXISTS playbook_workspaces (
  tenant_id integer PRIMARY KEY REFERENCES tenants(id),
  state jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_playbook_workspaces_tenant ON playbook_workspaces(tenant_id);
CREATE TABLE IF NOT EXISTS playbook_artifacts (
  id text PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id),
  book_id text NOT NULL,
  sha256 text NOT NULL,
  data text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_playbook_artifacts_tenant_book ON playbook_artifacts(tenant_id, book_id);
