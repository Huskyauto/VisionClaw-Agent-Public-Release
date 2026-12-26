import { registerTools } from "../../registry";
import { agentHubDomainTools } from "./handlers";

registerTools(agentHubDomainTools);

export { agentHubDefinition } from "./definitions";
