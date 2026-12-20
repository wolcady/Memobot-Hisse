# V6-VAL-002 — PIT / OOS fold contract

Status: scoped technical DONE; acceptance-record CI pending. Prior VAL-001 acceptance-record CI [50671714496](https://github.com/wolcady/Memobot-Hisse/actions/runs/50671714496) succeeded. No accepted comparator rerun.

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

## Correction — 20.12.2026

20.12.2026 — VAL-002 first implementation 37d40809a23dc982ef6868ad9920f8ef6452d56e / CI 50672857337 / job 156360687269 FAILURE: register validation PASS but GOV-004 handoff self-test rejected checkpoint lacks accepted task evidence. npm test/build skipped. Cause: checkpoint head_sha/ci_run_id must reference DONE task implementation evidence, not acceptance-record commit/run. Restore VAL-001 accepted pair b27d79b2346d5bd06d76bb9c51567c62805c8c18 / 50670410435; closure CI 50671714496 SUCCESS remains documented separately. Exact guard predicate reproduced: rejected old pair, accepted restored pair. New VAL-002 Node v24.24.0 focused tests now executed in isolated Linux workspace: 12/12 PASS, 0 FAIL; no previously accepted test rerun. No validator/source/runtime change. One correction CI pending, task remains CI_PENDING; XPH-0017 HIGH blocking and XPH-0008 unchanged. CPU tiny fixture, GPU NO, actual target host UNKNOWN, Paper Only, 0 TL, Main/V5 protected. Notion sync required.

## Technical acceptance — 20.12.2026

20.12.2026 — VAL-002 scoped technical DONE, e56daa92e20c7096823869543e0500b165f539cf / CI 50673145102 / job 156361567555 SUCCESS required governance/test/build; Node 537 (531 PASS, 6 SKIP, 0 FAIL). 12/12 focused local synthetic tests PASS. Prior VAL-001 accepted reference evidence preserved; combined scientific fixture proof satisfies XPH-0017 original CPU reference parity and warmup/PIT/OOS/merged metrics retest. Owner approved XPH-0017 CLOSED VERIFIED; historical HIGH/BLOCKS/blocking and original acceptance/retest retained (not waived). XPH-0008 OPEN unchanged for actual experiment-level durable OOS and multiple testing at VAL-004/006. CPCV suitability diagnostic only, no actual stitched paths/PBO; in-process OOS gate only, no independent persistent authorization or real strategy/historical/model/production/remote/host proof. R53 candidate source-only; no installation or adoption. REL/OPS gates unchanged. CPU tiny fixture, GPU NO, actual target host UNKNOWN; no runtime, provider, order, main/V5 or cost change. Paper Only, 0 TL. 51/146 (34.93%), VAL 2/6, 8/24; acceptance-record CI pending; VAL-003 PLANNED until verified.

20.12.2026 — owner explicitly: 'VAL-002 teknik kabulünü ve XPH-0017 kapanışını onaylıyorum. XPH-0008 açık kalsın. Devam.' Scoped technical acceptance only; no production, model, risk, deployment or data authorization.

V6-ADR-0033 / V6-CHG-0021
