import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { sendLegionRecoveryRequest } from "@/lib/legion-recovery-request";

interface Snapshot {
  snapshot: string;
  environment: string;
  configured: boolean;
  identityHeld: boolean;
  reservations: { id: number; status: string; environment: string; hasSavedResult: boolean }[];
  lastRecovery: { id: number; createdAt: string } | null;
}
interface Receipt {
  auditId: number;
  releasedRequestIds: number[];
  supervisorRestart: "requested" | "not_started";
}
const URL = "/api/admin/local-maintenance/recovery";

/** Rendered only inside the owner-only maintenance panel. No native prompts,
 * automatic retries, inference submission, or credentials in the browser. */
export function LegionRecoveryControl() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [serverStopped, setServerStopped] = useState(false);
  const [lenovoStopped, setLenovoStopped] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const inspect = useMutation({
    retry: false,
    mutationFn: async () => (await apiRequest("GET", URL)).json() as Promise<Snapshot>,
    onMutate: () => { setSnapshot(null); setServerStopped(false); setLenovoStopped(false); },
    onSuccess: setSnapshot,
  });
  const recover = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!snapshot || !serverStopped || !lenovoStopped) throw Error("Complete both shutdown checks first");
      return sendLegionRecoveryRequest({
        expectedSnapshot: snapshot.snapshot,
        confirmedPreviousServerStopped: true,
        confirmedLenovoStopped: true,
      });
    },
    onSettled: () => {
      // Even an HTTP error could follow a commit. Require a new inspection.
      setSnapshot(null); setServerStopped(false); setLenovoStopped(false);
      void queryClient.invalidateQueries({ queryKey: ["/api/admin/local-maintenance"] });
    },
    onSuccess: setReceipt,
  });
  const busy = inspect.isPending || recover.isPending;
  const error = recover.error ?? inspect.error;
  const blocked = snapshot && (snapshot.identityHeld || snapshot.reservations.length > 0);
  const unsafe = snapshot?.reservations.some(row =>
    row.status !== "relay_uncertain" || row.environment !== snapshot.environment || row.hasSavedResult);
  return <section className="space-y-3 rounded-md border p-3.5" aria-label="Lenovo connection recovery">
    <h3 className="text-sm font-medium">Recover a blocked Lenovo connection</h3>
    <p className="text-sm text-muted-foreground">
      For an inspected abandoned connection only. This is not a model test and does not repeat old work.
      Releasing the locks lets already-configured routine work resume.
    </p>
    <Button type="button" variant="outline" disabled={busy}
      onClick={() => { recover.reset(); inspect.mutate(); }}>
      {inspect.isPending ? "Inspecting…" : "Inspect recovery state"}
    </Button>
    {error && <p role="alert" className="text-sm text-destructive">
      {error.message} Read the current state and last receipt before another recovery attempt.
    </p>}
    {receipt && <p role="status" className="text-sm">
      Recovery receipt {receipt.auditId} saved. Original inference outcome remains unknown.
      {receipt.supervisorRestart === "requested"
        ? " Connection restart requested without model warmup; readiness is not yet verified."
        : " Connection restart did not start; inspect before taking further action."}
    </p>}
    {snapshot && <div className="space-y-3 text-sm">
      <p>{snapshot.environment} · identity {snapshot.identityHeld ? "held" : "not held"} ·
        {" "}{snapshot.reservations.length} blocked or active reservation(s).
        {!snapshot.configured && " Background connection is disabled; recovery will not enable it."}</p>
      {snapshot.lastRecovery && <p>Last saved recovery receipt: {snapshot.lastRecovery.id} ·
        {" "}{new Date(snapshot.lastRecovery.createdAt).toLocaleString()}</p>}
      {!!snapshot.reservations.length && <ul className="list-disc pl-5">
        {snapshot.reservations.map(row => <li key={row.id}>
          Request {row.id}: {row.status} · {row.environment}
        </li>)}
      </ul>}
      {unsafe ? <p className="text-destructive">Active work, another environment, or a saved result must be reconciled first.
        Recovery is not permitted.</p> : blocked ? <fieldset className="space-y-3">
        <legend className="font-medium">Independent shutdown confirmation</legend>
        <p className="text-muted-foreground">
          This server cannot prove another VM has stopped. Confirm using an actual shutdown record or
          process inspection—not an old timestamp, a missing log, or this checklist itself.
          If you cannot verify either item, leave it unchecked.
        </p>
        <label className="flex min-h-11 items-start gap-3">
          <input className="mt-1" type="checkbox" checked={serverStopped} disabled={busy}
            onChange={event => setServerStopped(event.target.checked)} />
          I independently confirmed all earlier server instances that could own this connection have stopped.
        </label>
        <label className="flex min-h-11 items-start gap-3">
          <input className="mt-1" type="checkbox" checked={lenovoStopped} disabled={busy}
            onChange={event => setLenovoStopped(event.target.checked)} />
          I confirmed the old Lenovo inference stopped and checked for a saved result or checkpoint.
        </label>
        <Button type="button" variant="destructive"
          disabled={busy || !snapshot.configured || !serverStopped || !lenovoStopped}
          onClick={() => { setReceipt(null); recover.mutate(); }}>
          {recover.isPending ? "Recovering…" : "Recover this inspected connection"}
        </Button>
      </fieldset> : <p>No blocked state remains. Do not run recovery again.</p>}
    </div>}
  </section>;
}
