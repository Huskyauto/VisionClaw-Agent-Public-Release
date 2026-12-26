# VisionClaw Pre-Republish Regression Gate

- Timestamp (UTC): 2026-12-26T19:00:50.777Z
- Mode: targeted, offline

## Check Results

- [PASS] 1. Typecheck — tsc exited 0 (0 errors, 120.3s)
- [PASS] 2. Build & portable-install — portable-install PASS + dist/index.cjs built (10923 KB, 62.4s)
- [PASS] 3. Targeted pipeline suites — 16/16 suites passed (21.2s)
- [PASS] 4. Jury panel integrity — 3/3 sections match baseline (sha256 32dccd8d2ec9)
- [PASS] 5. BWB weekly-recap integrity — 3/3 frozen files match baseline (sha256 849dc53192a0)
- [BASELINE] 6. Route census — known baseline: 1/4 failing (in-scope endpoint count is conserved (pure moves must not change the total): 856 vs fixture 855)
- [PASS] 7. Felix send_email approval gate — static chain verified: policy(requiresApproval) -> tool-mutation(HIGH_RISK) -> chat-engine -> guarded-tool-executor(HITL before executeTool) -> handleSendEmail(enforceOutbound)
- [PASS] 8. /api/v1/health ready-shape — offline contract verified (authMiddleware + requireApiKeyOnly + 200 {status:'ready', ready, routesMounted, seeded, uptimeSeconds, timestamp}; production untouched)

## Verdict

GATE: PASS
