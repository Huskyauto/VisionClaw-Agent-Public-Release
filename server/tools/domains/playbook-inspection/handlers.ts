import { defineTool } from "../../define-tool";
import { playbookInspectionDefinition } from "./definitions";
export const playbookInspectionTool = defineTool(playbookInspectionDefinition, async (args, ctx) => {
  const { inspectForFelix } = await import("../../../playbooks/inspection-agent");
  return inspectForFelix(args, ctx);
});
