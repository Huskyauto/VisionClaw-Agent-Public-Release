# VisionClaw Pre-Republish Regression Gate

- Timestamp (UTC): 2026-12-22T05:09:07.511Z
- Mode: targeted, offline

## Check Results

- [PASS] 1. Typecheck — tsc exited 0 (0 errors, 15.0s)
- [PASS] 2. Build & portable-install — portable-install PASS + dist/index.cjs built (10863 KB, 51.5s)
- [FAIL] 3. Targeted pipeline suites — 1/16 failed: tests/providers/gpt-6-3.test.ts
- [FAIL] 4. Jury panel integrity — drift detected in moa-frontier-and-pools (server/moa.ts: expected 9e88aa4f02fb, got c09cc94fa8f6); subscription-jury-recovery-backups (server/lib/subscription-jury-recovery.ts: expected b25b9e616b84, got 387698639720)
- [PASS] 5. BWB weekly-recap integrity — 3/3 frozen files match baseline (sha256 849dc53192a0)
- [BASELINE] 6. Route census — known baseline: 1/4 failing (in-scope endpoint count is conserved (pure moves must not change the total): 851 vs fixture 850)
- [PASS] 7. Felix send_email approval gate — static chain verified: policy(requiresApproval) -> tool-mutation(HIGH_RISK) -> chat-engine -> guarded-tool-executor(HITL before executeTool) -> handleSendEmail(enforceOutbound)
- [PASS] 8. /api/v1/health ready-shape — offline contract verified (authMiddleware + requireApiKeyOnly + 200 {status:'ready', ready, routesMounted, seeded, uptimeSeconds, timestamp}; production untouched)

## Verdict

GATE: FAIL — 2 items
