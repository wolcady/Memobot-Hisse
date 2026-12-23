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
