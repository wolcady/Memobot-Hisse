# PHASE-15-START — PRB

2026-12-23 — Phase entry preflight: GitHub `v6-foundation` HEAD `9d58412f6a2ee172b01283dde5976c74ca4c31ac`; NWS closure CI #567 / run 51178051787 SUCCESS. Phase 14 NWS is DONE 6/6. V6-PRB-001 is the first task; this commit records it as CI_PENDING. Main SHA: `d787b3c9808a5fc55255213a3ca35bc1cecc2cf7` (reconfirm at each CI gate). No active CI was reported for the verified latest branch push run.

## Scope

Implement V6-PRB-001: triple-barrier outcome labels with point-in-time decision/plan/entry/bar timestamps, time exit, explicit open and censored outcomes, and intrabar stop/take ambiguity. BIST, US equity and US options retain separate namespaces and instrument/feed identity. Options must use the option contract’s own premium series. Costs, calibration, challenger models, empirical performance, live integration and model activation are outside this task.

## Incoming findings

- V6-XPH-0008 remains IN_PROGRESS, MEDIUM, nonblocking at V6-LRN-004. Actual locked-OOS news/no-news and model validation are mandatory later; not waived.
- V6-XPH-0035 remains OPEN at V6-PRB-006; it does not block PRB-001.
- All V6-PRB phase dependencies (VAL, BQT, UQT, OQT, NWS) are DONE in the current phase register.

## Acceptance

Six deterministic synthetic tests cover barrier touches/gaps, dual-touch ambiguity, full-horizon time exit, open/censored paths, engine separation and invalid/PIT input. Focused test and build pass locally. CI is required before DONE. Synthetic results are not market evidence.

## Boundaries and operating rules

CPU-only; GPU is not useful. Target-PC measurement UNKNOWN. No new dependency/repository integration, provider collection, runtime, model, portfolio or order changes. Main/V5 protected, Paper Only, 0 TL. Read and sync existing Notion task/phase/dashboard pages on status and CI changes. One task/one CI; no push while CI is active. The applicable model policy is GPT-6.2 Sol Medium for code, Luna for routine coordination if available, Astra Light only for genuinely critical quant/security analysis; no automatic model switching.


## V6-PRB-001 acceptance

Accepted at a47ef619fd650624d3b1c9eebc5413442731071f; CI #568 / 51181917750, job 158078345127, governance/test/build SUCCESS. Six focused deterministic tests and local build passed. Triple barrier, first-touch/gap exit, dual-touch ambiguity, time exit, OPEN/CENSORED and isolated BIST/US/OPT identity are recorded in `docs/v6/PRB-001-OUTCOME-LABELING.md`. Synthetic only; no scientific market-effect claim, runtime/model/order activation or Main/V5 change. Next task: V6-PRB-002 after closure-record CI succeeds.


## V6-PRB-002 implementation — CI_PENDING

Implementation is recorded in the next branch commit. A deterministic TypeScript evaluator compares raw, Platt logistic, weighted isotonic PAV and a Beta-Binomial map using one chronological holdout per engine and label definition. Both fit and holdout require Kish effective N >=300; output is diagnostic and recommendation is NONE. Fourteen local synthetic tests and build passed; exact GitHub CI is pending. No market/OOS, cost-adjusted performance or method-winner claim. CPU-only, GPU NO, target-PC measurement UNKNOWN; no dependency, runtime, model or order integration.
