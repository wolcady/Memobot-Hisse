# V6-LRN-004 — Champion–Challenger contract

## Contract

Master Plan V1.1 p.37: "V6-LRN-004: Champion–Challenger aynı snapshot ve maliyetle; locked OOS,
model kalibrasyonu, stres, gölge, drift ve rollback; başarısız deney saklanır. PRB-002/003/005
per-engine gerçek kalibrasyon ve maliyet sonrası EV (Brier, Log Loss, ECE/reliability, net EV ve
belirsizlik) ile NWS-006 aynı aday setinde haber/no-news karşılaştırması, izinli private
replay/outcome verisi bulunduğunda ölçülür (XPH-0008); locked OOS tek kullanımlıdır ve tuning
girdisi olmaz." Task acceptance adds: "Incomplete experiments/models do not enter
Champion–Challenger... If real data is unavailable, remain UNKNOWN/BLOCKED; no
synthetic-to-empirical claim."

**This is a decision layer, not a reimplementation.** Experiment completeness, candidate
selection and the locked-OOS single-use gate already exist in V6-VAL-006's `ExperimentJournal`
(`server/backtest/v6-val006-experiment.ts`: `register`/`record`/`reserve`/`finish`/`inspect`).
Calibration (Brier/Log Loss/ECE) is V6-PRB-002's `compareCalibration`
(`server/backtest/v6-prb002-calibration.ts`). Cost-adjusted EV is V6-PRB-003's
`evaluateExpectedNetValue` (`server/backtest/v6-prb003-ev.ts`). Drift/stability is V6-PRB-005's
`analyzePrbStability` (`server/backtest/v6-prb005-stability.ts`). The paired news-veto comparison
is V6-NWS-006's `compareNewsOverlayToNoNews` (`server/news/no-news-oos.ts`). This task adds
`shared/champion-challenger-contract.ts`, the one decision none of those already make: whether a
challenger replaces the champion, stays in shadow, is rejected, or is rolled back.

Exports:
- `decidePromotion(input)` → `PROMOTE` / `SHADOW` / `REJECT` / `BLOCKED_INCOMPLETE` /
  `BLOCKED_NO_REAL_DATA`. `BLOCKED_NO_REAL_DATA` whenever `dataProvenance !==
  'REAL_AUTHORIZED_SNAPSHOT'`, regardless of how good the numbers look — the real-data gate always
  wins. `BLOCKED_INCOMPLETE` whenever the experiment isn't finished-complete with a reserved/
  selected candidate — "incomplete experiments/models do not enter Champion–Challenger." Otherwise
  `PROMOTE` requires the challenger to beat the champion on every predeclared metric (Brier, Log
  Loss, ECE, cost-adjusted net EV) at once, with no `DRIFT_HIGH` and no net-negative news-veto
  overlay; a challenger that is merely no worse on net EV and not high-drift goes to `SHADOW`
  rather than taking over live; anything else is `REJECT`.
- `decideRollback(input)` → `ROLLBACK` / `HOLD` / `BLOCKED_NO_REAL_DATA`. Holds until a minimum
  number of post-promotion monitoring windows have passed (a single bad window never triggers
  rollback), then rolls back on high drift, a net-EV regression below the previous champion, or a
  simultaneous Brier+Log-Loss regression.
- `buildPromotionEventEnvelope` / `buildRollbackEventEnvelope` / `buildDriftDetectedEnvelope` —
  build `LearningEventEnvelope`s using the `MODEL_CANDIDATE_REGISTERED` /
  `MODEL_CANDIDATE_APPROVED` / `MODEL_CANDIDATE_ROLLED_BACK` / `DRIFT_DETECTED` kinds V6-LRN-001
  reserved for exactly this task. A `PROMOTE` is recorded as `MODEL_CANDIDATE_APPROVED`; every
  other promotion outcome (`SHADOW`/`REJECT`/`BLOCKED_*`) is recorded as
  `MODEL_CANDIDATE_REGISTERED` — the candidate and its outcome are retained either way, never
  silently dropped ("başarısız deney saklanır" is the journal's own append-only retention,
  unaffected by this decision). A rollback event may only be built for an actual `ROLLBACK`
  decision; a drift-detected event only for an actual warning/high status.

**Real-data gate (V6-XPH-0008).** No authorized real per-engine snapshot or private news/outcome
feed is available in this environment (bot offline per V6-XPH-0008's own retest plan), so every
actual use of this contract today is, and must remain, `BLOCKED_NO_REAL_DATA` — not waived, carried
forward with XPH-0008 exactly as V6-VAL-006 left it. V6-XPH-0008 stays `IN_PROGRESS`/`MEDIUM`/
nonblocking, unmodified by this task. The synthetic tests below exercise the decision logic itself
with `dataProvenance: 'REAL_AUTHORIZED_SNAPSHOT'` to prove the logic deterministically — this
proves the gate and the rule, not an empirical performance claim.

## Synthetic proof

`server/learning/champion-challenger-contract.test.ts` (27 tests): the real-data gate always wins,
including over a perfectly-performing synthetic challenger; incomplete/failed/unreserved
experiments are blocked from entering; a mismatched challenger/reserved-candidate identity throws;
full-metric-win promotion; high-drift rejection even with winning metrics; shadow for a no-worse-
but-not-fully-winning challenger; reject for a worse-and-not-fully-winning challenger; a
net-negative news-veto overlay blocking an otherwise-winning challenger, and a non-negative one not
blocking it; invalid candidate metrics throwing; the rollback minimum-monitoring-window hold;
healthy-hold; high-drift/net-EV-regression/simultaneous-calibration-regression rollback triggers; a
single-metric regression not triggering rollback alone; invalid rollback parameters throwing; the
promotion/registered/rollback/drift-detected envelope-kind mapping, including that a rollback or
drift event may only be built for an actual rollback/drift outcome; a full promotion→drift→rollback
sequence appending cleanly into a V6-LRN-001 chain; and the static source-text guard for
manual-trade-history tokens. All synthetic; no real market/news data, no training run, no model
activation.

## Repo scope

No new dependency. Composes only existing, already-DONE repository modules (VAL-006, PRB-002,
PRB-003, PRB-005, NWS-006, LRN-001) by type-compatible summary shapes; no code duplicated from any
of them.

## Boundaries, resources and next step

Paper Only, 0 TL, no training run, no model activation, no real data pull, CPU-only, no Main/V5
change. Resource status unchanged (`UNKNOWN`). V6-XPH-0008 stays open against this task exactly as
received; V6-XPH-0041/0039/0040/0042/0038/RISK-0012 unchanged. Next: V6-LRN-005 (model sicil ve
drift — repo candidates Qlib/MLflow/River likely need the same REPO_REVIEW_PROTOCOL.md treatment
Optuna received at V6-LRN-003).

## Technical acceptance

- Commit (feat): `f9c9ebc7fb00392630ef668a2ca6d4b756b6aa32`
- CI run: `51398845379` (https://github.com/wolcady/Memobot-Hisse/actions/runs/51398845379)
- CI job: `158812543677`
- Required steps: Validate V6 governance registers, Run npm test, Run npm run build — all
  `success`
