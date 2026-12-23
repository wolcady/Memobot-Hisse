# V6-RSK-003 START — Opsiyon Greeks maruziyet

2026-12-23 | Master Plan V1.1 p.35 | Branch `v6-foundation`.

## Verified entry and scope

- Branch entry HEAD: `f3e2283d71b5fb0d0f198587db7cf4dffe09e730`.
- Protected Main: `d787b3c9808a5fc55255213a3ca35bc1cecc2cf7` (unchanged).
- Latest exact entry CI #593 / run `51304946061`: SUCCESS; governance, `npm test`, and build passed. No active CI at task start.
- RSK-001 and RSK-002 are DONE. RSK phase remains IN_PROGRESS, now 2/6.
- Incoming `V6-XPH-0003` remains OPEN / MEDIUM / nonblocking at this task. Its acceptance includes a shared underlying/account preflight and EXE regression. This task supplies the pure aggregate contract; it does not wire or certify a runtime preflight, so the finding is not closed here.

## Frozen contract

`shared/option-risk-exposure.ts` accepts one caller-supplied account snapshot with equity positions, option legs, prices, contract-linked Greeks, entry premiums, and explicit `asOf`. Each position identifies the same account. Each stock mark and option quote/Greeks observation must be finite, nonfuture and inside the caller's evidence-age bound; Greeks identify the exact option contract and quote. No provider or account call is made.

For each underlying, report stock shares and notional, signed option delta-equivalent shares, net and gross delta exposure, gamma PnL for a 1% underlying move, vega USD per one volatility point, theta USD per calendar day, long premium debit at risk, and a separately named conservative sum of option maximum losses. Calls and puts use signed long/short quantities and contract multiplier 100. Current option mark is not used as historical entry cost.

Long option maximum loss is entry premium paid. Short put maximum loss is `max(0, strike - entry credit) × 100 × contracts` at the underlying-zero expiry bound. Naked short calls are BLOCKED as unbounded. No vertical/calendar-spread netting or covered-call loss-offset proof is attempted. American exercise and expiry are surfaced as date/moneyness flags, never a predicted assignment. Expiry is interpreted on the New York calendar date.

Malformed, duplicate, cross-account, stale, future, mismatched, expired or unsupported inputs block the whole snapshot and return no partial totals. This is a pure calculation result, not a risk authorization, limit change, model output or order instruction.

## Verification plan and limits

Deterministic synthetic tests cover contract-scaled Greek formulas, sign, same-underlying stock/options aggregation, premium and max-loss definitions, expiry/exercise flags, stale/future data, account and contract/quote identity, duplicates, invalid multiplier, and unsupported naked calls. Fixtures do not establish real account positions, OPRA freshness, broker assignment behavior, price calibration or target-PC performance.

No dependency, provider, runtime, database, UI, order or existing preflight change. V5 limits, legacy vetoes, Main, Paper Only and 0 TL are preserved. CPU-only in-memory arithmetic; GPU NO. Target-PC resource impact UNKNOWN.

## Repo-candidate scope review

Existing native TypeScript (`shared/risk-budget.ts`, `server/us/option-greeks.ts`, `server/us/option-risk.ts`, `server/us/paper-risk.ts`) is the applicable implementation/reference. OPR-002 BSM analytic Greek units and finite-difference contract are reused as a unit reference, not rebenchmarked.

The phase candidate set was checked: R16 scikit-learn has an existing BQT-003 scoped oracle decision but adds no need to this deterministic aggregation; R26 skfolio, R27 Riskfolio-Lib, R28 PyPortfolioOpt and R29 cvxpy target RSK-004 portfolio optimization, not RSK-003 exposure arithmetic; R31 ruptures is a FAC/LRN change-point candidate, outside this scope. No install, candidate status change or approval expansion. Python option-risk alternatives add an unnecessary bridge and do not solve point-in-time account/contract identity; native code is retained.

## Notion and operating controls

Existing RSK-003 task, RSK phase and coordination dashboard are synchronized at task start, CI transition and verified acceptance. GitHub registers remain authoritative. One task and one implementation CI; no push while CI is active. Continue with the clean dedicated task worktree, not unrelated scratch edits. Main/V5 unchanged; no real-money action, paid resource, or local activation.
