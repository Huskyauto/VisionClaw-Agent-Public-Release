import { pool } from "../db";
import { createLegionRecovery, LegionRecoveryRefused } from "./recovery";
import { createLegionRecoveryStore } from "./recovery-store";
import { legionBackgroundEnabled, legionProduction, startLegionSupervisor, stopLegionForOwnerRecovery } from "./runtime";

const store = createLegionRecoveryStore(pool, legionProduction() ? "production" : "development");
const recovery = createLegionRecovery({
  stop: stopLegionForOwnerRecovery,
  recover: snapshot => store.recover(snapshot),
  restart: () => startLegionSupervisor({ warmup: false }),
});
export const legionRecoveryControl = {
  async inspect() {
    return { ...await store.inspect(), configured: legionBackgroundEnabled() };
  },
  execute: (request: Parameters<typeof recovery.execute>[0]) => {
    if (!legionBackgroundEnabled())
      throw new LegionRecoveryRefused("Recovery requires the existing original-project background configuration");
    return recovery.execute(request);
  },
};
