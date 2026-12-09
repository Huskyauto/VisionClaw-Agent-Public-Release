import { authFetch } from "./queryClient";

export interface LegionRecoveryBody {
  expectedSnapshot: string;
  confirmedPreviousServerStopped: boolean;
  confirmedLenovoStopped: boolean;
}
export interface LegionRecoveryReceipt {
  auditId: number;
  releasedRequestIds: number[];
  supervisorRestart: "requested" | "not_started";
}
export async function sendLegionRecoveryRequest(body: LegionRecoveryBody, timeoutMs = 45_000): Promise<LegionRecoveryReceipt> {
  // A missing edge header cannot prove non-delivery. Single physical POST,
  // including CSRF failure; the operator must inspect before another attempt.
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = performance.now() + timeoutMs;
  const unknown = new Error("Recovery outcome unconfirmed; inspect current state and last receipt before another action");
  const expire = () => { abort.abort(unknown); return unknown; };
  const active = () => {
    if (abort.signal.aborted || performance.now() >= deadline) throw expire();
  };
  const request = (async () => {
    const response = await authFetch("/api/admin/local-maintenance/recovery", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: abort.signal,
    }, active);
    active();
    const data = await response.json().catch(() => null);
    active();
    if (!response.ok) {
      const detail = typeof data?.error === "string"
        ? data.error.slice(0, 500) : "Recovery response did not confirm completion";
      throw new Error(`${response.status}: ${detail}`);
    }
    if (!Number.isSafeInteger(data?.auditId) || data.auditId <= 0 ||
        !Array.isArray(data.releasedRequestIds) ||
        !data.releasedRequestIds.every((id: unknown) => Number.isSafeInteger(id) && Number(id) > 0) ||
        !["requested", "not_started"].includes(data.supervisorRestart)) throw unknown;
    return data as LegionRecoveryReceipt;
  })();
  // Prevent unhandledRejection when timeout wins and abort rejects the in-flight request.
  request.catch(() => undefined);
  try {
    return await Promise.race([request, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(expire()), timeoutMs);
    })]);
  } finally { clearTimeout(timer); }
}
