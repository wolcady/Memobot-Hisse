# V6-RSK-005 START — Sınırlı Kelly

2026-12-23 | Master Plan V1.1 p.35 | Branch `v6-foundation`.

## Verified entry and scope

- Entry HEAD `463c74f5a68cd13c1dee03a4ca0936171a3c2bfd` (local = remote, clean, no stash). Protected Main `d787b3c9808a5fc55255213a3ca35bc1cecc2cf7` unchanged.
- RSK-004 acceptance-record CI `51345855453` SUCCESS; no active CI at start. RSK 4/6, IN_PROGRESS.
- Master Plan / PLAN_SCOPE scope (verbatim): "Fractional Kelly yalnız sınırlı araştırma; net EV ve belirsizlik, pozisyon boyutu, turnover, nakit rezervi ve lot maliyeti; otomatik risk artışı yasak."
- No open cross-phase or risk record targets RSK-005. V6-XPH-0003 (EXE), V6-XPH-0038 / V6-RISK-0012 (REL-001) remain OPEN and outside this task.

## Frozen contract

`shared/bounded-kelly.ts` is a pure research-only sizing proposal (`researchOnly: true`, `recommendation: 'NONE'`). Inputs: one instrument, net per-trade return sample (after proportional costs, PRB-003 convention), fresh account equity/cash evidence, RSK-001 engine budget (READY snapshot only), V5 per-position notional/risk ceilings, owner-approved notional cap and Kelly fraction, cash-reserve, turnover and no-trade-band fractions, lot units and fixed per-order cost.

- Uncertainty: the sample mean is replaced by a one-sided lower confidence bound (`mean − z·s/√n`); a non-positive bound gives no new risk. Fewer than 30 outcomes abstain (PRB-003 threshold).
- Kelly: empirical growth-optimal fraction on the shifted sample, long-only, no leverage (f ≤ 1).
- Fraction: approved fraction hard maximum 0.5; a higher requested fraction is clamped and flagged, never adopted.
- Total position ≤ min(V5 notional, V5 risk/max-loss, approved cap). Increase ≤ min(RSK-001 budget capital, budget risk, cash above reserve, turnover limit).
- Whole lots, rounded down; options require multiplier 100. An increase must earn more lower-bound edge than round-trip fixed cost. No-trade band holds small changes; reductions to a hard cap are never blocked by band, cost or turnover.
- Engines stay separate: BIST TRY recommendation-only; US equity/options USD PAPER. Invalid, stale, future or missing evidence blocks.

## Repo-candidate scope review

Phase candidates R16 scikit-learn, R26 skfolio, R27 Riskfolio-Lib, R28 PyPortfolioOpt, R29 cvxpy and R31 ruptures were checked. Kelly sizing here is a one-dimensional concave root plus integer caps; no candidate adds required capability, and RSK-004 dispositions are unchanged. Native TypeScript retained; no install, status change or approval expansion. Analytic binary-bet Kelly and an independent dense grid serve as oracles.

## Limits and controls

Synthetic fixtures only; no real account, outcome distribution, cost or performance evidence. No wiring into V5 preflight, decision, portfolio or order paths; V5 limits remain authoritative. No dependency, provider, runtime, UI, order, model, Main/V5 or cost change. CPU-only scalar arithmetic; GPU NO; target-PC resource impact UNKNOWN. One task, one implementation CI; GitHub registers authoritative; existing Notion task, phase and dashboard synchronized.
