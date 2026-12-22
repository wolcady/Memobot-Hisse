# V6-OPR-006 — Theoretical value, premium gap and round-trip costs

**Disposition:** ACCEPT for deterministic synthetic mathematical/cost arithmetic only. Measurement commit 943863645bb7303c2703e7e962925c94c7677f8c; CI [51045618045](https://github.com/wolcady/Memobot-Hisse/actions/runs/51045618045), job 157604530583, SUCCESS. Governance validation, OPR-006 step, npm test and build passed.

## Frozen synthetic scenarios

- Standard-library BSM reference; S=100, r=2%, q=0%; strike/spot ratios 0.9/1.0/1.1; DTE 7/30/90; IV 18.75/25/31.25%; calls and puts.
- 54 theoretical base cases. For each, the deterministic uncertainty envelope repriced nine combinations of spot ±10%/0 and IV ±25%/0. This is a sensitivity range, not a probability interval or calibrated confidence interval.
- Synthetic market-mid premium shifts −10%, 0%, +10%; full bid-ask spread 2%, 10%, 25% of mid; per-side fees 0%, 0.5%, 1%; long and short round-trip side conventions. Total: 2,916 cost scenarios.
- Synthetic bid/ask prices and round trips are arithmetic scenarios only; they do not represent observed markets or executable fills.

## Results

All preregistered checks passed: exact repeat, analytical call-put parity (maximum error 1.42e-14), bid ≤ mid ≤ ask, spread width, premium-gap identity, equal gross spread loss for long and short unchanged-mid round trips, larger spreads not cheaper, and fees worsening results. Negative spot was rejected; zero-time call returned intrinsic value. All theoretical values were finite and nonnegative.

Across the 54 contracts, average deterministic model-uncertainty envelope width was 10.85390 premium units; the widest was 19.31804. This wide range reflects the deliberately broad ±10% spot and ±25% IV stresses, not uncertainty calibrated from market observations.

Example only: 30-day ATM call at 25% IV had theoretical BSM 2.93925. A synthetic +10% premium shift produced mid 3.23317; with 10% full spread, bid 3.07151 and ask 3.39483. A hypothetical long round trip at unchanged mid produced −0.32332 spread loss; 0.5% fees per side added −0.03233, for −0.35565 net. A favorable premium move of 0.35565 would be required to offset those modeled costs under the same simplified assumptions. No trade or fill is implied.

Maximum modeled unchanged-mid round-trip cost in the grid was 3.71234 premium units. These are price-unit arithmetic outputs, not dollar PnL or an execution-cost estimate for a real instrument.

## Local preflight fixes

Before committing, local synthetic preflight exposed two test-logic/math issues: short round-trip PnL initially used the long-side sign convention, and one deep out-of-the-money BSM subtraction could produce a tiny negative floating-point residual. The signed short PnL was corrected and theoretical prices are clamped at zero; the nonnegative output invariant was added. The revised local run passed, and the committed Windows CI measurement passed.

## Resource, dependencies and limits

Hosted Windows measurement took about 0.009 seconds. Peak working set was unavailable (UNKNOWN); target-PC resource use is UNKNOWN. Low-dimensional deterministic arithmetic used CPU; GPU suitability NO. No new package or application dependency was introduced. No model, strategy, trade, expected-return, edge, or fill claim; no runtime/model/risk/order/deployment activation. Paper Only; 0 TL; Main/V5 unchanged.
