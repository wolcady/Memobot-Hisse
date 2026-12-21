# UQT-003 — US ML comparison

Status: DONE — synthetic technical acceptance only. Paper Only; 0 TL; Main/V5 unchanged. No model activation, recommendation or orders.

## Scope and implementation

- Separate US-only inputs: US_DAILY, USD, 1d, SPY benchmark identity, a single price basis and universe manifest hash. Exact as-of and SHA-256 source identity are validated. Duplicate symbol/date, mixed cohorts, malformed label windows, non-finite features and incompatible labels fail closed.
- Forecast horizons 1, 5 and 20 sessions are run as distinct experiments and require matching horizon labels. Labels not yet mature at the as-of time remain explicit null; they cannot enter a fit until known before that validation decision date.
- Native fold-local Ridge and ElasticNet coordinate descent are compared with an equal prediction ensemble (arithmetic mean of those two models) and the unchanged V5 score baseline. No validation row or locked OOS row is used to fit weights.
- ADV20 USD minimum liquidity is an explicit candidate gate; per-date eligible coverage is reported. Reports include tie-aware Spearman Rank IC, ICIR, top-K turnover, gross target return and net proxy return. The first selected basket is charged a full entry proxy; later turnover uses top-K replacements.
- Net proxy uses the supplied fixed synthetic one-way bps assumption and 2 × turnover. It is not VAL-003 order-book, fill, capacity or slippage simulation.
- Six focused synthetic tests cover deterministic repeated output, separate 1/5/20 horizons, US/SPY cohort checks, cutoff/maturity, explicit missing labels, liquidity exclusion, duplicate rejection and fail-closed behavior. CI 50912465419/job 157160370758 passed governance validation, the complete 681-test suite (675 pass, 6 skipped, 0 fail) and build.

## Candidate and safety decisions

V6-R16 scikit-learn is not used; native TypeScript math is the comparator. V6-R20 LightGBM remains REJECTED due to CVE-2026-92786. V6-R21 XGBoost remains an uncleared CANDIDATE; it was not installed or executed. No external model package was added. Locked OOS was not read or consumed, and model activation/orders remain disabled.

## Limits and gates remaining

This acceptance establishes deterministic synthetic technical behavior only. It does not establish actual SPY-relative label construction, real US data eligibility or rights, predictive merit, scientific locked-OOS performance, target-host resource use, or PAPER readiness. These remain UNKNOWN; XPH-0008 and XPH-0009 remain open. UQT-003 is DONE, while the UQT phase remains IN_PROGRESS (3/6).
