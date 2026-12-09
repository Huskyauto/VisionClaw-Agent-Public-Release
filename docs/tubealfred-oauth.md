# TubeAlfred OAuth

## API-key activation

A supplied API key also works without browser consent. It is stored encrypted
as the fixed TubeAlfred server's bearer credential and uses the same pinned
root MCP handshake, transcript-only allowlist and existing-credit limits.
Status reports `connectionMethod: "api_key"`. Disconnect removes local access
only; it never revokes a team API key that another client such as Grok Bot may
share. The owner CLI recognizes either method; imported customer workflows
inherit neither.

The supplied key authenticated successfully and listed the transcript tool;
the development connection was enabled and encryption confirmed. An initial
generic sample remained unverified and was not automatically retried.

The owner then supplied Short `GMfXD7CFwpU`. One live request returned 45 English
timestamped segments containing 217 spoken words; provider billing confirmed
1 credit charged. Its actual envelope used numeric `status: 200` with
`outcome: "fulfilled"`, not the documentation example's string `"success"`.
The parser was corrected to accept that exact successful shape, preserving
source/error/size validation. The retained response was validated and the
transcript saved without any second provider request. Three parser tests passed
(the new compatibility regression was observed failing before the fix), and
independent scoped review found no new issue. Production activation is not claimed.

Operational instructions for future transcript work live in
`.agents/skills/youtube-transcript-fallback/SKILL.md`, including the exact
success-envelope contract, Shorts/source binding, private diagnostic checkpoint,
retained-response recovery, billing evidence and bounded fallback rules.
The shared `PLATFORM_TOOLS_CONTRACT` gives every active persona the transcript
workflow, source-validation, recovery, cost and routing guidance. Felix also has
the detailed source-prompt instructions. Shared awareness does not grant new
tool/channel permissions or customer access to owner credentials, and does not
guarantee upstream transcript availability.
After owner approval, all 18 active development personas were synchronized.
Direct checks found the shared workflow, authority boundary and retained-response
rule in all 18 tools documents. Non-instruction persona fields were unchanged
by before/after hash comparison; the wiring audit passed and independent scoped
review found no issue. No new provider request or publication was performed.
The API-key update passed 29 focused tests and the agent-wiring audit. Independent
review confirmed closure of a local-cleanup reporting issue: a failed credential
clear propagates as an unconfirmed disconnect, not as remote key revocation.

## Connect

As the platform owner, open **MCP Servers** (`/mcp-settings`) and choose **Sign in to
TubeAlfred**. Complete TubeAlfred's account/team consent and return to VisionClaw.
This creates a separate grant; it does not copy or change Grok Bot's connection.
No API key is required. Sign-in activates the stored connection.

The owner approved consuming existing free or paid TubeAlfred credits. VisionClaw
does not subscribe, purchase credits, auto-top-up or call billing endpoints.
TubeAlfred shares its wallet with other authorized clients. Exhaustion is an
explicit error; purchases require separate owner authorization.

## Transcript use

The owner-only transcript CLI documented in
`.agents/skills/youtube-transcript-fallback/SKILL.md` uses the connected service
once, retains caption timestamps and writes a private file with a compact receipt.
Only the `youtube_video_transcript` operation is exposed; other provider tools
are not enabled merely because they exist in TubeAlfred's catalog.

Missing/disabled connections and confirmed unavailable captions continue the
existing Firecrawl/captions/audio ladder. Auth/credit failures, malformed source
identity and uncertain network results stop explicitly without repeated paid
attempts. This is caption retrieval, not audio transcription for uncaptained
videos; the existing audio fallback remains available for those.
Imported customer workflows do not automatically receive the owner's grant.

## Disconnect and recovery

Disconnect first disables local use, then revokes the provider refresh grant.
If remote revocation fails, the disabled encrypted row is retained for retry
and the UI reports pending revocation. It is not automatically re-enabled.
Reconnect signs in again. A failed or expired OAuth flow must be restarted.
Pending consent is a bounded ten-minute transient cache; process restart
invalidates pending flows but does not remove stored grants.
An opaque database activation fence also prevents a consent flow begun before
disconnect from installing a grant afterward. Disabled credential-free rows
are retained as lifecycle tombstones, not active connections.

## Security and deployment

- All API endpoints remain behind platform-admin authentication and existing CSRF.
- Private-mode classification permits only the exact admin-management endpoints
  through owner verification; legacy SSE/messages and unknown MCP paths stay
  closed. The `/mcp-settings` HTML shell is public like other SPA shells and contains no
  credentials or private API data.
- The provider returns to `/mcp-settings?oauth=tubealfred`. That page
  removes callback query parameters and submits the code through authenticated
  `POST /api/mcp/tubealfred/oauth/complete`; there is no public callback API bypass.
- `/mcp` remains reserved for the existing Felix MCP/OAuth transport; the
  settings callback does not intercept or weaken that server's authentication.
- Callback origin must exactly match configured app origins. PKCE S256, single-use
  state, HttpOnly Secure browser binding and authenticated-session binding protect
  exchanges. Provider endpoints are fixed-host allowlisted, DNS-pinned, bounded
  and redirect-refusing; provider error bodies are never reflected.
- Tokens are encrypted with the existing credential encryption and are never
  returned in status responses. Refresh is serialized with a database row lock.
- Existing MCP storage is platform-global control-plane state, not a tenant-owned
  table; every HTTP entry requires platform-owner authority.
- No schema migration, new tool registration, new schedule or purchased service.

Local source support is not proof of owner consent, usable credits, a successful
live transcript, publication or production activation. Connect separately in
each environment; each callback origin is registered independently.

## Verification evidence

The focused offline batch passed 27 tests, covering PKCE/replay/expiry/bindings,
destination restrictions, JSON/SSE MCP initialization, credit-error handling,
admin-route rejection, exact private-mode classification, token refresh,
stale consent after disconnect and transcript identity/failure classification.
After moving the callback away from the reserved MCP transport URL, the seven
affected OAuth/private-mode tests passed again. Changed UI/server modules
passed focused syntax compilation; no full-project typecheck or release
clearance is claimed.

Independent source review found a provider-error classification defect and
a stale-consent/disconnect race; both were corrected and covered by focused
regressions. Its initial allegation that HTTP errors were silently accepted
was withdrawn after verifying `apiRequest` already throws on non-2xx; explicit
success-shape validation and a discovery-pending notice were added anyway.
Final scoped review reported no remaining severe finding. Real concurrent
Postgres scheduling, provider consent, live transcript and production remain
separate evidence requirements.

The running development app was checked through canonical owner sign-in:
management APIs returned 200, the sidebar opened `/mcp-settings`, sign-in reached
TubeAlfred's login page, malformed callbacks removed their sensitive query
parameters and showed a retry error, and the 402×874 layout had no horizontal
overflow. A separate single-run start-response check confirmed the actual
authorization endpoint, S256 challenge, state, exact settings callback and
read-only/offline scope. Diagnostic sessions were logged out through the
canonical CSRF-protected endpoint and subsequent protected requests were denied.
The browser tester observed intermittent session restoration on initial page
loads; this was not diagnosed or attributed to this change. Subsequent settings
checks passed. No Google sign-in/consent, token exchange, transcript request,
credit consumption, purchase or publication was performed.

Provider references: https://tubealfred.com/auth.md,
https://tubealfred.com/.well-known/oauth-authorization-server,
https://mcp.tubealfred.com/.well-known/oauth-protected-resource,
https://tubealfred.com/pricing.md.
