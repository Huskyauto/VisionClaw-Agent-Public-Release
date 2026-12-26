# VisionClaw Pre-Republish Regression Gate Baselines

This document is the audit trail for `tests/fixtures/regression-gate-baselines.json`, enforced by `npm run gate` (`scripts/regression-gate.ts`).

## Governance Policy

1. **Deliberate commits only:** Baseline hashes and known-failure identifiers may ONLY be updated in a deliberate, human-reviewed commit after the owner approves a change to the underlying frozen surface.
2. **Never auto-updated:** The regression-gate runner is strictly read-only with respect to `tests/fixtures/regression-gate-baselines.json`. It never writes, refreshes, or mutates baselines.
3. **Fail-closed on drift:** Any unapproved change to a frozen jury panel configuration section, a frozen Built With Bob weekly-recap file, or any test failure beyond the documented baseline produces a `FAIL` item, prints `GATE: FAIL — <n> items`, and exits non-zero.
4. **No live side effects by default:** Default `npm run gate` runs completely offline — it never touches production, makes live model calls, or sends external emails or messages. Optional `--production` performs a single read-only `GET /api/v1/health`.

## Frozen Surfaces Covered

### Jury Panel Configuration (Gate Item 4)
- `server/moa.ts` (`DEFAULT_FRONTIER_LANES` through `FALLBACK_AGGREGATOR_SPEC`)
- `server/lib/subscription-jury-recovery.ts` (`JURY_BACKUPS` through `defaultJuryRecoveryAllowed`)
- `server/lib/business-report-paid-jury.ts` (`REPORT_PAID_SEATS`)

### Built With Bob Weekly Recap (Gate Item 5)
- `.agents/skills/bwb-weekly-recap/SKILL.md`
- `.agents/skills/bwb-weekly-recap/pipeline-reference.md`
- `scripts/build-bwb-weekly.ts`

### Known Pre-Existing Failure Baseline (Gate Items 3 `--full` & 6)
Three suites (4 tests) were already failing on unmodified `main` when the gate was introduced and are explicitly tracked as `BASELINE` (never silently hidden, and any additional failure fails the gate):

1. `tests/unit/profundo-background-fallback.test.ts` (2 tests)
   - `a Profundo-selected model cannot become a metered fallback from the global switch alone`
   - `later routing honors Profundo's health window and resumes normally after recovery`
2. `tests/safety/no-silent-catch.test.ts` (1 test)
   - `no empty catch blocks in server/ (silent error swallowing)`
3. `tests/security/route-census.test.ts` (1 test; also checked directly by Gate Item 6)
   - `in-scope endpoint count is conserved (pure moves must not change the total)` (851 observed vs 850 fixture)

## Audit Trail

| Date (UTC) | Change | Reason |
| --- | --- | --- |
| 2026-12-17 | Initial baseline capture (`schemaVersion: 1`) | Automated Bob's 2026-12-13 pre-republish sandbox & regression-gate rule (`npm run gate`). Captured SHA-256 digests for jury config (3 sections), BWB weekly-recap (3 files), route-census baseline (851 vs 850), and full-suite 3-suite / 4-test baseline. |
| 2026-12-22 | Updated jury panel section digests (`moa-frontier-and-pools`, `subscription-jury-recovery-backups`) | Owner-approved R140+sec standing jury upgrade (Bob 2026-12-21): Direct OpenAI seat upgraded to `gpt-6.3-astra`, Direct Anthropic seat upgraded to `claude-opus-5-6`, and Anthropic recovery backup upgraded to `claude-sonnet-5-6`. BWB weekly-recap hashes and all other baselines unchanged. |
| 2026-12-22 | Updated `moa-frontier-and-pools` digest for Gemini 4 Neon Seat 3 + GPT-6 Luna compiler | Owner-approved standing jury roster (Bob 2026-12-22): `gpt-6.3-astra` (`openai-api`), `claude-opus-5-6` (`anthropic-api`), and `google/gemini-4-neon` (`openrouter`), compiled by `gpt-6-luna` under `OWNER_UNLIMITED_MODE=1`. |
| 2026-12-26 | Updated the BWB weekly-recap digest for `scripts/build-bwb-weekly.ts` only | Owner asked for the failed recap to be fixed: a spoken blood-sugar reading and a playbook count were rejected as weights. Offending sentences are now cut after one retry. Jury and other baselines unchanged. |
| 2026-12-26 | Updated the BWB weekly-recap digest for `scripts/build-bwb-weekly.ts` | Owner asked to harden the recap: if no writer returns a clean draft, the best one is used with the unsupplied figures cut. |
