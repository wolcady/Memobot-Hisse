/**
 * V6-REP-001 — "MD/JSON sözleşmesi"
 *
 * Master Plan scope: "V5 mevcut günlük kapanış MD/JSON sözleşmesi korunur; sürümlü QUANT
 * alanı, üç motor, feed ve sim/PAPER ayrı, holiday/partial coverage."
 *
 * This module does not touch, re-derive, or re-emit server/report/content.ts's existing
 * `buildReport`/`markdownReport` output (report_type "memobot_bist_daily_v1", schema_version 2).
 * It only packages that already-accepted V5 BIST report body alongside a new, separately
 * versioned "quant_report" field covering all three engines (BIST/US_EQUITY/US_OPTIONS,
 * shared/risk-budget.ts's own `riskBudgetEngines`), and validates the structural guarantees
 * the plan line calls for. No report content (counts, PnL, scores) is computed here — only
 * packaged/validated, the same discipline every other V6-UIX/V6-ORC contract module follows.
 *
 * V6-XPH-0004 (MEDIUM, non-blocking, AFFECTS this task) notes that server/us/closing-report.ts's
 * existing US paper-order scope is explicitly "gross USD, not net account PnL" for its last-50
 * local orders. This module makes that gross/net distinction a structural, never-defaulted field
 * on every REAL trade bucket (`returnScope`), so the quant_report can never silently imply net
 * PnL where only gross is known. The finding's own retest_plan calls for live frozen-fixture and
 * Gmail-idempotency evidence spanning REP-001 and REP-005 — that live verification is out of this
 * sandboxed session's reach and is carried forward with the finding, left OPEN/non-blocking.
 */

import { riskBudgetEngines, type RiskBudgetEngine } from './risk-budget.ts'
import type { TradeDataClass } from './trade-data-privacy.ts'
import type { FieldState } from './control-center-contract.ts'

export type EngineId = RiskBudgetEngine

export const v5BistReportType = 'memobot_bist_daily_v1' as const
export const v5BistSchemaVersion = 2 as const

export const quantReportType = 'memobot_quant_daily_v1' as const
export const quantSchemaVersion = 1 as const

/** "holiday/partial coverage": a session's reporting coverage is always one of these four,
 * never inferred, never left to a numeric placeholder. */
export type SessionCoverageStatus = 'FULL' | 'PARTIAL' | 'HOLIDAY' | 'UNKNOWN'

export interface SessionCoverage {
  status: SessionCoverageStatus
  /** Required (non-null) only when status is FULL or PARTIAL. */
  totalSessions: number | null
  /** Required (non-null) only when status is FULL or PARTIAL. */
  missingSessions: number | null
  /** Free-text note, e.g. the holiday name or the reason coverage is partial. */
  reason: string | null
}

export interface FeedStatusEntry {
  engine: EngineId
  state: FieldState
  lastObservedAt: string | null
  ageSeconds: number | null
}

/** "gross/net kapsamı açık" (V6-XPH-0004): a REAL bucket's realizedCount is always tagged with
 * whether it is gross or net of fees/costs — never left to be assumed either way. GROSS_ONLY is
 * the known V5 US-engine state today (server/us/closing-report.ts's own documented scope). */
export type ReturnScope = 'GROSS_ONLY' | 'NET' | 'NOT_APPLICABLE'

/** "sim/PAPER ayrı": one bucket per (engine, dataClass) pair — never merged, never duplicated.
 * realizedCount/returnScope are REAL-only concepts; they must be null/NOT_APPLICABLE for
 * SIMULATED/INDICATIVE/PAPER/UNKNOWN. */
export interface TradeDataBucket {
  engine: EngineId
  dataClass: TradeDataClass
  count: number
  realizedCount: number | null
  returnScope: ReturnScope
}

export interface EngineQuantSection {
  engine: EngineId
  sessionCoverage: SessionCoverage
  feed: FeedStatusEntry
  tradeBuckets: TradeDataBucket[]
}

export interface QuantReportSection {
  report_type: typeof quantReportType
  schema_version: typeof quantSchemaVersion
  generatedAt: string
  engines: EngineQuantSection[]
}

export interface V5BistReportBody {
  report_type: string
  schema_version: number
  [key: string]: unknown
}

export interface DailyReportEnvelopeInput {
  v5BistReport: V5BistReportBody
  generatedAt: string
  engines: EngineQuantSection[]
}

export interface DailyReportEnvelope {
  v5_bist_report: V5BistReportBody
  quant_report: QuantReportSection
}

/** "V5 mevcut ... sözleşmesi korunur": this module never repackages, renames, or changes the
 * shape of the already-accepted V5 BIST report body — it only verifies the caller handed in
 * the same report_type/schema_version server/report/content.ts already emits, then passes the
 * whole body through untouched. */
export function assertV5ReportUnmodified(report: V5BistReportBody): void {
  if (report.report_type !== v5BistReportType)
    throw new Error(`v5 report_type changed: expected "${v5BistReportType}", got "${report.report_type}"`)
  if (report.schema_version !== v5BistSchemaVersion)
    throw new Error(`v5 schema_version changed: expected ${v5BistSchemaVersion}, got ${report.schema_version}`)
}

/** "üç motor": exactly one section per engine, the full fixed set, no duplicates, no omissions. */
export function assertExactlyThreeEngineSections(engines: EngineQuantSection[]): void {
  if (engines.length !== riskBudgetEngines.length)
    throw new Error(`expected ${riskBudgetEngines.length} engine sections, got ${engines.length}`)
  const seen = new Set<EngineId>()
  for (const section of engines) {
    if (seen.has(section.engine)) throw new Error(`duplicate engine section: ${section.engine}`)
    seen.add(section.engine)
  }
  for (const engine of riskBudgetEngines) {
    if (!seen.has(engine)) throw new Error(`missing engine section: ${engine}`)
  }
}

/** "sim/PAPER ayrı": at most one bucket per dataClass per engine, each bucket's engine must
 * match its owning section, and realizedCount is REAL-only. */
export function assertNoCrossEngineTradeBucketMixing(engines: EngineQuantSection[]): void {
  for (const section of engines) {
    const seenClasses = new Set<TradeDataClass>()
    for (const bucket of section.tradeBuckets) {
      if (bucket.engine !== section.engine)
        throw new Error(`trade bucket engine mismatch: section ${section.engine}, bucket ${bucket.engine}`)
      if (seenClasses.has(bucket.dataClass))
        throw new Error(`duplicate ${bucket.dataClass} bucket for engine ${section.engine}`)
      seenClasses.add(bucket.dataClass)
      if (bucket.dataClass !== 'REAL' && bucket.realizedCount !== null)
        throw new Error(`realizedCount must be null for non-REAL bucket (${section.engine}/${bucket.dataClass})`)
      if (bucket.dataClass !== 'REAL' && bucket.returnScope !== 'NOT_APPLICABLE')
        throw new Error(`returnScope must be NOT_APPLICABLE for non-REAL bucket (${section.engine}/${bucket.dataClass})`)
      if (bucket.dataClass === 'REAL' && bucket.returnScope === 'NOT_APPLICABLE')
        throw new Error(`REAL bucket must declare GROSS_ONLY or NET returnScope (${section.engine})`)
      if (bucket.count < 0) throw new Error(`negative trade count for ${section.engine}/${bucket.dataClass}`)
    }
  }
}

/** "holiday/partial coverage": the three coverage states are structurally distinct — a HOLIDAY
 * session can carry no trade entries at all; a PARTIAL session must declare a non-trivial
 * missing/total split; a FULL session must declare zero missing (when totals are given). */
export function assertHolidayCoverageConsistent(section: EngineQuantSection): void {
  const { sessionCoverage: coverage, tradeBuckets, engine } = section
  if (coverage.status === 'HOLIDAY') {
    if (tradeBuckets.some(bucket => bucket.count > 0))
      throw new Error(`holiday session cannot carry trade entries (${engine})`)
  }
  if (coverage.status === 'PARTIAL') {
    if (coverage.totalSessions === null || coverage.missingSessions === null)
      throw new Error(`partial coverage requires explicit totals (${engine})`)
    if (!(coverage.missingSessions > 0 && coverage.missingSessions < coverage.totalSessions))
      throw new Error(`partial coverage must have 0 < missing < total (${engine})`)
  }
  if (coverage.status === 'FULL' && coverage.missingSessions !== null && coverage.missingSessions !== 0)
    throw new Error(`full coverage must declare zero missing sessions when totals are given (${engine})`)
}

export function buildDailyReportEnvelope(input: DailyReportEnvelopeInput): DailyReportEnvelope {
  assertV5ReportUnmodified(input.v5BistReport)
  assertExactlyThreeEngineSections(input.engines)
  assertNoCrossEngineTradeBucketMixing(input.engines)
  for (const section of input.engines) assertHolidayCoverageConsistent(section)
  return {
    v5_bist_report: input.v5BistReport,
    quant_report: {
      report_type: quantReportType,
      schema_version: quantSchemaVersion,
      generatedAt: input.generatedAt,
      engines: input.engines.map(section => ({
        engine: section.engine,
        sessionCoverage: { ...section.sessionCoverage },
        feed: { ...section.feed },
        tradeBuckets: section.tradeBuckets.map(bucket => ({ ...bucket })),
      })),
    },
  }
}
