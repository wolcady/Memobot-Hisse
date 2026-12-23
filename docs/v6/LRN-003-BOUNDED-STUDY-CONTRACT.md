# V6-LRN-003 — Bounded study/trial contract ("Optuna")

## Contract

Master Plan V1.1 p.37: "Optuna: bağımsız motor/study, seed, pruning, bütçe, parametre sınırları;
günlük incremental backtest, haftalık tuning, aylık/data-driven eğitim." Task acceptance: "Bounded
Optuna, izinli kalıcı study/checkpoint, trial ID ve resume; GPU onay kapısı."

**Dependency decision.** `docs/v6/REPO_REGISTER.json`'s `V6-R11` (optuna) is still `CANDIDATE`
status with `pin: null, license: null`, and its own evidence states that adoption requires exact
pin/license/security review and owner approval. `docs/v6/REPO_REVIEW_PROTOCOL.md` requires an
8-point decision file and explicit owner approval *before* any new package install. That decision
file was presented to the owner for this task; rather than install an unreviewed Python ML
dependency, this task implements the architecture an eventual Optuna backend would sit behind —
bounded parameter search, a seeded deterministic sampler, a pruning decision point, a trial
budget, and durable study/checkpoint/trial-ID/resume semantics — as a pure, native,
zero-new-dependency contract in `shared/bounded-study-contract.ts`. Adopting the real Optuna
library as a swappable sampler backend remains a separate, narrower, explicitly-flagged
dependency-approval step; nothing in this contract forecloses it, and nothing here claims to
reproduce Optuna's own algorithms (TPE sampling, median pruning) — the sampler and pruning rule
here are this task's own documented placeholder policy.

Exports:
- `StudySpec` / `validateStudySpec` — a study's id, engine, search space (named parameter bounds),
  and budget (seed + max trials). Rejects empty/duplicate-name/inverted-bound search spaces and
  non-integer or out-of-range seeds/budgets.
- `enforceBudget(spec, trialsSoFar)` — `ALLOWED` while under the trial cap, `BUDGET_EXHAUSTED` at
  or beyond it.
- `proposeTrialParameters(spec, trialIndex)` — a deterministic sampler (FNV-1a hash + mulberry32
  PRNG seeded from `(studyId, seed, trialIndex)`): the same inputs always propose the identical
  parameter values, within every declared bound. Rejects any trial index at or beyond budget.
- `decidePruning(input)` — `CONTINUE`/`PRUNE`. Never prunes before a configurable patience window,
  never prunes with no completed baseline, and fails closed (throws) on invalid input rather than
  pruning on bad data.
- `decideCadence(input)` — `DAILY_INCREMENTAL_BACKTEST` / `WEEKLY_TUNING` /
  `MONTHLY_DATA_DRIVEN_TRAINING` / `NONE_DUE`, from last-run timestamps (fixed 24h/7d/30d
  windows); a never-run cadence (`null`) is due immediately; when several are due, the rarer one
  takes priority; non-finite input fails closed to `NONE_DUE`.
- `gpuUsageGate(input)` — the GPU approval gate the acceptance text calls for. The CPU path is
  always `ALLOWED`. A GPU request is `ALLOWED` only with a fresh, exactly-scoped
  (`LRN_003_GPU_STUDY`), named owner approval — no default-allow path for GPU use, mirroring the
  `releaseActivationGate` pattern from V6-EXE-006.
- `buildTrialProposedEnvelope` / `buildTrialRecordedEnvelope` — build `LearningEventEnvelope`s
  (`TRIAL_PROPOSED` / `TRIAL_RECORDED` kinds, already defined in V6-LRN-001) from a study spec and
  trial outcome, each running `assertNoManualTradeHistoryCoupling` on its payload.
- `deriveStudyState(chain, engine, phaseId, studyId)` — the durable "study/checkpoint, trial ID
  and resume" the acceptance text asks for: a pure reader over an existing V6-LRN-001 hash-chained
  event log, returning trials proposed/recorded, best completed (non-pruned) score so far, and the
  next trial index to propose. No filesystem/process state of its own — the caller persists the
  chain, exactly as V6-VAL-006's experiment journal already does for a different experiment type.

## Synthetic proof

`server/learning/bounded-study-contract.test.ts` (28 tests): spec validation and rejection cases;
budget enforcement at and beyond the cap; sampler determinism (same inputs → identical params,
different trial index/seed → different params) and bound compliance across a full study; rejection
of out-of-budget trial indices; pruning's patience window, no-baseline case, clear-miss case,
within-margin case, and fail-closed invalid-input case; cadence due/not-due/priority/fail-closed
cases; the GPU gate's CPU-always-allowed, no-approval-blocked, valid-approval-allowed, and
wrong-scope/stale-approval-blocked cases; envelope building and chain resume (proposed/recorded
pair counts, best score ignoring a pruned trial's score, empty-chain fresh start); the static
source-text guard for manual-trade-history tokens; and one end-to-end synthetic study that runs
three trials to its full budget, resumes its state purely from its own chain partway through, and
confirms the GPU gate blocks GPU use by default. All synthetic; no real market data, no training
run, no model activation, no GPU use.

## Repo scope

No new dependency installed. `optuna` (`V6-R11`) remains `CANDIDATE` in `REPO_REGISTER.json`,
unchanged by this task — this contract is a native substitute for its architecture, not an
integration of the package itself.

## Boundaries, resources and next step

Paper Only, 0 TL, no training run, no model activation, no real data pull, CPU-only by default
(GPU gated). Resource status unchanged (`UNKNOWN`, pending OPS-001 host measurement, same as every
prior LRN task). Builds directly on V6-LRN-001's envelope/chain primitives and V6-LRN-002's privacy
gate precedent; does not touch V6-XPH-0008/0038/0039/0040/0041/0042, all still open/visible against
their original targets. Next: V6-LRN-004 (Champion–Challenger, must resolve incoming V6-XPH-0008
against its exact retest plan).

## Technical acceptance

- Commit (feat): `267e542a1d7544e95b50bb7966eeabcc4975a880`
- CI run: `51396503032` (https://github.com/wolcady/Memobot-Hisse/actions/runs/51396503032)
- CI job: `158804385939`
- Required steps: Validate V6 governance registers, Run npm test, Run npm run build — all
  `success`
