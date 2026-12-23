import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildSystemReportSnapshot,
  assertNoHealthScoreWithoutInputs,
  assertNoGreenMotionWithoutMeasuredFlow,
  type SystemReportSnapshotInput,
  type HealthView,
  type SystemMapView,
  type SystemMapEdge,
  type ReportChartView,
  type ManualControlsInput,
} from '../../shared/system-report-contract.ts'

function emptyHealth(overrides: Partial<HealthView> = {}): HealthView {
  return { state: 'EMPTY', measuredAt: null, score: null, inputs: [], ...overrides }
}

function emptySystemMap(overrides: Partial<SystemMapView> = {}): SystemMapView {
  return { state: 'EMPTY', scenario: 'OFFLINE', nodes: [], edges: [], ...overrides }
}

function emptyReportChart(overrides: Partial<ReportChartView> = {}): ReportChartView {
  return { state: 'EMPTY', dailyHeatmap: null, performance: null, returnType: 'UNKNOWN', units: null, ...overrides }
}

function emptyManualControls(overrides: Partial<ManualControlsInput> = {}): ManualControlsInput {
  return {
    manualTrade: { state: 'EMPTY', symbol: null, market: null, direction: null, quantity: null, price: null, idempotencyKey: null, pendingCandidate: false },
    manualCommit: { state: 'EMPTY', provenance: null },
    personalTracking: { state: 'EMPTY', note: null },
    riskDraft: { state: 'EMPTY', proposedChange: null },
    protection: { state: 'EMPTY', sessionId: null },
    connections: { state: 'EMPTY', provider: null, masked: false },
    backup: { state: 'EMPTY', manifestVerified: false },
    killSwitch: { state: 'EMPTY', engaged: false, blocksNewEntries: false, positionMonitoringContinues: true },
    notification: { state: 'EMPTY', consent: false, target: null, deliveryState: 'UNKNOWN', retryCount: null },
    ...overrides,
  }
}

function baseInput(overrides: Partial<SystemReportSnapshotInput> = {}): SystemReportSnapshotInput {
  return {
    generatedAt: '2026-12-24T12:00:00.000Z',
    health: emptyHealth(),
    systemMap: emptySystemMap(),
    reportChart: emptyReportChart(),
    manualControls: emptyManualControls(),
    ...overrides,
  }
}

// --- happy path ---

test('packages a clean empty snapshot', () => {
  const snap = buildSystemReportSnapshot(baseInput())
  assert.equal(snap.health.score, null)
  assert.equal(snap.systemMap.scenario, 'OFFLINE')
  assert.equal(snap.manualControls.manualCommit.isLive, false)
})

test('rejects invalid generatedAt', () => {
  assert.throws(() => buildSystemReportSnapshot(baseInput({ generatedAt: 'nope' })), /invalid generatedAt/)
})

// --- health ---

test('health: score with defined inputs passes', () => {
  assert.doesNotThrow(() => assertNoHealthScoreWithoutInputs(emptyHealth({ score: 0.9, inputs: ['cpu', 'latency'] })))
})

test('health: score without inputs throws', () => {
  assert.throws(() => assertNoHealthScoreWithoutInputs(emptyHealth({ score: 0.9, inputs: [] })), /requires at least one defined input/)
})

test('health: null score without inputs passes (unknown stays unknown)', () => {
  assert.doesNotThrow(() => assertNoHealthScoreWithoutInputs(emptyHealth({ score: null, inputs: [] })))
})

test('end-to-end: AVAILABLE health with score but no inputs is rejected', () => {
  assert.throws(() => buildSystemReportSnapshot(baseInput({
    health: emptyHealth({ state: 'AVAILABLE', measuredAt: '2026-12-24T00:00:00.000Z', score: 0.5, inputs: [] }),
  })), /requires at least one defined input/)
})

test('end-to-end: AVAILABLE health with score and inputs passes', () => {
  const snap = buildSystemReportSnapshot(baseInput({
    health: emptyHealth({ state: 'AVAILABLE', measuredAt: '2026-12-24T00:00:00.000Z', score: 0.5, inputs: ['cpu'] }),
  }))
  assert.equal(snap.health.score, 0.5)
})

test('placeholder: STALE health carrying measuredAt throws', () => {
  assert.throws(() => buildSystemReportSnapshot(baseInput({
    health: emptyHealth({ state: 'STALE', measuredAt: '2026-12-24T00:00:00.000Z' }),
  })), /placeholder violation: health/)
})

// --- system map ---

function node(id: string, status: 'DATA' | 'BLOCKED' | 'UNKNOWN' = 'DATA'): { id: string; label: string; status: typeof status } {
  return { id, label: id, status }
}
function edge(from: string, to: string, overrides: Partial<SystemMapEdge> = {}): SystemMapEdge {
  return { from, to, animated: false, measuredFlow: false, ...overrides }
}

test('system map: animated edge with measured flow passes', () => {
  assert.doesNotThrow(() => assertNoGreenMotionWithoutMeasuredFlow([edge('a', 'b', { animated: true, measuredFlow: true })]))
})

test('system map: animated edge without measured flow throws', () => {
  assert.throws(() => assertNoGreenMotionWithoutMeasuredFlow([edge('a', 'b', { animated: true, measuredFlow: false })]), /may not animate without measured flow/)
})

test('system map: non-animated edge without measured flow passes', () => {
  assert.doesNotThrow(() => assertNoGreenMotionWithoutMeasuredFlow([edge('a', 'b', { animated: false, measuredFlow: false })]))
})

test('rejects invalid scenario', () => {
  assert.throws(() => buildSystemReportSnapshot(baseInput({
    systemMap: emptySystemMap({ scenario: 'CRISIS' as any }),
  })), /invalid systemMap.scenario/)
})

test('system map: edge referencing unknown node throws', () => {
  assert.throws(() => buildSystemReportSnapshot(baseInput({
    systemMap: emptySystemMap({ state: 'AVAILABLE', scenario: 'NORMAL', nodes: [node('a')], edges: [edge('a', 'b')] }),
  })), /edge references unknown node/)
})

test('end-to-end: animated edge without measured flow is rejected', () => {
  assert.throws(() => buildSystemReportSnapshot(baseInput({
    systemMap: emptySystemMap({ state: 'AVAILABLE', scenario: 'NORMAL', nodes: [node('a'), node('b')], edges: [edge('a', 'b', { animated: true, measuredFlow: false })] }),
  })), /may not animate without measured flow/)
})

test('end-to-end: DEMO scenario with animated+measured edge passes', () => {
  const snap = buildSystemReportSnapshot(baseInput({
    systemMap: emptySystemMap({ state: 'DEMO', scenario: 'DEMO', nodes: [node('a'), node('b', 'BLOCKED')], edges: [edge('a', 'b', { animated: true, measuredFlow: true })] }),
  }))
  assert.equal(snap.systemMap.edges[0].animated, true)
})

// --- report chart ---

test('rejects invalid returnType', () => {
  assert.throws(() => buildSystemReportSnapshot(baseInput({
    reportChart: emptyReportChart({ returnType: 'ARBITRARY' as any }),
  })), /invalid reportChart.returnType/)
})

test('report chart: UNKNOWN returnType with data throws', () => {
  assert.throws(() => buildSystemReportSnapshot(baseInput({
    reportChart: emptyReportChart({ state: 'AVAILABLE', returnType: 'UNKNOWN', dailyHeatmap: [{ date: '2026-12-01', returnValue: 1 }] }),
  })), /measured return type is required/)
})

test('report chart: NET returnType with data passes', () => {
  const snap = buildSystemReportSnapshot(baseInput({
    reportChart: emptyReportChart({ state: 'AVAILABLE', returnType: 'NET', units: 'pct', dailyHeatmap: [{ date: '2026-12-01', returnValue: 1.2 }], performance: [{ periodLabel: 'Dec', returnValue: 3.1, comparisonLabel: 'BIST100', comparisonValue: 2.0 }] }),
  }))
  assert.equal(snap.reportChart.dailyHeatmap?.length, 1)
})

test('placeholder: ERROR reportChart carrying dailyHeatmap throws', () => {
  assert.throws(() => buildSystemReportSnapshot(baseInput({
    reportChart: emptyReportChart({ state: 'ERROR', returnType: 'NET', dailyHeatmap: [{ date: '2026-12-01', returnValue: 1 }] }),
  })), /placeholder violation: reportChart/)
})

// --- manual controls: hardcoded safety fields ---

test('manualCommit: isLive and brokerOrderPlaced are always false regardless of state', () => {
  const snap = buildSystemReportSnapshot(baseInput({
    manualControls: emptyManualControls({ manualCommit: { state: 'AVAILABLE', provenance: 'server-validated' } }),
  }))
  assert.equal(snap.manualControls.manualCommit.isLive, false)
  assert.equal(snap.manualControls.manualCommit.brokerOrderPlaced, false)
})

test('personalTracking: isTrade false, remoteWriteDenied true always', () => {
  const snap = buildSystemReportSnapshot(baseInput({
    manualControls: emptyManualControls({ personalTracking: { state: 'AVAILABLE', note: 'watching AAPL' } }),
  }))
  assert.equal(snap.manualControls.personalTracking.isTrade, false)
  assert.equal(snap.manualControls.personalTracking.remoteWriteDenied, true)
})

test('riskDraft: isDraft true, appliedSilently false always', () => {
  const snap = buildSystemReportSnapshot(baseInput({
    manualControls: emptyManualControls({ riskDraft: { state: 'AVAILABLE', proposedChange: 'lower max position size' } }),
  }))
  assert.equal(snap.manualControls.riskDraft.isDraft, true)
  assert.equal(snap.manualControls.riskDraft.appliedSilently, false)
})

test('connections: liveAuthorization always false', () => {
  const snap = buildSystemReportSnapshot(baseInput({
    manualControls: emptyManualControls({ connections: { state: 'AVAILABLE', provider: 'ibkr', masked: true } }),
  }))
  assert.equal(snap.manualControls.connections.liveAuthorization, false)
})

test('backup: actualFileWrite always false', () => {
  const snap = buildSystemReportSnapshot(baseInput({
    manualControls: emptyManualControls({ backup: { state: 'AVAILABLE', manifestVerified: true } }),
  }))
  assert.equal(snap.manualControls.backup.actualFileWrite, false)
})

test('notification: actualDispatch always false', () => {
  const snap = buildSystemReportSnapshot(baseInput({
    manualControls: emptyManualControls({ notification: { state: 'AVAILABLE', consent: true, target: 'telegram:123', deliveryState: 'PENDING', retryCount: 0 } }),
  }))
  assert.equal(snap.manualControls.notification.actualDispatch, false)
})

// --- manual trade ---

test('manual trade: positive finite quantity/price passes', () => {
  const snap = buildSystemReportSnapshot(baseInput({
    manualControls: emptyManualControls({
      manualTrade: { state: 'AVAILABLE', symbol: 'AAPL', market: 'US_EQUITY', direction: 'BUY', quantity: 10, price: 150.5, idempotencyKey: 'k-1', pendingCandidate: true },
    }),
  }))
  assert.equal(snap.manualControls.manualTrade.pendingCandidate, true)
})

test('manual trade: non-positive quantity throws', () => {
  assert.throws(() => buildSystemReportSnapshot(baseInput({
    manualControls: emptyManualControls({
      manualTrade: { state: 'AVAILABLE', symbol: 'AAPL', market: 'US_EQUITY', direction: 'BUY', quantity: 0, price: 150.5, idempotencyKey: 'k-1', pendingCandidate: true },
    }),
  })), /quantity must be a positive finite number/)
})

test('manual trade: non-finite price throws', () => {
  assert.throws(() => buildSystemReportSnapshot(baseInput({
    manualControls: emptyManualControls({
      manualTrade: { state: 'AVAILABLE', symbol: 'AAPL', market: 'US_EQUITY', direction: 'BUY', quantity: 10, price: Infinity, idempotencyKey: 'k-1', pendingCandidate: true },
    }),
  })), /price must be a positive finite number/)
})

test('placeholder: DISABLED manualTrade carrying symbol throws', () => {
  assert.throws(() => buildSystemReportSnapshot(baseInput({
    manualControls: emptyManualControls({
      manualTrade: { state: 'DISABLED', symbol: 'AAPL', market: null, direction: null, quantity: null, price: null, idempotencyKey: null, pendingCandidate: false },
    }),
  })), /placeholder violation: manualTrade/)
})

// --- kill switch ---

test('kill switch: engaged with blocksNewEntries and monitoring continuing passes', () => {
  const snap = buildSystemReportSnapshot(baseInput({
    manualControls: emptyManualControls({ killSwitch: { state: 'AVAILABLE', engaged: true, blocksNewEntries: true, positionMonitoringContinues: true } }),
  }))
  assert.equal(snap.manualControls.killSwitch.autoLiquidation, false)
})

test('kill switch: engaged without blocksNewEntries throws', () => {
  assert.throws(() => buildSystemReportSnapshot(baseInput({
    manualControls: emptyManualControls({ killSwitch: { state: 'AVAILABLE', engaged: true, blocksNewEntries: false, positionMonitoringContinues: true } }),
  })), /must block new automatic entries/)
})

test('kill switch: engaged without positionMonitoringContinues throws', () => {
  assert.throws(() => buildSystemReportSnapshot(baseInput({
    manualControls: emptyManualControls({ killSwitch: { state: 'AVAILABLE', engaged: true, blocksNewEntries: true, positionMonitoringContinues: false } }),
  })), /must not stop position monitoring/)
})

test('kill switch: not engaged needs neither flag', () => {
  assert.doesNotThrow(() => buildSystemReportSnapshot(baseInput({
    manualControls: emptyManualControls({ killSwitch: { state: 'AVAILABLE', engaged: false, blocksNewEntries: false, positionMonitoringContinues: true } }),
  })))
})

// --- notification delivery state ---

test('rejects invalid notification.deliveryState', () => {
  assert.throws(() => buildSystemReportSnapshot(baseInput({
    manualControls: emptyManualControls({ notification: { state: 'AVAILABLE', consent: true, target: 'x', deliveryState: 'DELIVERED' as any, retryCount: 0 } }),
  })), /invalid notification.deliveryState/)
})

// --- immutability ---

test('immutability: mutating returned systemMap arrays does not affect source input', () => {
  const nodes = [node('a'), node('b')]
  const edges = [edge('a', 'b')]
  const input = baseInput({ systemMap: emptySystemMap({ state: 'AVAILABLE', scenario: 'NORMAL', nodes, edges }) })
  const snap = buildSystemReportSnapshot(input)
  snap.systemMap.nodes.push(node('c'))
  snap.systemMap.edges.push(edge('b', 'a'))
  assert.equal(nodes.length, 2)
  assert.equal(edges.length, 1)
})

test('immutability: mutating returned health.inputs does not affect source input', () => {
  const inputs = ['cpu']
  const input = baseInput({ health: emptyHealth({ state: 'AVAILABLE', score: 0.5, inputs }) })
  const snap = buildSystemReportSnapshot(input)
  snap.health.inputs.push('memory')
  assert.equal(inputs.length, 1)
})

test('immutability: mutating returned reportChart arrays does not affect source input', () => {
  const dailyHeatmap = [{ date: '2026-12-01', returnValue: 1 }]
  const input = baseInput({ reportChart: emptyReportChart({ state: 'AVAILABLE', returnType: 'NET', dailyHeatmap }) })
  const snap = buildSystemReportSnapshot(input)
  snap.reportChart.dailyHeatmap?.push({ date: '2026-12-02', returnValue: 2 })
  assert.equal(dailyHeatmap.length, 1)
})
