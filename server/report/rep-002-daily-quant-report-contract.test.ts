import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  assertExactlyThreeDataHealthEntries, assertNoDuplicateSignalVetoEntries,
  assertRiskSnapshotCoversAllEngines, assertExactlyThreeTelemetrySummaries,
  assertNoDuplicateEvCalibrationEntries, assertRetryHistoryConsistent,
  assertNoBlockingFindingOmitted, buildDailyQuantReportSnapshot,
  type DataHealthEntry, type SignalVetoEntry, type RiskBudgetSnapshot,
  type EngineTelemetrySummary, type EvCalibrationEntry, type CloudJobAttemptHistory,
  type CloudJobView, type OpenFindingSummary, type DailyQuantReportSnapshotInput,
} from '../../shared/daily-quant-report-contract.ts'

// --- fixtures ------------------------------------------------------------------------------------

function dataHealth(): DataHealthEntry[] {
  return (['BIST', 'US_EQUITY', 'US_OPTIONS'] as const).map(engine => ({
    engine,
    feed: { engine, state: 'AVAILABLE', lastObservedAt: '2026-12-24T18:00:00Z', ageSeconds: 5 },
    coverage: { status: 'FULL', totalSessions: 1, missingSessions: 0, reason: null },
  }))
}

function signalVeto(): SignalVetoEntry[] {
  return [{
    engine: 'BIST', instrumentId: 'AKBNK',
    decision: {
      action: 'NO_TRADE', confidence: 0, noTradeReason: ['HARD_VETO_HALT'],
      hardVeto: { verdict: 'HALT', reasons: ['DATA_STALE'] },
      evDecision: 'ABSTAIN',
      portfolioFit: { verdict: 'UNSUITABLE', reasons: ['NOT_EVALUATED_HARD_VETO_FIRST'] },
    },
  }]
}

function riskSnapshot(): RiskBudgetSnapshot {
  return {
    status: 'READY', reasons: [],
    pools: [{ id: 'P1', currency: 'TRY', availableCapital: 100, availableRisk: 10 }],
    engines: (['BIST', 'US_EQUITY', 'US_OPTIONS'] as const).map(engine => ({
      engine, poolId: 'P1', currency: 'TRY' as const, mode: 'PAPER' as const,
      capitalAllocation: 10, riskBudget: 1, availableCapital: 90, availableRisk: 9,
    })),
  }
}

function telemetry(): EngineTelemetrySummary[] {
  return (['BIST', 'US_EQUITY', 'US_OPTIONS'] as const).map(engine => ({
    engine, envelopeCount: 1, dataClasses: ['PAPER'], latestComputedAt: '2026-12-24T18:00:00Z',
  }))
}

function evCalibration(): EvCalibrationEntry[] {
  return [{
    engine: 'BIST', candidateId: 'C1',
    metrics: { candidateId: 'C1', brier: 0.2, logLoss: 0.5, ece: 0.05, netEvAfterCosts: 1.2, driftStatus: 'STABLE' },
    completeness: { finished: true, status: 'complete', reservedSelected: 'OOS1' },
  }]
}

function cloudJob(overrides: Partial<CloudJobView>): CloudJobView {
  return {
    state: 'AVAILABLE', jobId: 'JOB-1', jobState: 'QUEUED', queuePosition: 1,
    progressVerified: null, progressTotal: null, incomplete: null, errorMessage: null,
    finalArtifactRef: null, lastSuccessAt: null, quotaRemaining: 10, retentionExpiresAt: null,
    source: 'synthetic-fixture',
    ...overrides,
  }
}

function openFindings(): OpenFindingSummary[] {
  return [{ id: 'V6-XPH-0019', title: 'Parçalı bulut sonuçları', severity: 'MEDIUM', blocking: false, status: 'OPEN', targetTaskId: 'V6-REP-002' }]
}

function baseInput(overrides: Partial<DailyQuantReportSnapshotInput> = {}): DailyQuantReportSnapshotInput {
  return {
    generatedAt: '2026-12-24T18:00:00Z',
    dataHealth: dataHealth(),
    signalVeto: signalVeto(),
    riskPortfolio: riskSnapshot(),
    pnl: [],
    modelContribution: telemetry(),
    evCalibration: evCalibration(),
    cloudJobs: [],
    resources: [],
    openFindings: openFindings(),
    surfacedFindingIds: ['V6-XPH-0019'],
    ...overrides,
  }
}

// --- assertExactlyThreeDataHealthEntries ----------------------------------------------------------

test('assertExactlyThreeDataHealthEntries accepts exactly three distinct engines', () => {
  assert.doesNotThrow(() => assertExactlyThreeDataHealthEntries(dataHealth()))
})

test('assertExactlyThreeDataHealthEntries rejects a missing engine', () => {
  assert.throws(() => assertExactlyThreeDataHealthEntries(dataHealth().slice(0, 2)), /expected 3 data-health entries/)
})

test('assertExactlyThreeDataHealthEntries rejects a duplicate engine', () => {
  const entries = dataHealth()
  entries[2] = { ...entries[0] }
  assert.throws(() => assertExactlyThreeDataHealthEntries(entries), /duplicate data-health entry/)
})

// --- assertNoDuplicateSignalVetoEntries -----------------------------------------------------------

test('assertNoDuplicateSignalVetoEntries accepts unique (engine, instrumentId) pairs', () => {
  assert.doesNotThrow(() => assertNoDuplicateSignalVetoEntries(signalVeto()))
})

test('assertNoDuplicateSignalVetoEntries rejects a duplicate pair', () => {
  const entries = [...signalVeto(), ...signalVeto()]
  assert.throws(() => assertNoDuplicateSignalVetoEntries(entries), /duplicate signal\/veto entry/)
})

// --- assertRiskSnapshotCoversAllEngines ------------------------------------------------------------

test('assertRiskSnapshotCoversAllEngines accepts a snapshot covering all three engines', () => {
  assert.doesNotThrow(() => assertRiskSnapshotCoversAllEngines(riskSnapshot()))
})

test('assertRiskSnapshotCoversAllEngines rejects a missing engine row', () => {
  const snap = riskSnapshot()
  snap.engines = snap.engines.slice(0, 2)
  assert.throws(() => assertRiskSnapshotCoversAllEngines(snap), /missing risk-budget row/)
})

test('assertRiskSnapshotCoversAllEngines rejects a duplicate engine row', () => {
  const snap = riskSnapshot()
  snap.engines.push({ ...snap.engines[0] })
  assert.throws(() => assertRiskSnapshotCoversAllEngines(snap), /duplicate risk-budget row/)
})

// --- assertExactlyThreeTelemetrySummaries ----------------------------------------------------------

test('assertExactlyThreeTelemetrySummaries accepts exactly three distinct engines', () => {
  assert.doesNotThrow(() => assertExactlyThreeTelemetrySummaries(telemetry()))
})

test('assertExactlyThreeTelemetrySummaries rejects a missing engine', () => {
  assert.throws(() => assertExactlyThreeTelemetrySummaries(telemetry().slice(0, 1)), /expected 3 telemetry summaries/)
})

// --- assertNoDuplicateEvCalibrationEntries ---------------------------------------------------------

test('assertNoDuplicateEvCalibrationEntries accepts unique (engine, candidateId) pairs', () => {
  assert.doesNotThrow(() => assertNoDuplicateEvCalibrationEntries(evCalibration()))
})

test('assertNoDuplicateEvCalibrationEntries rejects a duplicate pair', () => {
  const entries = [...evCalibration(), ...evCalibration()]
  assert.throws(() => assertNoDuplicateEvCalibrationEntries(entries), /duplicate EV\/calibration entry/)
})

// --- assertRetryHistoryConsistent: V6-XPH-0019's own retest_plan -----------------------------------
// "UIX-004/REP-002 sentetik incomplete, timeout, failed, retry, complete."

test('assertRetryHistoryConsistent accepts the full synthetic incomplete -> timeout(failed) -> retry -> complete sequence', () => {
  const history: CloudJobAttemptHistory = {
    jobId: 'JOB-SYN-1',
    attempts: [
      // attempt 1: runs, comes back incomplete (partial progress, no fake success)
      { attempt: 1, observedAt: '2026-12-24T10:00:00Z', job: cloudJob({ jobId: 'JOB-SYN-1', jobState: 'INCOMPLETE', progressVerified: 40, progressTotal: 100, incomplete: true }) },
      // attempt 2: retried, times out -> surfaced as FAILED with a timeout errorMessage (no distinct TIMEOUT state in the fixed lifecycle)
      { attempt: 2, observedAt: '2026-12-24T11:00:00Z', job: cloudJob({ jobId: 'JOB-SYN-1', jobState: 'FAILED', progressVerified: 70, progressTotal: 100, errorMessage: 'TIMEOUT: hosted job exceeded 6h hard limit' }) },
      // attempt 3: retried again, completes and verifies in full
      { attempt: 3, observedAt: '2026-12-24T12:00:00Z', job: cloudJob({ jobId: 'JOB-SYN-1', jobState: 'DONE_VERIFIED', progressVerified: 100, progressTotal: 100, finalArtifactRef: 'artifact://JOB-SYN-1/result.json', lastSuccessAt: '2026-12-24T12:00:00Z' }) },
    ],
  }
  assert.doesNotThrow(() => assertRetryHistoryConsistent(history))
})

test('assertRetryHistoryConsistent rejects an attempt following a DONE_VERIFIED attempt', () => {
  const history: CloudJobAttemptHistory = {
    jobId: 'JOB-SYN-2',
    attempts: [
      { attempt: 1, observedAt: '2026-12-24T10:00:00Z', job: cloudJob({ jobId: 'JOB-SYN-2', jobState: 'DONE_VERIFIED', progressVerified: 10, progressTotal: 10, finalArtifactRef: 'artifact://x', lastSuccessAt: '2026-12-24T10:00:00Z' }) },
      { attempt: 2, observedAt: '2026-12-24T11:00:00Z', job: cloudJob({ jobId: 'JOB-SYN-2', jobState: 'QUEUED' }) },
    ],
  }
  assert.throws(() => assertRetryHistoryConsistent(history), /no attempt may follow a DONE_VERIFIED attempt/)
})

test('assertRetryHistoryConsistent rejects a retry after a still-in-flight (RUNNING) attempt', () => {
  const history: CloudJobAttemptHistory = {
    jobId: 'JOB-SYN-3',
    attempts: [
      { attempt: 1, observedAt: '2026-12-24T10:00:00Z', job: cloudJob({ jobId: 'JOB-SYN-3', jobState: 'RUNNING' }) },
      { attempt: 2, observedAt: '2026-12-24T11:00:00Z', job: cloudJob({ jobId: 'JOB-SYN-3', jobState: 'QUEUED' }) },
    ],
  }
  assert.throws(() => assertRetryHistoryConsistent(history), /is not retriable/)
})

test('assertRetryHistoryConsistent rejects out-of-order attempt numbers', () => {
  const history: CloudJobAttemptHistory = {
    jobId: 'JOB-SYN-4',
    attempts: [
      { attempt: 1, observedAt: '2026-12-24T10:00:00Z', job: cloudJob({ jobId: 'JOB-SYN-4', jobState: 'INCOMPLETE' }) },
      { attempt: 3, observedAt: '2026-12-24T11:00:00Z', job: cloudJob({ jobId: 'JOB-SYN-4', jobState: 'QUEUED' }) },
    ],
  }
  assert.throws(() => assertRetryHistoryConsistent(history), /strictly increasing/)
})

test('assertRetryHistoryConsistent rejects a mismatched jobId within one history', () => {
  const history: CloudJobAttemptHistory = {
    jobId: 'JOB-SYN-5',
    attempts: [{ attempt: 1, observedAt: '2026-12-24T10:00:00Z', job: cloudJob({ jobId: 'OTHER-JOB', jobState: 'QUEUED' }) }],
  }
  assert.throws(() => assertRetryHistoryConsistent(history), /job.jobId must match history.jobId/)
})

test('assertRetryHistoryConsistent rejects a fake-success attempt (delegates to assertNoFakeCloudSuccess)', () => {
  const history: CloudJobAttemptHistory = {
    jobId: 'JOB-SYN-6',
    attempts: [{ attempt: 1, observedAt: '2026-12-24T10:00:00Z', job: cloudJob({ jobId: 'JOB-SYN-6', jobState: 'RUNNING', progressVerified: 10, progressTotal: 10 }) }],
  }
  assert.throws(() => assertRetryHistoryConsistent(history), /no artificial 100%/)
})

test('assertRetryHistoryConsistent rejects an empty attempt list', () => {
  assert.throws(() => assertRetryHistoryConsistent({ jobId: 'JOB-SYN-7', attempts: [] }), /at least one attempt/)
})

// --- assertNoBlockingFindingOmitted -----------------------------------------------------------------

test('assertNoBlockingFindingOmitted accepts a non-blocking finding left unsurfaced', () => {
  assert.doesNotThrow(() => assertNoBlockingFindingOmitted(openFindings(), []))
})

test('assertNoBlockingFindingOmitted rejects a live blocking finding omitted from surfacedIds', () => {
  const findings: OpenFindingSummary[] = [{ id: 'V6-XPH-9999', title: 'x', severity: 'HIGH', blocking: true, status: 'OPEN', targetTaskId: 'V6-REP-002' }]
  assert.throws(() => assertNoBlockingFindingOmitted(findings, []), /blocking finding omitted/)
})

test('assertNoBlockingFindingOmitted accepts a CLOSED blocking finding left unsurfaced', () => {
  const findings: OpenFindingSummary[] = [{ id: 'V6-XPH-9998', title: 'x', severity: 'HIGH', blocking: true, status: 'CLOSED', targetTaskId: 'V6-REP-002' }]
  assert.doesNotThrow(() => assertNoBlockingFindingOmitted(findings, []))
})

// --- buildDailyQuantReportSnapshot -------------------------------------------------------------------

test('buildDailyQuantReportSnapshot builds a full valid snapshot end-to-end', () => {
  const snap = buildDailyQuantReportSnapshot(baseInput())
  assert.equal(snap.generatedAt, '2026-12-24T18:00:00Z')
  assert.equal(snap.dataHealth.length, 3)
  assert.equal(snap.openFindings[0].id, 'V6-XPH-0019')
})

test('buildDailyQuantReportSnapshot rejects invalid generatedAt', () => {
  assert.throws(() => buildDailyQuantReportSnapshot(baseInput({ generatedAt: 'not-a-date' })), /invalid generatedAt/)
})

test('buildDailyQuantReportSnapshot propagates PnL cross-engine bucket mixing guard', () => {
  const input = baseInput({
    pnl: [
      { engine: 'BIST', dataClass: 'REAL', count: 1, realizedCount: 1, returnScope: 'GROSS_ONLY' },
      { engine: 'BIST', dataClass: 'REAL', count: 1, realizedCount: 1, returnScope: 'GROSS_ONLY' },
    ],
  })
  assert.throws(() => buildDailyQuantReportSnapshot(input), /duplicate REAL bucket/)
})

test('buildDailyQuantReportSnapshot propagates the synthetic cloud retry-history check', () => {
  const input = baseInput({
    cloudJobs: [{
      jobId: 'JOB-BAD',
      attempts: [
        { attempt: 1, observedAt: '2026-12-24T10:00:00Z', job: cloudJob({ jobId: 'JOB-BAD', jobState: 'DONE_VERIFIED', progressVerified: 1, progressTotal: 1, finalArtifactRef: 'artifact://x', lastSuccessAt: '2026-12-24T10:00:00Z' }) },
        { attempt: 2, observedAt: '2026-12-24T11:00:00Z', job: cloudJob({ jobId: 'JOB-BAD', jobState: 'QUEUED' }) },
      ],
    }],
  })
  assert.throws(() => buildDailyQuantReportSnapshot(input), /no attempt may follow a DONE_VERIFIED attempt/)
})

test('buildDailyQuantReportSnapshot accepts the full synthetic V6-XPH-0019 retry sequence embedded in a real snapshot', () => {
  const input = baseInput({
    cloudJobs: [{
      jobId: 'JOB-SYN-OK',
      attempts: [
        { attempt: 1, observedAt: '2026-12-24T10:00:00Z', job: cloudJob({ jobId: 'JOB-SYN-OK', jobState: 'INCOMPLETE', progressVerified: 40, progressTotal: 100, incomplete: true }) },
        { attempt: 2, observedAt: '2026-12-24T11:00:00Z', job: cloudJob({ jobId: 'JOB-SYN-OK', jobState: 'FAILED', progressVerified: 70, progressTotal: 100, errorMessage: 'TIMEOUT: exceeded 6h hard limit' }) },
        { attempt: 3, observedAt: '2026-12-24T12:00:00Z', job: cloudJob({ jobId: 'JOB-SYN-OK', jobState: 'DONE_VERIFIED', progressVerified: 100, progressTotal: 100, finalArtifactRef: 'artifact://JOB-SYN-OK/result.json', lastSuccessAt: '2026-12-24T12:00:00Z' }) },
      ],
    }],
  })
  const snap = buildDailyQuantReportSnapshot(input)
  assert.equal(snap.cloudJobs[0].attempts.length, 3)
  assert.equal(snap.cloudJobs[0].attempts[2].job.jobState, 'DONE_VERIFIED')
})

test('buildDailyQuantReportSnapshot rejects a blocking finding omitted from surfacedFindingIds', () => {
  const input = baseInput({
    openFindings: [{ id: 'V6-XPH-9997', title: 'x', severity: 'CRITICAL', blocking: true, status: 'OPEN', targetTaskId: 'V6-REP-002' }],
    surfacedFindingIds: [],
  })
  assert.throws(() => buildDailyQuantReportSnapshot(input), /blocking finding omitted/)
})

test('buildDailyQuantReportSnapshot returns a deep copy (mutating input after build does not affect the result)', () => {
  const input = baseInput()
  const snap = buildDailyQuantReportSnapshot(input)
  input.dataHealth[0].feed.ageSeconds = 999
  input.openFindings[0].title = 'mutated'
  assert.notEqual(snap.dataHealth[0].feed.ageSeconds, 999)
  assert.notEqual(snap.openFindings[0].title, 'mutated')
})
