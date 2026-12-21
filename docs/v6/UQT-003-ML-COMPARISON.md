# UQT-003 — US ML comparison

Status: IN_PROGRESS. Paper Only; 0 TL; Main/V5 unchanged. No model activation, recommendation or orders.

## Master Plan scope

Compare Ridge and ElasticNet, assess LightGBM/XGBoost, and a simple ensemble across explicit forecast horizons. Report liquidity controls, IC/Rank IC, turnover and cost. The US cohort must remain separate from BIST and OPT. UQT-002 factor outputs and UDA point-in-time records are the feature baseline; VAL-002 chronological split and label maturity rules are mandatory.

## Existing implementation to reuse carefully

BQT-003 already has a native TypeScript Ridge/ElasticNet comparator with fold-local fitting, rank metrics, turnover and a proxy cost model. Reuse its implementation/testing patterns where they are market-neutral, while building US-specific feed, symbol universe, SPY benchmark and SEC PIT tests. BIST performance or predictive outcomes do not transfer to US.

V6-R16 scikit-learn 1.10.0 was rejected as a BQT-003 production route; its isolated oracle evidence is scoped to that comparison. UQT-003 will not install it. V6-R20 LightGBM remains REJECTED due to CVE-2026-92786; no execution until a separately reviewed fixed release exists. V6-R21 XGBoost is only a CANDIDATE and has no approved pin, security, license, compatibility or benchmark evidence. Do not install or treat candidate status as clearance. Any package integration needs a separate reviewed decision.

## Proposed acceptance matrix

- Define feature/label snapshots by exact source hash, feed, currency, price basis, symbol membership, cutoff and known-at time. Missing labels remain present in the manifest and are not silently dropped from candidate selection.
- Fit each native model inside each eligible chronological training fold only; prohibit future features, labels, preprocessing, tuning or ranking from validation and locked OOS.
- Compare Ridge, ElasticNet, equal-weight simple ensemble, and a clearly labelled V5 baseline. Report per-horizon mean IC and Rank IC, ICIR, top-K turnover, gross/net proxy return, liquidity cohort and missing coverage. Use explicit cost assumptions from VAL-003; do not call a proxy a fill simulation.
- Keep the locked OOS unused and preserve XPH-0008 real-data/scientific validation gates. Synthetic CI can establish deterministic math, PIT boundaries and parity only, never US predictive merit.
- Keep activation and orders disabled.

The final comparison design, model-specific alternatives and evidence remain to be completed in this task. No external dependency is approved here.
