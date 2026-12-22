# V6-OQT-002 — CALL/PUT seçimi (START)

22.12.2026 | Master Plan V1.1 p.32 | Paper Only | 0 TL | Main/V5 korunur.

## Verified entry
- Current branch HEAD: `07f0dd8d36286cd7018627678b3296dd03709b66`; latest workflow on this HEAD: CI 51065044398 SUCCESS. Branch in-progress run list: 0.
- Protected Main: `d787b3c9808a5fc55255213a3ca35bc1cecc2cf7`.
- OQT-001 implementation remains accepted at `52c37f1510f4bbe4b035e1f9218a1a3f0843cd13` / CI 51064021232 SUCCESS; the following acceptance/register commit `07f0dd8d36286cd7018627678b3296dd03709b66` also passed CI. OQT-001 evaluated one supplied option candidate and did not rank a chain.
- OQT-002 depends on OQT-001 and completed OPR, ODA, UQT and VAL prerequisites. Only this task is starting.

## Exact scope
Master Plan V1.1 / PLAN_SCOPE.json:
“Long CALL/PUT V5 strateji envanteri; trend, breakout, reversal, event avoidance; delta, DTE, moneyness, likidite ve vade seçimi deneyleri.”

## Existing V5 inventory and baseline to preserve
Sources reviewed: `server/us/option-setups.ts`, `server/us/options-strategy.ts`, and `server/us/options-strategy.test.ts`.
- Protected option setup IDs: `OPT_TREND`, `OPT_MOMENTUM`, `OPT_BREAKOUT`, `OPT_VOLATILITY`, `OPT_MEAN_REVERSION`; long CALL and long PUT can be generated under existing direction/regime checks. Mean-reversion is the existing reversal-like setup; it is not relabelled as a separately proven reversal strategy.
- Existing V5 selection requires side match, configured calendar DTE, valid same-session quote, signed delta in the existing 0.25–0.75 band, positive uncrossed quote and spread limit, then uses its current quality order. This is a descriptive baseline, not a claim that settings are scientifically optimal.
- Existing setup generation has no standalone earnings/event avoidance window. OQT-002 will treat present, timestamped event context as a conservative synthetic veto; no event source, taxonomy, or impact model is added.
- UQT-to-OQT predictive payload stays limited to direction, horizon and event context. Strategy IDs/factors and detailed stock setup evidence are not added to the UQT envelope. Trend/breakout/mean-reversion inventory is V5 context only; unsupported classifications cannot manufacture an option side.

## Preregistered OQT-002 research boundary
- Isolated TypeScript research module and explicitly synthetic candidate fixtures; no V5 runtime route, provider call, database write or order.
- Candidate profiles vary absolute delta, calendar DTE/expiry distance, signed moneyness, quoted spread and displayed bid/ask size. Targets and limits are explicit policy inputs; no synthetic tie-breaker becomes a live default.
- Eligibility first reuses the OQT-001 independent candidate veto. LONG maps to CALL and SHORT to PUT; opposite-side candidates are rejected. Present event context, duplicate/ambiguous candidates, missing/stale/future data, crossed quote or out-of-policy metrics fail closed.
- Emit deterministic research ranking/selection, all rejection reasons, profile version and input lineage. Output remains candidate-for-evaluation, `NO_ORDER`, `paperAllowed=false`. No EV, payoff distribution, win probability, stops/targets, exits or performance conclusions (OQT-003/004/005).
- Report selection counts and axis sensitivity/stability only. Synthetic behavior is not market edge, fill quality, forecast calibration or scientific acceptance. Actual historical chain coverage and feed rights remain unknown.
- No new dependency. Bounded CPU enumeration; GPU NO; target-host resources UNKNOWN. Existing repo decisions remain unchanged; no prior benchmark rerun.

## Related records reviewed
- OQT-001 implementation and accepted CI.
- ODA-003/004/005/006: eligibility, immutable snapshot/replay coverage, cohort and PAPER gates; no historical-chain coverage claim.
- UQT-005: options context only direction/horizon/event.
- VAL-003/004/005 and FAC-005/006: synthetic cost, leakage/multiple-testing and strategy identity boundaries; no OOS claim.
- OPR-006: synthetic arithmetic only, not observed quote/fill evidence.
- XPH-0010 remains targeted to OQT-006; XPH-0008 remains LRN-004; XPH-0001 OPS-001 and XPH-0028 REL-001 remain open. RISK-0001/0002 remain open; synthetic work does not close them.

Implementation is recorded in docs/v6/OQT-002-SELECTION.md and server/backtest/v6-oqt002-selection.ts with focused synthetic tests; task acceptance remains pending its own successful CI and evidence record.\n\nNo OQT-003 or later scope is started.
