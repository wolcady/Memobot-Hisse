# UQT-004 — US statistical arbitrage

Status: IN_PROGRESS. Paper Only; 0 TL; Main/V5 unchanged. Research diagnostics only; no short/borrow execution or model activation.

## Master Plan scope

Explore Engle–Granger/Johansen cointegration, OLS/Kalman hedge ratios and PCA residual candidates on a US-only daily USD universe. Short and borrow constraints are research inputs and remain a hard no-trade boundary. Do not transfer BIST signals or results.

## Technical plan

- Define aligned US instrument pairs/baskets with one exact daily feed, USD currency, price basis, point-in-time membership, timestamp, as-of cutoff and source hashes. Missing/non-overlapping bars, corporate-action basis mismatch, stale borrow inputs and duplicate sessions fail closed.
- Compute log-price OLS hedge ratios within training windows only; retain fit window, residual, condition/degeneracy diagnostics, and avoid use of future validation/OOS values.
- Implement an Engle–Granger residual stationarity diagnostic with explicit deterministic term and lag convention. Johansen rank/trace calculations need deterministic small-matrix golden cases and must report insufficient sample/near-singular cases as UNKNOWN.
- Compare rolling OLS and bounded Kalman hedge ratios, plus PCA residual candidates, using chronological VAL-002 folds. Record residual half-life, spread z-score and turnover only when their assumptions and sample are adequate.
- Keep statistical diagnostics distinct from a tradable pair. If a hypothetical short leg is represented, require explicit locate/borrow availability, fee, expiry and two-leg exposure as research metadata; unavailable or stale fields veto the candidate. No broker calls, shorts, PAPER, or orders in this task.
- Synthetic acceptance can establish numerical consistency, PIT boundaries and fail-closed behavior only. Actual US pair stability, borrow availability/fees, costs, real data rights, predictive merit and locked OOS remain UNKNOWN and stay behind XPH-0008.

## Candidate handling

Use dependency-free native TypeScript first. Do not install statsmodels, arch, filterpy, sklearn or other packages. External implementations require a separate candidate review and measurable incremental benefit. Main/V5 remain unchanged.
