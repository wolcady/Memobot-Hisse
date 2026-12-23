/**
 * V6-UIX-005 — Backtest Merkezi, Öğrenme ve Model Yönetimi (Phase 20, V6-UIX). Fifth task of the
 * phase.
 *
 * Master Plan V1.1 p.39; Notion scope: "Backtest Merkezi, Öğrenme, Model Yönetimi: equity curve,
 * OOS, maliyet, kalibrasyon, Champion–Challenger, deney geçmişi, onay ve rollback."
 * docs/v6/UXF-005-CHART-MANUAL.md fixes the two chart groups this task hosts: "backtest_chart:
 * equity and drawdown, trades, strategy replay, timeframe, actual result provenance, partial/failed
 * distinct" and "quant_chart: factor and model evidence, OOS and calibration, UNKNOWN actual
 * values". docs/v6/UXF-004-QUANT-LAB.md's own table names the three remaining concerns: "Doğrulama"
 * (all 11 evidence gates: data rights, manifest, leakage, locked OOS, cost, statistics, stress,
 * calibration, comparison, resource/security, approval), "Öğrenme" (failed experiments retained),
 * and "Model Registry" (separate BIST/US/OPT champion/challenger, same dataset/cost/locked OOS,
 * verified artifact/approval/rollback only in later authorized implementation).
 *
 * V6-XPH-0033 (HIGH, originally blocking this task) demanded this module itself perform real
 * market-specific experiments and populate an actual scientific registry -- work no sandboxed
 * session can do. Per owner decision it was retargeted to V6-REL-005 (same destination already
 * carrying V6-XPH-0008/0037/0011's real-market-evidence gate), leaving this task's own scope as
 * what the plan already asks of it here: a pure, tested packaging/validation contract for data
 * that real market-specific work will populate later. This module computes no equity value,
 * calibration score, candidate metric, promotion/rollback decision, or gate result itself -- it
 * only packages and validates already-computed values, exactly like UIX-001 through UIX-004.
 *
 * Reuse, not reimplementation:
 *  - `LearningEngine` ('BIST'|'US'|'OPT') from V6-LRN-001's learning-event-contract.ts -- "Separate
 *    BIST/US/OPT champion/challenger" uses this task's own engine identity, not RiskBudgetEngine.
 *  - `DataProvenance`, `DriftStatus`, `CandidateMetrics`, `ExperimentCompleteness`,
 *    `PromotionResult`, `PromotionDecision`, `RollbackResult`, `RollbackDecision` from V6-LRN-004's
 *    champion-challenger-contract.ts -- the champion/challenger, OOS/calibration and
 *    approval/rollback shapes this task displays are exactly the ones that module already defined
 *    and validated; this module never recomputes a promotion or rollback, only packages the
 *    decision record LRN-004 already produced.
 *  - `FieldState`/`assertNoPlaceholderForUnknownField` from V6-UIX-001's control-center-contract.ts.
 *
 * `ExperimentRunState` fixes UXF-004's own general job/experiment lifecycle verbatim
 * (QUEUED/RUNNING/INCOMPLETE/FAILED/CANCELLED/BLOCKED/DONE_VERIFIED/UNKNOWN -- the same values
 * V6-UIX-004's CloudJobState uses for cloud jobs, defined separately here because this task's
 * experiment/backtest runs are a distinct domain from UIX-004's cloud jobs, not an import of them).
 *
 * Hard invariants:
 *  - `assertNoFakeBacktestFinality`: "actual result provenance, partial/failed distinct" --
 *    `isFinalResult` may only be true while `runState` is DONE_VERIFIED; a partial or failed run
 *    may still show its (partial) equity curve and trades, but may never claim finality.
 *  - `assertAllElevenEvidenceGatesPresent`: UXF-004's own fixed eleven-gate list (data rights,
 *    manifest, leakage, locked OOS, cost, statistics, stress, calibration, comparison,
 *    resource/security, approval) must appear exactly once each, no fewer, no duplicates.
 *  - `assertNoCrossEngineModelRegistryMixing`: "Separate BIST/US/OPT champion/challenger" -- each
 *    engine's registry row may appear at most once (this task's cross-X mixing guard).
 *  - `assertChampionChallengerShareLockedEvidence`: "same dataset/cost/locked OOS" -- when both a
 *    champion and a challenger are present in one engine's row, they must cite the same
 *    `datasetId` and `lockedOosId`.
 *  - `assertNoCrossExperimentMixing`: "failed experiments retained" as their own distinct record,
 *    never merged -- no (engine, candidateId) pair may repeat in experiment history.
 *  - `assertNoPlaceholderForUnknownField` (reused): a field whose state is not
 *    AVAILABLE/EMPTY/DEMO carries null, never a fabricated number -- "UNKNOWN actual values".
 *
 * Pure, in-memory, no filesystem/network/process call. No training run, no real market data pull,
 * no model activation, no promotion/rollback decision, no order/runtime/risk-gate change. No new
 * repository dependency (R44 Recharts remains BENCHMARK_REQUIRED, a separate AUD-001 decision).
 */

import { type FieldState, assertNoPlaceholderForUnknownField } from './control-center-contract.ts'
import type { LearningEngine } from './learning-event-contract.ts'
import type {
  DataProvenance, DriftStatus, CandidateMetrics, ExperimentCompleteness,
  PromotionResult, PromotionDecision, RollbackResult, RollbackDecision,
} from './champion-challenger-contract.ts'

export {
  type FieldState, assertNoPlaceholderForUnknownField,
  type LearningEngine,
  type DataProvenance, type DriftStatus, type CandidateMetrics, type ExperimentCompleteness,
  type PromotionResult, type PromotionDecision, type RollbackResult, type RollbackDecision,
}

const learningEngines: readonly LearningEngine[] = ['BIST', 'US', 'OPT']

/** UXF-004's own general job/experiment lifecycle; "distinct" states, never inferred or merged. */
export type ExperimentRunState = 'QUEUED' | 'RUNNING' | 'INCOMPLETE' | 'FAILED' | 'CANCELLED' | 'BLOCKED' | 'DONE_VERIFIED' | 'UNKNOWN'

const experimentRunStates: readonly ExperimentRunState[] = ['QUEUED', 'RUNNING', 'INCOMPLETE', 'FAILED', 'CANCELLED', 'BLOCKED', 'DONE_VERIFIED', 'UNKNOWN']

function assertState(state: unknown, label: string): void {
  const validStates: readonly FieldState[] = ['LOADING', 'EMPTY', 'UNKNOWN', 'STALE', 'ERROR', 'DISABLED', 'DEMO', 'AVAILABLE']
  if (typeof state !== 'string' || !validStates.includes(state as FieldState)) throw new Error(`invalid ${label} state`)
}

function assertEngine(engine: unknown, label: string): void {
  if (!learningEngines.includes(engine as LearningEngine)) throw new Error(`invalid ${label} engine`)
}

/**
 * Same rule as `assertNoPlaceholderForUnknownField` (a field whose state is not
 * AVAILABLE/EMPTY/DEMO must carry null, never a fabricated value), but for fields whose non-null
 * shape is an object or array (equity curves, trade lists, candidate metrics, decision records)
 * rather than a bare primitive.
 */
function assertNoObjectPlaceholderForUnknownField(label: string, state: FieldState, values: unknown[]): void {
  const allowsValue = state === 'AVAILABLE' || state === 'EMPTY' || state === 'DEMO'
  if (allowsValue) return
  for (const v of values) {
    if (v !== null) throw new Error(`placeholder violation: ${label} state is ${state} but carries a non-null value`)
  }
}

// --- backtest_chart: equity curve, drawdown, trades ------------------------------------------------

export interface EquityPoint {
  at: string
  equity: number
  drawdownPct: number
}

export type TradeSide = 'LONG' | 'SHORT'

export interface TradeMarker {
  at: string
  side: TradeSide
  symbol: string
  pnl: number | null
}

export interface BacktestChartView {
  state: FieldState
  engine: LearningEngine
  runId: string | null
  runState: ExperimentRunState
  dataProvenance: DataProvenance
  equityCurve: EquityPoint[] | null
  trades: TradeMarker[] | null
  maxDrawdownPct: number | null
  costBps: number | null
  /** Only ever true while runState is DONE_VERIFIED. See assertNoFakeBacktestFinality. */
  isFinalResult: boolean
}

/**
 * "Actual result provenance, partial/failed distinct": a run may show its (possibly partial)
 * equity curve and trades while QUEUED/RUNNING/INCOMPLETE/FAILED/CANCELLED/BLOCKED, but may only
 * claim `isFinalResult: true` once `runState` is DONE_VERIFIED -- the backtest-chart counterpart of
 * V6-UIX-004's `assertNoFakeCloudSuccess` ("no artificial 100%"/"no fake success").
 */
export function assertNoFakeBacktestFinality(view: BacktestChartView): void {
  if (view.isFinalResult && view.runState !== 'DONE_VERIFIED') {
    throw new Error('backtest chart: isFinalResult may only be true while runState is DONE_VERIFIED')
  }
}

function validateBacktestChart(v: BacktestChartView): void {
  assertState(v.state, 'backtestChart')
  assertEngine(v.engine, 'backtestChart')
  if (!experimentRunStates.includes(v.runState)) throw new Error('invalid backtestChart.runState')
  assertNoPlaceholderForUnknownField('backtestChart', v.state, [v.runId, v.maxDrawdownPct, v.costBps])
  assertNoObjectPlaceholderForUnknownField('backtestChart', v.state, [v.equityCurve, v.trades])
  assertNoFakeBacktestFinality(v)
}

// --- quant_chart: factor/model evidence, OOS, calibration, the 11 evidence gates --------------------

export const quantEvidenceGateNames = [
  'DATA_RIGHTS', 'MANIFEST', 'LEAKAGE', 'LOCKED_OOS', 'COST', 'STATISTICS',
  'STRESS', 'CALIBRATION', 'COMPARISON', 'RESOURCE_SECURITY', 'APPROVAL',
] as const

export type QuantEvidenceGateName = typeof quantEvidenceGateNames[number]
export type QuantEvidenceGateStatus = 'UNKNOWN' | 'PASS' | 'FAIL'

export interface QuantEvidenceGateView {
  name: QuantEvidenceGateName
  status: QuantEvidenceGateStatus
}

export interface QuantEvidenceView {
  state: FieldState
  engine: LearningEngine
  dataProvenance: DataProvenance
  gates: QuantEvidenceGateView[]
  candidate: CandidateMetrics | null
}

/**
 * UXF-004's own eleven-gate list (data rights through approval) must appear exactly once each --
 * no gate missing, none duplicated, none invented.
 */
export function assertAllElevenEvidenceGatesPresent(gates: QuantEvidenceGateView[]): void {
  const seen = new Set<QuantEvidenceGateName>()
  for (const g of gates) {
    if (!quantEvidenceGateNames.includes(g.name)) throw new Error(`invalid evidence gate name: ${g.name}`)
    if (seen.has(g.name)) throw new Error(`duplicate evidence gate: ${g.name}`)
    seen.add(g.name)
  }
  if (seen.size !== quantEvidenceGateNames.length) {
    const missing = quantEvidenceGateNames.filter(n => !seen.has(n))
    throw new Error(`missing evidence gate(s): ${missing.join(', ')}`)
  }
}

function validateQuantEvidence(v: QuantEvidenceView): void {
  assertState(v.state, 'quantEvidence')
  assertEngine(v.engine, 'quantEvidence')
  assertNoObjectPlaceholderForUnknownField('quantEvidence', v.state, [v.candidate])
  assertAllElevenEvidenceGatesPresent(v.gates)
}

// --- Model Registry: per-engine champion/challenger, approval and rollback -------------------------

export interface ModelRegistryEntryView {
  state: FieldState
  engine: LearningEngine
  datasetId: string | null
  lockedOosId: string | null
  champion: CandidateMetrics | null
  challenger: CandidateMetrics | null
  lastPromotion: PromotionResult | null
  lastRollback: RollbackResult | null
}

/** "Separate BIST/US/OPT champion/challenger": each engine's registry row may appear at most once. */
export function assertNoCrossEngineModelRegistryMixing(entries: ModelRegistryEntryView[]): void {
  const seen = new Set<LearningEngine>()
  for (const e of entries) {
    if (seen.has(e.engine)) throw new Error(`model registry: duplicate entry for engine ${e.engine}`)
    seen.add(e.engine)
  }
}

/** "Same dataset/cost/locked OOS": a champion and challenger compared within one engine must cite the same dataset and locked-OOS reference. */
export function assertChampionChallengerShareLockedEvidence(entry: ModelRegistryEntryView): void {
  if (entry.champion && entry.challenger) {
    if (entry.datasetId === null || entry.lockedOosId === null) {
      throw new Error(`model registry (${entry.engine}): champion/challenger comparison requires datasetId and lockedOosId`)
    }
  }
}

function validateModelRegistryEntry(v: ModelRegistryEntryView): void {
  assertState(v.state, 'modelRegistry')
  assertEngine(v.engine, 'modelRegistry')
  assertNoPlaceholderForUnknownField('modelRegistry', v.state, [v.datasetId, v.lockedOosId])
  assertNoObjectPlaceholderForUnknownField('modelRegistry', v.state, [v.champion, v.challenger, v.lastPromotion, v.lastRollback])
  assertChampionChallengerShareLockedEvidence(v)
}

// --- Experiment history: "deney geçmişi", failed experiments retained -------------------------------

export interface ExperimentHistoryEntryView {
  state: FieldState
  engine: LearningEngine
  candidateId: string | null
  runState: ExperimentRunState
  recordedAt: string | null
  completeness: ExperimentCompleteness | null
}

/** "Failed experiments retained" as their own distinct record: no (engine, candidateId) pair may repeat. */
export function assertNoCrossExperimentMixing(history: ExperimentHistoryEntryView[]): void {
  const seen = new Set<string>()
  for (const h of history) {
    if (h.candidateId === null) continue
    const key = `${h.engine}:${h.candidateId}`
    if (seen.has(key)) throw new Error(`experiment history: duplicate record for ${key}`)
    seen.add(key)
  }
}

function validateExperimentHistoryEntry(v: ExperimentHistoryEntryView): void {
  assertState(v.state, 'experimentHistory')
  assertEngine(v.engine, 'experimentHistory')
  if (!experimentRunStates.includes(v.runState)) throw new Error('invalid experimentHistory.runState')
  assertNoPlaceholderForUnknownField('experimentHistory', v.state, [v.candidateId, v.recordedAt])
  assertNoObjectPlaceholderForUnknownField('experimentHistory', v.state, [v.completeness])
}

// --- Top-level snapshot ------------------------------------------------------------------------------

export interface BacktestLearningSnapshot {
  generatedAt: string
  backtestChart: BacktestChartView
  quantEvidence: QuantEvidenceView
  modelRegistry: ModelRegistryEntryView[]
  experimentHistory: ExperimentHistoryEntryView[]
}

export type BacktestLearningSnapshotInput = Omit<BacktestLearningSnapshot, 'generatedAt'> & { generatedAt: string }

/**
 * Packages the backtest_chart and quant_chart groups, the model registry and the experiment
 * history into one immutable snapshot. Pure validation and packaging only -- never computes an
 * equity value, a calibration score, a promotion/rollback decision, or a gate result itself.
 * Throws on the first structural, fake-finality, missing-gate, cross-engine-mixing, or
 * cross-experiment-mixing violation.
 */
export function buildBacktestLearningSnapshot(input: BacktestLearningSnapshotInput): BacktestLearningSnapshot {
  if (typeof input.generatedAt !== 'string' || Number.isNaN(Date.parse(input.generatedAt))) {
    throw new Error('invalid generatedAt')
  }
  if (!Array.isArray(input.modelRegistry)) throw new Error('invalid modelRegistry')
  if (!Array.isArray(input.experimentHistory)) throw new Error('invalid experimentHistory')

  validateBacktestChart(input.backtestChart)
  validateQuantEvidence(input.quantEvidence)
  input.modelRegistry.forEach(validateModelRegistryEntry)
  assertNoCrossEngineModelRegistryMixing(input.modelRegistry)
  input.experimentHistory.forEach(validateExperimentHistoryEntry)
  assertNoCrossExperimentMixing(input.experimentHistory)

  return {
    generatedAt: input.generatedAt,
    backtestChart: {
      ...input.backtestChart,
      equityCurve: input.backtestChart.equityCurve ? input.backtestChart.equityCurve.map(p => ({ ...p })) : null,
      trades: input.backtestChart.trades ? input.backtestChart.trades.map(t => ({ ...t })) : null,
    },
    quantEvidence: {
      ...input.quantEvidence,
      gates: input.quantEvidence.gates.map(g => ({ ...g })),
      candidate: input.quantEvidence.candidate ? { ...input.quantEvidence.candidate } : null,
    },
    modelRegistry: input.modelRegistry.map(e => ({ ...e })),
    experimentHistory: input.experimentHistory.map(h => ({ ...h })),
  }
}
