# V6-OQT-003 — Contract-level net scenario economics

Status: DONE — synthetic technical/economic arithmetic only. Final acceptance-register CI [51090044768](https://github.com/wolcady/Memobot-Hisse/actions/runs/51090044768) initially failed governance because the CI evidence row lacked the required numeric job ID; corrected in follow-up record commit. Implementation commit: `5ae56a73fa4c4f4bc8b69fb523c9c7a16517c9e6`. CI: [51091515001](https://github.com/wolcady/Memobot-Hisse/actions/runs/51091515001), job 157762491668, SUCCESS; governance, `npm test`, and `npm run build` PASS. Twelve focused OQT-003 synthetic tests pass. Final code revision suppresses European BSM entry/theta/IV outputs on American expiry scenarios; American early exit remains fail-closed. Paper Only, 0 TL, Main/V5 unchanged.

## Exact scope
Master Plan V1.1 / PLAN_SCOPE.json p.32: “Sözleşme bazlı net EV: PnL dağılımı, spread, fee, slippage, theta, IV crush, exercise/expiry; senaryo tabanlı beklenen getiri.”

## Implementation boundary
The isolated TypeScript evaluator re-applies OQT-001 to a single supplied contract and only evaluates synthetic equity/option cohorts. It requires a matching OQT-002 SELECTED_FOR_FURTHER_RESEARCH contract identity and re-applies OQT-001; it cannot select or substitute contracts. It does not fetch chains, write databases, or connect to an order route. It emits per-scenario gross and net USD PnL, costs, return on paid premium, deterministic theta-only and IV-shock sensitivities, and a caller-weighted scenario mean. Weights are explicit scenario assumptions, not fitted or calibrated probabilities; the output is not a market-calibrated expected value. Status remains SCENARIO_ONLY with NO_ORDER and paperAllowed=false.

European BSM repricing uses a bounded standard-library TypeScript implementation with a documented normal-CDF approximation. Expiry uses exact long CALL/PUT intrinsic. Exit mark is synthetic theoretical value reduced by explicit exit spread and slippage assumptions; neither is a guaranteed/executable fill. Entry assumes a synthetic ask and explicit adverse entry slippage. Per-side fees and an in-the-money expiry exercise fee are charged with a standard 100-share deliverable. Nonstandard deliverables are vetoed. Exact expiry settlement is supported for standard 100-share contracts; American early-exit valuation is explicitly vetoed because the retained OQT module has no accepted American early-exercise pricer. A European BSM approximation is never used to value an American early exit.

## Frozen assumptions and calculations
- Synthetic option: spot 100, strike 100, IV 25%, 30 calendar DTE, bid 2.80, ask 3.20; annual risk-free 2%, dividend yield 0%.
- Scenario exits specify terminal/current underlying, IV, remaining years, expiry flag, exit spread/slippage, and explicit nonnegative weights summing to one. Maximum 256 scenarios.
- Long-only premium PnL: (synthetic exit price after spread and slippage − ask after entry slippage) × multiplier × quantity − fees − applicable exercise fee. Weighted mean is the sum of scenario weights × scenario net PnL.
- A decomposition field reports time passage at unchanged spot/entry IV and IV shock at the scenario spot/time. These are arithmetic sensitivities, not estimated causal contributions or forecast probabilities.

## CI attempt and correction

Initial implementation CI [51084167153](https://github.com/wolcady/Memobot-Hisse/actions/runs/51084167153) passed governance but TypeScript build found the missing nullable UQT event field. Retry CI [51084802354](https://github.com/wolcady/Memobot-Hisse/actions/runs/51084802354) found widened literal inference for `sourceTask`; fixture now uses the OQT-001 input type directly. A numerical regression checks OPR-006's 30-day ATM call anchor (2.93925) within 0.00002.

## OQT-002 selection handoff and numerical guard

The calculator now requires OQT-002's selected-for-further-research contract ID to match the OQT-001 candidate, with negative tests for absent selection, contract mismatch and snapshot-hash mismatch. The European BSM result is clamped at zero to preserve the nonnegative price invariant under floating-point tails.

The first selection-gate build [51086607320](https://github.com/wolcady/Memobot-Hisse/actions/runs/51086607320) found a TypeScript optional-value narrowing issue; the already runtime-validated selection object is now narrowed locally.

Execution costs reconcile as entry half-spread, entry slippage, exit spread, exit slippage, one or two per-side fees depending on expiry vs early exit, and ITM exercise fee. Net PnL equals scenario fair-value gross PnL less those costs. American early-exit scenarios fail closed; American expiry intrinsic settlement remains supported.

## Accounting correction after first passing CI

Review found that the initial arithmetic charged a two-sided fee and modeled a spread/slippage exit at expiry, and return on premium subtracted premium twice. These were corrected: expiry has no synthetic closing quote, charges one entry-side fee and an in-the-money exercise fee; premium return is net PnL divided by premium paid. The theta-only expiry sensitivity holds spot at entry spot, excluding direction move. Focused tests assert exact expiry PnL/cost and return arithmetic.

The first accounting-regression run [51088775079](https://github.com/wolcady/Memobot-Hisse/actions/runs/51088775079) exposed a floating-point equality assertion (20.900000000000016 versus 20.9), not an accounting discrepancy; assertion now uses a 1e-10 arithmetic tolerance.

Acceptance evidence is on final code SHA `5ae56a73fa4c4f4bc8b69fb523c9c7a16517c9e6` / CI [51091515001](https://github.com/wolcady/Memobot-Hisse/actions/runs/51091515001), job `157762491668`, SUCCESS. Acceptance register correction commit `a3501b3c710426bfb19c8a400dd853ea1536be60` CI [51090461346](https://github.com/wolcady/Memobot-Hisse/actions/runs/51090461346) SUCCESS; a prior record run [51090044768](https://github.com/wolcady/Memobot-Hisse/actions/runs/51090044768) failed because its job ID was missing and [51092259911](https://github.com/wolcady/Memobot-Hisse/actions/runs/51092259911) failed because the task evidence URL still referenced the earlier code CI; both record issues were corrected.

## Tests
Focused synthetic test file covers independent positive-signal option veto, deterministic scenario distribution, expiry CALL/PUT intrinsic, exercise fee handling, theta and IV-crush direction, spread/slippage/fee monotonicity, cohort isolation, weight/duplicate/invalid-input/time boundaries, and a BSM regression anchor. No OPR full-grid rerun.

## Reused mathematics and repo decisions

Task-scoped central repo decisions: V6-R10 LEAN REJECT for OQT-003 arithmetic (existing OQT-006 replay target preserved); V6-R18 QuantLib and V6-R19 Vollib REJECT as OQT-003 runtime dependencies because native TypeScript European BSM and exact expiry arithmetic suffice for this synthetic scope. OPR mathematical-reference acceptance remains. No integration, install, or broad benchmark. Details are in REPO-INTEGRATION-TRACKING.md.
OPR-001/002/006 synthetic reference evidence is reused for European BSM and cost arithmetic; no QuantLib/Vollib runtime dependency is needed. LEAN V6-R10 remains an OQT-006 replay candidate. No dependency, provider, service, model or production integration is added. The module does not assert American early-exercise value; unsupported contract/deliverable semantics fail closed.

## Evidence limits
All fixtures are synthetic. No OPRA or indicative entitlement, actual option market price, fill, calibrated probability, historical chain coverage, profitable strategy, real-world expected return, locked OOS, target-PC resource measurement, or scientific acceptance is claimed. XPH-0008, XPH-0010, XPH-0028, XPH-0036 and RISK-0001/0002 remain unchanged. GPU: NO; CPU-only bounded arithmetic; target resource measurement UNKNOWN.
