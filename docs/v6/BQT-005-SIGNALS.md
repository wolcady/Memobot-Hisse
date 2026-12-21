# BQT-005 — Expected return, horizon and signal contract (Paper Only)

Master Plan V1.1 p.29. Native technical research output only; no automated order, model activation, external provider or live schedule. BQT-004 strategy scores and BQT-003 equal-weight sector/liquidity residual score are reused without changing accepted ranking benchmark behavior; the latter is a deterministic tie-break, not a return prediction. Every PIT universe member × strategy × horizon is retained including rejected rows.

## Fixed estimator and safety contract
- Horizons 1 and 5 exchange sessions; explicit schedule known at decision, planned next-session open reference entry and horizon close, no same-session quote fill. Signal validity is next session [max(decision+latency, open), close); if latency misses calibrated entry open or expiry, reject. Forecast crossing locked boundary rejected. Current known raw quote is a reference only, not tomorrow's executable price; no order is sent.
- Historical BQT-004/BQT-003 selection reconstructed from each decision snapshot, no outcome-driven candidate selection. Full explicit instrument × horizon label manifest including null; source hash, entry/end session and chronology; date group omitted if any selected outcome missing or immature. Strict availability + positive embargo before current cutoff, no locked outcome read; nonoverlap per horizon, equal mean of selected daily cohort means. Labels are comparable adjusted next-open-to-horizon-close fractional gross returns supplied by a PIT adapter; real entry/mark and corporate-action completeness and rights remain upstream acceptance gates.
- Minimum 8 mature nonoverlapping dates; fixed two-date circular block bootstrap 1000 repetitions seed 23, 95% approximate mean confidence interval via VAL-005; separate descriptive empirical 5/95% outcome quantiles (not calibrated predictive confidence). Small-sample/nonstationarity/dependence and multiple-testing limitations; this is cohort estimate, not an individualized expected return. Estimate attached only to top-K selected strategy rows; all other rows and veto reasons retained. No fitted model/horizon selection from holdout.
- VAL-003 static known-quote cost estimate reuses exact tick rounding, bid/ask, slippage, commission, exchange/tax, lot and conservative displayed-size participation. Unknown, stale, future or too-small quote rejects; no future or actual fills assumed. Net gross estimate minus flat-reference round-trip cost; approximate stress, no gap/fees-at-future-price or realized net claim. Net lower mean interval must exceed fixed threshold. Entry reference is estimated buy price, stop distance clipped from FAC adjusted volatility × sqrt(horizon), target illustrative expected gross gain from entry, tick rounded down. Stop/take are paper scenarios, no protection, guaranteed execution or risk-policy authorization. Missing/nonpositive levels veto.
- Immutable deterministic ID includes source, strategy, horizon, as-of, config and calibration provenance; output includes cutoff, forecast end, valid-from, expiry, rejected reasons, model coverage, training hashes, quote ID, no activation. BQT-006 can retain selected/rejected/no-entry records with separate outcome truth; no real trades.

## Synthetic benchmark
12 generated securities, 55 historical decision dates; four strategies × two fixed horizons; 16 paper candidates, 80 rejected of 96 rows.
| Strategy | Sessions | Mature nonoverlap dates | Gross cohort estimate | 95% approximate mean CI |
|---|---:|---:|---:|---:|
| momentum | 1 | 54 | 0.324% | 0.299% to 0.354% |
| momentum | 5 | 10 | 6.945% | 5.791% to 8.180% |
| meanReversion | 1 | 54 | 0.480% | 0.442% to 0.520% |
| meanReversion | 5 | 10 | 4.804% | 4.156% to 5.690% |
| breakout | 1 | 54 | 0.353% | 0.325% to 0.382% |
| breakout | 5 | 10 | 6.088% | 5.117% to 7.085% |
| earningsDrift | 1 | 54 | 0.461% | 0.438% to 0.488% |
| earningsDrift | 5 | 10 | 4.778% | 4.272% to 5.459% |

Generated trend-biased tape, purely synthetic, not a forecast for actual stocks. 8/8 BQT-005 focused tests PASS, 6/6 affected BQT-003 regressions PASS. Reproduce `node --test server/backtest/v6-bqt005-signals.test.ts` and `node scripts/v6-bqt005-baseline.mts`. Linux Node v24.24.0, median 203.534 ms on 5 repeated runs, peak process RSS 109508 KiB; CPU-only sequential bounded cohort, no GPU benefit expected, target host UNKNOWN. No new disk or worker budget, other bots untouched.

## Repo scope
No new candidate is required by BQT-005; BQT/FAC/VAL native math, quote and bootstrap directly reused. R16 sklearn scoped reject with accepted oracle, R20 security reject, R09 current production route reject; R08 Qlib/DuckDB selective later, R24 Alphalens, R25 FilterPy, R51 bist-quant prior scoped dispositions unchanged; R14 statsmodels separate BQT-001 regime benchmark remains unresolved, no new install/activation. No repeat earlier accepted benchmarks or production integration. Native code has no Python bridge, new dependency license/security/Windows complexity avoided; full Windows standard CI pending, actual host resource UNKNOWN. No scientific/production claim. XPH-0007 BQT-006, XPH-0008 LRN-004 actual licensed PIT data, experiment family/multiple testing/single-use locked OOS, XPH-0001 OPS and REL gates preserved.


## Technical acceptance

BQT-005 technical DONE: native fixed 1/5-session cohort gross/net return and approximate block-bootstrap mean CI, empirical outcome interval, PIT mature/nonoverlapping label dates with embargo; quote cost stress via VAL003, validity/latency, illustrative stop/TP, all 96 candidate/rejected records (16 paper candidates, 80 rejected, synthetic only). 8/8 new focused and 6/6 affected ranking tests PASS. CI 50875734277/job 157033999226 SUCCESS; required governance, npm test and build PASS; exact SHA 046fa81288802dd818448cd1713fb58c3c96c7e7. No new dependency or production model/order activation, prior scoped repo decisions maintained, R14 BQT-001 regime gap remains. Actual real PIT data, scientific confidence calibration, entire experiment family/multiple testing and single-use locked OOS remain LRN-004/XPH-0008; XPH-0007 BQT-006, XPH-0001 OPS/REL host gates OPEN. Main/V5 protected, 0 TL, no other bot change, GPU NO host UNKNOWN. BQT 5/6, 66/146 (45.21%); BQT-006 PLANNED until closure CI.
