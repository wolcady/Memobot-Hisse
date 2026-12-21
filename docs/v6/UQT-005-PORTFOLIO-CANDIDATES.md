# UQT-005 — US portfolio candidates and trade envelopes

Status: technical implementation submitted for CI. Paper Only; 0 TL; Main/V5 unchanged. Synthetic research diagnostics only; no recommendation, broker call, PAPER order or activation.

## Scope and implementation

`server/backtest/v6-uqt005-portfolio.ts` and its tests implement deterministic candidate ranking and bounded synthetic allocation, directional stop/target envelopes, estimated limit/slippage proxies, and post-entry MFE/MAE summaries.

Decision inputs are constrained to US daily USD, SPY benchmark, one declared price basis, universe/source SHA-256, and a decision date. Candidate data must be known no later than that date. Duplicate symbol/date, malformed prices, feed mismatch, stale/future knowledge time, or invalid caps fail closed.

Synthetic allocation is ranked by score and bounded by total gross notional, per-name notional, 1% ADV20 participation proxy and a configured stop-risk budget. Liquidity failures are returned as veto reason codes. Sizing uses whole shares. Stops and targets are price envelopes based on fixed configured percentages. Limit and slippage are arithmetic proxies from half-spread, a declared base bps value and square-root notional/ADV impact coefficient. They are not quotes or fills.

MFE/MAE use only post-entry daily bars and remain null where no outcome bars exist. The first bar touching both stop and target is marked `BOTH_SAME_BAR_AMBIGUOUS`; no intrabar fill order is inferred. A barrier touched on an earlier bar is not reclassified by a later barrier. A provided options context carries direction, horizon and event text only; it cannot choose a contract, set option risk or authorize an option decision.

## Evidence and limits

Seven deterministic synthetic tests cover reproducibility, caps/liquidity veto, long/short envelopes, ambiguous barrier ordering, PIT and input rejection, options-context independence, and missing post-entry bars. Full CI 50917477270 / job 157177486685 passed: governance, 695 npm tests (689 passed, 6 skipped, 0 failed), and build. Initial run 50917150080 had two strict floating-point equality failures; tolerance assertions corrected and rerun passed.

No external package, broker, quote feed, real market data, actual account limits, borrow data, or locked OOS is used. Synthetic acceptance establishes implementation behavior only; it does not validate actual market performance, liquidity, fill quality, slippage, or economic value. UQT-006 retains paper archive/order integration.