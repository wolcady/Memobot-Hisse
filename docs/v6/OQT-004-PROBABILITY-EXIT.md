# V6-OQT-004 — Probability and exit analysis

Status: DONE — bounded synthetic technical contract only. Start CI [51104895501](https://github.com/wolcady/Memobot-Hisse/actions/runs/51104895501), job 157809581451, SUCCESS. Initial implementation CI [51106313423](https://github.com/wolcady/Memobot-Hisse/actions/runs/51106313423) failed one expired-forecast fixture due to invalid timestamp ordering; the evaluator correctly vetoed it. Corrected fixture and final CI [51106889765](https://github.com/wolcady/Memobot-Hisse/actions/runs/51106889765), job 157816559080, SUCCESS. Governance, npm test and build PASS; 7/7 focused tests PASS; full npm suite 728 passed, 6 skipped, 0 failed. Paper Only; 0 TL; Main/V5 unchanged.

## Decision boundary

- OQT-001 through OQT-003 remain accepted and unchanged. This task consumes OQT-003 scenario economics and preserves its contract identity, snapshot hash and vetoes.
- QuantLib 1.44.1 and Vollib 1.0.11 remain accepted OPR mathematical references for scoped synthetic roles. Their OQT-001 runtime integration rejections remain scoped to OQT-001. This implementation adds no dependency and does not invoke either library.
- The module exposes separate caller-supplied estimates for profit-target hit, stop hit and pre-expiry exit, requiring distinct target identifiers, horizons, model and calibration-evidence metadata. No delta is accepted by the probability input shape.
- Break-even threshold is derived from explicit positive net target and negative net stop outcomes. Scenario paths apply target, stop, expiry and maximum-holding rules at the first qualifying observation.
- Caller-supplied calibration metadata is not independently verified. Outputs mark calibration UNVERIFIED; they are not market-calibrated probabilities, empirical outcomes or trading authorization.
- Contract fixtures are synthetic-only; outputs remain NO_ORDER / paperAllowed=false.

## Acceptance and limits

Accepted for the bounded synthetic technical contract only. Seven deterministic tests cover target separation, break-even arithmetic, trigger ordering, expiry, incomplete/duplicate/stale/mismatched forecasts, invalid thresholds and inherited American early-exit veto. The full required Windows CI passed. Caller-supplied calibration status/evidence is not independently verified, so outputs remain UNVERIFIED; no empirical or market-calibrated probability has been established. OQT-005/006 and external calibration/real-data scientific evidence remain separate work. Host resources remain UNKNOWN; CPU sufficient, GPU NO. No runtime activation, market-data access or order permission.
