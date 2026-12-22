# V6-OQT-006 — Chain replay

## Inventory conclusion

The registered V6 dataset catalog is empty. ODA-005 independently records no verified actual historical option-chain coverage or entitlement. Its accepted replay is synthetic fixture coverage only and explicitly disables observed replay, performance evidence, full-universe claims and orders.

The existing native option backtest (server/us/option-backtest.ts) is an observed-admission trace replay for previously admitted virtual positions. It does not replay rejected opportunities, reconstruct historical option chains, or constitute a full-market strategy backtest. Existing stock-bar replay is not an option-chain engine.

No actual historical-chain scan can be claimed from current evidence. LEAN remains a candidate and is not added: the current gap is absent registered history/rights, so replacing the native bounded path with a broader engine would not supply the missing evidence. Use forward monitoring and covered-contract event replay where records exist; a future exact, authorized historical record selects COVERED_HISTORICAL_CHAIN_REPLAY only for covered contracts; keep ODA-005 synthetic model tests separate.

## Implemented gate

evaluateOqt006 classifies whether a request has one exact registered historical dataset whose feed cohort, time window, contract roster, snapshot hashes, coverage and entitlement declarations match. Unknown or mixed evidence fails closed. Dataset metadata is caller-supplied and not independently authenticated by this function.

Even when the structural coverage gate passes, the result permits only covered-contract replay; it does not certify source rights, market completeness, profitability, calibration or live execution. All outputs keep performance evidence, orders and PAPER disabled.

## Limits and evidence

Seven deterministic synthetic tests cover empty-catalog fallback, cohort separation, exact registered coverage, unknown entitlement, mixed feed, missing contracts/window, snapshot pin and ambiguity. Actual historical data/entitlement remain UNKNOWN. No provider, LEAN, new dependency, persistence, database, broker route, runtime activation or paid resource was added.
