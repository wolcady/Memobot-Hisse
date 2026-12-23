# V6-RSK-004 START — Portfolio optimization

2026-12-23 | Master Plan V1.1 p.35 | Branch `v6-foundation`.

## Verified entry and scope

- Entry HEAD `c503bc8fb5559a2fb3bbefeb337ef32635bd069d`; tree `769ac21331087ad9ac8c9b0a2ccc4338140d0854`; clean checkout.
- The exact latest Windows CI on entry HEAD is run `51319237769`, job `158537904453`, SUCCESS. The two unrelated opt-in diagnostics were correctly skipped. RSK-003 implementation CI `51318626597`, job `158535808644`, and its required governance, full test and build steps succeeded.
- V6-RSK-001/002/003 are DONE. V6-RSK stays IN_PROGRESS, 3/6. Incoming V6-XPH-0003 remains OPEN pending consumer-level shared preflight and EXE regression; this task does not close it.
- Frozen task scope from Master Plan: compare equal weight, inverse volatility, minimum variance, HRP, CVaR, risk parity, and robust/Black-Litterman candidates; benchmark skfolio, Riskfolio-Lib and PyPortfolioOpt. CVXPY is a modeling layer/solver interface and comparator aid, not by itself a portfolio method.

## Technical acceptance profile

- Build pure deterministic weight methods over a caller-supplied, aligned return panel and covariance estimate. No provider, account, database, runtime, model-selection or order access.
- Keep long-only, fully-invested constraints explicit in the baseline comparison. Reject invalid, stale/future, ragged, singular or infeasible inputs where a method cannot produce a verified result; do not silently substitute weights.
- Use a frozen synthetic fixture, identical asset order, data, constraints and risk units across all methods. Report feasibility, objective/risk, concentration, turnover proxy, convergence/status, wall time, peak process memory where measurable, and parity against independent reference calculations. Synthetic output is mathematical evidence only, not market performance.
- Robust and Black-Litterman remain candidate-only unless the necessary uncertainty set or explicit views/priors are supplied and their interpretation is tested. No automatic risk increase or live recommendation.
- Candidate libraries remain CANDIDATE. No persistent project dependency or runtime integration without explicit approval and a separate reviewed decision. Candidate benchmark installation is isolated and zero-cost; if exact version/dependency/security/license/source checks cannot be completed, report BLOCKED/UNKNOWN rather than a pass.

## Repo-candidate review

The required eight headings are: (1) task fit, (2) exact source/release pin, (3) license, (4) dependency closure and native binaries, (5) security/advisory status, (6) Windows/Python 3.12 and CPU behavior, (7) memory/latency and bounded execution, (8) data/PIT and mathematical semantics. R26 skfolio, R27 Riskfolio-Lib, R28 PyPortfolioOpt and R29 cvxpy remain unpinned CANDIDATE records pending task-scoped evidence. Official project pages identify BSD-3-Clause for skfolio and Riskfolio-Lib, and Apache-2.0 for CVXPY; exact release artifacts and transitive licenses/security still need verification. PyPortfolioOpt's package metadata points to a bundled license; verify exact pin and license from its official release. skfolio documents a broad model-selection and risk-model toolkit, Riskfolio-Lib is CVXPY/Pandas based, and PyPortfolioOpt documents mean-variance/HRP/CVaR methods. These are preliminary sources, not benchmark or integration approval.

## Resources and controls

- `DONANIM.md`, `RESOURCE_BASELINE.md`, GOV/GOV-006, repo-review, CI, Notion, and cloud-backtest protocols remain binding. Paper Only, 0 TL, Main/V5 protection, no provider/live data, and no local activation.
- Small deterministic matrix arithmetic is CPU-only (GPU NO); target-PC RAM/CPU and normal-workload impact UNKNOWN. No new local execution class.
- One task and one priority CI. Do not push while a CI is active. Sync the existing Notion task, phase and dashboard at status/CI changes. GitHub registers remain authoritative.
