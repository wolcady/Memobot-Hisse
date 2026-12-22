# V6-OQT-002 — Long CALL/PUT candidate selection

Status: DONE — synthetic technical selection contract only.
Implementation commit: `9bd1c5bf88140cb20cfa3c00dfc2ea1209d310c4`. CI: [51071616199](https://github.com/wolcady/Memobot-Hisse/actions/runs/51071616199), job `157693367832`, SUCCESS; governance, `npm test`, and `npm run build` PASS. Full test summary: 715 tests, 709 passed, 6 skipped, 0 failed. Seven focused OQT-002 tests pass.

Two earlier runs failed and were corrected: `51070724192` (test source line-break escaping) and `51071159501` (empty candidate set was returned with the wrong status). Neither is acceptance evidence.
Repository: wolcady/Memobot-Hisse · branch: v6-foundation · Paper Only · 0 TL.

## Exact scope
Master Plan V1.1 / PLAN_SCOPE.json (p.32): “Long CALL/PUT V5 strateji envanteri; trend, breakout, reversal, event avoidance; delta, DTE, moneyness, likidite ve vade seçimi deneyleri.”

## V5 inventory recorded
Reviewed current V5 sources `server/us/option-setups.ts`, `server/us/options-strategy.ts`, and `server/us/options-strategy.test.ts`.
- Existing setup catalog: `OPT_TREND`, `OPT_MOMENTUM`, `OPT_BREAKOUT`, `OPT_VOLATILITY`, `OPT_MEAN_REVERSION`; it can emit long CALL or long PUT setups under existing underlying direction and regime gates.
- `OPT_MEAN_REVERSION` is the existing mean-reversion setup and is only reversal-like; no independent reversal strategy or edge is claimed.
- Existing selection uses matching option side, configured calendar DTE, current-session quote age, signed delta 0.25–0.75, positive uncrossed bid/ask and spread ceiling, with the existing deterministic quality ordering.
- V5 setup generation has no independent event-avoidance window. OQT-002 adds a conservative research veto when the timestamped UQT event context is present. It does not identify event class or estimate impact.
- V5 strategy identity and detailed underlying features remain outside the OQT handoff. OQT receives only UQT direction/horizon/event context and makes option candidate selection independently.

## Implemented research selector
`server/backtest/v6-oqt002-selection.ts` first calls the accepted OQT-001 gate for each supplied candidate, then:
1. maps UQT LONG to long CALL and SHORT to long PUT; opposite option sides are vetoed;
2. keeps this experiment synthetic-only, vetoing indicative/OPRA or mixed cohorts;
3. vetoes a present event context, weak displayed top-of-book size under the explicit profile, duplicate contract IDs, empty/oversized candidate sets and all OQT-001 rejections;
4. ranks eligible candidates lexicographically by distance from explicit absolute-delta target, calendar-DTE target, signed-moneyness target, then narrower spread, larger minimum displayed size and contract ID;
5. returns the ordered supplied subset, candidate-specific stable reasons, the specific OQT-001 veto code(s), selected candidate ID, input source/hash references and profile version. It is labelled `SUPPLIED_CANDIDATES_ONLY`, `NO_ORDER` and `paperAllowed=false`.

Profile thresholds/targets are caller supplied and validated against OQT-001 hard bounds. No implicit live defaults, expiry-calendar package, pricing dependency or V5 runtime route was added. Moneyness uses signed log(S/K) for CALL and log(K/S) for PUT in basis points; positive values mean in-the-money for either side. DTE is explicitly calendar days, not trading sessions. Displayed size is a top-of-book proxy, not executable liquidity.

## Synthetic checks
The new offline test file covers:
- both LONG→CALL and SHORT→PUT; opposite-side veto;
- three explicit profiles selecting different synthetic delta/DTE/moneyness candidates, demonstrating profile sensitivity only;
- conservative event veto and untimestamped event fail-closed;
- stale/future/crossed/thin quote veto;
- non-synthetic feed cohort isolation;
- duplicate IDs, empty set, deterministic tie behavior under input permutation and invalid profile/policy.

The above are synthetic contract tests only. Selection changes across profiles are expected sensitivity, not evidence that any profile is superior. No strategy return, fill, cost-adjusted EV, win probability, calibrated forecast, market advantage or scientific/OOS conclusion is produced. OQT-003/004/005 remain untouched.

## Dependencies, resources, and unresolved data gates
No new package or external runtime is required; bounded CPU-only enumeration, GPU NO. Hosted Windows CI is not a target-PC resource measurement; RAM/CPU/VRAM/disk/latency remain UNKNOWN. Historical full-chain coverage, feed entitlement and licensed data remain unverified. V6-XPH-0010 remains for OQT-006; XPH-0008 for LRN-004; XPH-0001 for OPS-001; XPH-0028 for REL-001; RISK-0001/0002 remain open. No synthetic selector test closes these findings.

Existing candidate decisions are unchanged. OQT-001's scoped QuantLib, Vollib and Pandera integration REJECTs remain specific to OQT-001; OQT-002 uses neither those packages nor a new dependency. No prior shared-package benchmark was repeated.
