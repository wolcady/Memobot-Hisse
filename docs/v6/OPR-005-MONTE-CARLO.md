# V6-OPR-005 — Monte Carlo, bootstrap and Heston challenger

**Disposition:** ACCEPT for bounded synthetic mathematical research reference only. Master Plan V1.1 task scope is met; the Heston portion remains exploratory and has no accuracy or superiority claim. Measurement implementation is commit cf4d620654f607b025265067814f6cefff678c80; GitHub Actions run [51043057599](https://github.com/wolcady/Memobot-Hisse/actions/runs/51043057599), job 157595820655, SUCCESS. Governance validation, the OPR-005 measurement step, npm test and npm run build passed.

## Preregistered design and execution

- Synthetic Q process, no market/option/account data or fills. Root seed 20261222. Standard-library implementation; no new package or application dependency.
- Independent Black-Scholes-Merton closed-form reference: S0=K=100, r=2%, q=0%.
- 12,000 paths per estimator and scenario cell. Parametric GBM used antithetic Gaussian shocks. Bootstrap resampled a centered, variance-normalized pool of 2,048 deterministic synthetic Gaussian residuals.
- 12 underlier/IV/maturity scenarios, each with call and put and both estimators: 48 prices total (24 Monte Carlo, 24 bootstrap). IV values were 18.75%, 25%, and 31.25%; expiries 7, 30, and 90 days; spot 100. Separate 30-day/25%-IV spot stresses used spot 90, 100, and 110.
- Fixed-spot time decay used BSM values at 30, 20, 10, and 1 remaining days. This is an isolated theoretical decay calculation, not pathwise PnL.

## Results

| Estimator | Estimates | Mean absolute error vs BSM | Maximum absolute error | BSM within 4 reported SE |
|---|---:|---:|---:|---:|
| Parametric Monte Carlo | 24 | 0.03260977 | 0.11392949 | 24/24 |
| Standardized-residual bootstrap | 24 | 0.03674768 | 0.22096449 | 24/24 |

All prices were finite and nonnegative. Exact deterministic repeat passed. Call/put spot ordering, call/put IV ordering, fixed-spot call/put decay ordering, and analytical call-put parity passed; maximum parity error was 1.42e-14. Invalid negative spot and IV were rejected. Zero-time, zero-volatility, and zero-spot diagnostics returned finite boundary values. Every planned output cell was present.

At 25% IV, the BSM call values at 30/20/10/1 days were 2.93925 / 2.38820 / 1.67780 / 0.52477; put values were 2.77500 / 2.27867 / 1.62302 / 0.51929. These values illustrate model time decay under the frozen inputs; they are not a realized strategy return.

### Heston forward experiment

Full-truncation Euler under Q used 5,000 paths and 30 steps with frozen parameters in the START record. Mean terminal spot was 99.97022 against forward 100.16452 (difference -0.19430; SE 0.10093), within four SE. Minimum variance was 0.0077746; no negative-variance visits occurred. Discounted call/put estimates were 2.82968 (SE 0.05684) and 2.85941 (SE 0.06071). This is a numerical sanity check only; no independent Heston characteristic-function benchmark was included, so no Heston price-accuracy or model-superiority conclusion is made.

## Resource and dependency disposition

The Windows hosted job completed the measurement in approximately 6.31 seconds. Peak working set was unavailable (UNKNOWN); target-PC CPU/RAM/GPU/disk and local performance remain UNKNOWN. The bounded low-dimensional comparison used CPU. GPU Monte Carlo is suitable in principle, but no CUDA candidate was installed or benchmarked; separate repo review/approval is needed before any CUDA package or integration. NumPy, arch, statsmodels and SciPy were not added or adopted. V6-R13 arch remains CANDIDATE; V6-R40 NumPy remains unchanged.

## Failures and correction history

- CI 51042142678 / job 157592709796 failed in the governance checkpoint self-test before the measurement because the new checkpoint used unsupported resource measurement status PENDING. No OPR-005 experiment ran.
- CI 51042473170 / job 157593834153 failed before measurement because checkpoint pointed at an unaccepted in-progress task rather than the last accepted OPR-004 evidence. No OPR-005 experiment ran.
- CI 51042780688 / job 157594877142 failed before measurement because a failed run had been placed in CI_EVIDENCE.json, whose verifier requires successful proofs. Failed attempts were removed from CI_EVIDENCE and retained in TASK_REGISTER; checkpoint was anchored to the last accepted task.
- Record-only CI 51044096410 / job 157599358567 failed because the successful measurement run URL was embedded in descriptive evidence rather than present as an exact evidence-array item. Added the exact URL as a separate item; measurement was not rerun.
- Corrected CI 51043057599 / job 157595820655 passed governance, OPR-005 measurement, npm test and build. Failure details are retained for traceability in TASK_REGISTER; CI_EVIDENCE contains successful proof rows only.

## Measure separation and limits

The simulated option prices use Q drift and Q IV inputs. OPR-004 P-measure realized variance was not substituted. No expected return, P/Q premium, arbitrage signal, market performance or fill result is inferred. Paper Only; 0 TL; Main/V5 unchanged. No runtime, model, risk, order or deployment activation.
