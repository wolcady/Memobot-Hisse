# V6-OQT-004 — Probability and exit analysis

Status: IMPLEMENTED; synthetic contract validation only. Start CI [51104895501](https://github.com/wolcady/Memobot-Hisse/actions/runs/51104895501), job 157809581451, SUCCESS. Implementation CI 51106313423 failed only the expired-forecast fixture: the test had issuedAt later than validUntil, so the clock-order veto correctly took precedence. The fixture is corrected with a valid interval that expired before as-of; no production code or acceptance rule changed. Corrective CI pending. Paper Only; 0 TL; Main/V5 unchanged.

## Decision boundary

- OQT-001 through OQT-003 remain accepted and unchanged. This task consumes OQT-003 scenario economics and preserves its contract identity, snapshot hash and vetoes.
- QuantLib 1.44.1 and Vollib 1.0.11 remain accepted OPR mathematical references for scoped synthetic roles. Their OQT-001 runtime integration rejections remain scoped to OQT-001. This implementation adds no dependency and does not invoke either library.
- The module exposes separate caller-supplied estimates for profit-target hit, stop hit and pre-expiry exit, requiring distinct target identifiers, horizons, model and calibration-evidence metadata. No delta is accepted by the probability input shape.
- Break-even threshold is derived from explicit positive net target and negative net stop outcomes. Scenario paths apply target, stop, expiry and maximum-holding rules at the first qualifying observation.
- Caller-supplied calibration metadata is not independently verified. Outputs mark calibration UNVERIFIED; they are not market-calibrated probabilities, empirical outcomes or trading authorization.
- Contract fixtures are synthetic-only; outputs remain NO_ORDER / paperAllowed=false.

## Verification

Seven deterministic tests cover target separation, break-even arithmetic, trigger ordering, expiry, incomplete/duplicate/stale/mismatched forecasts, invalid thresholds and inherited American early-exit veto. Full required Windows CI, governance, npm test and build are required before DONE. Host resources remain UNKNOWN; CPU sufficient, GPU NO.
