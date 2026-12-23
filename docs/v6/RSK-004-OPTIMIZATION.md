# V6-RSK-004 — Portfolio optimization research

## Scope and implementation

Task-scoped, pure TypeScript functions were added in `shared/portfolio-optimization.ts`: equal weight, inverse volatility, long-only minimum variance, equal risk contribution, hierarchical risk parity, and historical CVaR. They accept caller-provided covariance/scenario matrices and explicit maximum weight constraints. Inputs must have unique assets, symmetric positive-definite covariance, finite returns and feasible caps. Singular/indefinite inputs, invalid scenarios, and failed numeric conditions reject; no ridge is silently added. Iterative methods report whether they reached the configured stopping condition.

No return/provider/account reads, engine wiring, model output, portfolio write, order behavior, persistent package or workflow dependency was added. Robust and Black-Litterman remain candidate-only because no uncertainty set or explicit view/prior contract is present. This helper is a research reference, not an activation or allocation instruction.

## Synthetic evidence

The deterministic fixture uses two assets with variances 0.04 and 0.09 and zero covariance. It verifies the analytical minimum-variance weights (0.69230769 / 0.30769231), inverse-volatility and uncorrelated risk-parity weights (0.6 / 0.4), equal weights, deterministic HRP output, and a CVaR scenario fixture whose tail optimum is entirely in the less-lossy asset. A correlated two-asset check verifies equal risk contribution. Roster, dimensions, nonfinite values, infeasible cap, nonpositive variance and singular covariance are rejected. Five focused tests pass.

The focused suite does not establish economic performance or parameter stability. It does not validate estimates from market data, model views, trading costs, turnover across real rebalance dates, or an executable portfolio.

## Candidate repository review status

| Candidate | Verified task-fit evidence | Pin / license | Disposition |
|---|---|---|---|
| skfolio (V6-R26) | Official project describes mean-variance, HRP, risk measures including CVaR, and model-selection/stress tooling. | Release `v1.18.0`, source commit `f6f44223d3746e2ab7eafa27ab45773cd963a6bb` (unsigned tag); BSD-3-Clause. Declares Python >=3.10 and Windows; dependencies include NumPy, SciPy, Pandas, cvxpy-base, Clarabel, scikit-learn and Plotly. | Good breadth and Python 3.12 declaration; closure, exact wheel hashes, advisories, resource evidence and benchmark pending. Remains CANDIDATE. |
| Riskfolio-Lib (V6-R27) | Official project describes many risk measures, risk parity/HRP and CVaR models; built on CVXPY and Pandas. | PyPI release `7.4.1`, BSD-3-Clause, CPython 3.12/Windows wheel listed; no PyPI provenance. Release dependencies include NumPy, SciPy, Pandas, Matplotlib, Clarabel, SCS, CVXPY, scikit-learn, statsmodels, arch, xlsxwriter, networkx, astropy and pybind11. | Broad method set and heavy dependency closure. Exact selected wheel hash, transitive advisories/licenses and benchmark still pending. Remains CANDIDATE. |
| PyPortfolioOpt (V6-R28) | Official project documents mean-variance, hierarchical-risk-parity and CVaR optimizer paths. | Release `v1.6.0`, source commit `0186e707a0d2ec03406608d3400539d0f140c625`; MIT. Python 3.10+ and Windows-independent classifier; dependencies include CVXPY, NumPy, Pandas, scikit-base, scikit-learn and SciPy. | Smallest declared core surface among the three portfolio libraries; exact wheel hashes, dependency/advisory review, resource evidence and benchmark pending. Remains CANDIDATE. |
| cvxpy (V6-R29) | Convex modeling language; useful as an independent solver-backed oracle, not a portfolio allocation method itself. | Release `v1.10.0`, source commit `2f5d07a86711602da08388a75c13ef1fb8c8e814`; Apache-2.0. Python solver and native package closure must be selected and audited separately. | Oracle candidate only; no integration status change. |

Official source references: [skfolio release](https://github.com/skfolio/skfolio/releases/tag/v1.18.0), [skfolio license](https://github.com/skfolio/skfolio/blob/v1.18.0/LICENSE), [Riskfolio-Lib repository](https://github.com/dcajasn/Riskfolio-Lib), [Riskfolio-Lib license](https://github.com/dcajasn/Riskfolio-Lib/blob/master/LICENSE.txt), [PyPortfolioOpt release](https://github.com/PyPortfolio/PyPortfolioOpt/releases/tag/v1.6.0), [PyPortfolioOpt license](https://github.com/PyPortfolio/PyPortfolioOpt/blob/v1.6.0/LICENSE), [CVXPY release](https://github.com/cvxpy/cvxpy/releases/tag/v1.10.0), [CVXPY license](https://github.com/cvxpy/cvxpy/blob/v1.10.0/LICENSE).

The package candidates have not been installed or executed. This is not an accepted library benchmark and no candidate integration is approved by this report. A Windows/Python 3.12 metadata-only preflight is implemented at `scripts/v6-rsk004-candidate-preflight.py`; it resolves exact package closures, checks selected wheel hashes against PyPI, queries OSV for each resolved version, and reports license metadata without downloading or executing candidate code. Source-level exact-version reviews closed metadata gaps for `prompt_toolkit==3.0.53` (BSD-3-Clause), `wcwidth==0.9.6` (MIT), and `Jinja2==3.1.6` (BSD-3-Clause). `vectorbt==1.2.2` is Apache-2.0 WITH Commons Clause 1.0, a commercial-use restriction; it is explicitly flagged and must not be treated as ordinary Apache-2.0 clearance. All three candidate closures had no matching OSV advisories in the recorded query, which is not a guarantee against unknown vulnerabilities. The exact transitive closures are now sufficiently characterized to proceed with an isolated, pinned Windows/Python 3.12 technical benchmark while preserving candidate-only status and the vectorbt license restriction; record identical fixture weights, objective parity, solver status, latency and peak memory. CPU is appropriate for these bounded matrix fixtures (GPU NO). Target-PC CPU/RAM and any real workload resource impact remain UNKNOWN.

## Verification

- `node --test server/us/portfolio-optimization.test.ts`: 5/5 PASS.
- `npm run build`: PASS; existing Vite bundle-size warning remains.
- Exact implementation CI at `48dda9d3a572bf209812b745719ed04ed67c3721`: run `51326834687`, job `158563778882`, governance, full `npm test` and build SUCCESS.
- Full `npm test`: 830 PASS, 6 SKIP, 2 renderer failures on Linux because the configured Python renderer dependencies/fonts are not installed in this scratch environment; the same failures persisted with `BORSAPY_PYTHON=python`. No optimizer test failed. Required Windows CI is the authoritative repository acceptance gate.
- No market data, account, paid service, live activation, provider request, or Main/V5 change.

## Status

V6-RSK-004 remains IN_PROGRESS. The metadata-only candidate preflight completed on Windows CI run `51329066368` at `d041a2f28e642eb97098f7a4837d5ef0053f3e52`: all selected wheel hashes matched PyPI and OSV returned no matching advisories for the resolved closures. Exact source review resolved three missing license metadata entries; the vectorbt Commons Clause restriction remains flagged. The next step is the isolated, pinned technical benchmark. It must not be marked DONE until the candidate benchmark is completed with audited exact closure and comparable results, or the documented task scope is formally changed through the governed approval process. Incoming V6-XPH-0003 and target-PC resource evidence remain open.
