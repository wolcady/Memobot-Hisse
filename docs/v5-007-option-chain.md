# V5-007: option chain integrity
- Alpaca option-chain snapshots: exact root, type, strike bounds and expiration filters; no mixed-feed or fallback quote substitution.
- At most 9 requests per underlying: three initial pages, then at most two disjoint expiry partitions of three pages each. Invalid pagination, conflicting duplicate, malformed identity or out-of-scope contract makes the chain incomplete; no virtual recommendation on partial results.
- Exact OCC root match is conservative, not proof of standard contract deliverable or multiplier. Nonmatching/adjusted roots are excluded. Explicit contract metadata validation and Greeks/liquidity are subsequent stages.
- Existing profile DTE, ±17% strike window, quote timing, delta, spread and premium-plan gates are retained. Recheck quote freshness after historical data lookup before recording.
- Tests use mocked provider pages; real provider credentials, entitlement and operational latency remain unverified.
- Reference: https://docs.alpaca.markets/us/reference/optionchain
