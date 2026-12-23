# PHASE-16-CLOSE — RSK

2026-12-23 — RSK technical scope accepted 6/6. Every task is a pure, deterministic, research/contract-level implementation with synthetic evidence. No real account, market distribution, cost, broker or economic-performance result is claimed, and no RSK contract is wired into a runtime, decision, portfolio or order path.

## Accepted task evidence

| Task | Implementation commit | CI | Scope outcome |
| --- | --- | --- | --- |
| V6-RSK-001 | `0d5661f28d3091fca163a4119b8228ee96a392bb` | [51291411418](https://github.com/wolcady/Memobot-Hisse/actions/runs/51291411418) | Separate BIST/US/OPT budgets, shared US pool, V5 ceilings immutable. |
| V6-RSK-002 | `38f63c2535397f8ea647891c29e7e5bd563813e2` | [51304453050](https://github.com/wolcady/Memobot-Hisse/actions/runs/51304453050) | Covariance, beta, groups, VaR/CVaR/ES, drawdown, stress/gap. |
| V6-RSK-003 | `66247d7658607deb4a438aa4bebbb5235eee4f2d` | [51318626597](https://github.com/wolcady/Memobot-Hisse/actions/runs/51318626597) | Same-underlying stock/option Greeks, premium at risk, max loss. |
| V6-RSK-004 | `372743f12446b1c58cc564bcea791de5d31f76a7` | [51343931827](https://github.com/wolcady/Memobot-Hisse/actions/runs/51343931827) | Native optimizers corrected and verified 38/38 against cvxpy and Riskfolio-Lib. |
| V6-RSK-005 | `0bf4cc32faf2b29cf72cedde0ec917b4afab9967` | [51358380313](https://github.com/wolcady/Memobot-Hisse/actions/runs/51358380313) | Research-only bounded fractional Kelly; no automatic risk increase. |
| V6-RSK-006 | `1bd74e10848dbb7e672b093e1944cdccbdd30404` | [51361754111](https://github.com/wolcady/Memobot-Hisse/actions/runs/51361754111) | Risk guard: data gaps, broker-unknown no-new-risk, latch, kill switch, drift, reconciliation. |

All implementation CIs passed governance, full `npm test` and build on Windows. Acceptance-record CIs for RSK-001..005 also passed. This closure-record commit must pass CI before EXE entry.

## Owner decisions in phase

- V6-ADR-0050: Riskfolio-Lib 7.4.1 ACCEPT; Pillow advisory retained as V6-RISK-0012 with a benchmark-only exception.
- V6-ADR-0051: VectorBT 1.2.2 ACCEPT for personal use (Commons Clause; re-evaluate if commercialized).
- 2026-12-23: owner asked for a security review and for other-phase work to be recorded before closure (approval reference on XPH-0003 history).

## Cross-phase reconciliation

| Record | Status | Target | Note |
| --- | --- | --- | --- |
| V6-XPH-0003 | IN_PROGRESS, MEDIUM, nonblocking | V6-EXE-004 | Retargeted from RSK-003; contracts delivered, consumer combined preflight and EXE regression remain. Not waived. |
| V6-XPH-0038 | OPEN, MEDIUM | V6-REL-001 | Riskfolio-Lib Pillow advisory; V6-RISK-0012 OPEN. |
| V6-XPH-0039 | OPEN, HIGH, nonblocking | V6-OPS-005 | domutils 3.2.2 Dependabot advisories (2 HIGH, 4 MEDIUM) in mail parsing chain; no upstream chain release; owner approval needed for any override. |
| V6-XPH-0040 | OPEN, MEDIUM | V6-OPS-005 | Pillow 13.0.0 in `requirements-borsapy.txt`; no patched release; not covered by the Riskfolio exception. |
| V6-XPH-0041 | OPEN, HIGH, blocking | V6-ORC-003 | RSK-001..006 runtime hard-veto integration and EXE regressions before any activation. |

No incoming RSK finding remains open.

## Repo integration

Phase candidates V6-R16, V6-R26, V6-R27, V6-R28, V6-R29 and V6-R31 reconciled in `REPO-INTEGRATION-TRACKING.md`: R26–R29 benchmarked in RSK-004 (Riskfolio-Lib CI_PASSED, offline comparator only; cvxpy oracle; skfolio and PyPortfolioOpt not integrated); R16 and R31 not required by RSK scope. No runtime dependency added.

## Boundaries, resources and next step

No dependency, provider, runtime, UI, order, model, Main/V5 or cost change. Paper Only, 0 TL. CPU-only bounded arithmetic; GPU NO for all six tasks; target-PC resource and latency measurement UNKNOWN (DONANIM.md, RESOURCE_BASELINE.md; OPS-001 gate unchanged).

Progress from registers: 103/146 tasks (70.55%), 17/24 phases (70.83%). Next phase V6-EXE; first task V6-EXE-001 after this closure-record CI succeeds. Handoff: `docs/v6/PHASE-16-HANDOFF.md`.
