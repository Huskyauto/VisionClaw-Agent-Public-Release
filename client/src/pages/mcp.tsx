import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest, getAuthIdentityVersion } from "@/lib/queryClient";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { AlertCircle, CheckCircle2, ExternalLink, Plus, Trash2, RefreshCw, Loader2, Server, Wrench, Power, PowerOff, Plug, ShieldCheck, Unplug } from "lucide-react";

const serversKey = ["/api/mcp/servers"] as const;
const toolsKey = ["/api/mcp/tools"] as const;
const oauthStatusEndpoint = "/api/mcp/tubealfred/oauth/status";
const oauthStartEndpoint = "/api/mcp/tubealfred/oauth/start";
const oauthCompleteEndpoint = "/api/mcp/tubealfred/oauth/complete";
const oauthConnectionEndpoint = "/api/mcp/tubealfred/oauth/connection";

type TubeAlfredStatus = {
  connectionMethod?: "oauth" | "api_key" | null;
  connected: boolean;
  serverId: number | null;
  enabled: boolean;
  usageAllowed: boolean;
  usageReason: string;
  revocationPending?: boolean;
};

// OAuth callback query parameters are removed before any request is sent. This
// module-level guard also prevents a StrictMode effect replay from exchanging
// the same authorization code twice.
let tubeAlfredCallbackExecution: Promise<string | null> | null = null;
let tubeAlfredCallbackFailure: string | null = null;
let tubeAlfredCallbackState: string | null = null;

function isTubeAlfredStatus(value: unknown): value is TubeAlfredStatus {
  if (!value || typeof value !== "object") return false;
  const status = value as Partial<TubeAlfredStatus>;
  return typeof status.connected === "boolean"
    && (typeof status.serverId === "number" || status.serverId === null)
    && typeof status.enabled === "boolean"
    && typeof status.usageAllowed === "boolean"
    && typeof status.usageReason === "string"
    && (status.revocationPending === undefined || typeof status.revocationPending === "boolean")
    && (!status.enabled || status.connected)
    && (!status.usageAllowed || (status.connected && status.enabled));
}

function invalidateMcpData() {
  queryClient.invalidateQueries({ queryKey: [oauthStatusEndpoint] });
  queryClient.invalidateQueries({ queryKey: serversKey });
  queryClient.invalidateQueries({ queryKey: toolsKey });
}

function safeTubeAlfredAuthorizationUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:"
      || url.origin !== "https://tubealfred.com"
      || url.pathname !== "/oauth/authorize"
      || url.username
      || url.password
      || url.hash) return null;
    return url.href;
  } catch {
    return null;
  }
}

interface McpServer {
  id: number;
  name: string;
  description: string;
  serverUrl: string;
  authType: string;
  authToken: string | null;
  enabled: boolean;
  toolCount: number;
  lastConnected: string | null;
  createdAt: string;
}

interface McpTool {
  serverId: number;
  serverName: string;
  name: string;
  description: string;
}

export default function McpPage() {
  const { toast } = useToast();
  const { token, isChecking, isReplitAuth, tenant } = useAuth();
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [serverUrl, setServerUrl] = useState("");
  const [authType, setAuthType] = useState("none");
  const [authToken, setAuthToken] = useState("");
  const [oauthError, setOauthError] = useState(tubeAlfredCallbackFailure || "");
  const [disconnectNotice, setDisconnectNotice] = useState("");
  const [callbackPending, setCallbackPending] = useState(false);
  const callbackHandledRef = useRef(false);
  const pendingCallbackRef = useRef<{ state: string; data: { code: string; state: string } | { error: string; state: string } } | null>(null);
  const authenticated = !!token || isReplitAuth;
  const owner = tenant?.id === 1 && tenant.isAdmin === true;
  const identityKey = `${getAuthIdentityVersion()}:${tenant?.id ?? "none"}:${isReplitAuth ? "replit" : "session"}`;
  const authorized = authenticated && owner && !isChecking;

  const { data: servers = [], isLoading, isError: serversError, refetch: retryServers } = useQuery<McpServer[]>({
    queryKey: [...serversKey, identityKey],
    enabled: authorized,
    queryFn: async () => (await apiRequest("GET", serversKey[0])).json(),
    refetchInterval: 30000,
  });

  const { data: tools = [], isError: toolsError, refetch: retryTools } = useQuery<McpTool[]>({
    queryKey: [...toolsKey, identityKey],
    enabled: authorized,
    queryFn: async () => (await apiRequest("GET", toolsKey[0])).json(),
    refetchInterval: 30000,
  });

  const statusQuery = useQuery<TubeAlfredStatus>({
    queryKey: [oauthStatusEndpoint, identityKey],
    enabled: authorized,
    queryFn: async () => {
      const result: unknown = await (await apiRequest("GET", oauthStatusEndpoint)).json();
      if (!isTubeAlfredStatus(result)) throw new Error("TubeAlfred returned an unreadable connection status.");
      return result;
    },
  });

  const startOauthMutation = useMutation({
    mutationFn: async () => {
      const result: unknown = await (await apiRequest("POST", oauthStartEndpoint)).json();
      if (!result || typeof result !== "object" || typeof (result as { authorizationUrl?: unknown }).authorizationUrl !== "string") {
        throw new Error("TubeAlfred did not provide a valid sign-in link.");
      }
      const authorizationUrl = safeTubeAlfredAuthorizationUrl((result as { authorizationUrl: string }).authorizationUrl);
      if (!authorizationUrl) throw new Error("The TubeAlfred sign-in link was not trusted. Please retry.");
      return authorizationUrl;
    },
    onSuccess: (authorizationUrl) => window.location.assign(authorizationUrl),
    onError: () => setOauthError("Could not start TubeAlfred sign-in. Please retry."),
    onSettled: invalidateMcpData,
  });

  const disconnectMutation = useMutation({
    mutationFn: async () => {
      const result: unknown = await (await apiRequest("DELETE", oauthConnectionEndpoint)).json();
      if (!result || typeof result !== "object"
        || (result as { success?: unknown }).success !== true
        || typeof (result as { revocationPending?: unknown }).revocationPending !== "boolean") {
        throw new Error("TubeAlfred did not confirm disconnection.");
      }
      return result as { success: true; revocationPending: boolean };
    },
    onSuccess: (result) => {
      setOauthError("");
      setDisconnectNotice(result.revocationPending
        ? "Your connection is removed here. TubeAlfred has not confirmed remote revocation yet; that revocation is still pending."
        : "Your TubeAlfred connection has been disconnected.");
    },
    onError: () => setOauthError("Could not disconnect TubeAlfred. Please retry."),
    onSettled: invalidateMcpData,
  });

  useEffect(() => {
    if (callbackHandledRef.current || !window.location.search) return;
    const params = new URLSearchParams(window.location.search);
    const oauthMarkers = params.getAll("oauth");
    if (!oauthMarkers.includes("tubealfred")) return;
    callbackHandledRef.current = true;

    const codes = params.getAll("code");
    const states = params.getAll("state");
    const errors = params.getAll("error");
    const cleanUrl = new URL(window.location.href);
    ["oauth", "code", "state", "error", "error_description"].forEach((key) => cleanUrl.searchParams.delete(key));
    window.history.replaceState(window.history.state, "", `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`);

    const validMarker = oauthMarkers.length === 1 && oauthMarkers[0] === "tubealfred";
    const validCodeCallback = validMarker && codes.length === 1 && states.length === 1 && errors.length === 0 && !!codes[0] && !!states[0];
    const validErrorCallback = validMarker && errors.length === 1 && states.length === 1 && codes.length === 0 && !!errors[0] && !!states[0];
    if (!validCodeCallback && !validErrorCallback) {
      const message = "TubeAlfred returned an incomplete sign-in response. Please try signing in again.";
      tubeAlfredCallbackFailure = message;
      setOauthError(message);
      return;
    }

    const callbackData = validCodeCallback
      ? { code: codes[0], state: states[0] }
      : { error: errors[0], state: states[0] };
    pendingCallbackRef.current = { state: states[0], data: callbackData };
  }, []);

  useEffect(() => {
    const pendingCallback = pendingCallbackRef.current;
    if (!pendingCallback || isChecking) return;
    pendingCallbackRef.current = null;
    if (!authorized) {
      const message = "TubeAlfred returned a sign-in response, but this page needs the owner account. Sign in again to reconnect.";
      tubeAlfredCallbackFailure = message;
      setOauthError(message);
      return;
    }

    const callbackState = pendingCallback.state;
    if (tubeAlfredCallbackState !== callbackState) {
      tubeAlfredCallbackState = callbackState;
      tubeAlfredCallbackExecution = null;
    }
    setCallbackPending(true);
    if (!tubeAlfredCallbackExecution) {
      tubeAlfredCallbackExecution = (async () => {
        try {
          const response = await apiRequest("POST", oauthCompleteEndpoint, pendingCallback.data);
          const result: unknown = await response.json();
          if (!response.ok || !result || typeof result !== "object"
              || (result as { success?: unknown }).success !== true
              || !Number.isSafeInteger((result as { serverId?: unknown }).serverId)) {
            throw new Error("TubeAlfred did not confirm the connection");
          }
          if ((result as { discoveryPending?: unknown }).discoveryPending === true) {
            setDisconnectNotice("Signed in to TubeAlfred. Tool discovery needs another attempt; use Refresh All. Transcript requests can use the saved connection.");
          }
          tubeAlfredCallbackFailure = null;
          return null;
        } catch {
          return "TubeAlfred sign-in could not be completed. Please retry.";
        } finally {
          invalidateMcpData();
        }
      })();
    }
    void tubeAlfredCallbackExecution.then((failure) => {
      tubeAlfredCallbackFailure = failure;
      setOauthError(failure || "");
      setCallbackPending(false);
    });
  }, [authorized, isChecking]);

  const addMutation = useMutation({
    mutationFn: () => apiRequest("POST", "/api/mcp/servers", {
      name, description, serverUrl, authType, authToken: authToken || undefined,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/mcp/servers"] });
      toast({ title: "MCP server added" });
      setShowAdd(false);
      setName(""); setDescription(""); setServerUrl(""); setAuthType("none"); setAuthToken("");
    },
    onError: (err: any) => toast({ title: "Failed", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/mcp/servers/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/mcp/servers"] });
      queryClient.invalidateQueries({ queryKey: ["/api/mcp/tools"] });
      toast({ title: "Server removed" });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) =>
      apiRequest("POST", `/api/mcp/servers/${id}/toggle`, { enabled }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/mcp/servers"] }),
  });

  const discoverMutation = useMutation({
    mutationFn: (id: number) => apiRequest("POST", `/api/mcp/servers/${id}/discover`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/mcp/servers"] });
      queryClient.invalidateQueries({ queryKey: ["/api/mcp/tools"] });
      toast({ title: "Tools discovered!" });
    },
    onError: (err: any) => toast({ title: "Discovery failed", description: err.message, variant: "destructive" }),
  });

  const refreshMutation = useMutation({
    mutationFn: () => apiRequest("POST", "/api/mcp/refresh"),
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/mcp/servers"] });
      queryClient.invalidateQueries({ queryKey: ["/api/mcp/tools"] });
      toast({ title: `Refreshed — ${data.totalTools || 0} tools available` });
    },
  });

  if (isChecking) return <div className="flex items-center justify-center h-64" role="status" aria-label="Checking access"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>;
  if (!authorized) {
    return (
      <div className="container mx-auto max-w-4xl p-6">
        <Card role="alert">
          <CardHeader><CardTitle>MCP settings unavailable</CardTitle></CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Sign in with the platform owner account to manage MCP connections.
            {oauthError && <p className="mt-3 text-destructive" role="alert">{oauthError}</p>}
          </CardContent>
        </Card>
      </div>
    );
  }
  if (isLoading) return <div className="flex items-center justify-center h-64" role="status" aria-label="Loading MCP servers"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="h-full overflow-y-auto">
    <div className="container mx-auto p-6 max-w-4xl space-y-6" data-testid="mcp-page">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold" data-testid="text-page-title">MCP Servers</h1>
          <p className="text-muted-foreground">Connect to Model Context Protocol servers for extended tool access.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => refreshMutation.mutate()} disabled={refreshMutation.isPending} data-testid="button-refresh">
            <RefreshCw className={`mr-2 h-4 w-4 ${refreshMutation.isPending ? "animate-spin" : ""}`} /> Refresh All
          </Button>
          <Button size="sm" onClick={() => setShowAdd(true)} data-testid="button-add-server">
            <Plus className="mr-2 h-4 w-4" /> Add Server
          </Button>
        </div>
      </div>

      <Card aria-labelledby="tubealfred-title">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="rounded-md bg-primary/10 p-2 text-primary" aria-hidden="true"><ShieldCheck className="h-5 w-5" /></div>
              <div>
                <CardTitle id="tubealfred-title">TubeAlfred account</CardTitle>
                <CardDescription className="mt-1">Connect with a configured API key or sign in securely with TubeAlfred.</CardDescription>
              </div>
            </div>
            {statusQuery.data?.connected && (
              <Badge variant={statusQuery.data.enabled ? "default" : "secondary"}>
                {statusQuery.data.enabled ? "Signed in · active" : "Signed in · paused"}
              </Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {statusQuery.isLoading ? (
            <div className="space-y-2" role="status" aria-label="Loading TubeAlfred connection">
              <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
              <div className="h-4 w-1/2 animate-pulse rounded bg-muted" />
            </div>
          ) : statusQuery.isError ? (
            <div className="flex flex-col items-start gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-4" role="alert">
              <p className="flex items-center gap-2 text-sm"><AlertCircle className="h-4 w-4 shrink-0" />Could not load TubeAlfred connection status.</p>
              <Button variant="outline" size="sm" onClick={() => statusQuery.refetch()} disabled={statusQuery.isFetching}>
                {statusQuery.isFetching && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Retry status
              </Button>
            </div>
          ) : statusQuery.data?.connected ? (
            <div className="space-y-3">
              <div className="flex items-start gap-2 text-sm">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <p>TubeAlfred {statusQuery.data.connectionMethod === "api_key" ? "API key" : "sign-in"} is connected. {statusQuery.data.enabled
                  ? "The connection is active."
                  : "The connection is paused and is not available for use."}</p>
              </div>
              <div className="rounded-md border bg-muted/40 p-3 text-sm" role={statusQuery.data.usageAllowed ? "status" : "note"}>
                <p className="font-medium">{statusQuery.data.usageAllowed ? "Usage is allowed" : "Usage is currently blocked"}</p>
                <p className="mt-1 text-muted-foreground">{statusQuery.data.usageReason || (statusQuery.data.usageAllowed
                  ? "Existing TubeAlfred credits may be used. No automatic purchases or subscriptions will be made."
                  : "TubeAlfred did not provide a reason for the usage block.")}</p>
                {statusQuery.data.usageAllowed && (
                  <p className="mt-1 text-muted-foreground">Only existing credits are available. This app will not buy credits or start a subscription.</p>
                )}
                <a
                  className="mt-2 inline-flex min-h-11 items-center gap-1 font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  href="https://tubealfred.com/app/wallet"
                  target="_blank"
                  rel="noreferrer"
                >
                  Inspect TubeAlfred wallet <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
                <p className="mt-1 text-xs text-muted-foreground">Wallet inspection does not change access, buy credits, or start a subscription.</p>
              </div>
              <Button
                variant="outline"
                onClick={() => { setOauthError(""); setDisconnectNotice(""); disconnectMutation.mutate(); }}
                disabled={disconnectMutation.isPending}
                aria-label="Disconnect TubeAlfred account"
              >
                {disconnectMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Unplug className="mr-2 h-4 w-4" />}
                Disconnect
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">Not signed in. Connect your TubeAlfred account to continue.</p>
              <Button
                onClick={() => { setOauthError(""); setDisconnectNotice(""); startOauthMutation.mutate(); }}
                disabled={startOauthMutation.isPending || callbackPending}
                aria-label="Sign in to TubeAlfred"
              >
                {startOauthMutation.isPending || callbackPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plug className="mr-2 h-4 w-4" />}
                {callbackPending ? "Completing sign-in…" : startOauthMutation.isPending ? "Opening sign-in…" : "Sign in with TubeAlfred"}
              </Button>
            </div>
          )}
          {statusQuery.data?.revocationPending && (
            <p className="rounded-md border border-amber-600/30 bg-amber-500/10 p-3 text-sm" role="status">
              Remote revocation is still pending. The local connection has been removed; TubeAlfred has not yet confirmed revoking access.
            </p>
          )}
          {oauthError && (
            <div className="flex flex-col items-start gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm" role="alert">
              <p className="flex items-start gap-2"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{oauthError}</p>
              {!statusQuery.data?.connected && (
                <Button variant="outline" size="sm" onClick={() => { setOauthError(""); startOauthMutation.mutate(); }} disabled={startOauthMutation.isPending || callbackPending}>
                  Retry sign-in
                </Button>
              )}
            </div>
          )}
          {disconnectNotice && <p className="text-sm text-muted-foreground" role="status">{disconnectNotice}</p>}
        </CardContent>
      </Card>

      {serversError && (
        <Card role="alert">
          <CardContent className="flex flex-col items-start gap-3 p-4 text-sm">
            <p className="flex items-center gap-2"><AlertCircle className="h-4 w-4" />Could not load MCP servers.</p>
            <Button variant="outline" size="sm" onClick={() => retryServers()}>Retry server list</Button>
          </CardContent>
        </Card>
      )}
      {toolsError && (
        <Card role="alert">
          <CardContent className="flex flex-col items-start gap-3 p-4 text-sm">
            <p className="flex items-center gap-2"><AlertCircle className="h-4 w-4" />Could not load discovered tools.</p>
            <Button variant="outline" size="sm" onClick={() => retryTools()}>Retry tools</Button>
          </CardContent>
        </Card>
      )}

      {showAdd && (
        <Card data-testid="card-add-server">
          <CardHeader><CardTitle>Add MCP Server</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Name</Label>
                <Input placeholder="e.g., GitHub MCP" value={name} onChange={e => setName(e.target.value)} data-testid="input-server-name" />
              </div>
              <div className="space-y-2">
                <Label>Server URL</Label>
                <Input placeholder="https://mcp-server.example.com" value={serverUrl} onChange={e => setServerUrl(e.target.value)} data-testid="input-server-url" />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Description</Label>
              <Input placeholder="Optional description" value={description} onChange={e => setDescription(e.target.value)} data-testid="input-server-desc" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Auth Type</Label>
                <Select value={authType} onValueChange={setAuthType}>
                  <SelectTrigger data-testid="select-auth-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No Auth</SelectItem>
                    <SelectItem value="bearer">Bearer Token</SelectItem>
                    <SelectItem value="api_key">API Key</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {authType !== "none" && (
                <div className="space-y-2">
                  <Label>{authType === "bearer" ? "Bearer Token" : "API Key"}</Label>
                  <Input type="password" value={authToken} onChange={e => setAuthToken(e.target.value)} data-testid="input-auth-token" />
                </div>
              )}
            </div>
            <div className="flex gap-2">
              <Button onClick={() => addMutation.mutate()} disabled={!name || !serverUrl || addMutation.isPending} data-testid="button-save-server">
                {addMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plug className="mr-2 h-4 w-4" />} Connect
              </Button>
              <Button variant="outline" onClick={() => setShowAdd(false)}>Cancel</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {servers.length === 0 && !showAdd ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">
          <Server className="h-12 w-12 mx-auto mb-4 opacity-50" />
          <p>No MCP servers connected yet. Add a server to discover available tools.</p>
        </CardContent></Card>
      ) : (
        <div className="space-y-4">
          {servers.map(server => (
            <Card key={server.id} data-testid={`server-${server.id}`}>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <Server className="h-5 w-5 text-primary" />
                    <div>
                      <CardTitle className="text-lg">{server.name}</CardTitle>
                      {server.description && <CardDescription>{server.description}</CardDescription>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={server.enabled ? "default" : "secondary"}>
                      {server.enabled ? <><Power className="mr-1 h-3 w-3" />Active</> : <><PowerOff className="mr-1 h-3 w-3" />Disabled</>}
                    </Badge>
                    <Badge variant="outline"><Wrench className="mr-1 h-3 w-3" />{server.toolCount} tools</Badge>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="flex items-center justify-between">
                  <div className="text-sm text-muted-foreground">
                    <span className="font-mono text-xs">{server.serverUrl}</span>
                    {server.lastConnected && <span className="ml-3">Last connected: {new Date(server.lastConnected).toLocaleDateString()}</span>}
                  </div>
                  <div className="flex gap-2">
                    {server.authType?.toLowerCase() === "oauth" ? (
                      <span className="text-xs text-muted-foreground">Manage this sign-in with its provider connection controls.</span>
                    ) : (
                      <>
                        <Button size="sm" variant="outline" onClick={() => discoverMutation.mutate(server.id)} disabled={discoverMutation.isPending} data-testid={`button-discover-${server.id}`}>
                          <RefreshCw className={`mr-1 h-3 w-3 ${discoverMutation.isPending ? "animate-spin" : ""}`} /> Discover
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => toggleMutation.mutate({ id: server.id, enabled: !server.enabled })} data-testid={`button-toggle-${server.id}`}>
                          {server.enabled ? "Disable" : "Enable"}
                        </Button>
                        <Button size="sm" variant="destructive" onClick={() => deleteMutation.mutate(server.id)} data-testid={`button-delete-${server.id}`}>
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {tools.length > 0 && (
        <Card data-testid="card-discovered-tools">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Wrench className="h-5 w-5" />
              Discovered Tools
              <Badge variant="secondary">{tools.length}</Badge>
            </CardTitle>
            <CardDescription>Tools available to your AI agents via MCP</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {tools.map((tool, i) => (
                <div key={`${tool.serverId}-${tool.name}-${i}`} className="p-3 rounded-lg border bg-card" data-testid={`tool-${tool.name}`}>
                  <div className="font-medium text-sm">{tool.name}</div>
                  <div className="text-xs text-muted-foreground mt-1">{tool.description || "No description"}</div>
                  <Badge variant="outline" className="mt-2 text-xs">{tool.serverName}</Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
    </div>
  );
}
