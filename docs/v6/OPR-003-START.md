# PHASE-12 / OPR-003 START — IV surface

22.12.2026 | Master Plan V1.1 p.31 | Task V6-OPR-003.

## Entry evidence

- Branch: `v6-foundation`; base HEAD `bb7ac7b4dbb0dd8ac199957c5cf83eb0f2373a0d`.
- Main remains `d787b3c9808a5fc55255213a3ca35bc1cecc2cf7`.
- Latest CI before start: run `51024244167`, SUCCESS; required Windows job `Windows tests and build`; governance validation, `npm test`, and `npm run build` succeeded. No active CI at entry.
- OPR-001 and OPR-002 accepted; OPR phase remains 2/6 accepted. ODA, FAC, VAL predecessors DONE.
- Read AGENTS.md, DONANIM.md, RESOURCE_BASELINE.md, MASTER_PLAN.md, PLAN_SCOPE.json, phase/task/checkpoint and CI/security/governance records, OPR-001/002 reports, and the Notion tracking protocol. Notion OPR-003 row was PLANNED and phase was IN_PROGRESS 2/6.

## Scope and guardrails

This task covers IV rank/percentile, implied versus realized volatility, skew, term structure, conditional SVI/SABR diagnostics, and arbitrage checks. Use deterministic synthetic inputs only. No clean authorized market option chain is present, so any real-chain surface/calibration remains DISABLED. A synthetic fit is a method diagnostic, not a market fit or acceptance of a tradable surface.

Paper Only; 0 TL. Main/V5 unchanged. No market data, paid source, application dependency/lockfile change, runtime, production, model or order activation. Do not claim model values are market premiums or fills. Target-PC resource measurement remains UNKNOWN; hosted CI is not PC evidence.

## Preregistered contract (before measurement)

1. Generate a fixed-seed synthetic history of 252 sessions and a 5-expiry ×  nine log-moneyness-node grid. Retain the seed, generated dimensions and all tested cell counts in the result.
2. IV rank uses the current synthetic ATM IV against the prior 252 synthetic session values, with ties counted at or below current IV; rank = (current - minimum)/(maximum - minimum) × 100. Percentile = count(history <= current)/252 × 100. A flat history is undefined and must fail closed, never divide by zero.
3. Report annualized implied volatility and realized volatility separately. Realized volatility is sample standard deviation of synthetic log returns × sqrt(252); compare only matched 21-session horizons. No implied/realized substitution.
4. Skew uses 25-delta put IV minus 25-delta call IV where both delta nodes are supported; term structure reports ATM IV by expiry and total variance IV²T. Missing/unsupported nodes make that metric unavailable, not interpolated.
5. SVI/SABR diagnostic fitting is eligible only when all 45 synthetic grid cells are finite, positive, in domain, and the five expiries each contain at least five distinct moneyness nodes. Otherwise return an explicit DISABLED/INSUFFICIENT_INPUT result. No synthetic fit result enables a real chain or production path.
6. No-arbitrage checks: call prices nonincreasing in strike; discrete strike convexity; calendar total variance nondecreasing at matched moneyness; and European put-call parity. Violations above absolute price tolerance 1e-8 USD/share or total-variance tolerance 1e-10 fail the affected synthetic surface. Do not repair or silently smooth violations.
7. Determinism: exact repeat of seed and inputs must produce same classifications and outputs within 1e-12 absolute numerical tolerance. Invalid, missing, duplicate, nonfinite, and insufficient inputs are explicitly rejected/disabled.
8. Preregistered counts: 252 history observations, 45 surface cells, and 45/45 expected eligible fit cells in the valid positive control; each negative control is counted and must fail closed. Any changed grid, tolerance, fit domain or exclusion after observing results requires a new protocol revision before rerun.

The protocol must use already reviewed, pinned candidates and dependencies only after the required current advisory/dependency preflight; it must not add or activate project dependencies. This start commit is administrative/protocol-only. Benchmark measurement waits until its CI is SUCCESS. Subsequent measurement CI is a separate, one-task commit.

## Acceptance evidence still required

Deterministic measurements for each defined metric, SVI/SABR valid/invalid synthetic controls, arbitrage negative controls, environment and package/dependency/advisory evidence, unsupported/error domains, resource limits/UNKNOWN values, required CI job and steps, and explicit scoped technical disposition. CI success alone is not technical acceptance.


## Preregistered amendment before corrected measurement — 22.12.2026

Measurement CI 51029621851 failed closed when a deep in-the-money synthetic price rounded to its intrinsic boundary and Vollib raised `BelowIntrinsicException`. No measurements were accepted. Before any retry, apply the already accepted OPR-002 IV applicability gate to each call/put solver case: invert only when the price is more than 1e-8 USD/share inside both no-arbitrage bounds and analytic Vega is at least 1e-4 USD/share per unit volatility. All other boundary/low-Vega solver inputs are explicitly counted as unsupported; they are never clipped or extrapolated. Any solver exception remaining inside this eligible domain is a technical failure. The full 45-cell synthetic surface remains eligible for skew, term structure, calibration diagnostics and arbitrage checks. The validity controls must execute and classify a missing cell, duplicate cell, nonfinite IV and flat-history rank. This amendment is fixed before the corrected rerun.
