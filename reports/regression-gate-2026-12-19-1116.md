# VisionClaw Pre-Republish Regression Gate

- Timestamp (UTC): 2026-12-19T11:16:53.079Z
- Mode: targeted, offline

## Check Results

- [PASS] 1. Typecheck — tsc exited 0 (0 errors, 21.6s)
- [PASS] 2. Build & portable-install — portable-install PASS + dist/index.cjs built (10859 KB, 90.8s)
- [PASS] 3. Targeted pipeline suites — 16/16 suites passed (40.1s)
- [PASS] 4. Jury panel integrity — 3/3 sections match baseline (sha256 3bdcded83938)
- [PASS] 5. BWB weekly-recap integrity — 3/3 frozen files match baseline (sha256 849dc53192a0)
- [BASELINE] 6. Route census — known baseline: 1/4 failing (in-scope endpoint count is conserved (pure moves must not change the total): 851 vs fixture 850)
- [PASS] 7. Felix send_email approval gate — static chain verified: policy(requiresApproval) -> tool-mutation(HIGH_RISK) -> chat-engine -> guarded-tool-executor(HITL before executeTool) -> handleSendEmail(enforceOutbound)
- [PASS] 8. /api/v1/health ready-shape — offline contract verified (authMiddleware + requireApiKeyOnly + 200 {status:'ready', ready, routesMounted, seeded, uptimeSeconds, timestamp}; production untouched)

## Verdict

GATE: PASS
