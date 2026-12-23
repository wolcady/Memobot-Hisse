# V6-RSK-002 START — Kovaryans ve stres

2026-12-23 | Master Plan V1.1 p.35 | Branch `v6-foundation`.

## Verified entry

- Remote branch HEAD: `5ba795aae10faf3410d6304d656db99d112fd0e4`.
- Protected Main: `d787b3c9808a5fc55255213a3ca35bc1cecc2cf7` (unchanged).
- Latest exact HEAD CI #591 / run `51292538983`: SUCCESS; governance, `npm test`, and build steps passed.
- V6-RSK-001 DONE at exact task HEAD `0d5661f28d3091fca163a4119b8228ee96a392bb` / CI #588 `51291411418`.
- V6-RSK-002 started; no new market data, broker, dependency, runtime or production activation.

## Frozen scope

Implement dependency-free, deterministic covariance and stress helpers over caller-supplied, aligned simple returns: unbiased sample covariance; Ledoit-Wolf shrinkage covariance toward scaled identity; finite-window centered EWMA covariance with explicit decay; beta; sector groups from supplied labels; positive-correlation connected components from a supplied threshold; historical VaR and CVaR/expected shortfall; maximum peak-to-trough drawdown; and one/multi-day buy-and-hold stress and gap scenarios.

Reject invalid or ragged matrices, duplicate/out-of-order/future timestamps, mismatched asset rosters, insufficient observations, invalid decay/confidence/threshold, and non-finite values. Do not impute missing rows, silently align different calendars, annualize without an explicit frequency, infer sectors, tune a parameter from synthetic data, or claim real-market calibration.

## Evidence boundary

Synthetic fixtures establish formula and edge-case behavior only. No authorized, immutable PIT return panel or current sector mapping is present; empirical covariance, beta, tail loss, drawdown and scenario performance remain UNKNOWN. Helpers do not replace the existing UI risk calculation or activate any order/risk gate.

CPU-only bounded in-memory arithmetic; GPU is not useful for this fixture-sized contract. Local development; hosted Windows CI is the required verification. Target-PC resource measurements remain UNKNOWN. Main/V5 unchanged, Paper Only, 0 TL.

## Candidate disposition in this task

Use existing native TypeScript; no install or dependency change. Existing scikit-learn R16 has a prior, task-scoped BQT-003 oracle decision and is used only as a numeric parity reference for the shrinkage formula. skfolio/Riskfolio-Lib/PyPortfolioOpt/cvxpy are portfolio-optimizer candidates for RSK-004, not dependencies of this covariance/stress contract. ruptures is a change-point candidate, outside RSK-002. No global candidate status changes in this task.

## Required Notion synchronization

Existing RSK-002 task row, RSK phase row, and coordination dashboard are updated at start, CI transition, and acceptance; GitHub registers remain authoritative. See `docs/v6/NOTION_TRACKING_PROTOCOL.md`.
