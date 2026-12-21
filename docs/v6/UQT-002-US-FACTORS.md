# UQT-002 — US factor research engine

Status: technical acceptance recorded (synthetic-only). Branch: v6-foundation. Paper Only; no orders or model activation.

## Scope and boundary

The native US research path consumes the existing SEC point-in-time archive contract and FAC cross-sectional analysis. It keeps the V5 baseline scores as read-only values. It does not install Qlib or another new package, fetch live SEC/market data, train weights, issue recommendations, or place orders.

UQT-002 provides six cross-sectional factor IDs: book-to-price, equity/assets quality, ROA profitability, 20-session momentum, one-session reversal, and 20-session post-announcement abnormal price drift. Financial inputs are selected through exact SEC FactQuery keys and the archive's as-of cutoff. Missing or conflicting facts remain missing. Price-to-book uses a raw contemporaneous close; financial metrics are not silently currency-converted. Earnings drift requires a known pre-announcement consensus, observed event, and aligned benchmark history. FAC-002 market and sector neutralization is applied per factor.

## Qlib review

The BQT-002 owner-approved disposition for Qlib (V6-R08, pyqlib 0.9.7) remains INTEGRATE_LATER for selective feature evaluation only. The existing isolated Linux synthetic comparison is reused; it is not repeated here and is not evidence of Windows compatibility, real-market performance, or Alpha158 parity. No dependency is added. The UQT-002 native implementation remains the execution path.

## Candidate dispositions

- Polars (V6-R05): BENCHMARK_REQUIRED only for a named, authorized representative US OHLCV/SEC partition. Compare native TypeScript and DuckDB with identical cutoff, revisions, missingness, units, and identities. Do not infer speed or memory benefit from prior BIST-only results.
- DuckDB (V6-R06): INTEGRATE_LATER. Reuse prior synthetic evidence; any US-specific validation requires the authorized partition and separate integration approval.
- Pandera (V6-R55): BENCHMARK_REQUIRED only if an actual tabular US research pipeline needs validation beyond the native TypeScript contracts. Reuse prior BQT evidence and test only US-specific cross-field PIT/schema fault coverage.

No new dependency, pin, license clearance, or integration approval is requested by this task.

## Verification and limits

Initial implementation commit e04d8b33f089327057418e8eb77c8f5b2858bf1a passed CI 50890080751. PIT and filing-parity corrections c49b1dcbae5a35c2313dbcccacabb99fa6350fee and 6a669acb3b0d53dbbfe6d5228d89859953ffb162 passed CI 50893371694 and 50894291075. Final focused tests at 51a531b9a69d73ec3624c63aecbad03ff35a5bb9 passed CI 50895722935, including governance, npm test, and build.

Latest implementation/test commit 61d2ddaf3ee7c6a4cf0116f47bb1e723a1c3a3a8 passed CI 50900948062, including governance validation, npm test, and build. Synthetic fixtures verify V5 score preservation and per-factor Spearman rank comparison, disabled activation/orders, exact numeric/ISO cutoff identity, single benchmark/feed/price-basis cohort, exact SEC original/amendment visibility, filing-vintage mismatch rejection, and earnings drift using pre-announcement consensus with aligned returns. This is a technical task acceptance only. It does not establish real-data eligibility, predictive value, scientific/locked out-of-sample acceptance, Windows target-host resource use, or source rights. Those remain UNKNOWN. XPH-0008 and XPH-0009 remain open; the UQT phase remains IN_PROGRESS.
