# Cross-Application Code Review — December 9, 2026 (`R139+sec`)

## Scope and Method

Three parallel independent architect reviews inspected VisionClaw's high-sensitivity boundaries and recent changes since November 27, 2026 (`R138+sec`):

1. **Authentication, Tenant Isolation & Drive Boundaries (`review-auth-tenant`):** `owner-only-access`, `tenant-drive-access`, `tenant-drive-source`, `google_drive` tool handlers, browser screenshot routes, outreach domain handlers, Playbook/Legion/TubeAlfred/Video Jobs routes.
2. **Budgets, Payments, Spend Notices & Model Routing (`review-budget-spend`):** `owner-spend-notices`, `owner-spend-notice-runtime`, `owner-spend-notice-store`, `owner-budget-receipt`, `shared-completion-budget`, Playbook `runner`/`worker`, `cheaper-inference-automatic`, `felix-model-policy`.
3. **Weekly Recap Reliability, Drive Deadlines & Frontend Surfaces (`review-bwb-drive-ui`):** `bwb-cancel`, `bwb-web-chat-intent`, `bwb-web-chat-launch`, `drive-operation`, `google-drive` upload deadlines, `playbook-builder`, `legion-recovery-control` / `legion-recovery-request`, `home`, and `landing`.

## Findings Closed in `R139+sec`

### High Severity
1. **Cross-tenant Drive `share` / `info` / `status` guard (`server/tools/domains/files/handlers.ts`):** Added `requireTenantDriveFileAccess` before `share` (`readOnly: false`) and `info` (`readOnly: true`), restricted unscoped `getDriveFolderInfo()` to platform admin (tenant 1), and returned scoped connectivity metadata for non-admin status probes.
2. **Cross-tenant `global` browser screenshot read (`server/routes/browser.ts`):** Restricted `/api/browser/screenshots/global/:filename` to platform admins (`isGlobal && !isAdmin` returns 403).
3. **Playbook Builder unsafe Drive link sink & Step ID focus loss (`client/src/pages/playbook-builder.tsx`):** Validated `item.drive.viewUrl` through `safeUrl()` before rendering `<a href>`, and switched step cards to stable index keys so editing a Step ID no longer unmounts the input on each keystroke.
4. **Playbook `bounded()` timeout unhandled rejection (`server/playbooks/runner.ts`):** Attached a `.catch(() => undefined)` handler to the raced work promise so aborting on timeout cannot trigger Node `unhandledRejection`.
5. **CheaperInference observed spend overrun accounting (`server/lib/cheaper-inference-automatic.ts`):** Wired `retainAggregateAiObservedOverrun` when observed spend exceeds `maximumCostCents`, preventing undercounted settlements on overruns.

### Medium Severity
6. **Outreach handler trusted-tenant spread order (`server/tools/domains/outreach/handlers.ts`):** Reordered all 8 handlers to `{ ...params, tenantId: ctx.tenantId }` so trusted tenant context always wins over caller params.
7. **Drive upload deadline state preservation (`server/google-drive.ts`):** Assigned `knownFileId = result.id` before `driveCheckpoint()` so a post-response deadline expiry retains the uploaded file ID, and gated `completionUncertain` on `dispatched` so pre-dispatch deadline expiries are not misclassified.
8. **Empty `tool_name` in owner spend notice SQL (`server/lib/owner-spend-notice-store.ts`):** Normalized `l.tool_name` with `COALESCE(NULLIF(BTRIM(l.tool_name), ''), 'unattributed')` so unattributed ledger rows cannot suppress daily or rapid-growth owner notices.
9. **Playbook Builder UI state fixes (`client/src/pages/playbook-builder.tsx`):** Enabled the header Restore button when a playbook is archived, synced `checksText`/`checksValid` when loading AI conversion drafts, and excluded `source` from `createSourceDraft`'s discard-confirmation check.
10. **Frontend & BWB resilience (`client/src/lib/legion-recovery-request.ts`, `client/src/pages/home.tsx`, `client/src/pages/landing.tsx`, `server/lib/bwb-web-chat-intent.ts`):** Attached `.catch(() => undefined)` to the raced Legion recovery fetch, guarded `localStorage` access in restricted browser modes, corrected `home.tsx` active-events query invalidation and weather `.condition` speech fallback, and added `?` to the trailing lookahead in `hasAffirmativeBwbWeeklyCreationIntent` so polite questions reach the `?` handler.

## Boundaries and Limitations

This review is a targeted risk-based source review plus automated type/contract/regression checks. It is **not** exhaustive certification of every source line, live external integration, or production journey. The wider tenant-isolation audit remains degraded/incomplete, and source synchronization to GitHub is separate from Replit production publication.
