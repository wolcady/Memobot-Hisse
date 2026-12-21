# UQT-005 — US portfolio candidates and trade envelopes

Status: IN_PROGRESS. Paper Only; 0 TL; Main/V5 unchanged. Candidate diagnostics only; no recommendation, broker call, PAPER order or activation.

## Master Plan scope

Build US portfolio candidates, stop/TP and MFE/MAE diagnostics, limit and slippage estimates. Hisse direction/horizon/event context may be shared with options; the option engine retains independent contract selection, risk and veto.

## Technical plan

- Use exact US daily USD data, feed, benchmark, price basis, PIT membership, source hash and decision timestamp. Candidate features and signal inputs must be known by entry time; historical outcome labels are evaluation-only.
- Bound candidate exposures using explicit synthetic risk budget, max notional, per-name cap, liquidity threshold and concentration controls. Missing/stale inputs veto the candidate and produce a reason code.
- Generate hypothetical stop/target envelopes from declared synthetic volatility/range parameters. Report estimated limits and slippage as proxies, separately from realized fill or broker quotes.
- Calculate MFE/MAE only from post-entry bars and preserve the decision-time candidate set. If daily bars touch stop and target within the same bar, mark path ordering ambiguous and do not infer which filled first.
- Keep any short/borrow treatment research-only. Passing stock direction and horizon to an options context cannot authorize or choose an option; independent option data/risk gates remain mandatory.
- Keep PAPER and virtual archive integration for UQT-006. UQT-005 is research-only, with no order generation or broker calls. Synthetic acceptance cannot establish actual liquidity, fill, slippage, risk or predictive benefit.

## Candidate boundaries

No paid data or package install. V5/Main remain unchanged. Real quote availability, market calendars, fees, slippage, account/portfolio limits, data rights, locked OOS and target-host resource measures remain UNKNOWN until separately evidenced.
