import { registerTools } from "../../registry";
import { playbookInspectionTool } from "./handlers";
registerTools([playbookInspectionTool]);
export { playbookInspectionDefinition } from "./definitions";
