# UQT-006 — US PAPER and virtual archive

Status: IN_PROGRESS. Paper Only; 0 TL; Main/V5 unchanged. Implementation and tests are offline and deterministic. No Alpaca/broker calls or submitted PAPER orders.

## Master Plan scope

US stock PAPER and virtual archive; rejected signals and forward monitoring remain separate; preserve current risk and automation defaults. UQT-006 consumes prior UQT task outputs but does not alter order permissions or activate model candidates.

## Technical acceptance plan

- Define a versioned, point-in-time decision event envelope with feed, currency, interval, benchmark, price basis, universe/source hashes, strategy/decision/policy versions, signal status and explicit rejection/no-trigger/data-missing reasons.
- Keep virtual replay outcomes and broker PAPER observations as distinct event kinds and immutable cohort dimensions. Never combine fills or PnL across these paths.
- Preserve all signal decisions, including rejected and no-trigger cases, to retain the coverage denominator. Classify outcomes as pending, timely, late, missing or invalid based on explicit observation timestamps; future-known evidence is rejected.
- Implement deterministic virtual ledger events with idempotent identity, append-only hash chaining, integrity verification and explicit synthetic cost assumptions. Any synthetic fill must be labeled synthetic and must not appear as broker PAPER.
- Implement PAPER preflight and intent serialization behind default-off dispatch. Actual broker dispatch, account-specific risk, live/paper network access, credentials, and orders remain disabled; only a mock adapter may be used in tests.
- Keep resource execution CPU-only synthetic tests in CI. GPU is not appropriate for event validation/hash/ledger work. Target Windows host measurements remain UNKNOWN and no local activation is implied.

## Boundaries and open evidence

No new package, data provider, workflow, runtime, key, broker call, PAPER order, or live model activation. Real paper-fills, data rights, market coverage, economic performance, target-host capacity and persistent archive durability remain UNKNOWN. V6-XPH-0009 remains open until its event/cohort acceptance is demonstrated and recorded; no other cross-phase status is changed.
