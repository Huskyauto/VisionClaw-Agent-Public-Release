import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogTrigger, AlertDialogContent, AlertDialogHeader, AlertDialogTitle,
  AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from "@/components/ui/alert-dialog";

interface RecoveryStatus {
  capCents: number; heldCents: number; settledCents: number; remainingCents: number;
  day: string; paused: boolean; scope: string;
  routeStatus?: string;
  protectedWorkflows?: { workflow: string; heldCents: number; settledCents: number; recordedUsd: number | null }[];
  recentRoutes?: { id: number; provider: string; model: string; recordedAt: string }[];
  jobs: { id: number; kind: string; status: string; nextRunAt: string;
    renewSnapshot: string | null;
    recovery: { reason: string; attentionRequired: boolean } }[];
}
const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
export function ProjectRecoveryStatus() {
  const { tenant, isChecking } = useAuth();
  const owner = !isChecking && tenant?.id === 1 && tenant.isAdmin;
  const cache = useQueryClient();
  const [changing, setChanging] = useState(false);
  const [failure, setFailure] = useState("");
  const queryKey = ["/api/admin/project-recovery", tenant?.id];
  const { data, error, isLoading } = useQuery<RecoveryStatus>({
    queryKey, enabled: owner, refetchInterval: owner ? 60_000 : false,
    queryFn: async () => (await apiRequest("GET", "/api/admin/project-recovery")).json(),
  });
  if (!owner) return null; // Never render cached owner data to a later identity.
  const renew = async (job: RecoveryStatus["jobs"][number]) => {
    if (changing || !job.renewSnapshot) return;
    setChanging(true); setFailure("");
    try {
      const response = await apiRequest("POST", `/api/admin/project-recovery/${job.id}/renew`, { snapshot: job.renewSnapshot });
      const result = await response.json();
      if (result.renewed !== true || result.id !== job.id) throw new Error("Unconfirmed project renewal");
      await cache.invalidateQueries({ queryKey });
    } catch { setFailure("Project renewal was not confirmed. Its saved work has not been cleared; refresh before trying again."); }
    finally { setChanging(false); }
  };
  const toggle = async () => {
    if (!data || changing) return;
    setChanging(true); setFailure("");
    try {
      const response = await apiRequest("POST", "/api/admin/project-recovery/pause", { paused: !data.paused });
      const result = await response.json();
      if (result.paused !== !data.paused) throw new Error("Unconfirmed pause change");
      await cache.invalidateQueries({ queryKey });
    } catch { setFailure("The change was not confirmed. Current requests may still be running."); }
    finally { setChanging(false); }
  };
  return <Card data-testid="project-recovery-status">
    <CardHeader><CardTitle>Shared daily model budget and project recovery</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      {isLoading ? <p>Loading recovery status…</p> : error || !data ? <p role="alert">Recovery status is unavailable.</p> : <>
        <p>{dollars(data.remainingCents)} available of {dollars(data.capCents)} today.
          {" "}{dollars(data.heldCents)} reserved; {dollars(data.settledCents)} accounted usage. Resets at midnight UTC.</p>
        <p className="text-sm text-muted-foreground">{data.scope}</p>
        {data.protectedWorkflows?.map(item => <p key={item.workflow} className="text-sm">
          {item.workflow === "bwb-weekly" ? "Built With Bob weekly recap"
            : item.workflow === "daily-ai-insights" ? "Daily AI Insights"
            : item.workflow === "storefront-build-insights" ? "Storefront Build Insights contributions and reviews"
            : item.workflow === "owner-directed" ? "Authenticated owner-directed work"
            : item.workflow} — outside the $30 allowance:
          {" "}{dollars(item.heldCents)} covered requests reserved; {dollars(item.settledCents)} covered requests accounted.
          {" "}Recorded cost ledger: {item.recordedUsd === null ? "unavailable" : `$${item.recordedUsd.toFixed(4)}`}.
          {" "}Ledger and reservation totals overlap; do not add them.
        </p>)}
        <p>{data.paused ? "New covered model requests are paused." : "Covered model requests may run within their permissions; the shared cap applies to ordinary work."}
          {" "}Pausing does not cancel requests already sent.</p>
        <Button onClick={toggle} disabled={changing} variant="outline">
          {changing ? "Saving…" : data.paused ? "Resume covered requests" : "Pause covered requests"}
        </Button>
        <div className="text-sm">
          <p>Owner's recent adapter routes (not independent served-model verification):</p>
          {data.routeStatus === "recorded" ? data.recentRoutes?.length
            ? <ul>{data.recentRoutes.map(route => <li key={route.id}>{route.provider} — {route.model}</li>)}</ul>
            : <p>No route records in the last seven days.</p>
            : <p>Optional route history is unavailable; budget controls remain separate.</p>}
        </div>
        {data.jobs.length === 0 ? <p>No retained project-recovery records.</p> : <>
          <p className="text-xs text-muted-foreground">Up to 20 retained projects, with items needing attention first.</p>
          <ul className="space-y-2">{data.jobs.map(job => <li key={job.id}>
            {job.kind.replaceAll("_", " ")} — {job.status}; {job.recovery.reason.replaceAll("_", " ")}.
            {job.status === "pending" && !job.renewSnapshot && <> Next eligible: {new Date(job.nextRunAt).toLocaleString()}.</>}
            {job.recovery.attentionRequired && " Owner attention is needed."}
            {job.renewSnapshot && <AlertDialog>
              <AlertDialogTrigger asChild><Button variant="outline" disabled={changing}>Review processing renewal</Button></AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Renew this project's processing approval?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Allow this retained {job.kind.replaceAll("_", " ")} another 24 hours to continue.
                    Saved work, models and spending limits remain unchanged. This does not permit repeating uncertain operations.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep waiting</AlertDialogCancel>
                  <AlertDialogAction disabled={changing} onClick={() => void renew(job)}>Approve 24 more hours</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>}
          </li>)}</ul></>}
      </>}
      {failure && <p role="alert">{failure}</p>}
    </CardContent>
  </Card>;
}
