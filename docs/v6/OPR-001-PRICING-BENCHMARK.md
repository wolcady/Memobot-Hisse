# V6-OPR-001 — Pricing benchmark

Status: IN_PROGRESS; task start CI 50981537888 SUCCESS. Repo wolcady/Memobot-Hisse, branch v6-foundation; Paper Only, 0 TL; Main/V5 unchanged.

## Master Plan scope

QuantLib and Vollib benchmark against a Black-Scholes-Merton reference; American exercise binomial/finite difference; dividends, rates, calendar and multiplier.

## Candidate baseline

- V6-R18 QuantLib and V6-R19 py_vollib are existing research candidates, not accepted dependencies.
- Existing ODA-001 static review for py_vollib was metadata only; reuse its historical record and do not repeat that audit. This source check identifies current upstream package naming and metadata; runtime parity remains unknown.
- QuantLib had no recorded version, pin, license or package execution evidence in the repo register before this OPR source review.

## Work boundary

Task start authorizes scoped research and deterministic benchmark design only. No package install, lockfile/dependency change, market-data fetch, runtime/provider integration, paid resource, production adoption or order. Verify current official package docs, licenses and advisories before comparing any library; if execution requires installing a candidate, stop at isolated documentation/preflight unless an existing approved environment/pin applies.

## Planned evidence

1. Independent closed-form European BSM reference and independent binomial American reference with fixed input/output units.
2. Deterministic grid spanning spot/strike/maturity/volatility/rate/dividend and zero/invalid/boundary cases; documented tolerances and no-arbitrage bounds.
3. Candidate outputs and supported-domain/error behavior, only after package/version/security/license/install authorization is established.
4. CPU runtime and peak memory for the bounded workload; GPU not presumed useful.
5. Decision: accept for scoped mathematical reference, defer pending specific evidence, or reject for parity/security/maintenance/resource reasons. No inference of option-market data or fill accuracy.

