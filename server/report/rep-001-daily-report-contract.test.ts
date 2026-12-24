import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  v5BistReportType, v5BistSchemaVersion, quantReportType, quantSchemaVersion,
  assertV5ReportUnmodified, assertExactlyThreeEngineSections, assertNoCrossEngineTradeBucketMixing,
  assertHolidayCoverageConsistent, buildDailyReportEnvelope,
} from '../../shared/daily-report-contract.ts'
import type { EngineQuantSection, DailyReportEnvelopeInput, V5BistReportBody } from '../../shared/daily-report-contract.ts'
import { riskBudgetEngines } from '../../shared/risk-budget.ts'

const v5Report: V5BistReportBody = { report_type: v5BistReportType, schema_version: v5BistSchemaVersion, day: '2026-12-24', summary: { candidates: 3 } }

function fullSection(engine: EngineQuantSection['engine']): EngineQuantSection {
  return {
    engine,
    sessionCoverage: { status: 'FULL', totalSessions: 1, missingSessions: 0, reason: null },
    feed: { engine, state: 'AVAILABLE', lastObservedAt: '2026-12-24T18:00:00Z', ageSeconds: 5 },
    tradeBuckets: [
      { engine, dataClass: 'SIMULATED', count: 4, realizedCount: null, returnScope: 'NOT_APPLICABLE' },
      { engine, dataClass: 'PAPER', count: 2, realizedCount: null, returnScope: 'NOT_APPLICABLE' },
    ],
  }
}

function threeFullSections(): EngineQuantSection[] {
  return riskBudgetEngines.map(fullSection)
}

function baseInput(): DailyReportEnvelopeInput {
  return { v5BistReport: v5Report, generatedAt: '2026-12-24T18:05:00Z', engines: threeFullSections() }
}

test('assertV5ReportUnmodified accepts the exact existing V5 report_type/schema_version', () => {
  assert.doesNotThrow(() => assertV5ReportUnmodified(v5Report))
})

test('assertV5ReportUnmodified rejects a changed report_type', () => {
  assert.throws(() => assertV5ReportUnmodified({ ...v5Report, report_type: 'something_else' }), /report_type changed/)
})

test('assertV5ReportUnmodified rejects a changed schema_version', () => {
  assert.throws(() => assertV5ReportUnmodified({ ...v5Report, schema_version: 3 }), /schema_version changed/)
})

test('assertExactlyThreeEngineSections accepts the full fixed set', () => {
  assert.doesNotThrow(() => assertExactlyThreeEngineSections(threeFullSections()))
})

test('assertExactlyThreeEngineSections rejects a missing engine (wrong count)', () => {
  const sections = threeFullSections().slice(0, 2)
  assert.throws(() => assertExactlyThreeEngineSections(sections), /expected 3 engine sections/)
})

test('assertExactlyThreeEngineSections rejects a duplicate engine', () => {
  const sections = [fullSection('BIST'), fullSection('BIST'), fullSection('US_EQUITY')]
  assert.throws(() => assertExactlyThreeEngineSections(sections), /duplicate engine section/)
})

test('assertExactlyThreeEngineSections rejects an extra, unknown-count set', () => {
  const sections = [...threeFullSections(), fullSection('BIST')]
  assert.throws(() => assertExactlyThreeEngineSections(sections), /expected 3 engine sections/)
})

test('assertNoCrossEngineTradeBucketMixing rejects a bucket whose engine does not match its section', () => {
  const section = fullSection('BIST')
  section.tradeBuckets = [{ engine: 'US_EQUITY', dataClass: 'SIMULATED', count: 1, realizedCount: null, returnScope: 'NOT_APPLICABLE' }]
  assert.throws(() => assertNoCrossEngineTradeBucketMixing([section]), /engine mismatch/)
})

test('assertNoCrossEngineTradeBucketMixing rejects a duplicate dataClass bucket for one engine — the sim/PAPER separation guard', () => {
  const section = fullSection('BIST')
  section.tradeBuckets = [
    { engine: 'BIST', dataClass: 'PAPER', count: 2, realizedCount: null, returnScope: 'NOT_APPLICABLE' },
    { engine: 'BIST', dataClass: 'PAPER', count: 3, realizedCount: null, returnScope: 'NOT_APPLICABLE' },
  ]
  assert.throws(() => assertNoCrossEngineTradeBucketMixing([section]), /duplicate PAPER bucket/)
})

test('assertNoCrossEngineTradeBucketMixing rejects realizedCount on a non-REAL bucket', () => {
  const section = fullSection('BIST')
  section.tradeBuckets = [{ engine: 'BIST', dataClass: 'SIMULATED', count: 1, realizedCount: 1, returnScope: 'NOT_APPLICABLE' }]
  assert.throws(() => assertNoCrossEngineTradeBucketMixing([section]), /realizedCount must be null/)
})

test('assertNoCrossEngineTradeBucketMixing accepts a REAL bucket with a realizedCount', () => {
  const section = fullSection('BIST')
  section.tradeBuckets = [{ engine: 'BIST', dataClass: 'REAL', count: 2, realizedCount: 2, returnScope: 'GROSS_ONLY' }]
  assert.doesNotThrow(() => assertNoCrossEngineTradeBucketMixing([section]))
})

test('assertNoCrossEngineTradeBucketMixing accepts a REAL bucket declaring NET returnScope', () => {
  const section = fullSection('BIST')
  section.tradeBuckets = [{ engine: 'BIST', dataClass: 'REAL', count: 2, realizedCount: 2, returnScope: 'NET' }]
  assert.doesNotThrow(() => assertNoCrossEngineTradeBucketMixing([section]))
})

test('assertNoCrossEngineTradeBucketMixing rejects returnScope on a non-REAL bucket — V6-XPH-0004 gross/net guard', () => {
  const section = fullSection('BIST')
  section.tradeBuckets = [{ engine: 'BIST', dataClass: 'PAPER', count: 1, realizedCount: null, returnScope: 'GROSS_ONLY' }]
  assert.throws(() => assertNoCrossEngineTradeBucketMixing([section]), /returnScope must be NOT_APPLICABLE/)
})

test('assertNoCrossEngineTradeBucketMixing rejects a REAL bucket with no declared returnScope — V6-XPH-0004 gross/net guard', () => {
  const section = fullSection('BIST')
  section.tradeBuckets = [{ engine: 'BIST', dataClass: 'REAL', count: 2, realizedCount: 2, returnScope: 'NOT_APPLICABLE' }]
  assert.throws(() => assertNoCrossEngineTradeBucketMixing([section]), /must declare GROSS_ONLY or NET/)
})

test('assertNoCrossEngineTradeBucketMixing rejects a negative trade count', () => {
  const section = fullSection('BIST')
  section.tradeBuckets = [{ engine: 'BIST', dataClass: 'PAPER', count: -1, realizedCount: null, returnScope: 'NOT_APPLICABLE' }]
  assert.throws(() => assertNoCrossEngineTradeBucketMixing([section]), /negative trade count/)
})

test('assertHolidayCoverageConsistent accepts a HOLIDAY session with no trade entries', () => {
  const section = fullSection('BIST')
  section.sessionCoverage = { status: 'HOLIDAY', totalSessions: null, missingSessions: null, reason: 'Resmi tatil' }
  section.tradeBuckets = []
  assert.doesNotThrow(() => assertHolidayCoverageConsistent(section))
})

test('assertHolidayCoverageConsistent rejects a HOLIDAY session carrying trade entries', () => {
  const section = fullSection('BIST')
  section.sessionCoverage = { status: 'HOLIDAY', totalSessions: null, missingSessions: null, reason: 'Resmi tatil' }
  assert.throws(() => assertHolidayCoverageConsistent(section), /holiday session cannot carry trade entries/)
})

test('assertHolidayCoverageConsistent accepts a well-formed PARTIAL coverage', () => {
  const section = fullSection('BIST')
  section.sessionCoverage = { status: 'PARTIAL', totalSessions: 5, missingSessions: 2, reason: 'Feed kesintisi' }
  assert.doesNotThrow(() => assertHolidayCoverageConsistent(section))
})

test('assertHolidayCoverageConsistent rejects PARTIAL coverage without explicit totals', () => {
  const section = fullSection('BIST')
  section.sessionCoverage = { status: 'PARTIAL', totalSessions: null, missingSessions: 2, reason: null }
  assert.throws(() => assertHolidayCoverageConsistent(section), /requires explicit totals/)
})

test('assertHolidayCoverageConsistent rejects PARTIAL coverage where missing >= total', () => {
  const section = fullSection('BIST')
  section.sessionCoverage = { status: 'PARTIAL', totalSessions: 3, missingSessions: 3, reason: null }
  assert.throws(() => assertHolidayCoverageConsistent(section), /0 < missing < total/)
})

test('assertHolidayCoverageConsistent rejects PARTIAL coverage where missing is zero', () => {
  const section = fullSection('BIST')
  section.sessionCoverage = { status: 'PARTIAL', totalSessions: 3, missingSessions: 0, reason: null }
  assert.throws(() => assertHolidayCoverageConsistent(section), /0 < missing < total/)
})

test('assertHolidayCoverageConsistent rejects FULL coverage with a nonzero missing count', () => {
  const section = fullSection('BIST')
  section.sessionCoverage = { status: 'FULL', totalSessions: 3, missingSessions: 1, reason: null }
  assert.throws(() => assertHolidayCoverageConsistent(section), /zero missing sessions/)
})

test('assertHolidayCoverageConsistent accepts UNKNOWN coverage without further constraint', () => {
  const section = fullSection('BIST')
  section.sessionCoverage = { status: 'UNKNOWN', totalSessions: null, missingSessions: null, reason: null }
  assert.doesNotThrow(() => assertHolidayCoverageConsistent(section))
})

test('buildDailyReportEnvelope packages the untouched V5 body and a versioned quant_report', () => {
  const envelope = buildDailyReportEnvelope(baseInput())
  assert.deepEqual(envelope.v5_bist_report, v5Report)
  assert.equal(envelope.quant_report.report_type, quantReportType)
  assert.equal(envelope.quant_report.schema_version, quantSchemaVersion)
  assert.equal(envelope.quant_report.engines.length, 3)
})

test('buildDailyReportEnvelope rejects when the V5 body was changed', () => {
  const input = baseInput()
  input.v5BistReport = { ...input.v5BistReport, schema_version: 99 }
  assert.throws(() => buildDailyReportEnvelope(input), /schema_version changed/)
})

test('buildDailyReportEnvelope rejects a missing engine section', () => {
  const input = baseInput()
  input.engines = input.engines.slice(0, 2)
  assert.throws(() => buildDailyReportEnvelope(input), /expected 3 engine sections/)
})

test('buildDailyReportEnvelope rejects a cross-engine trade-bucket violation', () => {
  const input = baseInput()
  input.engines[0].tradeBuckets.push({ engine: input.engines[0].engine, dataClass: 'PAPER', count: 1, realizedCount: null, returnScope: 'NOT_APPLICABLE' })
  assert.throws(() => buildDailyReportEnvelope(input), /duplicate PAPER bucket/)
})

test('buildDailyReportEnvelope rejects a holiday/partial-coverage violation', () => {
  const input = baseInput()
  input.engines[0].sessionCoverage = { status: 'HOLIDAY', totalSessions: null, missingSessions: null, reason: 'Tatil' }
  assert.throws(() => buildDailyReportEnvelope(input), /holiday session cannot carry trade entries/)
})

test('buildDailyReportEnvelope returns a deep copy, not the caller\'s own objects', () => {
  const input = baseInput()
  const envelope = buildDailyReportEnvelope(input)
  input.engines[0].tradeBuckets[0].count = 999
  assert.notEqual(envelope.quant_report.engines[0].tradeBuckets[0].count, 999)
})
