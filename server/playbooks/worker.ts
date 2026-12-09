import { createRunner } from "./runner";
import { repository } from "./store";
import { resolveRoute } from "./models";

let timer: ReturnType<typeof setInterval> | undefined;
let busy = false;
/** Dedicated durable queue in playbook_workspaces; no promises or local files
 * are authoritative. One bounded owner poll; CAS lease prevents multi-node work. */
export function startPlaybookWorker() {
  if (timer) return;
  const next = createRunner(repository, resolveRoute);
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { await next(1); }
    catch { console.warn("[playbooks] durable queue unavailable; no completion certified"); }
    finally { busy = false; }
  };
  timer = setInterval(tick, 10000);
  timer.unref();
}
