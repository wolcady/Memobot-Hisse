# PHASE-12 / OPR-004 START — Volatility forecast

22.12.2026 | Master Plan V1.1 p.31 | Task V6-OPR-004.

## Entry evidence

- Repository: `wolcady/Memobot-Hisse`; branch: `v6-foundation`.
- Entry HEAD: `30e2bd0ace1295fd39869d2258518dd5259f1883`.
- Main: `d787b3c9808a5fc55255213a3ca35bc1cecc2cf7`.
- Latest branch CI at entry: run `51032979575`, SUCCESS, exact HEAD; no active CI.
- OPR-001, OPR-002, and OPR-003 are accepted for scoped synthetic mathematical-reference use. OPR phase is 3/6 accepted. ODA, FAC, and VAL predecessors are DONE.
- Relevant Notion task and phase records were read. OPR-004 was PLANNED; OPR phase IN_PROGRESS, 3/6.
- Candidate review: canonical repo register marks V6-R13 `arch` CANDIDATE and records OPR-004 as its volatility-model benchmark task. It is not pinned, installed, security-cleared, or adopted. Reuse OPR-003/OPR-002 isolated Windows CPython 3.12 synthetic-only measurement conventions where applicable; do not repeat their accepted pricing, Greeks, IV or surface tests.

## Scope

Master Plan V1.1: “EWMA/GARCH/HAR-RV ve tarihsel volatilite baseline; risk-neutral pricing ile gerçek-dünya getiri tahminini ayır.”

Measure historical-volatility baseline, EWMA, GARCH and HAR-RV forecast behavior on deterministic synthetic data. Evaluate any `arch` candidate only as an isolated comparator against a transparent independent/native reference; candidate status and any production-dependency decision remain separate. This task does not forecast returns, generate a trade signal, infer an option premium, or activate a model.

## Preregistered measurement contract

1. **Data and reproducibility:** Use deterministic synthetic data only, with a fixed disclosed seed and a documented volatility-generating process that includes changing volatility. Record every dimension, seed, train/test boundary, and eligible forecast count. No market data, option quotes, account data, or fills.
2. **Forecasts:** Define units and horizon explicitly. Compare a historical rolling variance baseline, EWMA variance, GARCH(1,1) conditional variance, and HAR-RV forecast. Use identical information cutoffs and forecast dates. Fit/update each model using only information available at each forecast origin; no future observations in estimation or scaling.
3. **Metrics:** Report variance forecasts in daily and annualized units with the annualization factor stated. Compare forecasts against a separately defined realized-variance target using preregistered QLIKE and squared-error metrics; preserve invalid/nonpositive forecast classifications. Report coverage, convergence/failures, and per-regime summaries. Do not select a model from in-sample fit.
4. **Probability-measure separation:** Label option-implied volatility as a risk-neutral pricing input (Q) and realized-return volatility estimates as real-world/physical forecast inputs (P). Do not substitute one for the other, convert their difference into expected return, or claim an arbitrage/trading signal.
5. **Candidate parity and controls:** Any isolated `arch` comparison uses identical synthetic input, training windows, forecast horizon, target and tolerances against the independent implementation. Record package identity, full resolved dependencies, advisory result, hashes, and environment before execution. A failure to resolve, verify, or install is a blocked candidate result, not a silently skipped comparison. Do not change application dependencies or lockfiles.
6. **Acceptance:** Require deterministic repeatability, correct variance units and alignment, zero look-ahead, finite positive forecasts on eligible cases, explicit fail-closed unsupported cases, and numerical parity where a library is compared. Forecast quality claims require out-of-sample results against baselines and the preregistered synthetic truth. CI success alone is not technical acceptance.
7. **Resource and boundaries:** Measure hosted-runner timing and memory only if available; otherwise record UNKNOWN. Hosted CI is not target-PC evidence. GPU suitability: NO for the bounded scalar/low-dimensional volatility fit unless a measured workload demonstrates otherwise; no GPU activation is authorized.
8. **Hard limits:** Paper Only; 0 TL; Main/V5 unchanged. No licensed/market data, paid service, new production dependency, runtime/model/order path, or production activation. No changes to Master Plan task count or phase scope.

## Frozen measurement details — before measurement

- Pin the isolated comparison candidate to `arch==9.0.0` (official PyPI metadata: NCSA license expression, Python >=3.10, no release-file provenance). Resolve its complete binary-only dependency closure for Windows CPython 3.12; query OSV for every exact package/version; fail closed on findings, incomplete resolution, non-PyPI artifact host, missing SHA-256, wheel/hash mismatch, or `pip check` failure. Install only into a temporary CI virtual environment.
- Synthetic path: seed 20261222; 2,200 daily sessions and 78 intraday returns/session; 1,600 training days and 600 sequential one-day test forecasts. Zero-mean daily returns use a fixed GARCH(1,1) DGP with a preregistered temporary variance-regime shock during the test period. Daily realized variance is the sum of the 78 intraday squared returns. This process is synthetic ground truth only.
- Forecasts: prior-22-session sample variance; EWMA with fixed lambda 0.94; `arch` GARCH(1,1) Gaussian fit on training data only, parameters frozen and conditional variance updated one step at a time; HAR-RV log-linear least squares fitted only on training daily realized variance with 1/5/22-session lagged RV features. No test label enters fitting or model selection. Scale `arch` returns by 100 for numerical conditioning and convert all variance outputs back by 10,000.
- Evaluate each aligned one-day test forecast against next-session realized variance using QLIKE `log(forecast)+actual/forecast` and squared-error in daily variance units. Report annualized variance as daily variance ×252, model parameter/fit status, count and per-regime scores. No directional return forecast or expected-return inference.
- P/Q separation invariant: every model output is a physical/real-world (P) realized-variance forecast. No risk-neutral (Q) option-implied input is consumed, no Q/P difference is converted into an expected return, and no volatility forecast is fed to option pricing. Option-implied IV remains a separate pricing input under OPR-003.
- Gate: exactly 600 valid aligned predictions/model; finite positive forecast and target; optimizer convergence; native one-step GARCH recursion must agree with `arch` one-step forecast within 1e-10 in scaled variance; repeat run must reproduce parameters and aggregate scores within 1e-10. No performance-superiority threshold: a model need not win on synthetic data. Candidate use remains isolated research only; no application dependency, runtime or activation.

## Execution gates

This commit is administrative and preregisters the protocol. It does not contain measurement or acceptance evidence. Execute the single isolated synthetic measurement only after this start commit's required CI succeeds. Record exact source/commit/run/job, candidate decision, limitations, and remaining unknowns before marking the task DONE. Sync Notion task and phase after the status and CI changes; GitHub registers remain authoritative.
