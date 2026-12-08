# V5-021 option resource optimization
- Bounded 16-entry, 15-minute reference calendar cache; exchange and exact date range keys, concurrent identical requests coalesced, failures not cached. Prior completed-session lookup reuses it. No live quotes, trading decisions, risk or position state cached.
- Reuse the parsed option universe only when the persisted JSON is identical; existing timestamp validation remains in force. Added SQLite indexes for recent closed records and closedAt queries.
- Hidden option dashboard tabs skip periodic polling; regular polling resumes on the next tick. Background tracking continues unchanged.
- Three deterministic cache regression tests. No server benchmark yet; portfolio full-ledger reconciliation and actual API quota/load measurement remain separate work. No changes to strategy thresholds, batch size, feed policy, orders or deployment.
