# PHASE-16-START — RSK

2026-12-23 | Master Plan V1.1 p.35 | Branch `v6-foundation`.

## Entry preflight

- Clean dedicated checkout: `/workspace/scratch/3f44dd4cb9f8/memobot-hisse-v6-rsk`.
- Entry HEAD and `origin/v6-foundation`: `5f05324a4469d16d443772e030d20d314627506e`.
- Protected Main: `d787b3c9808a5fc55255213a3ca35bc1cecc2cf7`.
- Latest branch CI #585 / run `51284530973` at exact entry HEAD: SUCCESS; governance, full test and build passed. No active or queued branch run was present at preflight.
- PRB is DONE 6/6 and OPR is DONE 6/6 in `PHASE_REGISTER.json`.
- RSK first task: V6-RSK-001. Phase and task are now IN_PROGRESS; no task acceptance is claimed.

## Frozen task scope — V6-RSK-001

Build separate BIST, US-equity and US-options capital/risk budget contracts. BIST remains TRY, recommendation/simulation only, with a pool independent of US. US equity and options remain USD PAPER and consume one shared account pool exactly once. Each engine's allocations stay at or below its V5 hard ceilings. Missing, stale, future, invalid or mismatched account/FX evidence fails closed. No assumed account capital is treated as real.

The initial implementation is a deterministic, side-effect-free budget evaluator and sourced FX conversion helper. It does not replace V5 engine limits or activate a runtime, broker order, portfolio, model or data source. Account and risk-capacity values remain `UNKNOWN` until a verified source is supplied.

## Incoming findings and boundaries

- V6-XPH-0003 remains OPEN, MEDIUM, nonblocking at V6-RSK-003; its shared underlying exposure and existing veto retest is preserved.
- V6-XPH-0008 remains IN_PROGRESS, MEDIUM, nonblocking at V6-LRN-004; authorized real-data calibration, after-cost EV and NWS paired OOS remain mandatory and unwaived.
- V6-XPH-0035 remains CLOSED/VERIFIED. V6-XPH-0037 remains OPEN at LRN-001.
- V6-XPH-0001 and V6-RISK-0011 continue to block new local-component activation pending target-PC measurement.
- Paper Only, 0 TL, Main/V5 unchanged. CPU-only is appropriate for this small deterministic validation; GPU NO. Target-PC performance remains UNKNOWN.

## Task verification

Focused command: `node --test server/us/risk-budget.test.ts`. Eight deterministic synthetic cases cover independent pools, shared US aggregation, unknown/stale/future account evidence, V5 ceiling enforcement, BIST mode separation, incomplete/duplicate engines and sourced FX validity. These fixtures are not account or market evidence.

The focused suite passed 8/8. The full local suite passed 809/815, with 6 existing skips; the Linux run used the available Python 3.12 executable and a temporary font path for existing Windows-specific renderer fixtures. `npm run build`, `python scripts/v6-ci-gate.py verify` and `git diff --check` passed. The required GitHub CI at the exact task commit is still pending. After it completes, verify its job steps and sync the existing Notion task, phase and dashboard.

## Operating controls

One task, one logical commit, one priority CI; do not push while a CI is active. Keep the clean checkout on `v6-foundation`; no unnecessary branch/worktree, force push, dependency/workflow addition, provider call or Main update. Read and follow current `AGENTS.md`, `DONANIM.md`, `RESOURCE_BASELINE.md`, governance/CI/repo/Notion protocols and current registers. GitHub registers are authoritative; Notion is synchronized after task/status/CI changes. Keep the task report concise and preserve unknown evidence explicitly.

## V6-RSK-002 start — 2026-12-23

Remote entry HEAD `5ba795aae10faf3410d6304d656db99d112fd0e4`; latest exact CI #591 / `51292538983` SUCCESS. V6-RSK-001 accepted at exact task HEAD `0d5661f28d3091fca163a4119b8228ee96a392bb` / CI #588 `51291411418`. V6-RSK-002 is IN_PROGRESS under Master Plan scope: covariance estimators, beta, sector/correlation groups, VaR/CVaR/ES, drawdown and stress/gap. Task-scoped details: `docs/v6/RSK-002-START.md`; implementation and limitations: `docs/v6/RSK-002-COVARIANCE-STRESS.md`. No real PIT data, new dependency, runtime activation, orders, Main/V5 change or cost.


## V6-RSK-003 start — 2026-12-23

Entry HEAD `f3e2283d71b5fb0d0f198587db7cf4dffe09e730`; protected Main `d787b3c9808a5fc55255213a3ca35bc1cecc2cf7`; exact entry CI #593 / `51304946061` SUCCESS, with governance, npm test and build passed; no active run at start. RSK-001 and RSK-002 remain DONE; RSK is 2/6 and IN_PROGRESS. Scope: pure one-account snapshot contract for stock/option same-underlying delta exposure, gamma/vega/theta, premium-at-risk, option-only maximum loss and expiry/exercise flags. No provider, database, UI, runtime, order, dependency, or V5-limit change. Incoming XPH-0003 remains OPEN until consumer-level shared preflight and EXE regression are proven. Detailed scope: `docs/v6/RSK-003-START.md`; implementation/test limits: `docs/v6/RSK-003-OPTION-EXPOSURE.md`.

## V6-RSK-003 technical acceptance — 2026-12-23

Exact implementation HEAD `66247d7658607deb4a438aa4bebbb5235eee4f2d`, CI #594 / `51318626597`, job `158535808644`: governance, full npm test and build SUCCESS. Fourteen focused deterministic tests PASS. The helper is a pure caller-supplied one-account snapshot contract; real account, quote and premium evidence and target-PC resources remain UNKNOWN. V6-XPH-0003 stays OPEN for a consumer-level shared preflight and EXE regression. RSK remains IN_PROGRESS, 3/6; next task V6-RSK-004 after confirming this acceptance-record CI succeeds.

## V6-RSK-004 start — 2026-12-23

Entry HEAD `c503bc8fb5559a2fb3bbefeb337ef32635bd069d`, tree `769ac21331087ad9ac8c9b0a2ccc4338140d0854`, clean checkout. Entry Windows CI run `51319237769` / job `158537904453` SUCCESS; RSK-003 exact implementation CI `51318626597` / job `158535808644` SUCCESS. RSK 3/6; V6-RSK-004 is IN_PROGRESS. Frozen scope and acceptance profile: `docs/v6/RSK-004-START.md`. No real market evidence, runtime wiring, new persistent dependency, model/order behavior or Main/V5 change. Incoming XPH-0003 remains OPEN.

## V6-RSK-004 technical acceptance — 2026-12-23

Entry HEAD `7459138c96489323bfae5cb05071a0e780b06389` re-verified clean against remote; CI #603 SUCCESS. Owner decisions recorded: Riskfolio-Lib 7.4.1 ACCEPT (V6-ADR-0050) and VectorBT 1.2.2 personal-use ACCEPT (V6-ADR-0051); Pillow advisory retained (V6-RISK-0012) with a benchmark-only exact exception. Native optimizer review found and fixed ERC failure/false convergence, CVaR tail/objective errors and non-canonical HRP splitting. Exact task HEAD `372743f12446b1c58cc564bcea791de5d31f76a7`, CI `51343931827` / job `158622033081`: governance, extended benchmark (38/38 native verdicts against the cvxpy oracle and Riskfolio-Lib), npm test and build SUCCESS. V6-XPH-0038 transfers the advisory reconciliation to REL-001. V6-XPH-0003 remains OPEN. RSK 4/6; next V6-RSK-005 after this acceptance-record CI succeeds. Details: `docs/v6/RSK-004-OPTIMIZATION.md`.

## V6-RSK-005 start — 2026-12-23

Entry HEAD `463c74f5a68cd13c1dee03a4ca0936171a3c2bfd` clean = remote; RSK-004 acceptance-record CI `51345855453` SUCCESS; no active CI. RSK 4/6; V6-RSK-005 IN_PROGRESS under the exact scope: fractional Kelly as bounded research only, net EV and uncertainty, position size, turnover, cash reserve, lot cost, no automatic risk increase. Pure native contract `shared/bounded-kelly.ts`; no candidate library needed. Details: `docs/v6/RSK-005-START.md`, `docs/v6/RSK-005-BOUNDED-KELLY.md`. No runtime wiring, order, dependency, Main/V5 or cost change. XPH-0003 and XPH-0038 remain OPEN.

## V6-RSK-005 technical acceptance — 2026-12-23

Exact task HEAD `0bf4cc32faf2b29cf72cedde0ec917b4afab9967`, CI `51358380313` / job `158671851630`: governance, npm test (862 total, 856 pass, 6 skip, 0 fail) and build SUCCESS. Twelve focused deterministic synthetic tests PASS, including analytic binary-bet and grid Kelly oracles. Research-only; no runtime wiring, order, dependency or V5 change; real outcome/cost/account evidence UNKNOWN. RSK 5/6; next V6-RSK-006 after this acceptance-record CI succeeds. XPH-0003 and XPH-0038 remain OPEN.

## V6-RSK-006 start — 2026-12-23

Entry HEAD `8fba2eaf2318599d7ba315e42e7bd39496738fe7` clean = remote; RSK-005 acceptance-record CI `51358959957` SUCCESS. RSK 5/6; V6-RSK-006 IN_PROGRESS: risk-data gaps, kill switch, daily loss latch, drift, account reconciliation, no new risk with unknown broker state. Pure contract `shared/risk-guard.ts`. Owner-requested security review: seven open Dependabot alerts recorded as V6-XPH-0039 (domutils, HIGH) and V6-XPH-0040 (Pillow in borsapy requirements, MEDIUM) → OPS-005; no dependency change without approval. Pre-closure other-phase work recorded as V6-XPH-0041 → ORC-003 (runtime hard-veto integration of RSK-001..006). XPH-0003 and XPH-0038 remain OPEN. Details: `docs/v6/RSK-006-START.md`, `docs/v6/RSK-006-RISK-GUARD.md`.

## V6-RSK-006 technical acceptance and RSK closure — 2026-12-23

Exact task HEAD `1bd74e10848dbb7e672b093e1944cdccbdd30404`, CI `51361754111` / job `158683579540`: governance, npm test (873 total, 867 pass, 6 skip, 0 fail) and build SUCCESS; 11 focused synthetic tests PASS. Owner-instructed pre-closure transfer: V6-XPH-0003 retargeted to V6-EXE-004 (IN_PROGRESS, MEDIUM, nonblocking, not waived). Outgoing V6-XPH-0038, 0039, 0040, 0041 recorded. RSK 6/6 DONE; 103/146, 17/24. Close and handoff: `PHASE-16-CLOSE.md`, `PHASE-16-HANDOFF.md`. Next V6-EXE-001 after this closure-record CI succeeds.
