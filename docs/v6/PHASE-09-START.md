# FAZ 09 — FAC başlangıç
21.12.2026. VAL closure exact HEAD 181f259f773bdb3fb290b4778996b75dc3a970df, [CI 50734833872](https://github.com/wolcady/Memobot-Hisse/actions/runs/50734833872), job 156556702405 SUCCESS; governance/npm test/build all PASS. Main d787b3c9808a5fc55255213a3ca35bc1cecc2cf7 unchanged; branch queued/in-progress zero. VAL, BDA, UDA DONE; no open incoming FAC records; 55/146, 9/24. FAC-001 scoped technical DONE (CI 50735844723); FAC-002 active, FAC-003..006 PLANNED. 56/146 (38.36%), FAC 1/6, 9/24 (37.50%). XPH-0008 IN_PROGRESS MEDIUM nonblocking LRN-004 actual verification; XPH-0017 CLOSED, OPS/REL gates unchanged. Paper Only, 0 TL, Main/V5 protected.

## Repo candidate screening (read-only)
Existing dependency-free TS reference is baseline; all nine phase candidates remain CANDIDATE. Upstream metadata is not license clearance.

| ID | Candidate | Contribution/target | Upstream metadata license |
|---|---|---|---|
| V6-R08 | qlib | Alpha158/360 candidate; inspect source-only historical OHLCV/VWAP normalization, no full feature parity; FAC-001/002 | MIT |
| V6-R09 | vectorbt | Vectorized benchmark; VAL-001 scoped comparator retained, no rerun; FAC-006 | NOASSERTION |
| V6-R13 | arch | GARCH/EGARCH/GJR volatility comparator FAC-003 | NOASSERTION |
| V6-R14 | statsmodels | Markov switching and econometric comparator FAC-003/004 | BSD-3-Clause |
| V6-R15 | hmmlearn | HMM regime challenger FAC-004 | BSD-3-Clause |
| V6-R16 | scikit-learn | GMM/selection and preprocessing FAC-002/004/006 | BSD-3-Clause |
| V6-R24 | alphalens-reloaded | IC/Rank IC/turnover factor-analysis comparator FAC-002 | Apache-2.0 |
| V6-R31 | ruptures | Change-point benchmark, detection must be causal rather than retrospective FAC-004 | BSD-2-Clause |
| V6-R40 | numpy | Vectorized CPU numerical comparator FAC-001/003; large batches may be suitable for measured GPU alternative at OPS-002; no install | NOASSERTION |

Alternatives: [TA-Lib Python](https://github.com/TA-Lib/ta-lib-python) BSD-2-Clause metadata, native technical-indicator comparator; [ta](https://github.com/bukosabino/ta) MIT metadata, pandas/numpy technical comparator. Both nonarchived per upstream metadata; no added IDs, no integration. Existing scalar reference covers first task without Python/Pandas/native dependency. Neither alternative covers PIT fundamentals or authorization. Qlib Alpha158/360 source loader reviewed read-only: normalized historical price/volume windows, rolling ROC/MA/STD and other expressions; source unpinned and no imported code, no parity claim. Technical formulas here deliberately independent (ROC convention may differ). Wider factor library comparison would require exact pin, actual license and transitive security review, Windows/Python 3.12 wheel compatibility, deterministic golden parity and scoped owner approval, then resource/latency benchmark with CPU/GPU/zero-cost cloud assessment. No score without evidence. Dependency and resource overhead not measured; candidate failure/rollback simply retain this standalone CPU reference. No source data or model permission. FAC-002..006 revisit their target candidates; no unnecessary repeat VAL-001 accepted tests.

## Controls / handoff
AGENTS, DONANIM, RESOURCE_BASELINE, master plan, registers, CI/REPO/NOTION/CLOUD protocols binding. ADR-0024/0025 usage reserve, one task/one necessary CI, Instant active default for GitHub, Notion, routine coding/tests/CI/records; use Luna Medium only for remaining complex work when Instant is genuinely inadequate. No auto model switching/paid credit. Weekly user reported remaining 53%. Notion existing task/phase/dashboard read and entry status synchronized; update CI and acceptance separately. No sensitive data or private workspace links in GitHub. Real target host UNKNOWN, no local activation; GPU suitability NO for small scalar fixture, future large matrix batch UNKNOWN, CPU fallback mandatory. 4 workers/12 GiB RAM/3 GiB VRAM/150 GB unchanged. Cloud CPU-only free standard, 60–120 minute target, 6h hard; no new workflow/schedule.


## FAC-002 — scoped technical acceptance
21.12.2026 — Dependency-free snapshot analysis in `server/backtest/v6-fac002-analysis.ts`; 10 focused deterministic synthetic checks included in standard suite. PIT signal-time fence; per-snapshot winsorization and sector/market neutralization; Pearson IC, average-tie Rank IC, chronological mean IC/ICIR and decay; deterministic top-N replacement turnover. First CI 50742182364 exposed 3 brittle assertions; numerical comparisons now use tolerance, constant cohorts are explicit and excluded from ranking. Corrected CI 50742520027/job 156580815581 SUCCESS: governance, npm test (604 total, 598 passed, 6 skipped, 0 failed), build. This reference does not establish real-data quality, market economics, rights, or model readiness. XPH-0008 stays active for actual data/model validation at LRN-004. FAC-003 next; 57/146, FAC 2/6, 9/24.