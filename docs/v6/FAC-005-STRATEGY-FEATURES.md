# V6-FAC-005 — existing strategy signal feature bridge v1

21.12.2026 — dependency-free, offline research adapter. Existing strategy implementations, IDs, settings, defaults, risk gates and runtime paths are unchanged. No strategy is enabled, trained, activated or routed to orders.

## Protected engine catalogs

The adapter reads BIST identifiers from the current shared strategy catalog, US equity identifiers from the US technical catalog, and OPT identifiers from the separate option setup catalog. IDs and strategy versions are carried verbatim. Feature identity includes engine, strategy ID and version; market, feed, currency, interval and price basis remain part of each row. A BIST strategy cannot be submitted under the US or OPT engine.

## Signal feature contract

Only a signal known at the requested snapshot can produce side/strength factors. Future, malformed-time and upstream-unknown signals yield UNKNOWN and no numeric signal values. LONG/SHORT/FLAT map to +1/−1/0 only when status is OK. Strength remains the source's bounded 0–100 value; this bridge does not rescale strategy scores or reconcile different strategy semantics.

## Conditional performance matrix

Outcomes are grouped independently by engine, market, feed, protected strategy ID/version, horizon and caller-provided regime. A label contributes only after its end and knowledge times are at or before the requested as-of. The matrix reports count, net-positive count, win rate, mean directional gross return and mean return after the supplied nonnegative cost. Flat/unknown/unmatured observations are counted separately. This is a deterministic aggregation contract, not empirical evidence or a ranking/selection recommendation.

## Limits and non-claims

No provider, historical data, fee model, fitted regime, full strategy parity, sample-size threshold, multiple-testing correction, statistical significance, out-of-sample evidence or economic edge is claimed. Data source rights and actual feature coverage remain unknown. BIST, US equity and US options require their own actual data cohorts and validation; XPH-0008 remains active for real-data/scientific validation at LRN-004. No dependency, Main/V5 change, runtime schedule, order permission or budget change; Paper Only, 0 TL.
