# V6-OQT-006 — Chain replay (START)

22.12.2026 | Master Plan V1.1 p.32 | Paper Only | 0 TL | Main/V5 unchanged.

## Entry preflight

- Repository wolcady/Memobot-Hisse, branch v6-foundation.
- Entry HEAD ed0cd4b068acafcae38dd2f6cc0c00f2d6ea2770; latest CI 51115903538 SUCCESS; no active or queued branch CI.
- Protected Main d787b3c9808a5fc55255213a3ca35bc1cecc2cf7.
- OQT-001 through OQT-005 are DONE at their recorded scopes. OQT-005 code CI 51114736827 attempt 2/job 157845731124 SUCCESS; acceptance record CI 51115903538 SUCCESS.
- Checkpoint remains OQT-005 until OQT-006 is accepted.

## Exact plan scope

Master Plan V1.1 p.32: “LEAN veya mevcut event replay, geçmiş gerçek chain varsa seçenek taraması; yoksa yalnız ileri izleme ve kapsanan sözleşme replay, sentetik ayrı etiket.”

## Bounded interpretation

- First inventory existing event-replay implementation, authorized historical chain coverage and source status. Do not presume data availability or rights.
- Choose between existing replay and a scoped LEAN comparison only after inspecting current registered evidence; no new dependency or data source by default.
- Historical option scans are allowed only where actual chain coverage and point-in-time identity are evidenced. If absent or insufficient, keep historical coverage UNKNOWN and limit technical replay to covered contracts or forward monitoring.
- Keep synthetic, indicative and OPRA cohorts distinct. Enforce OQT-001 vetoes, OQT-002 supplied-subset selection, OQT-003 economics, OQT-004 unverified forecast boundary and OQT-005 research-only strategy boundary.
- Every result remains research/replay-only: NO_ORDER, paperAllowed=false. No profitability, calibrated probability, market edge, real fill, entitlement or production/runtime claim.
- No broker/database path, local activation, training, Main/V5 change, paid resource or CI overlap.

## Planned verification

- Verify deterministic event/contract identity, source/snapshot lineage, point-in-time ordering, covered versus missing chain behavior, cohort separation and fail-closed veto propagation.
- Test synthetic fixtures separately from any verified real-chain fixtures. If none are available, state that and do not claim historical real-chain replay.
- One focused test set and one required CI; keep checkpoint on OQT-005 until acceptance.
