/**
 * V6-REP-002 — "Günlük Quant raporu" (Phase 21, V6-REP). Second task of the phase.
 *
 * Master Plan p.40 scope: "Günlük veri sağlığı, sinyal/veto, risk/portföy, PnL, model katkısı,
 * EV/kalibrasyon, drift, cloud iş/deney, kaynak/kota ve açık proje bulguları." (Daily data health,
 * signal/veto, risk/portfolio, PnL, model contribution, EV/calibration, drift, cloud job/
 * experiment, resource/quota, and open project findings.) TASK_REGISTER.json's own acceptance
 * text: "Parçalar, incomplete/failed, kapasite ve kaynak gerekçesi raporu."
 *
 * This is a pure, deterministic, in-memory packaging/validation contract, same discipline as every
 * other V6-UIX/V6-REP module: it computes no score, risk figure, PnL, model metric, drift
 * classification, cloud-job progress, or finding of its own -- it only packages and validates
 * values already produced elsewhere, reusing their types directly rather than redefining them:
 *  - data health: `FeedStatusEntry`/`SessionCoverage` (V6-REP-001's daily-report-contract.ts)
 *  - signal/veto: `VetoPriorityDecisionResult`/`OrcAction` (V6-ORC-003's
 *    veto-priority-decision-contract.ts)
 *  - risk/portfolio: `RiskBudgetSnapshot` (shared/risk-budget.ts)
 *  - PnL: `TradeDataBucket`/`assertNoCrossEngineTradeBucketMixing` (V6-REP-001, re-imported and
 *    re-applied verbatim -- "sim/PAPER ayrı" is the same guarantee here)
 *  - model contribution: `EngineTelemetrySummary` (V6-ORC-001's orchestrator-score-contract.ts)
 *  - EV/calibration/drift: `CandidateMetrics` (already carries `driftStatus`) and
 *    `ExperimentCompleteness` (V6-LRN-004's champion-challenger-contract.ts, re-exported through
 *    V6-UIX-005's backtest-learning-contract.ts)
 *  - cloud job/resource/quota: `CloudJobView`/`ResourceUsageView`/`assertNoFakeCloudSuccess`/
 *    `assertNoProcessScopeMixing` (V6-UIX-004's cloud-resource-contract.ts, re-imported and
 *    re-applied verbatim)
 *
 * V6-XPH-0019 ("Parçalı bulut sonuçlarının UI ve rapor görünümü", MEDIUM, non-blocking) targets
 * this task (retargeted here from V6-UIX-004 at V6-UIX phase close, V6-ADR-0058/V6-CHG-0032). Its
 * own retest_plan is explicit and, unlike every other carried-forward finding in this project,
 * asks for *synthetic* evidence only: "UIX-004/REP-002 sentetik incomplete, timeout, failed,
 * retry, complete." That is achievable in this sandboxed session -- no live broker/market/browser
 * access is required, only a deterministic state-machine proof. `CloudJobAttemptHistory` and
 * `assertRetryHistoryConsistent` below are exactly that proof: a synthetic, ordered sequence of
 * `CloudJobView` snapshots (each one individually passed through V6-UIX-004's own
 * `assertNoFakeCloudSuccess`, never re-implemented) that must monotonically increase its
 * `attempt` number, may retry (start a fresh QUEUED attempt) after INCOMPLETE/FAILED/CANCELLED/
 * BLOCKED, and must treat DONE_VERIFIED as terminal -- no attempt may follow it. The accompanying
 * test file exercises exactly the five named states (incomplete, timeout-as-FAILED, failed, retry,
 * complete) as one concrete synthetic history. This resolves V6-XPH-0019's own acceptance text
 * with real (if synthetic, as its own plan calls for) evidence, so it is CLOSED/VERIFIED by this
 * task rather than retargeted again.
 *
 * "açık proje bulguları" (open project findings): `OpenFindingSummary` packages the small set of
 * cross-phase-register fields a daily report would surface (id/title/severity/blocking/status/
 * target). `assertNoBlockingFindingOmitted` is the one new structural guard this task adds: any
 * finding in the day's full finding set that is OPEN/IN_PROGRESS/VALIDATING/REOPENED *and*
 * blocking must appear in what the report actually surfaces -- a daily report can never silently
 * drop a live blocker, mirroring this whole project's "no silent unresolved candidate" discipline
 * (docs/v6/REPO_REVIEW_PROTOCOL.md) at the reporting layer.
 *
 * Pure, in-memory, no filesystem/network/process call. No runtime wiring, no order, no risk-gate
 * change, no activation, no new repository dependency, no real broker/market/cloud-provider
 * connection. Paper Only, 0 TL.
 */

import { riskBudgetEngines, type RiskBudgetEngine, type RiskBudgetSnapshot } from './risk-budget.ts'
import type { TradeDataClass } from './trade-data-privacy.ts'
import type { FeedStatusEntry, SessionCoverage, TradeDataBucket } from './daily-report-contract.ts'
import { assertNoCrossEngineTradeBucketMixing } from './daily-report-contract.ts'
import type { OrcAction, VetoPriorityDecisionResult } from './veto-priority-decision-contract.ts'
import type { EngineTelemetrySummary } from './orchestrator-score-contract.ts'
import type { CandidateMetrics, ExperimentCompleteness } from './backtest-learning-contract.ts'
import {
  type FieldState, type CloudJobState, type ProcessScope, type CloudJobView, type ResourceUsageView,
  assertNoFakeCloudSuccess, assertNoProcessScopeMixing,
} from './cloud-resource-contract.ts'

export type EngineId = RiskBudgetEngine

export { type FieldState, type CloudJobState, type ProcessScope, type OrcAction }
export type { TradeDataClass, FeedStatusEntry, SessionCoverage, TradeDataBucket, RiskBudgetSnapshot,
  VetoPriorityDecisionResult, EngineTelemetrySummary, CandidateMetrics, ExperimentCompleteness,
  CloudJobView, ResourceUsageView }

// --- Günlük veri sağlığı (data health) ----------------------------------------------------------

export interface DataHealthEntry {
  engine: EngineId
  feed: FeedStatusEntry
  coverage: SessionCoverage
}

export function assertExactlyThreeDataHealthEntries(entries: DataHealthEntry[]): void {
  if (entries.length !== riskBudgetEngines.length)
    throw new Error(`expected ${riskBudgetEngines.length} data-health entries, got ${entries.length}`)
  const seen = new Set<EngineId>()
  for (const entry of entries) {
    if (seen.has(entry.engine)) throw new Error(`duplicate data-health entry: ${entry.engine}`)
    seen.add(entry.engine)
  }
}

// --- Sinyal/veto (signal/veto) -------------------------------------------------------------------

export interface SignalVetoEntry {
  engine: EngineId
  instrumentId: string
  decision: VetoPriorityDecisionResult
}

/** One decision per (engine, instrumentId) -- the signal/veto counterpart of every other V6 task's
 * cross-X "no duplicate record" guard. */
export function assertNoDuplicateSignalVetoEntries(entries: SignalVetoEntry[]): void {
  const seen = new Set<string>()
  for (const entry of entries) {
    const key = `${entry.engine}:${entry.instrumentId}`
    if (seen.has(key)) throw new Error(`duplicate signal/veto entry for ${key}`)
    seen.add(key)
  }
}

// --- Risk/portföy (risk/portfolio) ---------------------------------------------------------------

/** "üç motor": shared/risk-budget.ts's own RiskBudgetSnapshot already carries one row per engine in
 * its `engines` array -- this just verifies the day's snapshot covers the full fixed set, without
 * recomputing any budget figure. */
export function assertRiskSnapshotCoversAllEngines(snapshot: RiskBudgetSnapshot): void {
  const seen = new Set<EngineId>()
  for (const row of snapshot.engines) {
    if (seen.has(row.engine)) throw new Error(`duplicate risk-budget row for engine: ${row.engine}`)
    seen.add(row.engine)
  }
  for (const engine of riskBudgetEngines) {
    if (!seen.has(engine)) throw new Error(`missing risk-budget row for engine: ${engine}`)
  }
}

// --- Model katkısı (model contribution) ----------------------------------------------------------

export function assertExactlyThreeTelemetrySummaries(summaries: EngineTelemetrySummary[]): void {
  if (summaries.length !== riskBudgetEngines.length)
    throw new Error(`expected ${riskBudgetEngines.length} telemetry summaries, got ${summaries.length}`)
  const seen = new Set<EngineId>()
  for (const summary of summaries) {
    if (seen.has(summary.engine)) throw new Error(`duplicate telemetry summary: ${summary.engine}`)
    seen.add(summary.engine)
  }
}

// --- EV/kalibrasyon ve drift (EV/calibration and drift) ------------------------------------------

export interface EvCalibrationEntry {
  engine: EngineId
  candidateId: string
  metrics: CandidateMetrics
  completeness: ExperimentCompleteness
}

/** "failed experiments retained" as their own distinct record: no (engine, candidateId) pair may
 * repeat -- this task's own copy of V6-UIX-005's `assertNoCrossExperimentMixing` discipline, over
 * this task's own (metrics + completeness) shape rather than UIX-005's history-entry shape. */
export function assertNoDuplicateEvCalibrationEntries(entries: EvCalibrationEntry[]): void {
  const seen = new Set<string>()
  for (const entry of entries) {
    const key = `${entry.engine}:${entry.candidateId}`
    if (seen.has(key)) throw new Error(`duplicate EV/calibration entry for ${key}`)
    seen.add(key)
  }
}

// --- Cloud iş/deney ve kaynak/kota (cloud job/experiment and resource/quota) ---------------------
// V6-XPH-0019's own retest mechanism: see the module doc comment above.

/** One attempt of a single logical cloud job's lifecycle. `attempt` is 1-based and strictly
 * increasing within a history; `observedAt` is this attempt's own timestamp, not the job's. */
export interface CloudJobAttempt {
  attempt: number
  observedAt: string
  job: CloudJobView
}

export interface CloudJobAttemptHistory {
  jobId: string
  attempts: CloudJobAttempt[]
}

const RETRIABLE_STATES: readonly CloudJobState[] = ['INCOMPLETE', 'FAILED', 'CANCELLED', 'BLOCKED']

/**
 * "sentetik incomplete, timeout, failed, retry, complete" (V6-XPH-0019's own retest_plan): a
 * synthetic cloud-job history must (1) number its attempts 1, 2, 3, ... in strict order, (2) pass
 * every individual attempt's job view through `assertNoFakeCloudSuccess` unchanged, (3) only start
 * a new attempt after one of the four retriable terminal-but-not-final states (INCOMPLETE, FAILED,
 * CANCELLED, BLOCKED) -- a RUNNING or QUEUED attempt is still in flight and cannot be followed by
 * another attempt, and (4) never place any attempt after a DONE_VERIFIED one: once a job truly
 * completes, retrying it is not a thing this history can represent.
 */
export function assertRetryHistoryConsistent(history: CloudJobAttemptHistory): void {
  const { attempts } = history
  if (attempts.length === 0) throw new Error('cloud job attempt history must have at least one attempt')
  let previousState: CloudJobState | null = null
  attempts.forEach((entry, index) => {
    if (entry.attempt !== index + 1) throw new Error(`attempt numbers must be 1-based and strictly increasing (got ${entry.attempt} at index ${index})`)
    if (entry.job.jobId !== history.jobId) throw new Error(`attempt ${entry.attempt}: job.jobId must match history.jobId`)
    assertNoFakeCloudSuccess(entry.job)
    if (previousState === 'DONE_VERIFIED') throw new Error(`attempt ${entry.attempt}: no attempt may follow a DONE_VERIFIED attempt`)
    if (previousState !== null && !RETRIABLE_STATES.includes(previousState))
      throw new Error(`attempt ${entry.attempt}: previous attempt's state (${previousState}) is not retriable`)
    previousState = entry.job.jobState
  })
}

// --- Açık proje bulguları (open project findings) ------------------------------------------------

export type OpenFindingStatus = 'OPEN' | 'IN_PROGRESS' | 'VALIDATING' | 'REOPENED' | 'CLOSED' | 'DEFERRED' | 'WAIVED'

export interface OpenFindingSummary {
  id: string
  title: string
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
  blocking: boolean
  status: OpenFindingStatus
  targetTaskId: string
}

const LIVE_STATUSES: readonly OpenFindingStatus[] = ['OPEN', 'IN_PROGRESS', 'VALIDATING', 'REOPENED']

/**
 * "no silent unresolved candidate" (docs/v6/REPO_REVIEW_PROTOCOL.md's own discipline) applied to
 * daily reporting: every finding that is both live (OPEN/IN_PROGRESS/VALIDATING/REOPENED) and
 * blocking in `allFindings` must have its id present in `surfacedIds` -- a daily report can never
 * quietly drop a live blocker from what it shows.
 */
export function assertNoBlockingFindingOmitted(allFindings: OpenFindingSummary[], surfacedIds: string[]): void {
  const surfaced = new Set(surfacedIds)
  for (const finding of allFindings) {
    if (finding.blocking && LIVE_STATUSES.includes(finding.status) && !surfaced.has(finding.id)) {
      throw new Error(`blocking finding omitted from daily report: ${finding.id}`)
    }
  }
}

// --- Full daily quant report snapshot ------------------------------------------------------------

export interface DailyQuantReportSnapshot {
  generatedAt: string
  dataHealth: DataHealthEntry[]
  signalVeto: SignalVetoEntry[]
  riskPortfolio: RiskBudgetSnapshot
  pnl: TradeDataBucket[]
  modelContribution: EngineTelemetrySummary[]
  evCalibration: EvCalibrationEntry[]
  cloudJobs: CloudJobAttemptHistory[]
  resources: ResourceUsageView[]
  openFindings: OpenFindingSummary[]
  surfacedFindingIds: string[]
}

export type DailyQuantReportSnapshotInput = Omit<DailyQuantReportSnapshot, 'generatedAt'> & { generatedAt: string }

export function buildDailyQuantReportSnapshot(input: DailyQuantReportSnapshotInput): DailyQuantReportSnapshot {
  if (typeof input.generatedAt !== 'string' || Number.isNaN(Date.parse(input.generatedAt))) {
    throw new Error('invalid generatedAt')
  }
  assertExactlyThreeDataHealthEntries(input.dataHealth)
  assertNoDuplicateSignalVetoEntries(input.signalVeto)
  assertRiskSnapshotCoversAllEngines(input.riskPortfolio)
  assertNoCrossEngineTradeBucketMixing(
    riskBudgetEngines.map(engine => ({
      engine,
      sessionCoverage: { status: 'UNKNOWN', totalSessions: null, missingSessions: null, reason: null },
      feed: { engine, state: 'UNKNOWN', lastObservedAt: null, ageSeconds: null },
      tradeBuckets: input.pnl.filter(bucket => bucket.engine === engine),
    }))
  )
  assertExactlyThreeTelemetrySummaries(input.modelContribution)
  assertNoDuplicateEvCalibrationEntries(input.evCalibration)
  input.cloudJobs.forEach(assertRetryHistoryConsistent)
  assertNoProcessScopeMixing(input.resources)
  assertNoBlockingFindingOmitted(input.openFindings, input.surfacedFindingIds)

  return {
    generatedAt: input.generatedAt,
    dataHealth: input.dataHealth.map(entry => ({ ...entry, feed: { ...entry.feed }, coverage: { ...entry.coverage } })),
    signalVeto: input.signalVeto.map(entry => ({ ...entry })),
    riskPortfolio: { ...input.riskPortfolio, pools: input.riskPortfolio.pools.map(p => ({ ...p })), engines: input.riskPortfolio.engines.map(e => ({ ...e })) },
    pnl: input.pnl.map(bucket => ({ ...bucket })),
    modelContribution: input.modelContribution.map(summary => ({ ...summary, dataClasses: [...summary.dataClasses] })),
    evCalibration: input.evCalibration.map(entry => ({ ...entry, metrics: { ...entry.metrics }, completeness: { ...entry.completeness } })),
    cloudJobs: input.cloudJobs.map(history => ({ jobId: history.jobId, attempts: history.attempts.map(a => ({ ...a, job: { ...a.job } })) })),
    resources: input.resources.map(resource => ({ ...resource })),
    openFindings: input.openFindings.map(finding => ({ ...finding })),
    surfacedFindingIds: [...input.surfacedFindingIds],
  }
}
