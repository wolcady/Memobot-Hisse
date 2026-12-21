# V6-UQT-001 — ABD evren ve piyasa rejimi

## Teknik kapsam

`server/backtest/v6-uqt001-us-context.ts` adds a deterministic offline US context contract over the existing UDA-002 point-in-time universe result and native market inputs. It reports SPY, QQQ and IWM returns, advancing/declining/unchanged stock breadth, sector ETF leaders/laggards, VIX and a macro state, then emits a diagnostic RISK_ON/MIXED/RISK_OFF state.

The snapshot is feed-specific and as-of aligned. Universe coverage must be COMPLETE with no survivorship warning. Benchmark, constituent, sector, VIX and macro observations must match the selected feed and timestamp and be available by that timestamp. Breadth requires at least 70% of listed stocks and sector rotation requires 8 of 11 sector ETFs. Missing or misaligned information returns UNKNOWN with a reason; no values are carried forward.

The diagnostic classification uses frozen transparent thresholds in this version: VIX >= 30, negative SPY return, or any adverse macro state gives RISK_OFF; RISK_ON requires positive SPY return, positive net breadth, VIX < 20, and at least one supportive macro state; other complete contexts are MIXED. This rule is not fitted and is not an investment signal or an economic-performance claim.

## Existing baseline and repository decisions

- Reuses UDA-002 PIT US universe and the native market pulse sector ETF set. Reuses the existing FAC-004 causal/UNKNOWN discipline; no BIST code or state is consumed.
- No package, provider, persistent store, workflow, order path, model training or runtime activation was added.
- Master Plan UQT candidates R08 Qlib, R09 VectorBT, R14 Statsmodels, R20 XGBoost, R21 LightGBM, R24 scikit-learn and R25 FilterPy remain subject to their recorded scope decisions and later UQT task requirements. UQT-001 needed no additional package or installation; no candidate integration is proposed by this task.
- Synthetic offline tests only. No actual US market universe, real feed alignment, historical breadth, macro vintages, live benchmark quote or host resource performance is established.

## Verification

Four focused Node tests cover complete-context calculations, partial/survivorship-risk universes, feed/time mismatch, low coverage, VIX veto and missing macro/sector inputs. The standard CI job remains the acceptance gate. GPU: NO; the work is bounded metadata and arithmetic. Execution: free CPU GitHub CI and source-only offline fixtures; actual Windows host resources remain UNKNOWN. No other bot workload or configured resource budget is changed.

## Open gates

- V6-XPH-0008 stays OPEN/IN_PROGRESS for actual data, scientific validation and locked OOS in LRN-004. These synthetic tests are contract checks only.
- V6-XPH-0009 remains OPEN for UQT-006 forward-event and PAPER/simulation coverage.
- Point-in-time dataset completeness and source rights remain UNKNOWN. This task does not authorize a live provider or PAPER orders.


## Accepted technical evidence

Implementation: `cc04920e8f1b0c24d00d3bdc9114273ca37ed1fc`. CI 50887137457, job 157073605397: governance, `npm test` (667 total; 660 pass, 6 skipped, no failures) and `npm run build` all SUCCESS. The first run 50886663029 failed solely because of an incorrect relative test import; this was corrected before acceptance. Four focused UQT synthetic context tests passed in the successful run.

Technical acceptance does not establish real market coverage, feed rights, predictive value, scientific/locked OOS performance or host resource acceptance. XPH-0008 and XPH-0009 remain open.
