# EXE-003 — US option PAPER V5 passive preflight adapter (Paper Only)

Master Plan V1.1 p.36. "Opsiyon PAPER V5 pasif adaptör: hesap yetkisi/buying power, OPRA fresh quote, position_intent, seans, DTE, broker sözleşme ve limit preflight." A new, pure, read-only gate placed upstream of the existing, already-accepted `server/us/option-paper.ts` payload/submit path, which itself stays explicitly disabled by default (`submit(..., enabled=false)` throws unless flipped) — this task does not flip that switch; activation remains a separate, explicit, owner-approved step.

## Contract
- `shared/option-paper-preflight.ts` exports `optionPaperPreflight(input)`: given an account snapshot, a single already-quoted option contract, a requested side/quantity, a caller-verified open-entry flag and a policy limits object, it returns `READY` with a fully priced plan or `BLOCKED` with reasons — never throws, never calls a provider, never submits or cancels anything.
- Composed checks, each independently fails closed:
  - **account authority / buying power**: account not blocked; for an opening (buy) plan, available cash/buying power and the position-premium budget (`maxPositionPremiumPercent` of `referenceCapitalUsd`, mirroring the existing `UsOptionRiskSettings` shape) both cover the quoted premium. A closing (sell) plan needs no new premium cash and is never blocked by it.
  - **OPRA fresh quote**: only the `'opra'` feed is accepted — an `'indicative'` quote is never used to size or price a PAPER order; bid/ask must be present, non-inverted and observed within a bounded recency window.
  - **position_intent**: derived only from the requested side and a caller-verified `hasOpenEntry` flag, never guessed or defaulted. `buy` with no prior entry → `buy_to_open`; `sell` with a prior entry → `sell_to_close`; a duplicate opening or an exit with no verified entry is blocked, matching the same entry/exit invariant `option-paper.ts`'s own `submit()` already enforces at write time — this preflight catches it earlier, with a reason, before any plan is built.
  - **session**: the account's own reported session must be open, recently observed, and leave enough time before the next close for a new entry to be meaningfully managed intraday (same bound as the existing equity `usPaperPreflight`).
  - **DTE**: contract expiration must fall inside the caller-supplied `[minDays, maxDays]` policy band (the same band shape `UsOptionSettings` already carries).
  - **broker contract**: the option symbol must parse as a well-formed OCC-style identity consistent with the caller-supplied expiration (reusing the parsing rule behind `option-chain.ts`'s `optionIdentity`); an unparseable or expiration-mismatched symbol is never treated as tradable here.
  - **limit preflight**: quantity within `[1, maxContracts]`; spread within `maxSpreadPercent`; a conservative marketable limit (ask for a buy, bid for a sell) rounded to the cent.
- READY carries `{symbol, side, positionIntent, qty, limit, premiumUsd, dte}` for the caller to hand to the existing, unmodified `option-paper.ts` payload/submit path. BLOCKED never carries a plan.

## Synthetic proof
11/11 focused tests PASS: well-formed opening plan priced and labelled `buy_to_open`; closing plan requires a verified open entry and is `sell_to_close` otherwise blocked; a second opening plan on an unreconciled open contract is blocked, never defaulted; indicative feed never accepted; stale/inverted/missing quotes blocked; spread-over-limit blocked; DTE outside the policy band blocked both directions; an unparseable or expiration-mismatched symbol blocked; account-blocked/session-closed/stale/too-short blocked; insufficient cash or premium-budget blocks an opening plan but never a closing one; out-of-range quantity and invalid limits blocked without throwing. Reproduce `node --test server/us/option-paper-preflight.test.ts`. No network, no broker, no account; pure function over caller-supplied data. Actual OPRA entitlement, target-host CPU/RSS/p95 and live Alpaca options account remain UNKNOWN (DONANIM.md, RESOURCE_BASELINE.md; OPS-001 gate unchanged).

## Repo scope
No new candidate required; the module is native TypeScript reusing existing repo types (`UsOptionFeed`) and the existing OCC-identity parsing rule. Phase repo candidates V6-R02, V6-R10 remain under REPO_REVIEW_PROTOCOL.md review for later EXE tasks; neither is needed here.

## Boundaries, resources and next step
No dependency, provider, runtime, order, model, Main/V5 or cost change. Paper Only, 0 TL, no real-money or live order, no broker credential or account used, no activation of `option-paper.ts`'s own `enabled` gate. CPU-only bounded arithmetic; GPU NO; target-PC resource and OPRA/live Alpaca options entitlement UNKNOWN (OPS-001 gate unchanged).

V6-EXE-004 (single-leg day limit, partial entry/exit, cancel/replace, real broker position, account lease, shared equity budget — target of V6-XPH-0003) is the next task and is unaffected by this one.

## Technical acceptance

EXE-003 technical DONE: a new pure passive preflight adapter for US option PAPER orders (account authority/buying power, OPRA-only fresh quote, derived position_intent, session, DTE band, broker-contract identity, spread/quantity/budget limit preflight), composed upstream of the existing, unmodified `option-paper.ts` payload/submit path. 11/11 focused tests PASS. CI [51378245189](https://github.com/wolcady/Memobot-Hisse/actions/runs/51378245189)/job 158740869187 SUCCESS; required governance, full `npm test` and build PASS; exact implementation SHA `69f371e4e2e1724346da3a91247c02353986505a`. No new dependency, no behavior change to `option-paper.ts`, no activation, no Main/V5 change. Paper Only, 0 TL, GPU NO, target host and live OPRA/Alpaca options entitlement UNKNOWN. EXE 3/6, 106/146 (72.60%); phases unchanged at 17/24 until the whole EXE phase is DONE; EXE-004 PLANNED.
