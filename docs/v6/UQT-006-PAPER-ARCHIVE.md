# UQT-006 — US PAPER and virtual archive

Status: DONE — technical acceptance at 84a23599abb80849d2de39bc569193e8746f3948; CI 50976855851/job 157375330688 SUCCESS (npm test and build). Paper Only; 0 TL; Main/V5 unchanged. Deterministic offline research/archive contract. No broker calls or submitted PAPER orders.

## Implemented contract

- Versioned US decision events carry execution mode, feed, currency, interval, SPY benchmark, price basis, source/universe hashes, strategy/decision/policy versions, decision/known timestamps, signal status, explicit reason codes, direction, reference price and outcome deadline. Knowledge after decision time is rejected.
- The append-only archive uses SHA-256 event IDs, per-record previous-hash chaining and a root hash. Exact retries are idempotent; tampering, orphan outcomes, duplicate decisions, cross-mode outcomes and rewriting a sealed result fail closed.
- Rejected, no-trigger, data-missing and candidate signals remain in each versioned cohort's denominator. Monitoring reports pending, timely, late, missing and invalid outcomes. Return summaries use only timely, eligible candidate outcomes; late/rejected observations remain separately visible.
- PAPER preflight checks only an archived PAPER decision against caller-supplied existing risk limits, cash, exposure, sector, loss, spread, liquidity, market and account-state flags. It can emit a hashed preflight record for a separate EXE gate. Dispatch and automation are hard-coded off; the result reports zero broker calls. No account identifier, credential, client or network adapter is added.
- The archive schema recognizes broker PAPER observations separately from synthetic replay observations and validates that the observation source matches the execution cohort. This is a schema/test boundary, not evidence of any actual broker fill.

## Evidence and limits

Seven deterministic synthetic tests cover PIT/version/feed contracts, append-only/idempotent integrity, denominator retention, mode separation, default-off preflight and risk vetoes, sealed-result protection, and timely/late/missing coverage. CI history: 50975897968 failed on a literal newline insertion; corrected at eb4c489. CI 50976188386 exposed an archived-decision unwrapping defect in outcome validation; corrected at 15092eb. CI 50976550358 passed tests but caught a TypeScript widened status type; corrected at 84a2359. Final CI 50976855851 passed. Tests do not send messages or connect to a broker. GPU is not appropriate for schema, hash-chain and event-aggregation work; CI runs on CPU. Target-host resource use and durable local archive behavior remain UNKNOWN.

Actual paper fills, broker endpoint integration, account-specific limits, source/data rights, economic value and target-host measurement remain UNKNOWN. No order, live model activation, new dependency, workflow or runtime change. V6-XPH-0009 remains OPEN pending broader real-event/source verification; its synthetic event/cohort assertions are covered here.
