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

The package candidates have not been installed or executed. This is not an accepted library benchmark and no candidate integration is approved by this report. A Windows/Python 3.12 metadata-only preflight is implemented at `scripts/v6-rsk004-candidate-preflight.py`; it resolves exact package closures, checks selected wheel hashes against PyPI, queries OSV for each resolved version, and reports license metadata without downloading or executing candidate code. Source-level exact-version reviews closed metadata gaps for `prompt_toolkit==3.0.53` (BSD-3-Clause), `wcwidth==0.9.6` (MIT), and `Jinja2==3.1.6` (BSD-3-Clause). `vectorbt==1.2.2` is Apache-2.0 WITH Commons Clause 1.0, a commercial-use restriction; it is explicitly flagged and must not be treated as ordinary Apache-2.0 clearance. All three candidate closures had no matching OSV advisories in the recorded query, which is not a guarantee against unknown vulnerabilities. The exact transitive closures are characterized by successful Windows CI run `51330191923` / job `158575120299` at `d38a10c53f4ee694fba8c2a2e686be3ccaaec9a1`: selected wheel hashes matched PyPI, OSV returned no matching advisories, and source license findings are recorded. An isolated Windows/Python 3.12 technical benchmark is implemented in `scripts/v6-rsk004-candidate-benchmark.py`; it resolves each pinned closure in a temporary candidate-specific venv, rechecks wheel hashes and OSV, installs offline only after byte verification, and measures minimum-variance weights on the same deterministic fixture. Candidate-only status and the vectorbt license restriction remain explicit; record identical fixture weights, objective parity, solver status, latency and peak memory. CPU is appropriate for these bounded matrix fixtures (GPU NO). Target-PC CPU/RAM and any real workload resource impact remain UNKNOWN.

## Isolated candidate benchmark — Windows/Python 3.12 CI

Run `51334666626`, job `158590395281`, at `ad15197060246a697acbf9d5198e0efb6ffe6bf6` completed successfully. All packages were resolved in fresh candidate-specific venvs; each selected wheel was hash-checked against exact PyPI metadata and the downloaded bytes, checked against OSV, then installed offline. Candidate venvs were temporary and removed after the run. `packaging==25.0` was included as an explicit benchmark support pin in each closure.

The common fixture used 100 deterministic rows with sample covariance `diag(0.04, 0.09)`, long-only weights, budget 1, and the analytic minimum-variance solution `[0.6923076923, 0.3076923077]`.

| Candidate | Result | Weights | Variance | Solver | Time | Python heap peak | Closure |
|---|---|---|---:|---|---:|---:|---:|
| skfolio 1.18.0 | PASS; max weight error `4.19e-7` | `[0.69230811, 0.30769189]` | `0.02769230769233` | CLARABEL | 7,484.7 ms | 110,621,937 B | 19 wheels |
| PyPortfolioOpt 1.6.0 | PASS; max weight error `0` | `[0.69230769, 0.30769231]` | `0.02769230769231` | optimal | 3,256.5 ms | 59,636,670 B | 25 wheels |
| Riskfolio-Lib 7.4.1 | BLOCKED before install/import/execute | — | — | — | — | — | 93 wheels resolved and hash-verified |

The Riskfolio-Lib closure includes `pillow==13.0.0`, flagged by the fresh OSV query as `GHSA-rr9w-vmjp-9cg9` / `CVE-2026-137940`. It remains blocked pending an upstream fixed Pillow release and a clean recheck. No override was applied. Timings include candidate imports and one solve on the hosted CI runner; they are not target-PC performance estimates. Memory is Python `tracemalloc` peak only and excludes native allocations. This single synthetic fixture demonstrates numerical parity only, not economic performance or broad robustness.

## Owner decisions — 2026-12-23 (V6-ADR-0050 / V6-ADR-0051)

- **Riskfolio-Lib 7.4.1: ACCEPT** (owner: “Ben onaylıyorum Riskfolio’yu.” / “Conditional değil direkt accept.”). Not CONDITIONAL ACCEPT, DEFERRED or REJECT. The accepted artifact is PyPI 7.4.1; the earlier 8.0.0 / `d5ec08654efa98810f1da99fa8f24958d739183e` source review is a different development version.
- The `pillow==13.0.0` advisory `GHSA-rr9w-vmjp-9cg9` / `CVE-2026-137940` is **retained** as V6-RISK-0012 (OPEN). PyPI still lists 13.0.0 as the latest Pillow release on 2026-12-23; the direct OSV API is not reachable from the development workspace, so the CI OSV re-query is authoritative. ACCEPT does not mean the advisory is fixed, that technical tests passed, or that anything is IMPLEMENTED.
- Benchmark-only exception: exact tuple (candidate `riskfolio-lib`, package `pillow`, version `13.0.0`, advisory IDs above), temporary isolated venv, synthetic numeric fixtures, no image/TIFF input. The general OSV gate is unchanged; any other finding still blocks before install.
- **VectorBT 1.2.2 (Apache-2.0 WITH Commons Clause 1.0): ACCEPT for personal use** (owner: “Yani sorun yok biz satış yapmayacağız.”). License blocker removed for non-commercial personal use; no VectorBT PRO purchase (0 TL); re-evaluate before any commercialization. This does not integrate the standalone VectorBT engine.

## Native optimizer mathematical review — 2026-12-23

The handoff listed suspected defects. Each was checked on the extended synthetic fixtures against independent references (CVXPY/Clarabel oracle; Riskfolio-Lib for HRP). Results for the previous implementation (`7459138`):

| Area | Finding on previous code | Evidence |
|---|---|---|
| ERC | Multiplicative update failed under negative correlation: `converged=false`, risk-contribution residual 0.333. Under a binding cap it reported `converged=true` with residual 8.8e-4 (false convergence). | `negative_correlation`, `weight_cap` |
| CVaR | `ceil` tail count, tie-inclusive cutoff subgradient and step-size stopping: never converged; objective up to 2.97% above the LP optimum. | `high_correlation`, `regime_stress` |
| HRP | Tree-split recursion is not the canonical quasi-diagonal halves bisection; weights differed by up to 0.18 from Riskfolio-Lib single-linkage HRP. | `multi_asset_8`, `regime_stress` |
| General | Output cap was not verified; objective finiteness unchecked; `converged` meant “iterates stopped moving”. | code review |

Corrections in `shared/portfolio-optimization.ts`:

- **ERC**: Spinu / Griveau-Billion cyclic coordinate form (positive quadratic root per coordinate, valid for negative marginal contributions), exact homogeneous rescale when uncapped. Under a cap: active-set capped risk-budget point — capped assets at the cap with RC ≤ the common free RC, solved by verified-bracket bisection on λ; unbracketable cases fail closed (`OPT_RISK_PARITY_CAP_BRACKET_FAILED`). `converged` requires residual ≤ 1e-7 and the capped KKT condition.
- **CVaR**: exact fractional empirical expected shortfall (`fractionalExpectedShortfall`, k = (1−α)T with floating-noise rounding, deterministic index tie-break), matching the Rockafellar–Uryasev LP definition; normalized projected subgradient with best-iterate tracking. No cheap optimality certificate exists, so oracle parity is verified externally and in tests.
- **HRP**: default `canonical-bisection` (López de Prado: single linkage on √((1−ρ)/2) in SciPy merge convention, quasi-diagonal order, halves bisection, inverse-variance cluster variance); `tree` kept as an explicit, non-default variant.
- **Minimum variance**: `converged` now requires a projected-gradient KKT residual ≤ 1e-6.
- **General**: diagnostics on every result (stopping reason, max weight, weight-sum error, constraint violation, method residuals); output cap/sum/finite-objective checks; scale-relative Cholesky pivot so near-singular covariance fails closed.

Focused tests: 12/12 PASS (`node --test server/us/portfolio-optimization.test.ts`), including the negative-correlation and capped ERC, fractional/tied ES, CVaR LP-oracle goldens, HRP Riskfolio goldens, KKT/no-false-convergence and fail-closed cases. `npm run build` PASS. Full `npm test` on the Linux scratch workspace: 850 tests, 841 pass, 7 skip, 2 failures — the same two Python renderer tests that need Windows-only dependencies; Windows CI is authoritative.

## Extended synthetic fixture set

`docs/v6/RSK-004-FIXTURES.json` is generated by `scripts/v6-rsk004-fixtures.py` (seed 20261223). Every fixture carries a returns matrix and its exact ddof=1 sample covariance, so covariance- and returns-based libraries see identical inputs: two-asset analytic, 8-asset one-factor, high correlation (ρ=0.95), negative correlation, mixed volatility, weight cap 0.14 (binds MV/ERC/HRP/CVaR), near-singular (must reject), infeasible cap (must reject), fat left tail, exact ties (every row repeated 4×, α=0.90), and a calm/stress regime mix. Synthetic only; no market data.

Pre-registered tolerances (`scripts/v6_rsk004_compare.py`): MV objective gap ≤ 1e-6 relative to the oracle; ERC native RC residual ≤ 1e-9 and weights within 1e-4 of the oracle (the oracle's own solver tolerance is ~1e-5); CVaR objective gap ≤ 1e-4 relative to the LP oracle; HRP weights within 1e-9 of Riskfolio-Lib. Objectives are recomputed uniformly from returned weights for every engine.

### Development-workspace check (Linux, Python 3.13 — not acceptance evidence)

Before CI, the same runner was executed on the Linux development workspace with the same pins (cvxpy 1.10.0, skfolio 1.18.0, PyPortfolioOpt 1.6.0, riskfolio-lib 7.4.1 with pillow 13.0.0 and vectorbt 1.2.2 in its closure). All 38 native verdicts passed: MV max objective gap 3.5e-16; ERC residuals ≤ 3.6e-13 (oracle weight gaps ≤ 2.3e-5 reflect Clarabel tolerance); CVaR gaps ≤ 2.0e-6; HRP identical to Riskfolio-Lib on all 9 solvable fixtures; both reject fixtures fail closed. PyPortfolioOpt 1.6.0 HRP failed with SciPy 1.18 (`scipy.cluster.hierarchy._LINKAGE_METHODS` removed); its CVaR matched the oracle. skfolio HRP differs methodologically (up to 0.099). This is not Windows/Python 3.12 evidence and is not used for acceptance.

### Windows/Python 3.12 CI extended benchmark

Run `51342183476`, job `158616017782`, at `c4714e40571c8f9cf290370d855ca243e4e85f0c`: governance, full `npm test`, build and the extended benchmark step SUCCESS. Each candidate closure was resolved in a fresh venv, every wheel hash-checked against PyPI metadata and downloaded bytes, OSV re-queried, then installed offline. The fresh OSV query again returned `GHSA-rr9w-vmjp-9cg9` for `pillow==13.0.0` in the Riskfolio-Lib closure only; it was the sole finding, matched the exact exception and was reported as excepted. No other advisory was returned for any closure.

| Candidate | Closure | Import ms | Total ms (all fixtures) | Excepted advisory |
|---|---:|---:|---:|---|
| cvxpy 1.10.0 (oracle) | 17 | 556 | 1,136 | — |
| skfolio 1.18.0 | 19 | 2,166 | 3,015 | — |
| Riskfolio-Lib 7.4.1 | 93 | 6,726 | 10,005 | pillow 13.0.0 GHSA-rr9w-vmjp-9cg9 |
| PyPortfolioOpt 1.6.0 | 25 | 903 | 1,386 | — |
| native TypeScript (Node v22.24.0) | 0 | — | MV 16 / ERC 8 / HRP 2 / CVaR 4,180 | peak RSS 68.7 MB |

All 38 native verdicts PASS (9 solvable fixtures × 4 methods, plus both reject fixtures failing closed):

| Method | Reference | Worst native result |
|---|---|---|
| Minimum variance | cvxpy QP | objective gap 3.5e-16; max weight diff 2.4e-7 |
| ERC (uncapped) | cvxpy log-barrier | native RC residual ≤ 3.6e-13; weight diff ≤ 2.3e-5 (oracle tolerance) |
| ERC (cap 0.14) | capped KKT self-check | RC residual 2.3e-14; capped RC ≤ free RC |
| Historical CVaR | cvxpy Rockafellar–Uryasev LP | objective gap ≤ 2.0e-6 (tolerance 1e-4) |
| HRP | Riskfolio-Lib single linkage, `leaf_order=False` | weight diff ≤ 3.3e-16 on all 9 fixtures |

Candidate agreement with native (max weight difference over the 9 fixtures): Riskfolio-Lib MV 1.1e-4, ERC 6.2e-6 (cap not supported by `rp_optimization`), HRP 3.3e-16, CVaR 1.8e-4 (alternative optimum of equal CVaR); skfolio MV 1.8e-4, ERC 7.4e-4 (its capped risk-budgeting differs), CVaR 1.8e-4, HRP up to 0.099 (different HRP allocation methodology); PyPortfolioOpt MV 2.4e-7, CVaR 1.8e-4, no ERC method, HRP **fails** in its resolved closure (`AttributeError: scipy.cluster.hierarchy._LINKAGE_METHODS`) and does not support a weight cap. CVaR weight differences of 1.8e-4 coincide with objective gaps ≤ 2e-6 (flat optimum).

Peak process memory was not captured in this run (the Windows pseudo-handle was truncated by default ctypes types; reported `null`). The runner is corrected to use `K32GetProcessMemoryInfo` with 64-bit handle types; a follow-up benchmark run records it. Timings are GitHub-hosted runner values including imports, not target-PC performance (target-PC CPU/RAM remains UNKNOWN). GPU: NO — small dense matrices and LPs on CPU.

## Proposed RSK-004 disposition (per library and function)

| Engine | Technical result | Use | Integration phase |
|---|---|---|---|
| Native TS (`shared/portfolio-optimization.ts`) | PASS all methods | RSK research reference for EW/IV/MV/ERC/HRP/CVaR | No runtime wiring in RSK; consumer wiring belongs to the task that owns allocation (EXE/ORC), not this task |
| Riskfolio-Lib 7.4.1 | Owner ACCEPT; technical PASS as isolated HRP/MV/ERC/CVaR comparator | Offline research comparator only (isolated venv) | LRN-004 real-data comparison may reuse it; never in a runtime closure while V6-RISK-0012 is open; REL-001 reconciles |
| cvxpy 1.10.0 | PASS as oracle | Independent oracle for MV/ERC/CVaR in benchmarks | Benchmark-only |
| skfolio 1.18.0 | PASS MV/ERC/CVaR; HRP methodologically different | Optional cross-check only | Not integrated; no incremental benefit over native + Riskfolio-Lib |
| PyPortfolioOpt 1.6.0 | MV/CVaR PASS; HRP broken in current closure; no ERC | Not used | Not integrated for RSK-004 |
| VectorBT 1.2.2 | Owner ACCEPT (personal use) as Riskfolio-Lib transitive dependency | Only inside the Riskfolio-Lib isolated closure | Standalone engine not integrated |

Robust optimization and Black-Litterman remain candidate-only: no validated uncertainty set or view/prior contract exists.

## Verification

- `node --test server/us/portfolio-optimization.test.ts`: 5/5 PASS.
- `npm run build`: PASS; existing Vite bundle-size warning remains.
- Exact implementation CI at `48dda9d3a572bf209812b745719ed04ed67c3721`: run `51326834687`, job `158563778882`, governance, full `npm test` and build SUCCESS.
- Full `npm test`: 830 PASS, 6 SKIP, 2 renderer failures on Linux because the configured Python renderer dependencies/fonts are not installed in this scratch environment; the same failures persisted with `BORSAPY_PYTHON=python`. No optimizer test failed. Required Windows CI is the authoritative repository acceptance gate.
- No market data, account, paid service, live activation, provider request, or Main/V5 change.

## Status

V6-RSK-004 remains IN_PROGRESS. The metadata-only candidate preflight completed on Windows CI run `51329066368` at `d041a2f28e642eb97098f7a4837d5ef0053f3e52`: all selected wheel hashes matched PyPI and OSV returned no matching advisories for the resolved closures. Exact source review resolved three missing license metadata entries; the vectorbt Commons Clause restriction remains flagged. The first isolated benchmark CI (`51331702933`) validated and ran skfolio successfully, then exposed an environment mismatch before Riskfolio-Lib import: dependency resolution used the runner global Python while packages were installed into a clean venv, omitting globally satisfied `packaging`. The runner now resolves from each fresh candidate venv so the exact offline wheel closure includes all required dependencies. This was an infrastructure failure before Riskfolio-Lib optimization, not a candidate parity result. The clean-venv correction reached OSV and found `GHSA-rr9w-vmjp-9cg9` / `CVE-2026-137940` on `pillow==13.0.0` inside Riskfolio-Lib's resolved closure. OSV marks Pillow versions through 13.0.0 affected, and no fixed release is available in the current package index. Riskfolio-Lib is therefore blocked before install/import/execution. The benchmark now records this explicit blocked status while continuing parity runs for the other candidates; no advisory override is used. The subsequent attempt reached PyPortfolioOpt but its API import required `packaging`, which was not declared in the resolved metadata closure. The runner now adds exact support pin `packaging==25.0` to the benchmark-only closure and subjects it to the same PyPI hash and OSV checks before offline installation. PyPortfolioOpt parity passed in CI run `51334666626` / job `158590395281`; the currently measured outcomes are shown above. It must not be marked DONE until the candidate benchmark is completed with audited exact closure and comparable results, or the documented task scope is formally changed through the governed approval process. Incoming V6-XPH-0003 and target-PC resource evidence remain open.
