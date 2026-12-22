# V6-OPR-003 — IV surface

Status: **ACCEPTED — synthetic mathematical research reference only**. Repo `wolcady/Memobot-Hisse`, branch `v6-foundation`. Paper Only; 0 TL; Main/V5 unchanged.

## Scope and environment

The run used no market data, observed option quote, premium, broker fill, order, or account information. QuantLib and canonical Vollib were installed only in a temporary Windows CI virtual environment after resolution, OSV preflight and wheel hash verification. No project dependency, lockfile, runtime or production integration changed.

- Implementation commit: `908f64242c8367fe1482b1c0d3f3243bb367a7f5`
- Measurement CI: [51031692423](https://github.com/wolcady/Memobot-Hisse/actions/runs/51031692423) — job 157557066202 SUCCESS. Governance validation, isolated OPR-003 measurement, `npm test` and `npm run build` all passed.
- Environment: Windows Server 2025; CPython 3.12.10 x64; reported 4 CPUs. Peak working set: UNKNOWN (unavailable). Target PC resource use: UNKNOWN.

## Package and advisory preflight

The isolated resolver pinned QuantLib 1.44.1 and Vollib 1.0.11 and resolved 11 packages total. An official OSV query returned 0 findings; resolved wheel SHA-256 hashes were enforced for download and isolated installation; `pip check` passed.

Resolved packages: QuantLib 1.44.1, vollib 1.0.11, cody-special 1.0.0, lets_be_rational 1.1.2, numpy 2.5.5, pandas 3.1.2, piecewise-rational 1.0.0, python-dateutil 4.0.0, scipy 1.18.1, simplejson 3.20.2, tzdata 2026.6.

## Synthetic measurements

The fixed seed generated 252 historical IV observations, five expiries (30, 60, 90, 180 and 365 days), nine log-moneyness nodes from -0.4 to 0.4, and 45 total surface cells.

| Measure | Result |
| --- | ---: |
| Synthetic IV rank | 78.036% |
| Synthetic IV percentile | 86.905% |
| Matched 21-session realized volatility, annualized sample standard deviation | 15.407% |
| ATM IV at 30 / 60 / 90 / 180 / 365 days | 19.205% / 19.411% / 19.616% / 20.233% / 21.500% |
| Nearest-grid 25-delta put IV minus call IV | 1.8 volatility points |
| Valid surface cells | 45 / 45 |
| Vollib and QuantLib IV solver cases | 82 eligible and passing / 90 total; 8 boundary or low-Vega cases fail-closed unsupported |
| Eligible IV solver failures | 0 |
| Maximum absolute IV round-trip error, QuantLib / Vollib | 9.5641e-12 / 6.1898e-12 |
| Maximum price difference between references | 2.8422e-14 USD/share |
| Deterministic repeat | Exact normalized result match |

The realized and implied volatility values describe separate synthetic series. Their difference is not an expected-return or trading signal. Skew uses the nearest supported grid nodes to 25-delta; no interpolation was performed.

## Calibration and no-arbitrage checks

SVI raw total-variance and Hagan SABR with beta fixed at 0.7 were fitted independently for each synthetic expiry. All ten fit diagnostics converged. Maximum SVI RMSE was 6.39555e-5 total variance against a preregistered limit of 0.005. Maximum SABR RMSE was 0.00142633 annualized volatility against a limit of 0.02.

Some SVI parameters approached search bounds from the 60-day through 365-day slices. The residual check passed, but this indicates weak parameter identification; the fit parameters are diagnostics, not stable market estimates or an adopted surface model.

| Discrete check on the tested 45-cell grid | Violations |
| --- | ---: |
| Call prices nonincreasing by strike | 0 |
| Discrete call convexity by strike | 0 |
| Calendar total variance nondecreasing at matched moneyness | 0 |
| Put-call parity | 0 |
| Maximum put-call parity error | 4.2633e-14 USD/share |

These finite-grid checks do not prove arbitrage freedom at untested strikes, maturities or between nodes.

Negative controls classified a missing cell as `DISABLED_INSUFFICIENT_INPUT`, duplicate as `REJECTED_DUPLICATE`, nonfinite IV as `REJECTED_NONFINITE`, and flat-history IV rank as `UNDEFINED_FLAT_HISTORY`.

## Disposition and limits

**Accept OPR-003 only for the measured synthetic mathematical-reference domain.** This establishes deterministic calculations and fail-closed controls on the preregistered grid. It does not establish fit quality or arbitrage freedom for a market chain.

No sufficiently clean authorized market option chain was available. Real-chain IV surfaces and SVI/SABR calibration remain **DISABLED** until the relevant ODA data-quality and permission gates provide a qualifying chain. No candidate becomes a production dependency; no model, runtime or order path is activated. Target-PC memory, latency and resource performance remain UNKNOWN.
