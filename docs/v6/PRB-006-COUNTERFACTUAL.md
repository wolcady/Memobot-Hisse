# V6-PRB-006 — Rejected candidate counterfactuals

## Source and parity

This task consumes only the immutable BIST shadow report produced by BQT-006. It requires the BIST engine and `BIST_SHADOW_V1` namespace, the original 96-row denominator (16 `PAPER_CANDIDATE`, 80 `REJECTED`), unique signal IDs, valid decision hashes, and exact ID/state/value parity with the separate BQT learning journal. The output uses its own `BIST_COUNTERFACTUAL_V1` namespace. It cannot transfer outcomes to US or OPT.

Every selected and rejected row is retained. BQT `PENDING` is represented as `CENSORED`; `NO_ENTRY`, `UNKNOWN` and `LOCKED_EXCLUDED` remain separate. `CLOSED` net returns are included only when the source reports a finite observed result with quote source hash, tape hash and as-of knowledge time. Every non-closed return must remain null. There is no synthetic quote, fill, no-entry inference, or imputation.

Summary fields report the original selected/rejected denominators, outcome-state counts, quote-evidence counts and closed-result means separately for each cohort. These are descriptive observation summaries only, not selection-effect estimates, calibration, causal effect or model-quality claims. Learning eligibility is hard-coded to zero and automatic training remains false.

## Cross-phase retest

V6-XPH-0035 retest verifies BQT-006 as-of, coverage denominator, cost and identity parity; selected/rejected/no-entry/censored/unknown rows remain present. The BQT report's original cost and source evidence is consumed without recomputation. Locked-OOS inputs remain unread and unconsumed. The source fixture's published values remain untouched.

## Evidence and limits

Five deterministic tests cover 96-row selection parity, final-state counts, closed-only returns and provenance, censored pending outcomes, repeatability, safety boundaries, denominator/ID/learning parity and fabricated-return rejection. Synthetic evidence establishes contract behavior only; actual licensed quotes, scientific OOS and economic effect remain UNKNOWN.

No provider, dependency, runtime, model, training, portfolio or order integration. CPU-only; GPU NO. Target-PC resource measurement UNKNOWN. Main/V5 unchanged, Paper Only, 0 TL.

## Acceptance evidence

Implementation SHA and CI details will be added after the branch CI gate succeeds.

## Technical acceptance

Implementation `73567141854111c968081bcff199f78a63ca06e3`; CI #579 / https://github.com/wolcady/Memobot-Hisse/actions/runs/51265922988; job 158358905141. Governance, full npm test and build passed; five focused deterministic synthetic tests passed. XPH-0035 BQT-006 parity retest is CLOSED/VERIFIED. Actual licensed market evidence and locked-OOS scientific/economic performance remain UNKNOWN; XPH-0008 remains open at LRN-004.
