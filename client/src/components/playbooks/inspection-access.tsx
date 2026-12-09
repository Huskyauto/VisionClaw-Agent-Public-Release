import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { Playbook } from "../../../../shared/playbooks";

export function InspectionAccess({ book, busy, disabled, onAction }: {
  book: Playbook; busy: boolean; disabled: boolean;
  onAction(data: Record<string, unknown>): void;
}) {
  const latest = book.exports.at(-1);
  const [channel, setChannel] = useState<"felix" | "api_key">("felix");
  const [keyId, setKeyId] = useState("");
  const [confirmation, setConfirmation] = useState(false);
  const [notice, setNotice] = useState("");
  const keys = useQuery<{ id: number; name: string; isRevoked: boolean; expiresAt: string | null; scopes: string[] }[]>({
    queryKey: ["/api/api-keys"],
    queryFn: async () => (await apiRequest("GET", "/api/api-keys")).json(),
    enabled: channel === "api_key",
  });
  const eligibleKeys = (keys.data ?? []).filter(k => !k.isRevoked &&
    (!k.expiresAt || Date.parse(k.expiresAt) > Date.now()) &&
    Array.isArray(k.scopes) && k.scopes.some(s => ["read", "chat", "admin"].includes(s)));
  const number = Number(keyId);
  return <section className="rounded-xl border border-border bg-card p-4 space-y-3">
    <h2 className="font-semibold">Agent inspection access</h2>
    <p className="text-xs text-muted-foreground">Off unless you grant access. Share only the exact current package’s hashes, test/fix counts and launch blockers—not source, examples, outputs, notes or runnable skills. Grants expire after seven days. This does not enable execution, approve a sale or connect another agent automatically.</p>
    {latest ? <>
      <p className="text-xs break-all">Target export: {latest.id}<br />SHA-256: {latest.sha256}</p>
      <label className="block text-sm">Who may inspect?
        <select className="block w-full bg-background border rounded p-2" value={channel}
          onChange={e => { setChannel(e.target.value as "felix" | "api_key"); setConfirmation(false); }}>
          <option value="felix">Felix in an interactive owner conversation</option>
          <option value="api_key">Spark through an existing owner API key</option>
        </select>
      </label>
      {channel === "api_key" && <label className="block text-sm">Spark’s existing API credential
        <select className="block w-full bg-background border rounded p-2"
          value={keyId} onChange={e => { setKeyId(e.target.value); setConfirmation(false); }}
          disabled={keys.isLoading || keys.isError}>
          <option value="">Choose the credential Spark already uses</option>
          {eligibleKeys.map(k => <option key={k.id} value={String(k.id)}>{k.name} · ID {k.id}</option>)}
        </select>
        <span className="text-xs text-muted-foreground">Example: Spark connection · ID 17. Only active credentials with read access are listed. No secret token or new credential is needed.</span>
        {keys.isError && <span role="alert" className="block text-xs">Credential names could not be loaded. No API-key grant can be made.</span>}
      </label>}
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmation}
        onChange={e => setConfirmation(e.target.checked)} disabled={disabled || busy} />
        I authorize this recipient to inspect this exact package’s limited summary.</label>
      <button className="rounded border px-3 py-2 text-sm disabled:opacity-50" disabled={busy || disabled || !confirmation ||
        channel === "api_key" && (keys.isError || !eligibleKeys.some(k => k.id === number) ||
          !/^[1-9]\d*$/.test(keyId) || !Number.isSafeInteger(number))}
        onClick={() => { setConfirmation(false); onAction({ operation: "grant", exportId: latest.id,
          sha256: latest.sha256, recipient: channel === "felix" ? { channel } : { channel, apiKeyId: number },
          confirmation: "Allow read-only inspection of this exact package" }); }}>Grant seven-day read-only access</button>
    </> : <p className="text-sm">Create a current passing export before granting inspection.</p>}
    {(book.inspectionGrants ?? []).map(grant => <div key={grant.id} className="border rounded p-3 text-xs space-y-2">
      <p>{grant.recipient.channel === "felix" ? "Felix owner chat" : `API key ID ${grant.recipient.apiKeyId}`} · {grant.revokedAt ? "Revoked" : `Expires ${grant.expiresAt}`}</p>
      <p className="break-all">Export {grant.exportId} · grant {grant.id}</p>
      <div className="flex flex-wrap gap-2">
        {!grant.revokedAt && <button disabled={busy} className="border rounded px-2 py-1"
          onClick={() => onAction({ operation: "revoke", grantId: grant.id })}>Revoke access</button>}
        {!grant.revokedAt && <button className="border rounded px-2 py-1" onClick={async () => {
          try {
            const request = { bookId: book.id, exportId: grant.exportId, sha256: grant.sha256, grantId: grant.id };
            await navigator.clipboard.writeText(JSON.stringify(grant.recipient.channel === "felix"
              ? { tool: "inspect_playbook_package", arguments: request }
              : { method: "GET", path: `/api/v1/playbooks/${book.id}/exports/${grant.exportId}/inspection?grantId=${grant.id}&sha256=${grant.sha256}`,
                authentication: "Use the existing bound vc_* Bearer credential; never paste it into chat." }, null, 2));
            setNotice("Non-secret inspection request copied. Send it to the authorized recipient.");
          } catch { setNotice("Clipboard unavailable. The package and grant IDs are shown above; no request was sent."); }
        }}>Copy inspection request</button>}
      </div>
    </div>)}
    {notice && <p role="status" className="text-xs">{notice}</p>}
  </section>;
}
