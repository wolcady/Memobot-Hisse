# PHASE-10-CLOSE — BQT
21.12.2026 | Master Plan V1.1 p.29 | BQT 6/6 scoped technical accepted; phase closure commit must pass standard CI before UQT starts.

Repo wolcady/Memobot-Hisse; branch v6-foundation; Main d787b3c9808a5fc55255213a3ca35bc1cecc2cf7 protected. CI 50878314928/job 157042979789 SUCCESS: governance, npm test and build; exact implementation 23f4d060b9b2a1ed4937ae35f8f2822b573e00fc.

| Task | Accepted SHA | CI | Scope |
|---|---|---|---|
| V6-BQT-001 | 1d4cb5844e6010fcb4afb6b2536bc497ceb18b0c | [50787388163](https://github.com/wolcady/Memobot-Hisse/actions/runs/50787388163) | BIST TL/USD rejim |
| V6-BQT-002 | 9d3c3d5feca6c20fcd766ff2d12b752e9f1dbe36 | [50853796403](https://github.com/wolcady/Memobot-Hisse/actions/runs/50853796403) | Temel ve teknik faktör |
| V6-BQT-003 | 9d14ad65581e51b6e55586198443f1d5bfd7546b | [50870975362](https://github.com/wolcady/Memobot-Hisse/actions/runs/50870975362) | Sıralama benchmark |
| V6-BQT-004 | 5a880c75f99db1b2ca53c88b805a4aebde559976 | [50873468173](https://github.com/wolcady/Memobot-Hisse/actions/runs/50873468173) | Momentum/reversal/drift |
| V6-BQT-005 | 046fa81288802dd818448cd1713fb58c3c96c7e7 | [50875734277](https://github.com/wolcady/Memobot-Hisse/actions/runs/50875734277) | Getiri ve horizon |
| V6-BQT-006 | 23f4d060b9b2a1ed4937ae35f8f2822b573e00fc | [50878314928](https://github.com/wolcady/Memobot-Hisse/actions/runs/50878314928) | İleri izleme |

## Technical closure and limits
BIST TRY/USD/CPI separated and breadth/sector/market regime PIT; fundamentals/technical factors and legacy baselines preserved; fixed equal/IC/Ridge/ElasticNet benchmark, LightGBM security reject; momentum/reversal/breakout/earnings drift and descriptive pair research only, no short; expected return 1/5 horizon, approximate confidence, hypothetical stop/TP, next session and costs; selected/rejected/no-entry/unknown forward tracking, distinct virtual model/rule books and BIST learning namespace. Synthetic tests and CI are technical evidence only. No actual market data rights, real economic performance, scientific significance, calibrated uncertainty or true OOS strategy skill established. XPH-0007 BQT target CLOSED with verified evidence; PRB-006 downstream retest remains XPH-0035 OPEN REQUIRES_RETEST, original XPH-0008 LRN-004 actual PIT, experiment family/multiple testing and one-use locked OOS mandatory. XPH-0001 OPS-001, RISK-0011 and OPS/REL safety gates unchanged. No runtime, production, provider, real order, model activation, new dependency, data transfer or paid resource. BQT acceptance refers only to technical design/fixture, not actual shadow market performance.

## Repo reconciliation
See REPO_REGISTER.json and REPO-INTEGRATION-TRACKING.md; all Master Plan BQT candidates and additional evaluated alternatives scoped below. Previous accepted benchmarks reused, not repeated.
| Candidate | BQT decision |
|---|---|
| R08 Qlib | INTEGRATE_LATER selective features only; Linux 0.9.7 CI 50851055048, Alpha158 2.356 s/Alpha360 6.118 s; full package not justified, Windows/direct TS parity unknown |
| DuckDB | INTEGRATE_LATER, past 100k/1m evidence reused |
| R09 VectorBT | REJECT current production route; VAL-001 isolated 50664609452 oracle only |
| R14 statsmodels | INTEGRATE_LATER conditional independent regime oracle; no install, package parity/benefit UNKNOWN; UQT-004 independent |
| R20 LightGBM | REJECT security, CVE-2026-92786; no install |
| R24 Alphalens-reloaded | REJECT scoped; 50819450534 direct parity, no incremental output |
| R25 FilterPy | REJECT BQT regime scope |
| R51 bist-quant | REJECT Python >=3.13 incompatible with 3.12 |
| R03 exchange_calendars | INTEGRATE_LATER conditional official XIST parity oracle; no package install; UQT-001 independently |
| R16 scikit-learn | REJECT production BQT-003; 50870975362 Windows exact isolated parity oracle |
| Polars, Pandera, TA-Lib, ta | REJECT scoped per prior accepted criteria |

R03/R14 scopes retain explicit unperformed benchmark gaps and exact future approval/license/security/pin/Windows/resource prerequisites; no measured external package performance is asserted and no integration authorized. Actual host resources UNKNOWN, synthetic CPU measured in task evidence; GPU NO for bounded native signals/monitoring, GPU is not presumed idle and limits remain. DONANIM.md, RESOURCE_BASELINE.md binding; Paper Only, 0 TL, Main/V5 and other bots protected.

## Progress and next
67/146 (45.89%), phases 11/24 (45.83%), BQT 6/6. UQT-001 PLANNED; verify this record commit CI, Notion task/phase/dashboard and cross-phase reconciliation before UQT. UQT incoming XPH-0009 target UQT-006 remains OPEN. No automatic phase entry or model change. Default Instant; only Luna Medium for genuinely complex work, user switches manually; no Sol Medium/Astra. Prior closure evidence retained. 


## Closure record correction

Closure record CI 50879058506/job 157045582367 FAILURE at governance: related cross-phase target must share original root source task (V6-AUD-005). Corrected XPH-0035 source to V6-AUD-005, keeping BQT-006 technical evidence and PRB-006 mandatory retest. Implementation acceptance CI 50878314928 remains SUCCESS; no code/validator change. Corrective closure CI pending.
