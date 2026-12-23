# V6-PRB-005 — Explanation, leakage and drift diagnostics

## Contract

This research-only evaluator accepts a caller-supplied model prediction function and chronological fit/holdout rows. Every feature has an availability timestamp and must be known by its row's decision time. Fit labels must mature by `fitAsOf`; holdout decisions start at `holdoutStart`, and their labels must mature by `evaluationAsOf`. Duplicate sample IDs, invalid inputs, leakage or an invalid partition abstain.

It reports Brier score and fixed-bin ECE on the holdout, feature Population Stability Index (PSI) using decile cut points learned only from the fit partition, and deterministic permutation importance. For permutation, a feature column is shuffled on the holdout and the supplied model predictor is called again; the output is the change in holdout Brier score with permutation mean and standard deviation. This is a model-agnostic explanation diagnostic, not SHAP. SHAP remains NOT_RUN because no SHAP implementation or dependency is approved here.

A preregistered PSI warning marks `DRIFT_WARNING`; a high PSI marks `DRIFT_HIGH` and returns `V5_RECOMMENDED`. This is a recommendation in the research result only. There is no automatic fallback, model switch or production wiring. Thresholds are configurable and must be fixed before evaluating actual data.

## Evidence and limitations

Five deterministic synthetic tests cover Brier/ECE, PSI and real predictor-based permutation, repeatability, high-drift fallback recommendation, feature and label lookahead, duplicate/overlapping partitions and constant-feature behavior. Synthetic tests prove contract behavior only; they do not establish real stability, calibration, feature value, model superiority or OOS results.

No dependency/provider, runtime/model/risk/order connection or Main/V5 change. CPU-only; GPU NO for bounded diagnostics. Target-PC resource measurement UNKNOWN. Paper Only, 0 TL.

## Acceptance evidence

Implementation SHA and CI details will be added after the branch CI gate succeeds.

## Technical acceptance

Implementation `8ab77e11cee00c3c9ff58a1bd886b92a1cfe5492`; CI #577 / https://github.com/wolcady/Memobot-Hisse/actions/runs/51264042705; job 158352705687. Governance, full npm test and build passed; five focused deterministic synthetic tests passed. This proves deterministic behavior only. Real feature stability, calibration, model superiority and OOS performance remain UNKNOWN.
