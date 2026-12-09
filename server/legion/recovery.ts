export interface RecoveryRequest {
  expectedSnapshot: string;
  confirmedPreviousServerStopped: boolean;
  confirmedLenovoStopped: boolean;
}
export interface RecoveryReceipt {
  auditId: number;
  releasedRequestIds: number[];
}
export class LegionRecoveryRefused extends Error {}

interface Dependencies {
  stop(): Promise<void>;
  recover(expectedSnapshot: string): Promise<RecoveryReceipt>;
  restart(): boolean | void;
}

/** Explicit owner operation only. Attestations are operator evidence, not a
 * claim that this VM can inspect old instances on another host. */
export function createLegionRecovery(deps: Dependencies, stopTimeoutMs = 15_000) {
  let recovering = false;
  return {
    async execute(request: RecoveryRequest) {
      if (request.confirmedPreviousServerStopped !== true || request.confirmedLenovoStopped !== true)
        throw new LegionRecoveryRefused("Confirm earlier server instances and Lenovo inference stopped");
      if (!/^[a-f0-9]{64}$/.test(request.expectedSnapshot))
        throw new LegionRecoveryRefused("Inspect the current recovery snapshot first");
      if (recovering) throw new LegionRecoveryRefused("Recovery already in progress");
      recovering = true;
      const startedAt = performance.now();
      let stopSettled = false;
      const stop = Promise.resolve().then(() => deps.stop()).finally(() => { stopSettled = true; });
      try {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([stop, new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new LegionRecoveryRefused(
              "Server connection stop unconfirmed; locks retained")), stopTimeoutMs);
          })]);
        } finally { clearTimeout(timer); }
        if (performance.now() - startedAt >= stopTimeoutMs)
          throw new LegionRecoveryRefused("Server connection stop unconfirmed within deadline; locks retained");
        const receipt = await deps.recover(request.expectedSnapshot);
        try {
          if (deps.restart() === false) return { ...receipt, supervisorRestart: "not_started" as const };
          return { ...receipt, supervisorRestart: "requested" as const };
        } catch {
          // The transaction has committed. Never turn this into retry advice.
          return { ...receipt, supervisorRestart: "not_started" as const };
        }
      } finally {
        if (stopSettled) recovering = false;
        else void stop.then(() => { recovering = false; }, () => { recovering = false; });
      }
    },
  };
}
