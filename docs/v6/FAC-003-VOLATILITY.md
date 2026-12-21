# V6-FAC-003 — volatility estimator reference v1

21.12.2026 — bounded, deterministic, synthetic/offline estimator comparison. No dependency or fitted/trained model. Each result isolates engine, market, symbol, feed, currency, interval, price basis, as-of time and source hash. Only completed, available bars through the signal snapshot enter any formula. Missing expected sequence interrupts the eligible tail.

## Estimator contract

Returns are close-to-close log returns. Rolling windows report sample standard deviation over 5 or 22 contiguous returns, in return-per-bar units. EWMA reports one-step conditional variance, seeded by the initial 22-return sample variance and updated with `h_t=lambda*h_(t-1)+(1-lambda)*epsilon_t^2`; lambda is explicit (the test fixture uses .94, not a universal setting). GARCH(1,1) is `h_t=omega+alpha*epsilon_(t-1)^2+beta*h_(t-1)`. GJR adds `gamma*epsilon^2*I(epsilon<0)`; leverage is nonnegative and persistence `alpha+beta+gamma/2<1`. EGARCH uses log variance and standardized residuals with absolute-shock centering and a signed leverage term; `|beta|<1`. Conditional models use an explicitly supplied, fixed parameter set and de-mean the available returns by their sample mean. Parameters are not fitted, optimized or selected on the reported series.

HAR-RV returns a next-bar variance reference from trailing squared log-return realized variance at daily (1 bar), weekly (5-bar mean) and monthly (22-bar mean) scales with explicitly supplied coefficients. It does not estimate those coefficients. This is a calculator/fixture, not an empirical HAR fit. ATR reports trailing mean true range divided by latest close; it remains a price-range ratio and is not represented as variance.

All conditional variances are next-bar squared-return units. There is no automatic annualization, square-root-of-time horizon extrapolation, or implied-volatility claim. The same parameter vector is not asserted suitable across BIST, US equities, or options. Options require their own contract-aware data and OPR/ODA acceptance.

## Evidence and boundary

Focused deterministic checks cover formula references, EWMA/GARCH recurrences, GJR leverage, finite EGARCH, HAR input windows, ATR units, signal-time PIT, gap handling, invalid persistence/OHLC and deterministic identity. Model fitting, parameter selection, volatility forecast scoring, rolling OOS, calibration, source rights, real BIST/US/OPT histories, options implied volatility, corporate-action policy, and target-host throughput remain open. No claim of predictive superiority or economic value. XPH-0008 remains active for actual-data/model verification at LRN-004. Paper Only, 0 TL, Main/V5 protected.

## Method references

- RiskMetrics Technical Document (1996), EWMA variance/covariance methodology: https://my.liuc.it/MatSup/2006/F85555/rmtd.pdf
- Corsi (2009), “A Simple Approximate Long-Memory Model of Realized Volatility”, HAR-RV multi-horizon formulation, DOI 10.1093/jjfinec/nbp001: https://academic.oup.com/jfec/article/7/2/174/856522
- `arch` official documentation, GARCH/EGARCH model families (read-only candidate; not installed): https://arch.readthedocs.io/en/stable/univariate/introduction.html
