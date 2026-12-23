import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildBacktestLearningSnapshot,
  assertNoFakeBacktestFinality,
  assertAllElevenEvidenceGatesPresent,
  assertNoCrossEngineModelRegistryMixing,
  assertChampionChallengerShareLockedEvidence,
  assertNoCrossExperimentMixing,
  quantEvidenceGateNames,
  type BacktestLearningSnapshotInput,
  type BacktestChartView,
  type QuantEvidenceView,
  type QuantEvidenceGateView,
  type ModelRegistryEntryView,
  type ExperimentHistoryEntryView,
  type CandidateMetrics,
} from '../../shared/backtest-learning-contract.ts'

function emptyBacktestChart(overrides: Partial<BacktestChartView> = {}): BacktestChartView {
  return {
    state: 'EMPTY', engine: 'BIST', runId: null, runState: 'UNKNOWN', dataProvenance: 'SYNTHETIC_OR_UNAVAILABLE',
    equityCurve: null, trades: null, maxDrawdownPct: null, costBps: null, isFinalResult: false,
    ...overrides,
  }
}

function allGates(status: QuantEvidenceGateView['status'] = 'UNKNOWN'): QuantEvidenceGateView[] {
  return quantEvidenceGateNames.map(name => ({ name, status }))
}

function emptyQuantEvidence(overrides: Partial<QuantEvidenceView> = {}): QuantEvidenceView {
  return {
    state: 'EMPTY', engine: 'BIST', dataProvenance: 'SYNTHETIC_OR_UNAVAILABLE', gates: allGates(), candidate: null,
    ...overrides,
  }
}

function baseInput(overrides: Partial<BacktestLearningSnapshotInput> = {}): BacktestLearningSnapshotInput {
  return {
    generatedAt: '2026-12-24T12:00:00.000Z',
    backtestChart: emptyBacktestChart(),
    quantEvidence: emptyQuantEvidence(),
    modelRegistry: [],
    experimentHistory: [],
    ...overrides,
  }
}

const metrics = (overrides: Partial<CandidateMetrics> = {}): CandidateMetrics => ({
  candidateId: 'cand-1', brier: 0.1, logLoss: 0.2, ece: 0.05, netEvAfterCosts: 1.5, driftStatus: 'STABLE',
  ...overrides,
})

// --- happy paths ---

test('packages a clean empty snapshot', () => {
  const snap = buildBacktestLearningSnapshot(baseInput())
  assert.equal(snap.backtestChart.runState, 'UNKNOWN')
  assert.equal(snap.quantEvidence.gates.length, 11)
  assert.equal(snap.modelRegistry.length, 0)
  assert.equal(snap.experimentHistory.length, 0)
})

test('packages a DONE_VERIFIED final backtest result', () => {
  const snap = buildBacktestLearningSnapshot(baseInput({
    backtestChart: emptyBacktestChart({
      state: 'AVAILABLE', engine: 'US', runId: 'run-1', runState: 'DONE_VERIFIED', dataProvenance: 'REAL_AUTHORIZED_SNAPSHOT',
      equityCurve: [{ at: '2026-01-01T00:00:00.000Z', equity: 100, drawdownPct: 0 }],
      trades: [{ at: '2026-01-01T00:00:00.000Z', side: 'LONG', symbol: 'AAPL', pnl: 1.2 }],
      maxDrawdownPct: 5, costBps: 10, isFinalResult: true,
    }),
  }))
  assert.equal(snap.backtestChart.isFinalResult, true)
  assert.equal(snap.backtestChart.equityCurve?.length, 1)
})

// --- rejects invalid top-level input ---

test('rejects invalid generatedAt', () => {
  assert.throws(() => buildBacktestLearningSnapshot(baseInput({ generatedAt: 'nope' })), /invalid generatedAt/)
})

test('rejects invalid field state', () => {
  assert.throws(() => buildBacktestLearningSnapshot(baseInput({
    backtestChart: emptyBacktestChart({ state: 'HEALTHY' as any }),
  })), /invalid backtestChart state/)
})

test('rejects invalid engine', () => {
  assert.throws(() => buildBacktestLearningSnapshot(baseInput({
    backtestChart: emptyBacktestChart({ engine: 'CRYPTO' as any }),
  })), /invalid backtestChart engine/)
})

test('rejects invalid runState', () => {
  assert.throws(() => buildBacktestLearningSnapshot(baseInput({
    backtestChart: emptyBacktestChart({ runState: 'SUCCESS' as any }),
  })), /invalid backtestChart.runState/)
})

// --- assertNoFakeBacktestFinality ---

test('fake-finality: isFinalResult true while RUNNING throws', () => {
  assert.throws(() => assertNoFakeBacktestFinality(emptyBacktestChart({ runState: 'RUNNING', isFinalResult: true })), /isFinalResult may only be true/)
})

test('fake-finality: isFinalResult false while RUNNING passes', () => {
  assert.doesNotThrow(() => assertNoFakeBacktestFinality(emptyBacktestChart({ runState: 'RUNNING', isFinalResult: false })))
})

test('fake-finality: partial equity curve may be shown while INCOMPLETE as long as not claimed final', () => {
  const snap = buildBacktestLearningSnapshot(baseInput({
    backtestChart: emptyBacktestChart({
      state: 'AVAILABLE', runId: 'run-2', runState: 'INCOMPLETE', dataProvenance: 'REAL_AUTHORIZED_SNAPSHOT',
      equityCurve: [{ at: '2026-01-01T00:00:00.000Z', equity: 100, drawdownPct: 0 }], trades: [], maxDrawdownPct: 2, costBps: 10,
      isFinalResult: false,
    }),
  }))
  assert.equal(snap.backtestChart.isFinalResult, false)
  assert.equal(snap.backtestChart.equityCurve?.length, 1)
})

test('end-to-end: INCOMPLETE run claiming isFinalResult is rejected', () => {
  assert.throws(() => buildBacktestLearningSnapshot(baseInput({
    backtestChart: emptyBacktestChart({ state: 'AVAILABLE', runId: 'run-3', runState: 'INCOMPLETE', isFinalResult: true }),
  })), /isFinalResult may only be true/)
})

// --- assertAllElevenEvidenceGatesPresent ---

test('evidence gates: all eleven present passes', () => {
  assert.doesNotThrow(() => assertAllElevenEvidenceGatesPresent(allGates()))
})

test('evidence gates: missing gate throws', () => {
  const gates = allGates().slice(0, 10)
  assert.throws(() => assertAllElevenEvidenceGatesPresent(gates), /missing evidence gate/)
})

test('evidence gates: duplicate gate throws', () => {
  const gates = [...allGates().slice(0, 10), { name: 'APPROVAL' as const, status: 'UNKNOWN' as const }, { name: 'APPROVAL' as const, status: 'PASS' as const }]
  assert.throws(() => assertAllElevenEvidenceGatesPresent(gates), /duplicate evidence gate/)
})

test('evidence gates: invalid gate name throws', () => {
  const gates = [...allGates().slice(0, 10), { name: 'BOGUS' as any, status: 'UNKNOWN' as const }]
  assert.throws(() => assertAllElevenEvidenceGatesPresent(gates), /invalid evidence gate name/)
})

test('end-to-end: quantEvidence missing a gate is rejected', () => {
  assert.throws(() => buildBacktestLearningSnapshot(baseInput({
    quantEvidence: emptyQuantEvidence({ gates: allGates().slice(0, 10) }),
  })), /missing evidence gate/)
})

// --- model registry: cross-engine mixing ---

function registryEntry(engine: ModelRegistryEntryView['engine'], overrides: Partial<ModelRegistryEntryView> = {}): ModelRegistryEntryView {
  return { state: 'EMPTY', engine, datasetId: null, lockedOosId: null, champion: null, challenger: null, lastPromotion: null, lastRollback: null, ...overrides }
}

test('model registry: distinct engines pass', () => {
  assert.doesNotThrow(() => assertNoCrossEngineModelRegistryMixing([registryEntry('BIST'), registryEntry('US'), registryEntry('OPT')]))
})

test('model registry: duplicate engine throws', () => {
  assert.throws(() => assertNoCrossEngineModelRegistryMixing([registryEntry('BIST'), registryEntry('BIST')]), /duplicate entry for engine BIST/)
})

test('end-to-end: duplicate engine in modelRegistry is rejected', () => {
  assert.throws(() => buildBacktestLearningSnapshot(baseInput({
    modelRegistry: [registryEntry('US'), registryEntry('US')],
  })), /duplicate entry for engine US/)
})

// --- champion/challenger shared locked evidence ---

test('shared evidence: champion+challenger with dataset/lockedOos passes', () => {
  assert.doesNotThrow(() => assertChampionChallengerShareLockedEvidence(registryEntry('BIST', {
    datasetId: 'ds-1', lockedOosId: 'oos-1', champion: metrics({ candidateId: 'champ' }), challenger: metrics({ candidateId: 'chal' }),
  })))
})

test('shared evidence: champion+challenger without lockedOosId throws', () => {
  assert.throws(() => assertChampionChallengerShareLockedEvidence(registryEntry('BIST', {
    datasetId: 'ds-1', lockedOosId: null, champion: metrics(), challenger: metrics(),
  })), /requires datasetId and lockedOosId/)
})

test('shared evidence: champion only (no challenger) needs no shared evidence', () => {
  assert.doesNotThrow(() => assertChampionChallengerShareLockedEvidence(registryEntry('BIST', { champion: metrics() })))
})

test('end-to-end: champion+challenger without dataset/lockedOos is rejected', () => {
  assert.throws(() => buildBacktestLearningSnapshot(baseInput({
    modelRegistry: [registryEntry('OPT', { state: 'AVAILABLE', champion: metrics(), challenger: metrics({ candidateId: 'chal' }) })],
  })), /requires datasetId and lockedOosId/)
})

// --- experiment history: cross-experiment mixing ---

function historyEntry(engine: ExperimentHistoryEntryView['engine'], candidateId: string | null, overrides: Partial<ExperimentHistoryEntryView> = {}): ExperimentHistoryEntryView {
  return { state: 'EMPTY', engine, candidateId, runState: 'UNKNOWN', recordedAt: null, completeness: null, ...overrides }
}

test('experiment history: distinct candidates pass', () => {
  assert.doesNotThrow(() => assertNoCrossExperimentMixing([historyEntry('BIST', 'c1'), historyEntry('BIST', 'c2'), historyEntry('US', 'c1')]))
})

test('experiment history: duplicate (engine, candidateId) throws', () => {
  assert.throws(() => assertNoCrossExperimentMixing([historyEntry('OPT', 'c9'), historyEntry('OPT', 'c9')]), /duplicate record for OPT:c9/)
})

test('experiment history: multiple null candidateId entries do not collide', () => {
  assert.doesNotThrow(() => assertNoCrossExperimentMixing([historyEntry('BIST', null), historyEntry('BIST', null)]))
})

test('end-to-end: duplicate experiment history record is rejected', () => {
  assert.throws(() => buildBacktestLearningSnapshot(baseInput({
    experimentHistory: [historyEntry('BIST', 'dup', { state: 'AVAILABLE' }), historyEntry('BIST', 'dup', { state: 'AVAILABLE' })],
  })), /duplicate record for BIST:dup/)
})

test('end-to-end: failed and complete experiments for the same engine are both retained as distinct records', () => {
  const snap = buildBacktestLearningSnapshot(baseInput({
    experimentHistory: [
      historyEntry('US', 'failed-1', { state: 'AVAILABLE', runState: 'FAILED', recordedAt: '2026-12-01T00:00:00.000Z', completeness: { finished: true, status: 'failed', reservedSelected: null } }),
      historyEntry('US', 'complete-1', { state: 'AVAILABLE', runState: 'DONE_VERIFIED', recordedAt: '2026-12-02T00:00:00.000Z', completeness: { finished: true, status: 'complete', reservedSelected: 'complete-1' } }),
    ],
  }))
  assert.equal(snap.experimentHistory.length, 2)
})

// --- placeholder enforcement ---

test('placeholder: STALE backtestChart carrying runId throws', () => {
  assert.throws(() => buildBacktestLearningSnapshot(baseInput({
    backtestChart: emptyBacktestChart({ state: 'STALE', runId: 'run-x' }),
  })), /placeholder violation: backtestChart/)
})

test('placeholder: ERROR quantEvidence carrying candidate throws', () => {
  assert.throws(() => buildBacktestLearningSnapshot(baseInput({
    quantEvidence: emptyQuantEvidence({ state: 'ERROR', candidate: metrics() }),
  })), /placeholder violation: quantEvidence/)
})

test('placeholder: DISABLED modelRegistry carrying datasetId throws', () => {
  assert.throws(() => buildBacktestLearningSnapshot(baseInput({
    modelRegistry: [registryEntry('BIST', { state: 'DISABLED', datasetId: 'ds-x' })],
  })), /placeholder violation: modelRegistry/)
})

test('placeholder: UNKNOWN experimentHistory carrying recordedAt throws', () => {
  assert.throws(() => buildBacktestLearningSnapshot(baseInput({
    experimentHistory: [historyEntry('BIST', null, { state: 'UNKNOWN', recordedAt: '2026-12-01T00:00:00.000Z' })],
  })), /placeholder violation: experimentHistory/)
})

test('placeholder: AVAILABLE state may carry real values', () => {
  const snap = buildBacktestLearningSnapshot(baseInput({
    quantEvidence: emptyQuantEvidence({ state: 'AVAILABLE', candidate: metrics() }),
  }))
  assert.equal(snap.quantEvidence.candidate?.candidateId, 'cand-1')
})

// --- immutability ---

test('immutability: mutating returned arrays does not affect a second build', () => {
  const input = baseInput({ modelRegistry: [registryEntry('BIST')], experimentHistory: [historyEntry('US', 'x')] })
  const snap1 = buildBacktestLearningSnapshot(input)
  snap1.modelRegistry.push(registryEntry('OPT'))
  snap1.experimentHistory.push(historyEntry('OPT', 'y'))
  const snap2 = buildBacktestLearningSnapshot(input)
  assert.equal(snap2.modelRegistry.length, 1)
  assert.equal(snap2.experimentHistory.length, 1)
})

test('immutability: mutating returned backtestChart arrays does not affect source input', () => {
  const equityCurve = [{ at: '2026-01-01T00:00:00.000Z', equity: 100, drawdownPct: 0 }]
  const input = baseInput({ backtestChart: emptyBacktestChart({ state: 'AVAILABLE', runId: 'r', equityCurve, trades: [] }) })
  const snap = buildBacktestLearningSnapshot(input)
  snap.backtestChart.equityCurve?.push({ at: '2026-01-02T00:00:00.000Z', equity: 101, drawdownPct: 0 })
  assert.equal(equityCurve.length, 1)
})

test('immutability: mutating returned quantEvidence.gates does not affect source input', () => {
  const gates = allGates()
  const input = baseInput({ quantEvidence: emptyQuantEvidence({ gates }) })
  const snap = buildBacktestLearningSnapshot(input)
  snap.quantEvidence.gates[0].status = 'PASS'
  assert.equal(gates[0].status, 'UNKNOWN')
})
