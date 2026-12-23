# V6-RSK-002 — Covariance, beta, tail loss and stress contract

## Scope and evidence status

Pure TypeScript helpers in `shared/risk-statistics.ts`. They accept caller-supplied simple returns and explicit parameters. They make no network or broker calls, write no runtime state, do not change the existing `server/portfolio/risk.ts` UI calculation, and do not turn any estimate into an allocation or order permission.

The current repository has no authorized immutable PIT return panel or current sector map for empirical validation. Results from fixtures are mathematical contract checks only; current real-market risk, model calibration, tail performance and target-PC resources are UNKNOWN.

## Estimator definitions

- `sampleCovariance`: centered sample covariance with denominator `n - 1`.
- `ledoitWolfCovariance`: centered maximum-likelihood matrix `S = X'X / n`; scaled-identity target `F = (trace(S) / p) I`; finite-sample Frobenius estimate of `beta`; `alpha = min(1, beta / ||S-F||²)`; output `(1-alpha)S + alpha F`. The shrinkage implementation and fixed fixture were checked against scikit-learn 1.8.0 `ledoit_wolf`; no Python package is installed by this task and there is no runtime dependency. Official formula reference: scikit-learn 1.10 covariance docs and source implementation.
- `ewmaCovariance`: normalized finite-window weights proportional to `(1-lambda) lambda^(age)`, with the weighted mean removed. Caller supplies `0 < lambda < 1`; no default decay or market-frequency assumption is imposed. This precise centered, finite-window definition is used so output does not depend on an undocumented seed state.
- `estimateBeta`: aligned sample covariance divided by sample benchmark variance; zero benchmark variance returns UNKNOWN (`null`).
- `sectorClusters`: groups only repeated, nonempty caller-supplied labels. `correlationClusters`: deterministic connected components where pairwise positive correlation meets the caller's threshold; negative correlation remains visible in the matrix but is not called a positive co-movement cluster.
- `historicalTailRisk`: nearest-rank empirical loss VaR and fractional-tail-weight CVaR/expected shortfall at a caller-supplied confidence. No Gaussian assumption or annualization.
- `maximumDrawdown`: nonnegative peak-to-trough loss fraction, with indices; the initial wealth anchor is index `-1`.
- `applyStressScenarios`: compounds each asset's ordered simple returns buy-and-hold over each scenario, then applies start-capital weights. Scenario values are supplied explicitly; the helper does not invent shocks or assume a rebalance.

All matrix rows must share one complete asset ordering and timestamp sequence. Nonfinite, malformed, out-of-order, future-as-of, or insufficient observations fail closed. There is no missing-value fill, stale carry-forward, point-in-time reconstruction, or cross-currency conversion.

## Verification

`node --test server/us/risk-statistics.test.ts`: 9/9 deterministic tests pass. Cases cover sample covariance, Ledoit-Wolf numeric parity, recency weighting, PIT alignment/future rejection, beta, positive-correlation and sector groups, VaR/CVaR tail interpolation, drawdown, and multi-day gap compounding. `npm run build` passes; the existing large bundle advisory remains. Exact task CI is pending.

## Resource and boundary record

CPU is sufficient for the small deterministic matrices in this task; GPU is NO. Local arithmetic, then existing hosted Windows CI; no new workflow or dependency. Resource measurements on the target PC are UNKNOWN. Main/V5 unchanged; Paper Only; 0 TL. No real account, order, market data, runtime, portfolio optimizer, or model activation.
