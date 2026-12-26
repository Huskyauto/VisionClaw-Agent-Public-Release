import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";

interface ToolRequest {
  id: number; tenantId: number; toolName: string; conversationId: number | null; runId: number | null;
  args: Record<string, unknown>; status: string; requestedAt: string; expiresAt: string | null;
  decidedBy: string | null; decidedAt: string | null; usedAt: string | null;
}
const URL = "/api/admin/tool-approvals";
// Server timestamps arrive as UTC instants; show them in the owner's local time.
const when = (value: string | null) => value ? new Date(value).toLocaleString() : "-";

function RequestCard({ request }: { request: ToolRequest }) {
  const decide = useMutation({
    retry: false,
    mutationFn: async (approved: boolean) =>
      (await apiRequest("POST", `${URL}/${request.id}/decision`, { approved })).json(),
    // The list is re-read from the server; a row is never removed optimistically.
    onSettled: () => queryClient.invalidateQueries({ queryKey: [URL] }),
  });
  const pending = request.status === "pending";
  return (
    <li className="space-y-2 rounded-md border p-4" data-testid={`tool-request-${request.id}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium">#{request.id} · {request.toolName}</h3>
        <span className="text-sm capitalize" data-testid={`tool-request-status-${request.id}`}>
          {request.status}{request.usedAt ? " · used" : ""}
        </span>
      </div>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-3 text-sm">
        {JSON.stringify(request.args, null, 2)}
      </pre>
      <p className="text-sm text-muted-foreground">
        Tenant {request.tenantId} · thread {request.conversationId ?? "-"} · run {request.runId ?? "none"} ·
        asked {when(request.requestedAt)} · expires {when(request.expiresAt)}
      </p>
      {request.decidedAt && (
        <p className="text-sm text-muted-foreground">
          Decided by {request.decidedBy ?? "-"} on {when(request.decidedAt)}
          {request.usedAt ? `; used ${when(request.usedAt)}` : ""}
        </p>
      )}
      {pending && (
        <div className="flex gap-2">
          <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate(true)}
            data-testid={`button-approve-${request.id}`}>Approve</Button>
          <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate(false)}
            data-testid={`button-reject-${request.id}`}>Reject</Button>
        </div>
      )}
      {decide.error && <p role="alert" className="text-sm text-destructive">{(decide.error as Error).message}</p>}
    </li>
  );
}

export default function AdminToolApprovalsPage() {
  const list = useQuery<{ requests: ToolRequest[] }>({ queryKey: [URL], refetchInterval: 10_000, staleTime: 0 });
  const requests = list.data?.requests ?? [];
  const pending = requests.filter(r => r.status === "pending");
  const decided = requests.filter(r => r.status !== "pending");
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-6 p-6">
        <header>
          <h1 className="text-2xl font-semibold">Tool Approvals</h1>
          <p className="text-sm text-muted-foreground">
            Spending actions and shell commands Felix has asked for from an API thread. An approval allows that exact call once,
            in that thread. Felix does not resume by itself; ask him to repeat the call.
          </p>
        </header>
        {list.isError && <p role="alert" className="text-sm text-destructive">Requests could not be loaded.</p>}
        <section className="space-y-3">
          <h2 className="font-medium">Waiting for you</h2>
          {!list.isLoading && !list.isError && pending.length === 0 && <p className="text-sm text-muted-foreground">Nothing is waiting.</p>}
          <ul className="space-y-3">{pending.map(r => <RequestCard key={r.id} request={r} />)}</ul>
        </section>
        <section className="space-y-3">
          <h2 className="font-medium">History</h2>
          <ul className="space-y-3">{decided.map(r => <RequestCard key={r.id} request={r} />)}</ul>
        </section>
      </div>
    </div>
  );
}
