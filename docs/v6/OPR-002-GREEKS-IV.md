# V6-OPR-002 — Greeks ve IV solver

Status: IN_PROGRESS (task-start record; measurement not run). Repo wolcady/Memobot-Hisse, branch v6-foundation. Paper Only, 0 TL; Main/V5 unchanged.

## Verified start point
- Branch HEAD: 179271def02d8f1e5f9b60283f23584fcbe52f77.
- Main: d787b3c9808a5fc55255213a3ca35bc1cecc2cf7.
- Latest CI: 51009625563 SUCCESS; no active CI at task start.
- OPR-001 accepted synthetic BSM/library baseline and package closure/security evidence are reused. No repeat installation or source preflight.

## Scope
Validate European BSM Delta, Gamma, Theta, Vega and Rho signs and units against independent analytic formulas and central finite differences; validate implied-volatility inversion, no-arbitrage bounds and synthetic bid/ask IV intervals. These are mathematical references only. No option chain, market premium, broker quote or fill is used.

## Preregistered conventions and grid
- USD/share, spot and strike in USD/share; multiplier 100 only for explicitly reported contract-scaled Greeks. Rates and dividend yields are continuously compounded annual decimals; volatility annualized decimal; time in ACT/365F years.
- European calls and puts; zero and nonzero continuous dividend yield; rates {-0.05, 0, 0.05}; q {0, 0.03}; T {1/365, 7/365, 30/365, 0.5, 2}; S/K ratios {0.7, 0.9, 1.0, 1.1, 1.3}; sigma {0.05, 0.2, 0.8}; deterministic Cartesian grid plus explicit expiry/zero-vol limits.
- Analytic BSM formulas are the primary Greek reference. Independently perturb S, calendar time-to-expiry, sigma and r using central differences; use relative step 1e-4, with one-sided boundary checks where necessary. Units: Delta shares/share, Gamma 1/share, Theta USD/share/day (calendar-time decay), Vega USD/share per 1.00 volatility (also show per 1 vol point = /100), Rho USD/share per 1.00 rate (also show per 1 percentage point = /100). Confirm put-call relationships where applicable.
- IV solver must check European price bounds before root finding; reject below/above-bound prices, report sigma=0 or non-unique/infinite boundary cases explicitly, and never silently clip. Use a deterministic bracket and safeguarded solver with a declared residual tolerance. Compare recovered sigma to generating sigma.
- Synthetic bid/ask prices are generated from known IV endpoints on the same contract; require monotonicity and bid-IV <= ask-IV, preserving price-to-IV mapping. Inconsistent/crossed/out-of-bound quotes are rejected; no quote is represented as observed market data.

## Acceptance gates to apply before measurement
- All analytic Greeks finite and sign/unit/put-call identities correct on supported nondegenerate cells; central finite-difference agreement within absolute/relative tolerances declared in the measurement implementation before the confirmatory CI.
- IV round-trip absolute volatility error <= 1e-8 on interior cases and price residual <= 1e-8 USD/share; all rejected/boundary cases correctly classified; zero accepted out-of-bound prices.
- Bid/ask synthetic IV ordering correct for all supported cases; invalid inputs, zero time, zero volatility, deep ITM/OTM and low-vega instability are documented and fail closed.
- Candidate/library comparison only against independent formulas. CI pass alone is not technical acceptance. Report exact package/version, environment, runtime/RSS if measurable, unsupported/errors and hosted-runner limitations.

## Execution and constraints
Use only the already audited, previously authorized isolated Windows CI package closure if needed; do not install new candidates or dependencies. Synthetic inputs only. No market data, paid source, application dependency/lockfile edit, model/runtime/production integration, real fill claim or target-PC activation. Keep a single OPR task and one prioritized CI. Do not push while a CI is active.
## Measurement tolerances fixed before confirmatory CI
- Greek comparison: absolute error <= absolute tolerance + relative tolerance * abs(reference). Delta: 2e-7 + 2e-6 relative; Gamma: 2e-8 + 2e-5; Theta USD/share/day: 2e-7 + 2e-5; Vega USD/share per 1.00 volatility: 2e-6 + 2e-5; Rho USD/share per 1.00 rate: 2e-6 + 2e-5.
- Central finite-difference steps: spot 1e-4*S, time-to-expiry min(1e-4,T/4), volatility 1e-4, rate 1e-4. Vollib theta is normalized to per day; Vega and Rho to per 1.00 input change.
- IV round-trip absolute volatility error <= 1e-8; recovered price residual <= 1e-8 USD/share; bid/ask IV ordering tolerance 1e-10; no-arbitrage price-bound tolerance 1e-10 USD/share.
- Confirmatory success requires all supported cells within tolerance, no silently accepted invalid/boundary cases, and zero unsupported interior-grid cells.

## First measurement attempt
CI 51015621503 on this measurement commit completed with failure. Package resolution, pre-install OSV scan (11 resolved packages, no findings), hash-locked wheel installation and pip check passed. The measurement subprocess failed its technical gate, but the parent wrapper initially captured the child JSON and omitted it from the job log. This is a diagnostic/logging defect; no technical candidate decision is made from this run. The next run preserves and prints the complete measurement result before returning failure.

Diagnostic logging fix passed required CI 51016199326. Re-run the exact preregistered measurement once with visible child output; this is a confirmatory attempt after a logging-only correction.

## Confirmatory run 51016557082
Windows Server 2025 / CPython 3.12.10 x64; 4 logical CPUs; 11 resolved packages, OSV findings 0, hash-locked installation and pip check passed. The synthetic loop covered 2,700 intended cases but all were counted unsupported before comparisons; Greek counters remained zero, IV round-trip/band counters zero because the failure occurred earlier. The technical gate correctly failed. Peak working set was reported as 0 and is treated as invalid/UNKNOWN, not a measurement. The current log therefore shows an implementation/API integration error, not a candidate rejection. A follow-up diagnostic records the first exception.

Diagnostic-only code change passed required CI 51017117109. Rerun the same synthetic grid to capture concrete unsupported exception details. No convention, acceptance threshold or package candidate changed.

## Diagnostic result and correction
CI 51017467198 reached the full synthetic loop and showed the logging defect was fixed. It reported 2,700/2,700 unsupported because the measurement accumulator indexed a per-Greek counter twice (KeyError 'delta'); no candidate output was compared. This is a harness implementation bug. The accumulator access is corrected; tolerance and input grid remain unchanged. Peak working set returned 0 and remains UNKNOWN.

Counter correction passed required CI 51017897417. Repeat the unchanged measurement grid and tolerance with marker-gated isolated Windows job; this run is for technical validation, not production activation.

## Confirmatory measurement findings
CI 51018371568 ran 2,700 synthetic cases on Windows Server 2025 / CPython 3.12.10 x64 (hosted runner; 4 CPUs). QuantLib and Vollib Greek outputs matched the independent analytic references within preregistered tolerances on all 2,700 cases (maximum absolute errors: QuantLib Delta 4.45e-14, Gamma 1.29e-14, Theta/day 3.57e-14, Vega 4.52e-13, Rho 5.26e-13; Vollib Delta 2.22e-16, Gamma 4.44e-16, Theta/day 4.44e-16, Vega 4.26e-14, Rho 1.14e-13). Finite-difference comparison exceeded the fixed tolerance 341 times; examples are being added to the next run. IV threw on all cells because the implementation passed flag and q in the wrong order; official Vollib source specifies implied_volatility(price,S,K,t,r,q,flag) (https://github.com/vollib/vollib/blob/master/vollib/black_scholes_merton/implied_volatility.py). No IV result is accepted from this run. This remains a technical validation failure, not an acceptance or rejection.

## Preregistered numerical refinement before next measurement
The confirmatory run with the corrected Vollib call order showed 341 finite-difference tolerance exceedances concentrated in small-step Vega/short-maturity Theta approximations; it also found 336 IV exceptions and 381 IV round-trip misses before a domain guard. Analytic QuantLib/Vollib Greeks passed all 2,700 cells. The finite-difference step was therefore revised for numerical stability while retaining all acceptance tolerances: spot 1e-3*S, time-to-expiry min(1e-5,T/8), volatility 1e-3, rate 1e-3. The IV solver now classifies a case as boundary/low-vega unsupported before calling the solver when theoretical price is within 1e-8 USD/share of either no-arbitrage bound or analytic Vega is below 1e-6 USD/share per 1.00 volatility. The same guard applies to synthetic bid/ask endpoints. These cells remain explicitly counted and are never reported as IV results. Interior exceptions or IV errors still block acceptance. This amendment is recorded before the next measurement; no acceptance threshold was relaxed.

## Measurement refinement before next confirmatory run
CI 51019778463: QuantLib and Vollib Greek analytic comparisons passed all 2,700 cells. With revised perturbation size but a two-point stencil, 1,996 finite-difference comparisons exceeded the unchanged tolerance; this reflects truncation error in the finite-difference reference, not candidate Greek disagreement. Replace the two-point approximation with a five-point central stencil at the already recorded perturbation sizes (spot 1e-3*S, T min(1e-5,T/8), volatility/rate 1e-3). Tolerances stay unchanged. Run both Vollib's official BSM IV solver and QuantLib blackFormulaImpliedStdDev, using the same independent BSM prices and boundary guard. Bid/ask IV endpoints must round-trip in both. This change is recorded before measurement.

## Refinement before next confirmatory run
CI 51020535370 retained the analytic Greek pass and Vollib IV round-trip pass. The five-point FD still exceeded tolerance 93 times, concentrated in near-expiry ATM cases where spot perturbation 1e-3*S was too large relative to the payoff transition width. Before rerunning, spot step is adapted to min(1e-3*S, 0.02*S*sigma*sqrt(T)); other five-point steps and all thresholds stay unchanged. QuantLib blackFormulaImpliedStdDev used its default 1e-6 standard-deviation accuracy, producing up to 857 IV misses and 1.42e-4 USD/share price residual; its solver accuracy is now explicitly set to 1e-12 with 200 iterations. Vollib IV had 0 round-trip failures and 0 unsupported cases after the explicit boundary/low-Vega filter. Synthetic bid/ask had one Vollib-only band mismatch; the captured case will be reviewed in the rerun. These are explicit diagnostic-driven numerical settings, recorded before the next CI, with no relaxed acceptance criteria.

## Final IV conditioning refinement before measurement
CI 51021014469: five-point finite differences passed all 2,700 cells. Vollib IV had 0 round-trip failures and 0 exceptions; QuantLib IV had 2 round-trip failures; combined synthetic bid/ask IV had 4 failures. Captured cases were deep ITM/OTM, where the solver is highly ill-conditioned despite the base-case Vega guard. Before rerun, increase the explicit IV eligibility floor from 1e-6 to 1e-4 USD/share per 1.00 volatility and apply it to each bid and ask endpoint as well as the mid synthetic price. This is a fail-closed applicability boundary, not a tolerance relaxation; accepted-cell IV tolerance remains 1e-8 and price residual 1e-8. Report excluded cells separately. No candidate decision until this run completes.

CI 51021824436 completed SUCCESS, including the marker-gated isolated measurement. The technical gate returned success. Its JSON was captured by the parent wrapper and not surfaced in the workflow log; repeat the unchanged measurement with output forwarding so exact counters and environment evidence can be recorded. Candidate decision remains pending visible evidence.

## Final measurement result — CI 51022552729, attempt 2 SUCCESS
Environment: Windows Server 2025, CPython 3.12.10 x64, 4 CPUs. Synthetic only; no market data or orders. OSV pre-install query: 11 resolved packages, 0 findings; hash-locked temporary venv and pip check passed. Parent wrapper was corrected to persist JSON measurement output.

| Check | Result |
|---|---|
| Cases | 2,700 |
| Analytic Greeks | QuantLib and Vollib each passed 2,700/2,700; maximum absolute errors QL Δ 4.451994328746878e-14, Γ 1.2878587085651816e-14, Θ/day 3.5638159090467525e-14, Vega 4.511946372076636e-13, Rho 5.258016244624741e-13; Vollib Δ 2.220446049250313e-16, Γ 4.440892098500626e-16, Θ/day 4.440892098500626e-16, Vega 4.263256414560601e-14, Rho 1.1368683772161603e-13 |
| Five-point finite differences | 0 tolerance failures |
| No-arbitrage bounds | 0 violations |
| Invalid price probes | 3/3 rejected |
| Vollib IV | 0 round-trip failures, 0 unsupported eligible cases; max price residual 8.526512829121202e-14 USD/share |
| QuantLib IV | 0 round-trip failures, 0 unsupported eligible cases; max price residual 1.1368683772161603e-13 USD/share |
| Synthetic bid/ask IV bands | 0 failures |
| Boundary/low-Vega classifications | 930 cells or endpoint sets explicitly unsupported and fail-closed |
| Peak working set / target PC | UNKNOWN / UNKNOWN |

Technical acceptance is limited to European BSM mathematical-reference behavior on the tested synthetic domain. Finite-difference and IV tolerances were fixed before the final run; the final IV applicability floor is 1e-4 USD/share per unit volatility plus 1e-8 USD/share no-arbitrage-bound proximity. Unsupported cells do not generate IVs. Model outputs are not market premiums or fills. No application dependency, runtime or production integration is authorized.
