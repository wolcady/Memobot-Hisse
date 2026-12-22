# V6-PRB-001 — Point-in-time outcome labels

## Scope

This task adds a deterministic research-only contract for labeling one candidate’s forward path with take-profit, stop-loss and maximum-horizon barriers. It is not connected to a scanner, strategy, portfolio, learner or order path. It adds no dependency and makes no market-performance claim.

## Label contract

- The barrier plan must be fixed and known by `decisionAt`; the supplied entry observation must occur after the decision.
- A price bar is used only when its market time is after entry and its availability time is no earlier than that market time. Label maturity is recorded at the availability time of the barrier-touch or time-exit bar.
- A first take-profit touch yields class `+1`; a first stop-loss touch yields `-1`. An opening gap uses the observed open as the exit price.
- If an OHLC bar touches both barriers, intrabar ordering is unknowable from that bar. Return `AMBIGUOUS` with no class or return; do not assume stop-first or target-first.
- With a complete maximum horizon and no barrier touch, close at the last close (`TIME_EXIT`) and label by the sign of the gross horizon return (`-1`, `0` or `+1`). Costs belong to PRB-003.
- A contiguous but immature path is `OPEN`; a missing sequence is `CENSORED`. Both have no class and cannot enter training.
- Every record preserves `BIST`, `US` or `OPT` namespace and instrument/feed identity. For options, callers must supply the option contract’s own premium bars, not underlying bars.

## Acceptance evidence

Six focused deterministic tests cover barrier touches and gaps, same-bar ambiguity, time exit, open/censored paths, engine separation and invalid/PIT input. These fixtures validate the contract only. Real source rights, mature market outcomes, calibration and target-host performance remain unverified and are not required evidence for this synthetic task.

## Resource and safety boundary

Bounded CPU-only pure function; GPU is not useful. Target-PC measurement is UNKNOWN. No provider or raw-data collection, runtime activation, model, portfolio, order, Main or V5 change. Paper Only, 0 TL.
