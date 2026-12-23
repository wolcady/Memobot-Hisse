# V6-RSK-003 — Option and same-underlying exposure contract

## Implementation

`shared/option-risk-exposure.ts` is a side-effect-free evaluator over an explicit account snapshot. It validates each equity position's account, observation time and mark, and each option leg's account, contract, multiplier, entry chronology, quote, quote-linked Greeks, strike, premium and expiry. New York calendar dates determine option days-to-expiry. A rejected row rejects the full snapshot rather than allowing partial totals.

For every option leg, it calculates signed delta-equivalent shares and USD delta notional, gamma PnL for a 1% underlying move, vega per 1 volatility point, theta per calendar day, long premium debit at risk, and a conservative standalone maximum loss. It then groups by underlying, combines equity and option delta, reports gross/net exposure and overlap, and retains exercise/expiry/moneyness flags.

Units are explicit: option delta is shares per share; gamma is premium USD/share per underlying USD/share squared; theta is USD/share/calendar-day; vega is USD/share per absolute volatility. Contract-scaled output uses multiplier 100. Gamma stress is `0.5 × signed contracts × multiplier × gamma × (0.01 × spot)^2`.

Long-option maximum loss uses entry premium, not current mark. Short-put expiry maximum loss is the underlying-zero bound after entry credit. Naked short calls fail closed with `UNBOUNDED_SHORT_CALL_MAX_LOSS`. No spread or covered-call offset is claimed. `optionMaximumLossUsd` is deliberately labeled as options-only; stock basis and whole-account maximum loss are not inferred.

## Synthetic test evidence

`node --test server/us/option-risk-exposure.test.ts`: 14/14 PASS. Coverage includes long/short signs and contract multiplier, delta overlap and same-underlying aggregation, gamma/vega/theta units, entry premium versus current mark, bounded short put and blocked naked short call, expiry and early-exercise flags, invalid/expired contracts, stale/future quote and Greeks, future entry, mismatched account/contract/quote, duplicate IDs, multiplier and equity spot mismatch.

`npm run build`: PASS; existing >500 kB chunk advisory remains. `git diff --check`: PASS. Full local `npm test`: 838 total, 831 PASS, 0 FAIL, 7 existing SKIP. The Linux environment required temporary, untracked compatibility paths for the repository's Windows renderer test (`runtime/borsapy-venv/Scripts/python.exe` symlink to available Python 3.12 and an Arial-compatible local font path); no tracked renderer or test code changed. The exact Windows GitHub CI is the acceptance authority.

## Boundaries and unknowns

There is no supplied authorized live account/position snapshot, verified broker assignment/exercise event, OPRA quote feed, historical entry premium provenance, or target-PC measurement. Those facts remain UNKNOWN. This contract does not connect to the existing equity PAPER preflight, change V5 ceilings, alter the existing conservative other-assets veto, reconcile broker state, grant order permission, or prove XPH-0003 closed. XPH-0003 remains OPEN for a consumer-level fail-closed shared preflight and EXE regression.

No dependency, network provider, persistence, UI, model, runtime, order or Main/V5 change. Paper Only, 0 TL; CPU-only bounded arithmetic; GPU NO. Real host/resources UNKNOWN.


## Exact task CI acceptance

Implementation commit `66247d7658607deb4a438aa4bebbb5235eee4f2d`; [CI #594 / 51318626597](https://github.com/wolcady/Memobot-Hisse/actions/runs/51318626597), job `158535808644`, completed SUCCESS. Required governance, full `npm test`, and `npm run build` steps passed. Task accepted as bounded synthetic contract only. XPH-0003 remains OPEN; no consumer integration or EXE regression is claimed. Actual account, quote, premium provenance and target-PC resources remain UNKNOWN.
