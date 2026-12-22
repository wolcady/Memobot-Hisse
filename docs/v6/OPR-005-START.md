# PHASE-12 / OPR-005 START — Monte Carlo and bootstrap

22.12.2026 | Master Plan V1.1 p.31 | Task V6-OPR-005

## Entry gate

- Repository wolcady/Memobot-Hisse, branch v6-foundation.
- Entry HEAD f8bfd79c0218490ed22df20e99463ae176db6c90; Main d787b3c9808a5fc55255213a3ca35bc1cecc2cf7.
- Prior required CI 51039776761: job 157584711541 SUCCESS; governance register validation, npm test and npm run build SUCCESS. Branch had no active CI at task entry.
- OPR-001 through OPR-004 are accepted for their scoped synthetic mathematical-reference uses. OPR phase was 4/6.
- OPR-005 Notion task was read and transitioned PLANNED → IN_PROGRESS. GitHub registers remain authoritative.
- ODA, FAC, VAL predecessor phases are DONE. No real chain, licensed market data, account data or fills are needed for this synthetic study.

## Frozen Master Plan scope

“Monte Carlo ve bootstrap dayanak + IV + zaman decay senaryoları; Heston ileri deney, seed, stres, hesaplama sınırı; ücretsiz cloud.”

## Preregistered experiment

1. **Purpose and measure.** Validate bounded European option scenario pricing under a synthetic risk-neutral (Q) process. This is mathematical research only. It is not a real-world (P) return forecast, expected-return estimate, strategy, trade recommendation or fill simulation. Do not infer a P/Q premium or substitute OPR-004’s realized variance forecast for Q implied volatility.
2. **Reference.** Independent standard-library Python BSM closed-form implementation (r=2%, q=0%, S0=K=100) is the deterministic reference. Compare terminal-payoff discounted Monte Carlo and standardized-residual bootstrap Monte Carlo against it. No new package or app dependency.
3. **Fixed seeds and paths.** Root seed 20261222. Every scenario uses a deterministic derived seed and independent random stream. Main MC and bootstrap use 12,000 paths per cell; 30 time steps except 7-day expiry uses 7. Bootstrap pool: 2,048 synthetic standard-normal residuals, centered and variance-normalized before resampling. Repeated identical call must reproduce exact serialized outputs. Antithetic normals are used in parametric GBM.
4. **Scenario grid.** Annualized Q IV: 18.75%, 25%, 31.25% (base ±25%); expiry: 7, 30, 90 calendar days; spot baseline 100. Additional underlying spot stress: 90, 100, 110 for 30-day, 25% IV. Both European call and put are priced. Discount with r and continuous dividend yield q. Discounted payoff is the sole pricing estimator.
5. **Targets and checks.** Compare each MC/bootstrapped option price with BSM; report absolute error, standard error, error/SE, and whether the BSM price lies within a four-standard-error interval. Require finite nonnegative values, exact reproducibility, call monotonicity in spot and IV on paired base cases, put monotonicity in IV, call-put parity in the analytical reference, and IV stress ordering. Confidence interval coverage is diagnostic, not a universal accuracy claim.
6. **Time decay.** At fixed spot and strike, calculate BSM call/put values at 30, 20, 10, and 1 remaining calendar days for each IV stress level. Report adjacent-day value changes. This isolates time decay from realized spot movement; it must not be represented as a pathwise guaranteed PnL.
7. **Heston challenger.** A clearly labeled forward numerical experiment only: full-truncation Euler under Q, 5,000 paths, 30 steps, S0=K=100, r=.02, q=0, v0=.25², theta=.20², kappa=2, vol-of-vol=.30, rho=-.70; seed 20261223. Report finite/positive variance checks, terminal underlying mean and its four-SE comparison with forward, and call/put discounted payoff estimates. No Heston accuracy/superiority acceptance claim without an independent characteristic-function reference; do not add one in this task.
8. **Stress/fail-closed.** Reject non-finite/negative spot, strike, IV, time or path count; zero expiry is analytic intrinsic value, not simulated. Report all planned cells and fail on missing/duplicate results. Extreme inputs: spot 0, strike 0, IV 0, and T=0 are boundary diagnostics; invalid negative values fail closed. No optimizer or data-dependent model selection.
9. **Resource limits.** One Windows hosted CI job, CPU only, at most 12,000 paths × 30 steps per method/cell, 120-second script hard timeout, no parallel workers, no GPU activation or new dependency. Record wall time and peak working set where available. Target-PC CPU/RAM/GPU/disk and local performance remain UNKNOWN. Monte Carlo is parallelizable and GPU-suitable in principle, but this CPU-only baseline does not benchmark CUDA candidates; any CUDA repo/package would require separate repo review and explicit approval before use.
10. **Acceptance.** Technical acceptance requires all synthetic math/boundary/reproducibility checks pass and measurements complete within the frozen limit. Statistical deviation and interval coverage are reported without selecting a “winner.” CI success alone is insufficient. Any Heston conclusion beyond numerical behavior is explicitly deferred.
11. **Cost/scope.** Paper Only; 0 TL; Main/V5 unchanged. No production dependency/runtime, model, risk, order or deployment activation. GitHub Actions is used only for bounded repository CI; no paid cloud or artifact dependency. Candidate/repo records and resource impact are updated without silently adopting libraries.

## Candidate review decisions (pre-measurement)

- V6-R40 NumPy: candidate in Master Plan; not needed for this low-dimensional transparent reference, so no new dependency/adoption.
- V6-R13 arch: previously evaluated and retained CANDIDATE for volatility forecasting; not an option Monte Carlo engine, so no reinstallation or repurposing.
- V6-R14 statsmodels and V6-R17 SciPy: not needed for closed-form BSM, direct simulation or resampling; no adoption.
- Pure Python is the auditable CPU baseline. GPU parallelism is conceptually suitable, but no CUDA package is introduced or benchmarked in CPU-only hosted CI.

## Acceptance evidence to record after measurement

Actual commit/SHA, run/job/required-step results, exact case counts, seed/path budget, parity/error metrics, decay and stress outcomes, Heston diagnostics, wall-time/peak-memory status, target-PC UNKNOWN, candidate disposition, and any issues/fixes.
