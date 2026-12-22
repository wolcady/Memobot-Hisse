# V6-OQT-005 — Advanced strategy research (START)

22.12.2026 | Master Plan V1.1 p.32 | Paper Only | 0 TL | Main/V5 unchanged.

## Verified entry

- Repository: `wolcady/Memobot-Hisse`, branch `v6-foundation`.
- Entry HEAD: `ced39ef72c7aa69ace370898da78a9eae59fac43`; latest CI [51108657896](https://github.com/wolcady/Memobot-Hisse/actions/runs/51108657896) SUCCESS. The latest branch inspection shows no active or queued CI.
- Protected Main: `d787b3c9808a5fc55255213a3ca35bc1cecc2cf7`.
- OQT-001 through OQT-004 are DONE at their recorded synthetic technical scopes. OPR, ODA, UQT and VAL prerequisites are DONE.
- OQT-004 accepted code: `90cb16e01daab6ca759d7450c97b18bd7487a00f` / CI 51106889765; record validation CI 51108657896. The checkpoint remains at OQT-004 until OQT-005 is accepted.
- This task alone is opened. OQT-006 chain replay remains separate.

## Exact scope

Master Plan V1.1 / PLAN_SCOPE.json p.32:

“Volatility arbitrage, gamma scalping, dispersion, skew/term ve multileg stratejileri yalnız araştırma adayları; mevcut long-only sınırı dışına emir yok.”

## Reused evidence and boundaries

- Reuse OQT-001 independent option veto, OQT-002 supplied-subset CALL/PUT selection, OQT-003 scenario economics, OQT-004 separate target/stop/pre-expiry forecast contract, and OPR mathematical-reference evidence. No prior successful OQT/OPR tests are repeated without a material regression.
- QuantLib 1.44.1 and Vollib 1.0.11 remain accepted OPR mathematical references for their scoped synthetic roles. Their OQT runtime integration rejections remain task-scoped to OQT-001/OQT-003; no OQT-005 dependency or runtime is proposed.
- V6-R10 LEAN remains a candidate for OQT-006 replay; that decision is not transferred to OQT-005. No other repo is needed for bounded strategy-family contract research.
- Volatility arbitrage, gamma scalping, dispersion, skew/term and multi-leg structures are research candidates only. The existing long-only boundary means no short option legs or short-underlying order path. Multi-leg structures that require short legs may be described and risk-classified, but must remain research-only and execution-ineligible.
- Preserve separate synthetic, indicative and OPRA cohorts. No real-chain completeness, observed execution, market edge, calibrated probability or entitlement is inferred.

## Preregistered implementation boundary

- Add a small native TypeScript research-only strategy-family evaluator/catalog with deterministic synthetic/offline tests.
- Record strategy family, required inputs, leg count/direction, long-only eligibility, model/data prerequisites, key risk exposures and explicit rejection/unknown reasons. Do not produce orders or a broker-compatible execution plan.
- Distinguish candidate research eligibility from any future activation gate. All outputs remain `NO_ORDER`, `paperAllowed=false`; short-leg/multi-leg candidates cannot bypass OQT-001 through OQT-004.
- Do not add pricing libraries, data feeds, dependencies, training, real-data calibration, chain replay, broker/database paths, deployment or V5/Main changes.
- OQT-005 must not implement or imply volatility-arbitrage/gamma-scalping profitability. It records research prerequisites and fail-closed structural eligibility only.

## Planned verification

- Synthetic cases for each named family: volatility arbitrage, gamma scalping, dispersion, skew, term structure and multi-leg.
- Long-only options remain research eligible when all explicit metadata is present; any short option/underlying leg remains execution-ineligible and returns no order.
- Missing/mixed feed, stale or mismatched contract/snapshot, incomplete legs, invalid signs/quantities, unsupported exercise style, and malformed risk/input metadata fail closed.
- Test deterministic results and stable rejection codes; assert all paths remain NO_ORDER/paperAllowed=false.
- Reuse previous OQT/OPR evidence; run focused OQT-005 tests and the single required CI only.

## Open findings and resources

- V6-XPH-0010 remains IN_PROGRESS, MEDIUM/nonblocking at OQT-006 for historical chain/rejected-candidate replay. OQT-005 does not close it.
- Actual authorized data, empirical performance, calibration, target-host resource and entitlement evidence remain UNKNOWN. CPU is sufficient for bounded metadata/gate logic; GPU NO. No local activation.
- OQT-002's event/chain selection limits and OQT-001's feed/clock vetoes remain authoritative. This task cannot broaden them.
- Start-record CI must succeed before OQT-005 implementation begins. Keep CHECKPOINT on the last accepted task until OQT-005 is accepted; do not push while CI is active.
