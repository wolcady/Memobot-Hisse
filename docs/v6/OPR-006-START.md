# PHASE-12 / OPR-006 START — Theoretical value, premium gap and costs

22.12.2026 | Master Plan V1.1 p.31 | Task V6-OPR-006

## Entry gate

- Repository wolcady/Memobot-Hisse, branch v6-foundation.
- Entry HEAD 56bb5203afd796a5706e3f42dfcdc9d1ae335eb2; Main d787b3c9808a5fc55255213a3ca35bc1cecc2cf7.
- Latest branch CI 51044408500 SUCCESS at exact HEAD; governance validation, npm test and build succeeded; no active CI at entry.
- OPR-001 through OPR-005 accepted for scoped synthetic mathematical-reference use only; OPR phase 5/6. ODA, FAC and VAL prerequisites DONE.
- OPR-006 Notion task read; status transitioned PLANNED → IN_PROGRESS. No open OPR incoming cross-phase blocker found in current phase page.

## Frozen Master Plan scope

“Teorik değer-piyasa primi farkı, model belirsizliği, spread ve exit maliyeti; model fiyatı gerçek dolum değildir.”

## Preregistered experiment

1. **Data and purpose.** Synthetic European options only; no live/historical market quotes, chains, fills, trades, accounts or licensed data. Estimate a theoretical BSM price and compare it with explicitly synthetic market mid quotes. Label the gap as a scenario difference, not alpha or arbitrage.
2. **Theoretical reference.** Standard-library BSM implementation, S0=100, r=2%, q=0%, base IV=25%, K/S ratios 0.9, 1.0, 1.1, DTE 7/30/90; calls and puts. Cross-check call-put parity and quote bounds.
3. **Model uncertainty.** Reprice a frozen contract grid under spot shocks −10%, 0%, +10% and IV shocks −25%, 0%, +25% (relative to base). Report the min/max sensitivity envelope and base price. It is a deterministic scenario envelope, not a calibrated statistical confidence interval.
4. **Synthetic market premium.** For each base theoretical value, construct synthetic mid = theoretical × (1 + premium shift), with premium shifts −10%, 0%, +10%. State assumptions. Do not imply a market observation or execution opportunity.
5. **Spread and exit costs.** Full bid-ask width as 2%, 10%, or 25% of synthetic mid; bid=mid−width/2, ask=mid+width/2. Simulate an immediate, unchanged-mid round trip only as a cost arithmetic test: long entry at ask then hypothetical exit at bid; short entry at bid then hypothetical exit at ask. Include per-side fee rates 0%, 0.5%, 1% of option premium. Report gross spread cost, fee cost, total cost, net round-trip result, and the theoretical favorable price movement needed to cover costs. No execution/fill is assumed.
6. **Acceptance checks.** Deterministic exact repeat; all finite and nonnegative; bid≤mid≤ask; spread arithmetic exact; long and short round-trip spread costs symmetric before fees; nonnegative fees worsen net result; larger spread never lowers cost; theoretical call/put values respect parity; quote premium gap signs match construction; invalid negative inputs fail closed; all planned cells present.
7. **Bounded workload.** CPU-only Python standard library; no new package/dependency, no parallel workers; bounded grid and 120-second script budget in a single Windows hosted CI job. Record elapsed time and peak working set if available. Target-PC resources UNKNOWN. GPU suitability NO: low-dimensional deterministic pricing/cost arithmetic; no GPU workload.
8. **Boundaries.** Simulated values are theoretical model outputs; synthetic quotes are not actual market premiums, and bid/ask scenarios are not guaranteed executable. No trade recommendation, expected-return forecast, edge claim or P/Q-to-P inference. OPR-004 remains P-measure volatility research; OPR-005 uses separate Q-pricing scenarios.
9. **Acceptance and policy.** Accept only mathematical, arithmetic and reproducibility checks for this synthetic reference. Paper Only; 0 TL; Main/V5 unchanged; no production dependency/runtime, risk, model, order, fill or deployment activation; no paid cloud or service.

## Candidate decisions

- Reuse the standard-library BSM reference patterns already validated in OPR-001/002; no new dependency or repo adoption.
- OPR-005 Monte Carlo/bootstrap outputs are not used as observed market prices. This task’s deterministic sensitivity range is separate from the previous Q simulations and OPR-004 P forecast.

## Evidence to record

Actual task and record commit/CI, scenario/cell counts, price-gap and uncertainty ranges, spread/fee arithmetic, break-even cost hurdle, all acceptance checks, elapsed/memory status, target-PC UNKNOWN, failure/fix history, and no-fill/no-activation limits.
