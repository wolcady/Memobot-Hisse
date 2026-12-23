# V6-RSK-006 — Risk guard: data gaps, kill switch, daily loss latch, drift, reconciliation

## Contract

`shared/risk-guard.ts` exports `evaluateRiskGuard`. Scope and frozen rules: `docs/v6/RSK-006-START.md`.

Severity is monotone: `ALLOW` < `NO_NEW_RISK` < `HALT`. `ALLOW` means only that this guard does not veto; it is not an order, model or limit authorization (`recommendation: 'NONE'`).

| Condition | Result |
|---|---|
| Broker snapshot null/stale (US pool) | NO_NEW_RISK on US equity and options |
| Equity or risk mark missing/stale/invalid | NO_NEW_RISK |
| Loss ≥ daily latch fraction | Latch record for the trading day; NO_NEW_RISK until the day changes, even after recovery |
| Loss ≥ kill fraction | Auto-trip engine kill switches → HALT |
| Position, cash (beyond tolerance), orphan or missing order mismatch | NO_NEW_RISK; mismatch start recorded |
| Mismatch older than `maxMismatchMs` | Auto-trip → HALT |
| Max weight drift vs approved targets > limit | NO_NEW_RISK; no targets → reported, not evaluated |
| Manual GLOBAL / engine switch TRIPPED, or malformed switch state | HALT |
| Reset | Only named non-AUTO operator, reason, fresh request, switch tripped, all affected pools otherwise ALLOW |

Pools: BIST alone in a TRY pool (recommendation-only, reconciliation NOT_APPLICABLE); US equity and options share one USD pool, so latch/mismatch/kill on it affects both. Invalid limits, trading day, engine assignment or ledger fail closed.

## Verification

`node --test server/us/risk-guard.test.ts`: 11/11 deterministic synthetic tests PASS — clean ALLOW; unknown/stale broker on both US engines; missing equity/mark/pool; latch persistence and next-day clear with BIST/US isolation; auto kill-trip persisting through recovery; manual global and malformed switch HALT; reset rules (AUTO, stale, active condition, accepted, not tripped); position/cash/orphan/missing-order reconciliation, persistent-mismatch trip and cash tolerance; drift over/underweight and invalid targets; engine separation and invalid configuration; determinism and no input mutation.

Local Linux workspace: build PASS; full suite pending exact Windows CI (see Status).

## Limits

Synthetic only. Real broker snapshots, ledger persistence, trading-day calendars, marks and loss thresholds remain UNKNOWN. Not wired to V5 preflight, ledger or order paths; persistence of returned records is the consumer's job (V6-XPH-0041 → ORC-003, EXE-002/003/004). V5 latch/preflight/reconciliation unchanged and authoritative. XPH-0003 OPEN. No dependency, provider, runtime, order, model, Main/V5 or cost change. CPU-only; GPU NO; target-PC resources UNKNOWN.
