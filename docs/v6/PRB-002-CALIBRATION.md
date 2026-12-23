# V6-PRB-002 — Calibration comparison contract

## Scope and boundary

This task compares uncalibrated probabilities with three deterministic calibration maps for one explicitly named binary outcome: Platt logistic, weighted pool-adjacent-violators (isotonic), and a Beta-Binomial reliability-bin map. The Bayesian option uses a global fit-set base-rate prior with fixed prior strength; it is a transparent shrinkage baseline, not a hierarchical or cross-engine model.

Each comparison has exactly one engine namespace (`BIST`, `US` or `OPT`) and one `labelDefinitionId`. For PRB-001 labels, the caller must preregister the binary event mapping for closed outcomes. Ambiguous, open and censored labels must be excluded. Flat/time-exit cases must be mapped by the fixed event definition; they may not be silently recoded. No results transfer between engines, instrument/feed identities or target definitions.

## Time and sample contract

- Fit labels must have become available on or before `fitAsOf`.
- Holdout decisions begin at or after `holdoutStart`, with `fitAsOf < holdoutStart`; all holdout labels must have matured by `evaluationAsOf`.
- Fit and holdout sample IDs are disjoint. Each partition requires a unique `independentOutcomeId` per row; callers are responsible for supplying genuinely independent outcomes and purged/embargoed partitions where label horizons require them.
- Effective sample size is the Kish weight ESS, `(sum w)^2 / sum(w^2)`. Both fit and holdout must reach 300 before the result is eligible for research comparison. This count cannot diagnose serial, cross-asset or event dependence that was not encoded in the supplied outcome IDs.
- Fit and holdout base rates are reported separately. A single-class fit set returns an abstain status; fewer than 300 effective outcomes in either partition also returns abstain. Metric output is diagnostic and never creates a method recommendation.

## Metrics

Evaluation uses the untouched chronological holdout only. Brier score, log loss and ten-bin absolute ECE are reported for the raw and each calibrated probability, along with reliability-bin counts, weights, mean predictions and observed rates. There are no confidence intervals, significance tests, economic/transaction-cost conclusions or selected winner in this task. Such claims require later PRB/VAL evidence and real, mature, licensed, point-in-time OOS records.

The isotonic fit aggregates tied scores before weighted PAV pooling. Logistic uses a deterministic two-parameter Newton fit over clipped raw-score logits. The Bayesian map uses ten fixed-width score bins and a Beta prior centered on the fit base rate. These are comparison baselines, not production models.

## Acceptance evidence

Thirteen focused deterministic synthetic tests cover four methods, BIST/US/OPT isolation, explicit event definition, fit/holdout timing and maturity, ID disjointness, effective sample abstention, base-rate reporting, weights, invalid inputs and isotonic ties. Synthetic tests establish code behavior only; no calibration quality, profitable edge, empirical OOS, statistical independence or production suitability is established.

## Resource and safety boundary

Bounded CPU-only math. GPU: NO, because the fit and metric loops are small and deterministic. Target-PC resource measurement: UNKNOWN. No new dependency, external data/provider, runtime wiring, portfolio, learner, risk, model activation or order path. Main/V5 remain untouched. Paper Only, 0 TL.


## Accepted technical evidence

Implementation `2914ebcb5af0e4f7cd1f5e8b2716835eb6a6a5df`; CI #571 / https://github.com/wolcady/Memobot-Hisse/actions/runs/51251553570; job 158311932530. Governance, full npm test and build passed; 14 focused synthetic tests passed. The task is accepted only as deterministic implementation evidence. Empirical calibration and economic performance remain unverified.
