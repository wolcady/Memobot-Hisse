# V6-PRB-004 — Meta-label challenger

## Research contract

This module evaluates whether an already recorded nonzero signal should be accepted at full size, rejected, or retained at a reduced multiplier. It never changes the base signal, generates a candidate, or connects to runtime, portfolio, risk, or order paths. BIST, US and OPT remain separate; each fit and holdout must use exactly one engine and instrument identity.

The chronological fit partition may contain only decisions and labels known by `fitAsOf`. Holdout decisions must be at or after `holdoutStart`, and labels must be mature by `evaluationAsOf`. Duplicate IDs, mixed engines/instruments, invalid features and temporal leakage abstain. Positive and negative inverse-frequency weights are computed from fit data only. Both classes must meet the declared minimum; otherwise no model output is returned.

## Challengers and decision rule

Two dependency-free CPU baselines are implemented: regularized logistic regression and a deterministic ensemble of bootstrapped depth-one trees (bounded RF baseline). Both use the same class weights and untouched chronological holdout. Brier score, balanced accuracy and per-class recall are reported as diagnostics. There is no automatic winner or production recommendation.

Configured probability thresholds map to `ACCEPT` (multiplier 1), `REJECT` (0), or `REDUCE` (configured multiplier between 0 and 1). These are research policy outputs only. They do not authorize trades or alter existing signals.

LightGBM, XGBoost and CatBoost were not installed, run, or accepted. Existing repository decisions and security/compatibility evidence do not justify adding dependencies within this bounded task. Their status is explicitly `NOT_RUN`; a later isolated, pinned benchmark and security review would be required before reconsideration.

## Evidence and limits

Five deterministic synthetic tests cover weighted logistic/RF comparison, threshold policy, minority-class abstention, chronology and identity isolation, and repeatability. Synthetic tests show contract behavior only. No empirical market/OOS, calibration, profitability, fill, model superiority, or production suitability is established. Real locked-OOS validation remains open under V6-XPH-0008 and later learning tasks.

No provider, dependency, runtime, model, risk, portfolio, or order integration is added. CPU-only; GPU is not useful for this bounded fit. Target-PC measurement: UNKNOWN. Main/V5 unchanged. Paper Only, 0 TL.

## Implementation evidence

Implementation commit and CI evidence are recorded in `TASK_REGISTER.json`, `CI_EVIDENCE.json`, and `CHECKPOINT.json` after the GitHub CI gate succeeds.

## Technical acceptance

Implementation `8934414d33b6c1870b5f405f1e6e6d559b9586a4`; CI #575 / https://github.com/wolcady/Memobot-Hisse/actions/runs/51262243321; job 158346868505. Governance, full npm test and build passed; five focused deterministic synthetic tests passed. The result establishes only deterministic code behavior. Real market/OOS performance and production suitability remain UNKNOWN.
