import type { ToolDefinition } from "../../types";
export const playbookInspectionDefinition: ToolDefinition = {
  type: "function", function: {
    name: "inspect_playbook_package",
    description: "Felix interactive owner chat only: inspect an exact owner-granted playbook package summary. Requires bookId/exportId/SHA/grantId from owner. No raw source, outputs, edits, runs, approval or installation. Missing/stale/revoked grant refuses; never substitute file access.",
    parameters: { type: "object", properties: {
      bookId: { type: "string", format: "uuid" }, exportId: { type: "string", format: "uuid" },
      sha256: { type: "string", pattern: "^[a-f0-9]{64}$" }, grantId: { type: "string", format: "uuid" },
    }, required: ["bookId", "exportId", "sha256", "grantId"], additionalProperties: false },
  },
};
