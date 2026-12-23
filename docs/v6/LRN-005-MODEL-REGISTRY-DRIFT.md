# V6-LRN-005 — Model registry and drift

## Contract

Master Plan V1.1 p.37: "V6-LRN-005: Qlib/MLflow hafif metadata vs JSON sicil; River drift,
RD-Agent/DEAP/PySR aday, ücretli LLM yok; araştırma kodu ayrı, serbest kod çalıştırma yok."
No acceptance text was predeclared in `TASK_REGISTER.json` for this task; the acceptance below is
this task's own, scoped tightly to that Master Plan line.

**Dependency decision**, by the same reasoning V6-LRN-003 applied to Optuna: `qlib` (V6-R08),
`mlflow` (V6-R12), `river` (V6-R30), `rd-agent` (V6-R36), `deap` (V6-R37) and `pysr` (V6-R38) are
all still `CANDIDATE` in `REPO_REGISTER.json`, none pinned/licensed/owner-approved. The Master Plan
line itself names the JSON-register path as the explicit alternative to Qlib/MLflow, so this task
takes it rather than re-presenting another owner-approval decision point for essentially the same
"native vs. new dependency" choice already settled at V6-LRN-003.

Exports (`shared/model-registry-contract.ts`):
- `deriveModelRegistry(chain, engine, phaseId)` — the "lightweight JSON register" itself: a pure
  projection of an existing V6-LRN-001 hash-chained event log into one entry per distinct model
  (`modelId`, `status`, `lifecycleEventCount`, `lastDriftStatus`, `driftEventCount`). No storage of
  its own, no new dependency — it reads only the `MODEL_CANDIDATE_REGISTERED` /
  `MODEL_CANDIDATE_APPROVED` / `MODEL_CANDIDATE_ROLLED_BACK` / `DRIFT_DETECTED` events V6-LRN-004
  already records. `ModelStatus` is `PENDING` (registered but blocked — incomplete experiment or no
  real data yet) / `SHADOW` / `CHAMPION` / `ROLLED_BACK` / `RETIRED` (a rejected candidate — never
  deleted, only marked). Fails closed on a malformed history (e.g. a rollback recorded for a model
  that was never `CHAMPION`) rather than guessing a state.
- `assertNoEmbeddedCode(payload)` — the structural enforcement of "araştırma kodu ayrı, serbest kod
  çalıştırma yok": fails closed the moment a payload's serialized form contains a code-like token
  (`function(`, `=>`, `require(`, `import `, `eval(`, `exec(`, `child_process`, `new Function`), so
  nothing resembling executable code can enter the registry, let alone run. Called on every event's
  payload during projection.
- Drift is PRB-005's already-DONE `analyzePrbStability` (`server/backtest/v6-prb005-stability.ts`),
  surfaced here only through the `DriftStatus` values V6-LRN-004's `buildDriftDetectedEnvelope`
  already records; `river`'s streaming detectors stay an unapproved candidate, untouched.
- No LLM, paid or free, is used anywhere in this contract.

## Synthetic proof

`server/learning/model-registry-contract.test.ts` (13 tests): the no-embedded-code guard passes
plain metadata and rejects code-like tokens; a model whose very first event is a promotion goes
straight to `CHAMPION` with no prior `REGISTERED` event; each of `SHADOW`/`REJECT`/
`BLOCKED_INCOMPLETE`/`BLOCKED_NO_REAL_DATA` maps to its correct status (`SHADOW`/`RETIRED`/
`PENDING`/`PENDING`); a model promoted after first being shadowed transitions correctly; a rollback
after promotion reaches `ROLLED_BACK`; a rollback for a model that was never `CHAMPION` throws
rather than guessing; drift events update `lastDriftStatus`/`driftEventCount` without touching
lifecycle status; a model with no drift events reports `STABLE`/0; the registry includes every
distinct model sorted by ID and ignores other engines/phases; an empty chain derives an empty
registry; the static source-text guard for manual-trade-history tokens; and one full synthetic
lifecycle (blocked → shadow → promote → drift → rollback) projected end to end. All synthetic; no
real data, no training run, no model activation, no code execution of any kind.

## Repo scope

No new dependency. `qlib`/`mlflow`/`river`/`rd-agent`/`deap`/`pysr` all remain `CANDIDATE` in
`REPO_REGISTER.json`, unchanged — this task is the native JSON-register alternative the Master Plan
itself names, composing only already-DONE V6-LRN-001 (event log) and V6-LRN-004 (lifecycle events)
plus PRB-005 (drift) by type.

## Boundaries, resources and next step

Paper Only, 0 TL, no training run, no model activation, no real data pull, no code execution, no
LLM calls, no Main/V5 change. Resource status unchanged (`UNKNOWN`). V6-XPH-0008/0041/0039/0040/
0042/0038/RISK-0012 unchanged. Next: V6-LRN-006 (aday onay ve rollback — candidate approval and
rollback workflow/UX around the decisions V6-LRN-004/005 already make), then phase closure once all
6 LRN tasks are DONE and no open/blocking finding targets V6-LRN.

## Technical acceptance

- Commit (feat): `607c45baa852ba59ec5c49cac364ab7327d7c150`
- CI run: `51400990565` (https://github.com/wolcady/Memobot-Hisse/actions/runs/51400990565)
- CI job: `158820022459`
- Required steps: Validate V6 governance registers, Run npm test, Run npm run build — all
  `success`
