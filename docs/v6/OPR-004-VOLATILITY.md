# V6-OPR-004 — Volatility forecast baseline

**Disposition:** ACCEPT for synthetic mathematical research reference only. Task V6-OPR-004 is DONE at implementation commit `e871daad2ede6822a0fadf05a869367c040b62af`, measurement CI [51038134110](https://github.com/wolcady/Memobot-Hisse/actions/runs/51038134110), job 157579106490 SUCCESS. The required isolated measurement, governance validation, `npm test`, and `npm run build` passed.

## Frozen scope and data

This is a deterministic synthetic-only study, not a market forecast. Seed 20261222 generated 2,200 daily sessions with 78 intraday returns per session. The first 1,600 sessions trained models; the following 600 were sequential one-day out-of-sample forecasts. A temporary DGP variance shock was fixed at sessions 1720–1969 (250 test sessions); the other 350 test sessions were labeled base. Daily realized variance is the sum of squared synthetic intraday returns.

Models use information available through the prior session:

- Historical baseline: rolling 22-session sample variance.
- EWMA: lambda 0.94.
- GARCH(1,1): `arch` 9.0.0 Gaussian fit on training returns only; parameters frozen and one-step conditional variance updated during the test period.
- HAR-RV: log-linear least squares fitted on training RV with lagged 1, 5, and 22-session RV features.

The library fit used returns scaled by 100; forecast variance was converted back by 10,000. QLIKE is `log(forecast) + realized/forecast`. MSE is squared error in variance units; annualized variance is daily variance ×252. These targets and results are synthetic.

## Results

| Model | Forecasts | Mean QLIKE (lower is better) | Daily variance MSE | Annualized variance MSE | Mean annualized forecast variance |
|---|---:|---:|---:|---:|---:|
| Historical 22-session | 600 | -6.23364942 | 1.28262945e-7 | 0.00814521004 | 0.245061671 |
| EWMA (lambda 0.94) | 600 | -6.25746017 | 1.09492796e-7 | 0.00695323051 | 0.244175507 |
| GARCH(1,1), arch | 600 | -6.22300245 | 1.77123556e-7 | 0.0112480543 | 0.177982850 |
| HAR-RV | 600 | -6.26113702 | 1.31821643e-7 | 0.00837120162 | 0.200942247 |

The ranking differs by metric: HAR-RV has the lowest aggregate QLIKE, while EWMA has the lowest aggregate MSE. No method is declared universally superior from one synthetic path.

| Test segment | Sessions | Historical QLIKE / MSE | EWMA QLIKE / MSE | GARCH QLIKE / MSE | HAR-RV QLIKE / MSE |
|---|---:|---:|---:|---:|---:|
| Base | 350 | -6.77385653 / 6.78033769e-8 | -6.79801617 / 9.95114647e-8 | -6.82743991 / 2.68548728e-8 | -6.82135923 / 1.64185987e-8 |
| Variance shock | 250 | -5.47735947 / 2.12906340e-7 | -5.50068176 / 1.23466660e-7 | -5.37679000 / 3.87499714e-7 | -5.47682593 / 2.93385905e-7 |

GARCH fit converged (flag 0), with scaled percent-squared parameters `omega=0.2284996943`, `alpha=0.0824489424`, `beta=0.8545728396`. Its independent one-step recursion matched the package forecast within (4.440892098500626\times10^{-16}) scaled variance. The deterministic repeat reproduced model parameters and aggregate scores within 1e-10. One fit took about 20.4 ms on the hosted runner; this single synthetic timing is not a target-PC or broad performance claim.

## Candidate and supply-chain result

V6-R13 `arch` remains a **CANDIDATE**. The isolated comparator used version 9.0.0. PyPI lists NCSA as its license expression and no release-file provenance. The complete 14-package Windows CPython 3.12 binary wheel closure was resolved, queried against OSV (0 findings), downloaded with SHA-256 requirements, byte-verified, installed in a temporary virtual environment, and passed `pip check`. No application dependency or lockfile changed; no production integration is approved.

| Package | Version | SHA-256 |
|---|---:|---|
| arch | 9.0.0 | 06b422e551140db059d94a87aff48a62d4cb6a96f32a1616ef8b68c7bec13774 |
| formulaic | 1.2.2 | 0f84ff49e3fc9dc0e68ab08a0a9427874021aa6c558e66b44dc634a35739b09b |
| interface_meta | 2.0.1 | f38016bef9a4429b6d0792d809be7b65e9781820c674bf7f463999086b6e6323 |
| narwhals | 2.31.0 | 0c24d825592f8dee23e9fc869d7a129456481f6e7708def3091d04f68efafde6 |
| numpy | 2.5.5 | 919eb420662b0b4ba34889df503f3d5329775b0c1d5f7e5f5af4fba8315b1e30 |
| packaging | 26.4 | 81383611a09c1bc0b08b76e0fd5829d7c6824c65b27a6aee339da133f4233ea2 |
| pandas | 3.1.2 | 32a1b598e148b8c1ea028f3dc1324dd0d8f4d2850e968151638edf6efd31c276 |
| patsy | 1.0.3 | d3dbebe8fd5f46e29912d030b63c6268647b59bf788a99e2af28a30234cf357c |
| python-dateutil | 4.0.0 | a5e246f79eb80475e691bf93862cead98decd8a498cf53ba0516fcdc0f50dc1c |
| scipy | 1.18.1 | 5e4d44984abc0020154ea81b247adeddcc3ac5527b975ff798bd1ba0adc513c2 |
| statsmodels | 0.15.0 | ba89eb3ccb1c9c1e400d5081157305495b09350b3a65f2d66d3424ad1d3c4209 |
| typing_extensions | 4.16.0 | 481caa481374e813c1b176ada14e97f1f67a4539ce9cfeb3f350d78d6370c2e8 |
| tzdata | 2026.6 | 0a10eec6e13ef16b627fabed9a5f2ba61a62b1c67f327305f4e7e412a70b4aec |
| wrapt | 2.5.2 | 36021ef761856bdbc10d5f3da9a95af93ef60d6acf9c72c8f849937ba2b902aa |

## Measure separation and limits

All four forecasts estimate physical/real-world (P) realized variance. No risk-neutral option-implied input (Q) was consumed; no Q/P difference was converted into expected return; the task did not predict return direction or feed volatility into option pricing. The OPR-003 IV and option-pricing calculations remain separate.

Hosted environment: Windows Server 2025, CPython 3.12.10 x64, reported 4 CPUs. Peak working set was unavailable and is UNKNOWN; target-PC resources are UNKNOWN. No market data, observed option premium, fill, account information, order, runtime activation, or app dependency was used. Paper Only; 0 TL; Main/V5 unchanged.

These results establish deterministic implementation behavior and metrics on the preregistered synthetic sequence only. They do not establish real-data forecast performance, market usefulness, real-world expected returns, or superiority of a model.
