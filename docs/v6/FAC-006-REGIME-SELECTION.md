# V6-FAC-006 — regime policy selection and OOS report v1

21.12.2026 — standalone deterministic research reference. It accepts a canonical VAL-002 walk-forward plan and selects only among predeclared baseline, soft-weight and hard-veto policies using purged chronological validation folds. The final locked segment is excluded from eligibility and ranking, then reported once in a separate output field. Candidate definitions and thresholds must be frozen before first validation decision.

## Policy semantics

Weights are position participation in [0,1], never leverage. Baseline participates fully only when a declared regime is known at the decision time. Soft weights scale directional gross return and supplied costs by participation. Hard-veto policies accept only 0/1 weights. Missing, unrecognized, future-known or UNKNOWN regimes receive zero participation. BIST, US equity and OPT each require separate engine/market/feed/strategy/interval/currency/price-basis inputs and a protected strategy ID.

## Selection and stability

The selector regenerates the exact VAL-002 anchored or rolling plan, requires complete comparable outcome rows for every non-purged validation index, and scores each predeclared candidate on the same opportunities. Candidate eligibility uses frozen observation/fold counts, mean net gain over baseline and positive-gain fold fraction. Ties are deterministic. If none qualifies, the baseline is retained. No final OOS observation influences the selected policy. OOS is partitioned into a predeclared number of chronological blocks for descriptive net-gain consistency.

No p-value, significance, correction or empirical-superiority claim is generated here. Actual candidate-family control and one-use OOS custody must use the existing VAL-004/VAL-006 protocols; this pure function is not a security boundary and does not prove caller data provenance or holdout secrecy.

## Evidence and limits

The included tests are synthetic contract checks only: canonical fold/purge handling, frozen validation selection, OOS mutation isolation, stability gate, future/unknown regime veto, incomplete-holdout reporting and engine/strategy isolation. They do not demonstrate real-data out-of-sample net benefit, robustness, regime calibration, statistical significance or production readiness. Actual source completeness/rights and model/data validation remain mandatory under XPH-0008 at LRN-004.

No new dependency, fitted model, runtime route, model activation, order, paid resource, Main/V5 change or shared-schedule change. This is a small bounded scalar calculation; CPU is adequate, GPU is NO for the synthetic scope. Target-host and real OOS resource measurements remain UNKNOWN. Paper Only, 0 TL.
