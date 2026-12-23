/**
 * V6-LRN-004 — Champion–Challenger promotion/rollback contract (Phase 18, V6-LRN).
 *
 * Master Plan V1.1 p.37 (and the task-register acceptance text): "Champion–Challenger aynı
 * snapshot ve maliyetle; locked OOS, model kalibrasyonu, stres, gölge, drift ve rollback;
 * başarısız deney saklanır." / "Incomplete experiments/models do not enter Champion–Challenger."
 *
 * This task is the decision layer on top of work already DONE elsewhere — it does not
 * reimplement any of it:
 *   - Experiment completeness, candidate selection and the locked-OOS single-use gate are
 *     `server/backtest/v6-val006-experiment.ts`'s `ExperimentJournal` (`register`/`record`/
 *     `reserve`/`finish`/`inspect`); a caller passes this contract only the small completeness
 *     summary it needs (`ExperimentCompleteness`), not the journal itself.
 *   - Per-engine calibration (Brier, Log Loss, ECE/reliability) is V6-PRB-002's
 *     `compareCalibration` (`server/backtest/v6-prb002-calibration.ts`).
 *   - Cost-adjusted expected value is V6-PRB-003's `evaluateExpectedNetValue`
 *     (`server/backtest/v6-prb003-ev.ts`).
 *   - Drift/stability is V6-PRB-005's `analyzePrbStability` (`server/backtest/v6-prb005-stability.ts`).
 *   - The paired news-veto comparison is V6-NWS-006's `compareNewsOverlayToNoNews`
 *     (`server/news/no-news-oos.ts`), surfaced here only as its `incrementalNetReturn` summary.
 * Each of those already has its own abstain/fail-closed behavior; this module takes their
 * *results* as input (as small, engine-agnostic summary shapes, to keep `shared/` free of a
 * dependency on `server/`) and makes the one additional decision none of them makes on its own:
 * whether a challenger replaces the champion, stays in shadow, is rejected, or is rolled back.
 *
 * Decisions and drift detections are recorded through V6-LRN-001's event contract using the
 * `MODEL_CANDIDATE_REGISTERED` / `MODEL_CANDIDATE_APPROVED` / `MODEL_CANDIDATE_ROLLED_BACK` /
 * `DRIFT_DETECTED` kinds already reserved there for exactly this task.
 *
 * Real-data gate (V6-XPH-0008): per the task acceptance, "If real data is unavailable, remain
 * UNKNOWN/BLOCKED; no synthetic-to-empirical claim." `dataProvenance` must be the explicit literal
 * `REAL_AUTHORIZED_SNAPSHOT` for any PROMOTE/REJECT/SHADOW/ROLLBACK decision; anything else
 * (including fully synthetic, however good the numbers look) returns `BLOCKED_NO_REAL_DATA` and
 * decides nothing. As of this task, no authorized real per-engine snapshot or private news/outcome
 * feed is available in this environment (bot offline per V6-XPH-0008's retest plan), so every
 * actual use of `decidePromotion`/`decideRollback` in this repository today is, and must remain,
 * `BLOCKED_NO_REAL_DATA` — this is not waived, only carried forward with XPH-0008, exactly as
 * V6-VAL-006 left it. Tests below exercise the decision logic itself with `dataProvenance:
 * 'REAL_AUTHORIZED_SNAPSHOT'` on synthetic numbers, which is necessary to prove the logic
 * deterministically; this is a test of the gate, not an empirical performance claim.
 *
 * Pure, in-memory, no filesystem/network/process call. No training run, no model activation, no
 * real data pull, no order/runtime change.
 */

import { assertNoManualTradeHistoryCoupling } from './learning-event-contract.ts'
import type { LearningEventEnvelope, LearningEngine } from './learning-event-contract.ts'

// --- Shared summary shapes (caller derives these from PRB-002/003/005 and NWS-006) ----------------

export type DataProvenance = 'REAL_AUTHORIZED_SNAPSHOT' | 'SYNTHETIC_OR_UNAVAILABLE'
export type DriftStatus = 'STABLE' | 'DRIFT_WARNING' | 'DRIFT_HIGH'

export interface CandidateMetrics {
  candidateId: string
  /** From PRB-002's CalibrationResult on the locked OOS holdout — lower is better. */
  brier: number
  logLoss: number
  ece: number
  /** From PRB-003's EVResult — cost-adjusted expected net value on the locked OOS holdout. */
  netEvAfterCosts: number
  /** From PRB-005's Prb005Result feature/overall stability classification. */
  driftStatus: DriftStatus
}

export interface ExperimentCompleteness {
  /** From ExperimentJournal.inspect(experiment) — true only once a 'finish' entry exists. */
  finished: boolean
  status: 'complete' | 'failed' | null
  /** The journal's single-use `reserve()` selection, or null if the locked OOS has not been (or could not be) reserved. */
  reservedSelected: string | null
}

export interface NewsVetoSummary {
  /** From NWS-006's NewsOosComparison.incrementalNetReturn — overlay return minus no-news control return. */
  incrementalNetReturn: number
  falseVetoes: number
  missedOpportunityRate: number | null
  vetoPrecision: number | null
}

function metricsOk(m: CandidateMetrics): boolean {
  return typeof m.candidateId === 'string' && m.candidateId.trim().length > 0 &&
    Number.isFinite(m.brier) && m.brier >= 0 &&
    Number.isFinite(m.logLoss) && m.logLoss >= 0 &&
    Number.isFinite(m.ece) && m.ece >= 0 && m.ece <= 1 &&
    Number.isFinite(m.netEvAfterCosts) &&
    (['STABLE', 'DRIFT_WARNING', 'DRIFT_HIGH'] as const).includes(m.driftStatus)
}

// --- Promotion decision ---------------------------------------------------------------------------

export type PromotionDecision = 'PROMOTE' | 'SHADOW' | 'REJECT' | 'BLOCKED_INCOMPLETE' | 'BLOCKED_NO_REAL_DATA'

export interface PromotionInput {
  engine: LearningEngine
  dataProvenance: DataProvenance
  experiment: ExperimentCompleteness
  champion: CandidateMetrics
  challenger: CandidateMetrics
  /** Present only when a private point-in-time news/outcome feed was available for this comparison (V6-XPH-0008 / NWS-006). */
  newsVeto?: NewsVetoSummary
}

export interface PromotionResult {
  decision: PromotionDecision
  reasons: string[]
}

/**
 * Decides whether a challenger replaces the champion, stays in shadow, or is rejected — never on
 * synthetic-only or unavailable data (`BLOCKED_NO_REAL_DATA`), and never for an incomplete
 * experiment or one whose locked OOS was never reserved (`BLOCKED_INCOMPLETE` — "incomplete
 * experiments/models do not enter Champion–Challenger"). PROMOTE requires the challenger to beat
 * the champion on every predeclared metric (Brier, Log Loss, ECE, cost-adjusted net EV) at once,
 * with no high drift and no net-negative news-veto overlay; a challenger that is merely no worse
 * on net EV and not high-drift goes to SHADOW instead of taking over live; anything else, or a
 * news-veto overlay that reduces net return, is REJECT. The rejected/shadowed experiment itself is
 * never discarded — "başarısız deney saklanır" is the journal's own append-only retention, unaffected
 * by this decision.
 */
export function decidePromotion(input: PromotionInput): PromotionResult {
  if (input.dataProvenance !== 'REAL_AUTHORIZED_SNAPSHOT') {
    return { decision: 'BLOCKED_NO_REAL_DATA', reasons: ['GERCEK_YETKILI_ANLIK_GORUNTU_YOK'] }
  }
  if (!input.experiment.finished || input.experiment.status !== 'complete' || !input.experiment.reservedSelected) {
    return { decision: 'BLOCKED_INCOMPLETE', reasons: ['DENEY_TAMAMLANMAMIS'] }
  }
  if (!metricsOk(input.champion) || !metricsOk(input.challenger)) throw new Error('invalid candidate metrics')
  if (input.challenger.candidateId !== input.experiment.reservedSelected) {
    throw new Error('challenger must be the experiment\'s single reserved/selected candidate')
  }
  const reasons: string[] = []
  if (input.newsVeto) {
    if (!Number.isFinite(input.newsVeto.incrementalNetReturn)) throw new Error('invalid news veto summary')
    if (input.newsVeto.incrementalNetReturn < 0) reasons.push('HABER_VETO_NET_GETIRIYI_DUSURUYOR')
  }
  if (input.challenger.driftStatus === 'DRIFT_HIGH') return { decision: 'REJECT', reasons: [...reasons, 'YUKSEK_DRIFT'] }
  if (reasons.length) return { decision: 'REJECT', reasons }

  const brierBetter = input.challenger.brier < input.champion.brier
  const logLossBetter = input.challenger.logLoss < input.champion.logLoss
  const eceBetter = input.challenger.ece < input.champion.ece
  const evBetter = input.challenger.netEvAfterCosts > input.champion.netEvAfterCosts
  const evNotWorse = input.challenger.netEvAfterCosts >= input.champion.netEvAfterCosts

  if (brierBetter && logLossBetter && eceBetter && evBetter) return { decision: 'PROMOTE', reasons: [] }
  if (evNotWorse) return { decision: 'SHADOW', reasons: ['TAM_YUKSELTME_ESIGI_KARSILANMADI'] }
  return { decision: 'REJECT', reasons: ['DUSUK_PERFORMANS'] }
}

// --- Rollback decision -----------------------------------------------------------------------------

export type RollbackDecision = 'ROLLBACK' | 'HOLD' | 'BLOCKED_NO_REAL_DATA'

export interface RollbackInput {
  dataProvenance: DataProvenance
  /** The currently-promoted (live) candidate's latest post-promotion monitoring metrics. */
  promoted: CandidateMetrics
  /** The champion it replaced, as the rollback target and performance baseline. */
  previousChampion: CandidateMetrics
  /** Consecutive post-promotion monitoring windows observed so far. */
  monitoringWindows: number
  /** Minimum monitoring windows required before a rollback may be decided either way. */
  minWindowsBeforeRollback: number
}

export interface RollbackResult {
  decision: RollbackDecision
  reasons: string[]
}

/**
 * Decides whether a promoted candidate must be rolled back to the previous champion. Never on
 * synthetic-only or unavailable data. Holds (does nothing) until at least
 * `minWindowsBeforeRollback` monitoring windows have been observed — a single bad window never
 * triggers rollback. After that, rolls back on high drift, a net-EV regression below the previous
 * champion, or a simultaneous calibration regression (both Brier and Log Loss worse); otherwise
 * holds the promoted candidate in place.
 */
export function decideRollback(input: RollbackInput): RollbackResult {
  if (input.dataProvenance !== 'REAL_AUTHORIZED_SNAPSHOT') {
    return { decision: 'BLOCKED_NO_REAL_DATA', reasons: ['GERCEK_YETKILI_ANLIK_GORUNTU_YOK'] }
  }
  if (!metricsOk(input.promoted) || !metricsOk(input.previousChampion)) throw new Error('invalid candidate metrics')
  if (!Number.isSafeInteger(input.monitoringWindows) || input.monitoringWindows < 0 ||
      !Number.isSafeInteger(input.minWindowsBeforeRollback) || input.minWindowsBeforeRollback < 1) {
    throw new Error('invalid monitoring window parameters')
  }
  if (input.monitoringWindows < input.minWindowsBeforeRollback) return { decision: 'HOLD', reasons: ['IZLEME_PENCERESI_YETERSIZ'] }
  const reasons: string[] = []
  if (input.promoted.driftStatus === 'DRIFT_HIGH') reasons.push('YUKSEK_DRIFT')
  if (input.promoted.netEvAfterCosts < input.previousChampion.netEvAfterCosts) reasons.push('NET_EV_GERILEME')
  if (input.promoted.brier > input.previousChampion.brier && input.promoted.logLoss > input.previousChampion.logLoss) reasons.push('KALIBRASYON_GERILEME')
  return reasons.length ? { decision: 'ROLLBACK', reasons } : { decision: 'HOLD', reasons: [] }
}

// --- Event envelopes (recorded through V6-LRN-001's event contract) -------------------------------

/**
 * Records a promotion decision. PROMOTE is recorded as `MODEL_CANDIDATE_APPROVED`; every other
 * decision (SHADOW/REJECT/BLOCKED_*) is recorded as `MODEL_CANDIDATE_REGISTERED` — the candidate
 * and its outcome are retained either way, never silently dropped.
 */
export function buildPromotionEventEnvelope(engine: LearningEngine, candidateId: string, phaseId: string, sequence: number, result: PromotionResult): LearningEventEnvelope {
  const payload = { candidateId, decision: result.decision, reasons: result.reasons }
  assertNoManualTradeHistoryCoupling(payload)
  return { engine, phaseId, kind: result.decision === 'PROMOTE' ? 'MODEL_CANDIDATE_APPROVED' : 'MODEL_CANDIDATE_REGISTERED', subjectId: candidateId, sequence, payload }
}

/** Records an actual rollback. Only meaningful for a ROLLBACK decision — call this only when decideRollback returned one. */
export function buildRollbackEventEnvelope(engine: LearningEngine, candidateId: string, phaseId: string, sequence: number, result: RollbackResult): LearningEventEnvelope {
  if (result.decision !== 'ROLLBACK') throw new Error('a rollback event may only be recorded for an actual ROLLBACK decision')
  const payload = { candidateId, reasons: result.reasons }
  assertNoManualTradeHistoryCoupling(payload)
  return { engine, phaseId, kind: 'MODEL_CANDIDATE_ROLLED_BACK', subjectId: candidateId, sequence, payload }
}

/** Records a drift detection for a live candidate. Only for an actual warning/high drift status — nothing to detect at STABLE. */
export function buildDriftDetectedEnvelope(engine: LearningEngine, candidateId: string, phaseId: string, sequence: number, driftStatus: Exclude<DriftStatus, 'STABLE'>): LearningEventEnvelope {
  if (driftStatus !== 'DRIFT_WARNING' && driftStatus !== 'DRIFT_HIGH') throw new Error('nothing to detect at STABLE drift status')
  const payload = { candidateId, driftStatus }
  assertNoManualTradeHistoryCoupling(payload)
  return { engine, phaseId, kind: 'DRIFT_DETECTED', subjectId: candidateId, sequence, payload }
}
