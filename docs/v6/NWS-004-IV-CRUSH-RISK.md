# NWS-004 — IV crush and event/expiry risk

Status: implemented as a fail-closed research annotation, with synthetic tests. No runtime, option selection, or order path uses this output.

## Existing components reused

- `server/us/option-events.ts` already checks source freshness, flags nearby earnings/macro/SEC/news events, and blocks when required event sources are unknown. Earnings dates are date-only, not assumed release times.
- `server/us/option-volatility.ts` already creates point-in-time ATM 30-day IV, measures IV rank/percentile only with at least 200 observations spanning 330 days, compares IV with realized volatility, and reports 10%, 20%, and 30% relative IV shocks. Its shock is volatility sensitivity, not option premium P&L.
- The calendar request currently covers a short rolling range. A fresh response alone cannot establish that a longer-dated option has no earnings event before expiration.

## Added coverage

`server/us/event-iv-risk.ts` combines an earnings calendar snapshot, contract expiry, and the existing `ELEVATED` / `NOT_ELEVATED` / `UNKNOWN` IV-crush assessment. If the fresh calendar does not cover through expiry, earnings exposure and overall status remain `UNKNOWN`. A matching earnings date on or before expiry, or elevated crush risk, returns `RISK_PRESENT`. With full calendar coverage and non-elevated IV, output is only `NO_FLAG_IN_COVERED_WINDOW`; `clearanceAllowed` is always false. The helper does not infer an intraday earnings time from a date-only record.

Four deterministic tests cover earnings before/on expiry, calendar horizon shortfall, sparse/unknown IV evidence, elevated risk, stale calendar, and invalid/expired input. Existing `option-events.test.ts` and `option-volatility.test.ts` continue to cover source vetoes and IV shock math.

## Evidence and limitations

Research on options around earnings reports that implied uncertainty can rise before announcements and fall afterwards, with event risk represented unevenly across maturities/strikes. That supports explicit event-window handling, but does not make an IV-crush forecast or trading edge universal. See [Agarwalla, Saurav & Varma, earnings options study](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=4277255) and [Alexiou et al., Pricing Event Risk](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=3840081).

The current provider calendar's completeness and future coverage are not demonstrated for all expiries; that scope remains UNKNOWN and is deliberately not replaced with an automatic paid feed. No historical options dataset, realized event sample, premium P&L, or OOS effect has been established. Actual target-PC resource measurements remain UNKNOWN. CPU-only low-dimensional metadata/fixture work; no new dependency, provider request, persistent raw content, runtime activation, public data transfer, or permission change.
