# V6-UXF-004 — Quant Lab design contract
14.12.2026 | Master Plan V1.1 p.27 | entry 9c3387245e2bdc94290a91fa713d3943cf635c7d, CI 49301701492 / job 151695417444 SUCCESS. V0.31 immutable. Design only; no scientific computation, job dispatch, activation or UIX.
## Prototype inventory
Six tabs: Genel Bakış / Faktörler / Optimizasyon / Doğrulama / Öğrenme / Model Registry. 13 factor definitions from qlFactorDefs; 7 QEXP demo experiments tied to existing 8 AUTO jobs and BT records, 11 evidence gates, 6 sample models and 3 market-specific Champion–Challenger comparisons. All QEXP/QL/AUTO/BT example IDs are prototype identities, not new V6 experiment register entries. Source catalog methods and repo candidates are not implemented features or approved repos. Default demo off; UNKNOWN actual fields and closed promotion. JSON carries source-derived metadata and proposed integration contract, without copying illustrative numerical scores into scientific evidence.
## Tab contract and task targets
| Tab | Contract | Target |
|---|---|---|
| Genel Bakış | Three independent engines; lifecycle, actual heartbeat and jobs UNKNOWN; daily incremental, weekly tuning, monthly/data threshold plans only | UIX-004/005, CLD-001, LRN-003 |
| Faktörler | PIT data, train-only preprocessing, neutralization, IC/ICIR/coverage/turnover, market scope, no fake values | FAC-001–006, UIX-005 |
| Optimizasyon | Research lineage, AUTO/BT links; queue, progress, seed, trials, fold, costs, checkpoint, error and artifact; actual execution preferences in existing Auto Backtest | CLD-001–007, LRN-003, UIX-004 |
| Doğrulama | All 11 evidence gates; data rights, manifest, leakage, locked OOS, cost, statistics, stress, calibration, comparison, resource/security, approval | VAL-001–006, UIX-005 |
| Öğrenme | Signal/veto/outcome, rejected/open-not-taken and shadow events separate; mature/censored labels, drift, calibration, failed experiments retained | LRN-001–005, UIX-005 |
| Model Registry | Separate BIST/US/OPT champion/challenger, same dataset/cost/locked OOS, verified artifact/approval/rollback only in later authorized implementation | LRN-004–006, UIX-005 |
## Example lineage
| Experiment | Market | AUTO | BT | Status | Model |
|---|---|---|---|---|---|
| QEXP-B-001 | bist | AUTO-001 | BT-2601 | done | QL-B-02 |
| QEXP-B-002 | bist | AUTO-007 | — | queued | — |
| QEXP-U-001 | us | AUTO-003 | BT-2604 | done | QL-U-02 |
| QEXP-U-002 | us | AUTO-005 | BT-2607 | running | — |
| QEXP-U-003 | us | AUTO-006 | BT-2609 | failed | — |
| QEXP-O-001 | opt | AUTO-004 | BT-2606 | done | QL-O-02 |
| QEXP-O-002 | opt | AUTO-008 | — | queued | — |
All rows DEMO. Prototype same-snapshot labels not actual identical OOS or cost evidence. Queued/running/failed never imply validated result. Sample done means demo job done only, not actual success. Future states QUEUED/RUNNING/INCOMPLETE/FAILED/CANCELLED/BLOCKED/DONE_VERIFIED/UNKNOWN distinct; progress only verified completed/expected work, no artificial 100%; full manifest, verified parts, replay equivalence and CI/artifact evidence mandatory. No model candidate from incomplete or failed. Use separate market/study/run ID, immutable dataset/feed/as-of/rights/code/config/seed/folds/cost/partition/checkpoint/artifact hashes. Locked OOS reserved for final selection; no tuning on it. Same OOS, costs, universe and horizon verified before real comparison; metrics and uncertainty in VAL, not computed by UXF. No automatic promotion on better score.
## Safety and resources
Learning may later be scheduled after gates, activation never automatic. No actual training, dispatch, model change, risk/secret/order change or rollback. Remote read-only target, authorized local approval only in future LRN-006, atomic verified rollback. BIST signal/manual, US PAPER, OPT virtual/PAPER disabled. Private/raw licensed data not public; rights UNKNOWN, BDA-001 BLOCKED_LICENSE. Free cloud CPU-only, quota/retention unknown, no paid or heavy local fallback. Target host UNKNOWN; 4 heavy workers/native threads, 12 GiB Hisse total, 3 GiB VRAM unchanged; no actual allocation, GPU NO for static docs, future compute candidate CPU/GPU comparison only under CLD/OPS gates. CI_ONLY, no other bot impact.
## Acceptance
Static source inventory, experiment/AUTO/BT/model lineage and demo/authority guard, 12 negative controls in existing CI. No browser, scientific or actual runtime acceptance. XPH-0033 HIGH OPEN UIX-005 for real scientific evidence display/registry gate; UIX-004 cloud state and UIX-007 browser/read-only retests recorded; existing XPH-0019 and scientific/security/license gates preserved. No new dependencies or repos; 100 planned experiments unchanged. Main/V5 and V0.31 untouched. UXF 3/6, 21/146 pending CI.

## Verified scoped acceptance — 14.12.2026
Exact development SHA b98d70e0a4bec2c26db446fe80301e5423a42cbe, [CI 49303955179](https://github.com/wolcady/Memobot-Hisse/actions/runs/49303955179) / job 151703303537 SUCCESS. Static Quant Lab 6 tabs / 13 factors / 7 DEMO experiments / 11 UNKNOWN gates / 6 DEMO models / 3 comparisons / 12 negatives PASS. 329 npm tests / 323 passed / 6 skipped / 0 failed; DPAPI isolated 3/3; build PASS. UXF-004 scoped DONE, UXF 4/6, 22/146, 3/24. XPH-0033 HIGH OPEN UIX-005 and UIX-004/007 retests remain mandatory. Scientific/runtime/browser/host evidence UNKNOWN; no model activation. Acceptance record CI separate mandatory gate before UXF-005.
