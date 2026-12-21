# UQT-004 — US statistical arbitrage

Status: DONE — synthetic technical acceptance only. Paper Only; 0 TL; Main/V5 unchanged. Diagnostics only; no short/borrow execution, broker calls, PAPER, orders, recommendation or model activation.

## Implementation

- Validates a US_DAILY, USD, 1d pair with SPY benchmark identity, common price basis, universe manifest hash, exact as-of cutoff and source hashes. Input dates must be unique, ordered, and known by their own session; prices must be positive.
- Runs chronological folds. Log-price OLS, Kalman hedge ratio, Engle–Granger residual ADF, Johansen trace and pair-return PCA diagnostics are fitted on the training slice only. OLS validation residuals and spread z-scores use the fixed training fit/distribution.
- OLS reports hedge ratio/intercept/R² and residual standard deviation. The bounded two-state Kalman filter reports its terminal hedge ratio/intercept.
- Engle–Granger uses a no-lag residual ADF with constant; it reports gamma, t-statistic and conditional AR half-life only when gamma is negative. It emits no p-value or critical-value claim.
- Johansen uses a two-variable, no-lag, no-deterministic-term trace calculation. P-values, critical values and rank inference deliberately remain UNKNOWN.
- PCA calculates the first principal component and residual candidate on training-window pair returns; no signal or position is generated. All degeneracy, singular matrix, invalid cohort, duplicate date and future-known bars fail closed.
- Seven focused synthetic tests cover OLS recovery/degeneracy, ADF output limits, Johansen finite output without rank claims, Kalman tracking, PCA residual diagnostics, deterministic chronological folds/no trades and invalid-input rejection.
- CI 50915038120/job 157169208133 passed governance validation, full npm test (688 total, 682 pass, 6 skipped, 0 fail), and build.

## Limits and safety

This proves only synthetic numerical and input-contract behavior. Actual US pair stability, historical membership/price-basis completeness, borrow/locate availability and fees, spread execution cost, data rights, predictive merit, scientific locked OOS and target-host resources remain UNKNOWN. Borrow was not evaluated. Locked OOS was not read or consumed. XPH-0008 remains open. UQT-004 is DONE; UQT phase remains IN_PROGRESS (4/6).
