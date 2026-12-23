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


## V6-PRB-002 acceptance

Accepted at 2914ebcb5af0e4f7cd1f5e8b2716835eb6a6a5df; CI #571 / run 51251553570, job 158311932530, governance/full npm test/build SUCCESS. Fourteen focused deterministic synthetic tests pass. Raw, Platt logistic, weighted isotonic PAV and Beta-Binomial base-rate shrinkage are compared on chronological holdout sets isolated by BIST/US/OPT and explicit label definition. Both fit and holdout require Kish effective N >=300; insufficient sample abstains and recommendation remains NONE. No actual market/OOS or economic claim, no runtime/model/order integration, no Main/V5 change. CPU-only; GPU NO; target-PC measurement UNKNOWN.



## V6-PRB-003 acceptance

Accepted at a1612bc4fd4ec56c303aab5d8221ff04741d3a54; CI #573 / run 51257202908, job 158330406703, governance/full npm test/build SUCCESS. Eleven focused deterministic synthetic tests pass. The evaluator reports probability-weighted net EV, itemized BIST/US cost components, OPT contract-premium outcomes and a stratified 95% bootstrap interval conditional on explicit scenario probabilities. Under 30 independent mature outcomes in any scenario abstains. No actual quote/fill, empirical distribution, economic benefit or locked OOS claim. No dependency or runtime/model/order integration; Main/V5 unchanged. CPU-only; GPU NO; target-PC resource measurement UNKNOWN.

## V6-PRB-004 acceptance

Accepted at 8934414d33b6c1870b5f405f1e6e6d559b9586a4; CI #575 / run 51262243321, job 158346868505, governance/full npm test/build SUCCESS. Five focused deterministic synthetic tests pass. Regularized logistic and bounded deterministic RF are compared with fit-only class weights and chronological, instrument/engine-isolated holdout. Probability maps to ACCEPT/REJECT/REDUCE without changing the base signal. Minority-class insufficiency abstains. LightGBM/XGBoost/CatBoost remain NOT_RUN. No actual market/OOS, calibration, profitability, model superiority or production claim. No dependency/runtime/model/order integration; Main/V5 unchanged. CPU-only; GPU NO; target-PC measurement UNKNOWN.

## V6-PRB-005 acceptance

Accepted at 8ab77e11cee00c3c9ff58a1bd886b92a1cfe5492; CI #577 / run 51264042705, job 158352705687, governance/full npm test/build SUCCESS. Five focused deterministic synthetic tests pass. Holdout Brier/ECE, fit-derived PSI, and permutation importance call the supplied model predictor after holdout feature shuffles. Feature availability and label maturity are enforced; invalid/leaked partitions abstain. High PSI only recommends V5; no switch is wired. SHAP NOT_RUN. No empirical stability/OOS, model superiority or production claim. No dependency/runtime/model/order integration; Main/V5 unchanged. CPU-only; GPU NO; target-PC measurement UNKNOWN.

## V6-PRB-006 acceptance

Accepted at 73567141854111c968081bcff199f78a63ca06e3; CI #579 / run 51265922988, job 158358905141, governance/full npm test/build SUCCESS. Five focused deterministic synthetic tests pass. All 96 BQT-006 IDs and 16/80 candidate denominators are retained with learning-journal identity/value parity. Final counts: 64 CLOSED, 8 NO_ENTRY, 24 UNKNOWN; pending outcomes remain CENSORED. Only observed CLOSED returns with quote/tape hashes and as-of knowledge are reported. Separate BIST counterfactual namespace; zero training eligibility, no orders, no locked-OOS access. V6-XPH-0035 is CLOSED/VERIFIED. No real data/OOS or economic claim. XPH-0008 remains open at LRN-004; the user-approved scope transfer is recorded in V6-ADR-0049/V6-CHG-0025. PRB technical closure is 6/6 and phase register is set DONE, subject to this closure commit CI. Main/V5 unchanged.

## PRB-006 closure record correction and phase decision

CI #580 failed only the governance schema check because `acceptance_evidence` and `retest_evidence` were placed at the cross-phase root rather than inside the history entry. The correction was validated by CI #581 / run 51267034851 / job 158362532111 SUCCESS (governance, full npm test, build). Implementation and retest scope did not change.

On 2026-12-23 the owner explicitly approved closing PRB at technical 6/6 and transferring real per-engine calibration/after-cost EV locked-OOS evidence to LRN-004 under XPH-0008. XPH-0008 remains open and unwaived; no empirical result is claimed. The phase-close content was restored in commit `3db91c212705f498c5c6455de57863f824487bed`; CI #584 / run 51283772618 / job 158417558418 passed governance, full npm test and build. CI #582 and #583 failed because the first GitHub tree-API payloads were truncated; the full repository tree is present in the corrected commit. This final record-only audit still requires its own successful CI before RSK entry.
