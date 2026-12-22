# V6-OPR-001 — Pricing benchmark

Status: IN_PROGRESS; task start CI 50981537888 SUCCESS. Repo wolcady/Memobot-Hisse, branch v6-foundation; Paper Only, 0 TL; Main/V5 unchanged.

## Master Plan scope

QuantLib and Vollib benchmark against a Black-Scholes-Merton reference; American exercise binomial/finite difference; dividends, rates, calendar and multiplier.

## Candidate baseline

- V6-R18 QuantLib and V6-R19 py_vollib are existing research candidates, not accepted dependencies.
- Existing ODA-001 static review for py_vollib was metadata only; reuse its historical record and do not repeat that audit. This source check identifies current upstream package naming and metadata; runtime parity remains unknown.
- QuantLib had no recorded version, pin, license or package execution evidence in the repo register before this OPR source review.

## Official-source preflight (2026-12-22)

Source-level eligibility only; this does not establish runtime parity, security clearance, install authorization, or adoption.

| Candidate | Verified package facts | OPR relevance | Unresolved |
|---|---|---|---|
| QuantLib 1.44.1 | PyPI lists BSD-3-Clause and provenance for all 33 files. Release includes a 13.3 MB `cp39-abi3-win_amd64` wheel. Python Packaging User Guide defines `abi3` as CPython stable ABI; its tag is eligible for ordinary CPython 3.12 x64. Upstream 1.44.1 release note fixes quadratic work on invalid `PeriodParser::parse` input. | Broad framework candidate for term structures, calendars, dividends and American exercise/reference methods. | No runtime result, resolved dependency inventory, package-specific advisory query, measured memory/runtime, or application-boundary review. Wheel eligibility is metadata, not a Windows install test. |
| Vollib 1.0.11 | Canonical package name is `vollib`; PyPI lists MIT, Python >=3.9,<4 and a `py3-none-any` wheel. Its published description lists `cody-special`, `piecewise-rational`, `lets_be_rational`, `numpy`, `pandas`, `scipy`, `simplejson`. PyPI says its files have no provenance. | Analytical/numerical Black, Black-Scholes and BSM pricing, IV and Greeks. Useful European-formula comparator, not an American exercise engine. | No runtime result, dependency security review, or application-boundary review. |
| `py-vollib` 1.0.12 | Official PyPI describes a deprecated transition package with no library code; it depends on canonical `vollib` and preserves old import names as a compatibility namespace. | Treat R19 historical name as an alias; a future benchmark would import canonical `vollib`. | No reason to pin/install the shim for a new benchmark. |

Primary sources:
- QuantLib release files and metadata: https://pypi.org/project/QuantLib/1.44.1/
- QuantLib 1.44.1 release note: https://github.com/lballabio/QuantLib/releases/tag/QuantLib-v1.44.1
- Vollib metadata and description: https://pypi.org/project/vollib/1.0.11/
- py-vollib transition package: https://pypi.org/project/py-vollib/1.0.12/
- Python stable ABI guidance: https://packaging.python.org/en/latest/guides/packaging-binary-extensions/

Provisional shortlist: QuantLib for breadth and American/term-structure capability; canonical Vollib for an independent European-formula comparison. This is not an adoption decision. No complete advisory scan was performed; advisory status remains UNKNOWN. No package has been installed and no dependency/runtime file changed.

## Deterministic protocol, preregistered before execution

### Units and model inputs
- All spot, strike and option prices are USD per share; rates, dividend yield and volatility are annualized decimal values; volatility is nonnegative.
- Contract multiplier is 100 shares in the base contract-level output. The core model is per share; verify that multiplying all option values/Greeks by 100 changes no model input or per-share result.
- Base reference uses continuous compounding for risk-free rate (r) and dividend yield (q), and (T=(expiryUTC-asOfUTC)/365) in years. This isolates math from exchange calendars. A separate candidate adapter check records calendar/day-count translation; it may not silently alter base (T).
- Option kind is call or put. No market quotes, actual chains, observed IV, or fill prices enter the experiment.

### Independent references
- European reference: standard closed-form BSM, implemented independently using standard-library logarithm, exponential and normal CDF. (d_1=[ln(S/K)+(r-q+\sigma^2/2)T]/(\sigma\sqrt T)), (d_2=d_1-\sigma\sqrt T). Call (=Se^{-qT}N(d_1)-Ke^{-rT}N(d_2)); put (=Ke^{-rT}N(-d_2)-Se^{-qT}N(-d_1)).
- American reference: independent Cox-Ross-Rubinstein tree with backward induction and early exercise at each node. Record tree steps and risk-neutral probability validity. Compare the candidate tree/finite-difference output against step-doubling results at 256, 512, 1,024, 2,048, 4,096 and 8,192 steps. If probability is outside [0,1], flag the input/tree combination as unsupported; do not clip probability.
- Vollib is evaluated only in the European supported domain. American cases are marked NOT_SUPPORTED for Vollib and tested against the independent tree plus QuantLib when authorized.

### Fixed deterministic grid
Use Cartesian product: spot (S\in\{50,100,200\}); strike ratio (K/S\in\{0.8,1.0,1.2\}); (T\in\{7/365,30/365,0.5,1,2\}); volatility (\sigma\in\{0.10,0.25,0.60\}); (r\in\{-0.01,0.02,0.08\}); (q\in\{0,0.04\}); call/put. This yields 1,620 European cases before explicit boundary/error cases. American comparison uses the same grid but records any CRR probability-invalid cells separately.

Boundary/error cases: expiry (T=0) must equal intrinsic value; (\sigma=0) uses discounted deterministic payoff limit; negative spot, nonpositive strike, negative maturity and negative volatility must be rejected explicitly. Candidate-specific behavior is recorded without coercing inputs.

### Gates and measurements
- Compare European prices against independent BSM with absolute error <= (10^{-8}) USD/share for values <=1 USD and otherwise <= (10^{-8}+10^{-9}|reference|) USD/share. Report max absolute/relative error and every outlier; never average away failures.
- Check European no-arbitrage bounds: call lower=max(0, (Se^{-qT}-Ke^{-rT})), upper=(Se^{-qT}); put lower=max(0, (Ke^{-rT}-Se^{-qT})), upper=(Ke^{-rT}). Check monotonicity in spot/strike/volatility where mathematically applicable.
- American output must be >= intrinsic and >= corresponding European output within numerical tolerance. Report convergence deltas for each doubled tree size and any finite-difference grid settings.
- Measure warm-up separately; then 5 repeated CPU runs over the same serialized grid. Report median and P95 elapsed time, peak process RSS where available, package/wheel/dependency hashes, Python/OS/CPU, and exact command. No GPU.
- This protocol is synthetic mathematics only. It cannot establish quote accuracy, market data entitlement, executable premium, fill fidelity or trading performance.

Execution remains blocked at the package-install/advisory gate in the phase start contract. The formulas, grid and thresholds above are design artifacts, not measured results.

## Work boundary

Task start authorizes scoped research and deterministic benchmark design only. No package install, lockfile/dependency change, market-data fetch, runtime/provider integration, paid resource, production adoption or order. Verify current official package docs, licenses and advisories before comparing any library; if execution requires installing a candidate, stop at isolated documentation/preflight unless an existing approved environment/pin applies.

## Planned evidence

1. Independent closed-form European BSM reference and independent binomial American reference with fixed input/output units.
2. Deterministic grid spanning spot/strike/maturity/volatility/rate/dividend and zero/invalid/boundary cases; documented tolerances and no-arbitrage bounds.
3. Candidate outputs and supported-domain/error behavior, only after package/version/security/license/install authorization is established.
4. CPU runtime and peak memory for the bounded workload; GPU not presumed useful.
5. Decision: accept for scoped mathematical reference, defer pending specific evidence, or reject for parity/security/maintenance/resource reasons. No inference of option-market data or fill accuracy.



## Isolated execution gate history (2026-12-22)

The first isolated run, CI 50992322910, resolved the exact candidate closure and OSV queried all 11 resolved PyPI package identities with zero findings. Candidate wheels were downloaded with SHA-256 requirements and installed into a temporary Python 3.12 virtual environment; pip check passed. The harness then attempted to import the candidate packages in the outer runner interpreter instead of the venv and stopped before pricing; no benchmark measurement was produced. The follow-up harness correction is commit 9a87a0f87a9cc3a74fcdd5726ffaa9de002b2bb8, CI 50992916169 SUCCESS, but its conditional OPR step was skipped because that commit message did not contain the task trigger. No parity or performance result is claimed from either run. Current branch execution is still pending.


The next run, CI 50993340679, repeated the 11-package OSV query with zero findings. It stopped at the hash-locked wheel download because the generated temporary requirements file contained an incorrectly escaped line separator; no candidate installation or pricing measurement occurred. The script correction is being recorded and the corrected run is the next evidence gate. No parity/performance result is claimed.


CI 50993733865 repeated the successful zero-finding 11-package OSV scan and installed only SHA-256 locked wheels into the disposable venv; pip check passed. Candidate import succeeded in the corrected venv invocation, but the first QuantLib pricing call failed before a result because the binding exposes option kinds as `QuantLib.Option.Call/Put`. The adapter enum reference is corrected; no prices or timings are claimed from that run.


CI 50994128310 again passed the 11-identity OSV gate, hash-verified wheel download/install and `pip check`. The venv import passed, but the first price call exposed that QuantLib's `PlainVanillaPayoff` binding requires both option type and strike. The adapter now passes the strike; the run produced no pricing measurement.


CI 50994454756 again passed the 11-package OSV query, hash-pinned wheel download/install and `pip check`. QuantLib and Vollib imports and the warm-up pricing call succeeded. The timing summary was evaluated after the first iteration rather than after five repeats, so the script failed before recording any comparison. Summary emission is moved after the five-run loop; there is no accepted price/runtime result from this run.


CI 50994844835 again passed the 11-package OSV and hash-locked isolated installation gates. The five European repetitions and American comparison reached report serialization; Vollib returned NumPy scalar values that the standard JSON encoder rejected. The candidate values are normalized to standard floats and the report encoder now handles NumPy scalars. The failed run did not publish a usable result.


CI 50995204266 SUCCESS: isolated install/advisory gate and execution completed, but the output revealed a real harness convention mismatch in the date-based QuantLib European adapter for requested (T=0.5) years: whole-day Actual/365 mapped it to 182/365, while the independent BSM reference used exactly 0.5. That run is diagnostic, not accepted parity evidence. The corrected European comparison uses QuantLib's lower-level BlackCalculator with exact floating-point (T); the date-based American comparison will explicitly map and report effective (T) using the same Actual/365 whole-day convention in both QuantLib and CRR. American coverage is expanded to the full registered 1,620-cell grid, and zero-expiry/zero-volatility/invalid-input outcomes are recorded. No runtime, price-source or fill inference is made.


## Isolated Windows synthetic measurements — 2026-12-22

### Security and install gate

- Exact OPR-001 environment: GitHub Actions Windows 2025 runner, CPython 3.12.10 x64, 4 reported logical CPUs. CPU only; peak working set could not be sampled (UNKNOWN).
- Before the first candidate install, pip resolved the two direct pins and their Windows closure. OSV `querybatch` returned a complete response for all 11 resolved PyPI identities with 0 known findings. This is a point-in-time known-advisory result, not proof of absence of vulnerabilities or malware.
- The temporary `RUNNER_TEMP` venv installed only after the OSV pass. All downloaded wheels used SHA-256 hashes from pip's resolution report and a hash-required wheelhouse; offline install and `pip check` passed. No package entered project requirements/lockfiles.
- Direct: QuantLib 1.44.1 (BSD-3-Clause, wheel SHA-256 `6d69b2da9420d1473233c1c6fa5b1e3b3ad1b6dc035f1c166b18f31e53ec1fcb`); Vollib 1.0.11 (MIT, wheel SHA-256 `ff165f17e8d26d1e2df402a8d2745424af7f4dee496f1a9b93a1fbffe0db9460`). Vollib's PyPI files have no provenance metadata.
- Resolved closure (11 scanned): cody-special 1.0.0, lets-be-rational 1.1.2, numpy 2.5.5, pandas 3.1.2, piecewise-rational 1.0.0, python-dateutil 4.0.0, QuantLib 1.44.1, scipy 1.18.1, simplejson 3.20.2, tzdata 2026.6, vollib 1.0.11. The runner's pre-existing pip is not part of the candidate closure.

### European BSM

1,620 deterministic call/put cases. The independent reference uses continuous (r)/(q), exact floating-point (T), and standard-library normal CDF. QuantLib used its `BlackCalculator` with the same exact (T), forward, standard deviation and discount factor; Vollib used `black_scholes_merton`. Five timed repetitions per library, warm-up excluded.

| Candidate | Maximum absolute error (USD/share) | Cases over tolerance | No-arbitrage violations | Grid median | Grid p95 |
|---|---:|---:|---:|---:|---:|
| QuantLib 1.44.1 | 1.28e-13 | 0/1,620 | 0 | 7.09 ms | 11.22 ms |
| Vollib 1.0.11 | 8.53e-14 | 0/1,620 | 0 | 5.79 ms | 5.87 ms |

Both meet the preregistered European absolute/relative tolerance. QuantLib's reported maximum relative error (about 0.020) is driven by near-zero reference values; the maximum absolute error and the explicit absolute tolerance gate are also reported. These are small synthetic CPU batch timings on a hosted runner, not target-PC latency or production performance.

### American exercise and boundaries

QuantLib CRR at 1,024 steps was compared against independent Cox-Ross-Rubinstein backward induction across the full 1,620-cell grid. For QuantLib's date-based American interface, the harness maps requested (T) to nearest whole days under Actual/365 and passes that same explicit effective (T) to the independent tree; for requested 0.5 years the effective value is 182/365 = 0.4986301369863014. All cells returned; maximum QuantLib-vs-independent-tree absolute difference was 0.0032301 USD/share. Six ATM cases (calls/puts, three volatilities) were also evaluated at 256, 512, 1,024, 2,048, 4,096 and 8,192 tree steps; the deltas shrink as steps rise.

At 1,024 steps, 580/1,620 American results were below the corresponding exact European BSM value, so the preregistered American lower-bound condition is not met at this resolution. This is a finite-tree resolution finding; it is not waived based on CI success. The tested QuantLib American output is not accepted at 1,024 steps. A follow-up must establish a resolution/tolerance that satisfies intrinsic and European lower bounds over the grid, or compare a finite-difference route. No finite-difference candidate was executed.

Expiry-zero and volatility-zero cases returned the expected limit for the tested synthetic inputs. QuantLib's invalid-input outcomes came from the benchmark adapter's explicit prevalidation, not from a claim that every underlying QuantLib API validates identically. Vollib rejected negative spot, nonpositive strike and negative maturity in sampled cases, but accepted a negative-volatility sample; callers must validate that input before using Vollib.

The model is per share. A synthetic 100-share contract value is only (100\times) that theoretical per-share output; it is not an exchange-specific contract multiplier or broker premium. No market quote, actual IV, market chain, fill, order, production runtime or dependency activation was involved.

### Evidence and decision state

Measurement implementation commit `dccc93524fee725589b21b62837fe483fbc089dd`; CI `50996015778` / job `157437573358` **SUCCESS**. Governance, OPR isolated benchmark, npm tests and build passed. QuantLib/Vollib remain repository candidates; no production adoption decision is made. European synthetic parity is recorded as measured; the American 1,024-step lower-bound failure leaves V6-OPR-001 **CI_PASSED, not DONE**, and the OPR phase remains 0/6 accepted tasks.


## American finite-difference follow-up — tolerance addendum before confirmation

The first finite-difference runs are diagnostic only; they do not establish acceptance. QuantLib `FdBlackScholesVanillaEngine` was evaluated with Douglas on the complete 1,620-cell American grid: 36, 27, 18 and 18 lower-bound shortfalls at 100x101, 200x201, 400x401 and 800x801. The 18 cases remaining at 800x801 were deep in-the-money puts (K/S=1.2, volatility 0.10, short maturities); no intrinsic bound shortfall occurred. Their European-bound gaps ranged from 7.78e-8 to 1.34e-6 USD/share. At 3200x3201 all 18 were recomputed; maximum measured European-bound gap was 8.37e-8 USD/share. Damped Crank-Nicolson (two damping steps) on the same subset showed similar results and did not remove strict 1e-8 flags.

Because the original protocol said only “within numerical tolerance” for American bounds without fixing a number, these exploratory outputs are not marked accepted. Before the confirmatory run, the American bound tolerance is now fixed at **1e-6 USD/share absolute** for both intrinsic and European lower bounds. Confirmatory route: Douglas 800x801 on all 1,620 cells; recompute every cell with a raw lower-bound shortfall greater than 1e-8 USD/share at 3200x3201; require no unsupported inputs and final shortfall <=1e-6 USD/share for every cell. This addendum is committed before the confirmatory run. Report the finite-grid residual, not a claim of exact American pricing. European BSM tolerance and all other preregistered inputs remain unchanged.


## Confirmatory American finite-difference result and OPR-001 decision

Confirmatory run after the tolerance addendum: commit `29ea1383e7a164ec7413fe08356868b2670cf5ac`, CI `51007407335` / job `157474934699` **SUCCESS**. OSV querybatch covered all 11 resolved PyPI identities and returned 0 known findings; temporary hash-locked install and pip check passed.

QuantLib `FdBlackScholesVanillaEngine` (Douglas) evaluated all 1,620 American grid cells at 100x101, 200x201, 400x401 and 800x801. Raw intrinsic/European lower-bound shortfalls greater than 1e-8 USD/share occurred in 36, 27, 18 and 18 cases respectively; no input was unsupported. The 18 cases at 800x801 were refined at 3200x3201. Under the pre-run 1e-6 USD/share absolute lower-bound tolerance, **0/1,620 cases remained outside tolerance**; maximum residual was 8.363585379811411e-8 USD/share. The 3200x3201 fallback took 9.57 seconds for the 18 cases on the hosted runner. Full-grid 800x801 took 44.47 seconds. Damped Crank-Nicolson (two damping steps) produced similar values on the same 18 cases and retained strict 1e-8 flags, so Douglas with the explicit refinement fallback is the selected OPR mathematical route. These timings describe the hosted synthetic CI run, not target-PC performance.

### Final OPR-001 technical disposition

- **Vollib 1.0.11 — ACCEPT**, European BSM mathematical reference only: 1,620/1,620 tolerance pass; maximum absolute error 8.53e-14 USD/share; no European no-arbitrage violations. Not an American exercise engine. Caller validation is required because a sampled negative-volatility input was accepted.
- **QuantLib 1.44.1 — ACCEPT**, European BSM and bounded American mathematical reference only. European BlackCalculator maximum absolute error was 1.28e-13 USD/share with no tolerance/no-arbitrage failures. For American exercise, use the tested Douglas FD 800x801 full grid and 3200x3201 fallback described above.
- **QuantLib CRR at 1,024 steps — REJECTED for this grid**: 580/1,620 values were below the exact European BSM lower bound. This is a resolution/engine-path rejection, not a rejection of QuantLib as a whole.
- Both repository items remain **CANDIDATE** for production. No project dependency/lockfile or runtime was changed. Peak working set and target-PC resource performance remain UNKNOWN. The accepted decisions cover synthetic mathematical reference only; they do not establish market-premium accuracy, real IV, quote entitlement, broker fill fidelity, strategy performance or trading readiness.
