# V6-RSK-005 — Bounded fractional Kelly

## Contract

`shared/bounded-kelly.ts` exports `boundedKellySize`, `empiricalKellyFraction`, `kellyLogGrowth` and `kellyBudgetFromSnapshot`. Scope and frozen rules: `docs/v6/RSK-005-START.md`.

Result status: `SIZED` (increase), `HOLD`, `REDUCE`, `ABSTAIN` (insufficient outcomes; no new risk) or `BLOCKED` (invalid/unknown evidence; no sizing). Each sized result reports Kelly statistics (mean, std, lower bound, full and applied fraction, log growth at both), current/Kelly/target lots, maximum total and increase lots, target quantity/notional/max loss, the binding constraint, expected incremental lower-bound edge and round-trip fixed cost. Reasons record every clamp: `FRACTION_INCREASE_REQUIRES_APPROVAL`, `APPROVED_CAP_NOT_RAISED`, `TOTAL_CAPPED_*`, `INCREASE_CAPPED_*`, `LOT_COST_EXCEEDS_EDGE`, `INSIDE_NO_TRADE_BAND`, `CURRENT_EXCEEDS_HARD_CAP`, `EDGE_NOT_POSITIVE_AFTER_UNCERTAINTY`.

## Mathematical basis

Kelly maximizes `g(f) = mean(log(1 + f·r_i))`. `g` is concave; `g'(f) = mean(r_i / (1 + f·r_i))` decreases, so the root is bracketed on `[0, min(1, −1/min r)]` and bisected to 1e-15. `g'(0) ≤ 0` gives 0; `g'(upper) ≥ 0` gives the no-leverage boundary. Estimation uncertainty shifts the sample by `z·s/√n` before solving, so the edge used is the lower confidence bound, not the point mean. The bound assumes independent outcomes; clustering/overlap remain the caller's PRB-001/003 responsibility and are not certified here.

## Verification

`node --test server/us/bounded-kelly.test.ts`: 12/12 deterministic synthetic tests PASS.

- Analytic oracle: 60/40 ±1 binary bet gives f* = 0.2 to 1e-12; three-outcome distribution matches an independent 100,001-point grid within 2e-5; small-edge case within 2% of μ/σ²; zero edge → 0; all-positive → boundary 1; returns < −1 rejected.
- Sizing: 0.5 × f* on 10,000.00 USD at 50.00 USD → 20 shares; uncertainty shrinks and then removes size; requested fraction above approval clamped; approved fraction > 0.5 blocked; V5 notional/risk and approved cap bind; RSK-001 budget risk, cash reserve and turnover bound increases; whole-lot round-down, fixed-cost veto and option multiplier 100; no-trade band hold; mandatory over-cap reduction bypassing band/turnover; abstain below 30 outcomes while still reducing over-cap; stale/future/missing/mode-violating evidence blocks; RSK-001 adapter requires READY; deterministic output.

Local Linux workspace: build PASS; full suite 862 tests, 853 pass, 7 skip, 2 known Linux-only renderer failures (not Windows CI evidence). Exact Windows CI `51358380313` / job `158671851630` at `0bf4cc32faf2b29cf72cedde0ec917b4afab9967`: governance, npm test (862 total, 856 pass, 6 skip, 0 fail) and build SUCCESS.

## Limits

Synthetic only. Real outcome distributions, calibrated probabilities, realized costs, account evidence, lot/fee schedules and economic performance remain UNKNOWN. Not wired to any V5 preflight, decision, portfolio or order path; V5 limits remain authoritative. No dependency, provider, runtime, order, model, Main/V5 or cost change. CPU-only; GPU NO; target-PC resources UNKNOWN.

## Status

**V6-RSK-005 DONE (technical, synthetic, research-only).** Exact task HEAD `0bf4cc32faf2b29cf72cedde0ec917b4afab9967`, CI `51358380313`. Not an order, model or limit authorization. RSK 5/6; next V6-RSK-006.
