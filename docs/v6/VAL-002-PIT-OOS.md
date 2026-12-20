# V6-VAL-002 — PIT / OOS fold contract

Status: CI_PENDING (not accepted). Prior VAL-001 acceptance-record CI [50671714496](https://github.com/wolcady/Memobot-Hisse/actions/runs/50671714496) succeeded. No accepted comparator rerun.

## Reference scope
- Independent immutable synthetic BIST/US/OPT snapshot identities. Feature known time <= observation time; label maturity <= snapshot as-of. For validation fold train, label end and known time must precede first validation observation strictly. Selection validation labels must mature strictly before locked final OOS. No actual data access or model fit.
- Anchored expanding train and rolling bounded train; disjoint chronological scored validation folds. Feature-only warmup, including intervening label-purged observations, cannot emit a score. Canonical plan regeneration rejects rehashed tampering.
- CPCV bounded 3–8 groups: combinations, theoretical path cardinality, closed label interval purging, embargo after group test-label horizon. Training can contain subsequent groups, so diagnostic only, never causal deployment evidence. No actual stitched paths, PBO or performance claim.
- In-process one-shot candidate selection and final OOS index release. This is a reference API, not security isolation: caller has snapshot, selection proof is fold IDs only; durable cross-process lock, immutable experiment registry and actual model/holdout authorization not implemented.
- Fold partition state has chronological cursor, feature history and scored observations. Checkpoint restore regenerates prior state, not just hash verification. No actual persistent multi-process orchestration in this increment.
- Merged metrics use ordered complete net-PnL observation manifest, integer cents, carry forward opening equity, global equity high-water mark, gross profit/loss, and sample Sharpe per observation (not annualized; undefined ratios null). Assumes one closed fixture outcome per traded row; no production overlapping lots or portfolio ledger.
- 12 focused tests: PIT/time/engine identity; fold slicing/purge; same-time/empty veto; CPCV cardinality/purge/embargo; one-use lock; all fold cut points; future feature invariance; feature-only purged warmup; forged state/partition veto; golden combined metrics; bad ledger; rehashed plan/engine veto. Local environment disconnected before reliable test result; all tests pending normal CI. Existing npm test includes server/backtest/*.test.ts. No additional workflow or dependency.

## Candidate
R53 purged-cross-validation: exact source pin d96f1de1d5ffa01dab349a674e6795861b8a5e36, pyproject purgedcv 1.0.7, MIT LICENSE; Python >=3.11, NumPy/pandas/scikit-learn/SciPy dependencies declared. Read-only source metadata; README not retrieved; package bytes, dependency/security audit, runtime and compatibility UNKNOWN. Remains CANDIDATE. No installation or adoption. Internal bounded diagnostic avoids extra dependency; actual full CPCV path validation and PBO remain open.

## Gates
XPH-0017 remains HIGH blocking IN_PROGRESS, PENDING_VERIFICATION; XPH-0008 remains open per existing register; preserve later multiple-testing/holdout gates. No task acceptance until CI evidence and scope review. Paper Only, 0 TL, no Main/V5, no live/historical provider calls, no runtime or deployment. CPU fixture only; target host resources UNKNOWN. 50/146; 8/24 phases; VAL 1/6.
