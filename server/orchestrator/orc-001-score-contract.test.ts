import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildEngineScoreEnvelope,
  assertNoCrossEngineMixing,
  summarizeEngineTelemetry,
} from '../../shared/orchestrator-score-contract.ts'
import type { EngineScoreEnvelopeInput } from '../../shared/orchestrator-score-contract.ts'

function envelopeInput(overrides: Partial<EngineScoreEnvelopeInput> = {}): EngineScoreEnvelopeInput {
  return {
    engine: 'BIST',
    instrumentId: 'THYAO',
    computedAt: '2026-12-23T18:00:00.000Z',
    score: 0.72,
    ev: 1.5,
    regimeLabel: 'STRONG_TREND',
    strategyWeights: [{ strategyId: 'S01', weight: 0.6 }, { strategyId: 'S09', weight: 0.4 }],
    dataClass: 'SIMULATED',
    ...overrides,
  }
}

// --- buildEngineScoreEnvelope: valid input ----------------------------------------------------

test('builds a valid envelope and copies strategy weights (no shared reference)', () => {
  const weights = [{ strategyId: 'S01', weight: 0.6 }]
  const env = buildEngineScoreEnvelope(envelopeInput({ strategyWeights: weights }))
  assert.equal(env.engine, 'BIST')
  assert.equal(env.instrumentId, 'THYAO')
  assert.equal(env.modelSha, null)
  assert.deepEqual(env.strategyWeights, weights)
  assert.notEqual(env.strategyWeights, weights)
})

test('accepts each valid engine id', () => {
  for (const engine of ['BIST', 'US_EQUITY', 'US_OPTIONS'] as const) {
    const env = buildEngineScoreEnvelope(envelopeInput({ engine }))
    assert.equal(env.engine, engine)
  }
})

test('preserves an explicit modelSha', () => {
  const env = buildEngineScoreEnvelope(envelopeInput({ modelSha: 'abc123' }))
  assert.equal(env.modelSha, 'abc123')
})

// --- buildEngineScoreEnvelope: rejects malformed input ------------------------------------------

test('rejects an invalid engine id', () => {
  assert.throws(() => buildEngineScoreEnvelope(envelopeInput({ engine: 'CRYPTO' as never })), /invalid engine id/)
})

test('rejects an empty instrumentId', () => {
  assert.throws(() => buildEngineScoreEnvelope(envelopeInput({ instrumentId: '  ' })), /invalid instrumentId/)
})

test('rejects an unparsable computedAt', () => {
  assert.throws(() => buildEngineScoreEnvelope(envelopeInput({ computedAt: 'not-a-date' })), /invalid computedAt/)
})

test('rejects a non-finite score or ev', () => {
  assert.throws(() => buildEngineScoreEnvelope(envelopeInput({ score: NaN })), /invalid score/)
  assert.throws(() => buildEngineScoreEnvelope(envelopeInput({ ev: Infinity })), /invalid ev/)
})

test('rejects an empty regimeLabel', () => {
  assert.throws(() => buildEngineScoreEnvelope(envelopeInput({ regimeLabel: '' })), /invalid regimeLabel/)
})

test('rejects a malformed strategy weight', () => {
  assert.throws(() => buildEngineScoreEnvelope(envelopeInput({ strategyWeights: [{ strategyId: '', weight: 1 }] })), /invalid strategyId/)
  assert.throws(() => buildEngineScoreEnvelope(envelopeInput({ strategyWeights: [{ strategyId: 'S01', weight: NaN }] })), /invalid strategy weight/)
})

test('rejects an invalid dataClass', () => {
  assert.throws(() => buildEngineScoreEnvelope(envelopeInput({ dataClass: 'LIVE' as never })), /invalid dataClass/)
})

// --- assertNoCrossEngineMixing: double-counting guard -------------------------------------------

test('allows independent envelopes from different engines on the same instrument id', () => {
  const a = buildEngineScoreEnvelope(envelopeInput({ engine: 'BIST' }))
  const b = buildEngineScoreEnvelope(envelopeInput({ engine: 'US_OPTIONS' }))
  assert.doesNotThrow(() => assertNoCrossEngineMixing([a, b]))
})

test('allows the same engine and instrument at different computedAt timestamps', () => {
  const a = buildEngineScoreEnvelope(envelopeInput({ computedAt: '2026-12-23T18:00:00.000Z' }))
  const b = buildEngineScoreEnvelope(envelopeInput({ computedAt: '2026-12-23T18:15:00.000Z' }))
  assert.doesNotThrow(() => assertNoCrossEngineMixing([a, b]))
})

test('rejects an exact duplicate (engine, instrumentId, computedAt) tuple', () => {
  const a = buildEngineScoreEnvelope(envelopeInput())
  const b = buildEngineScoreEnvelope(envelopeInput())
  assert.throws(() => assertNoCrossEngineMixing([a, b]), /duplicate envelope detected/)
})

// --- summarizeEngineTelemetry --------------------------------------------------------------------

test('summarizes envelope count, data classes and latest computedAt for one engine', () => {
  const a = buildEngineScoreEnvelope(envelopeInput({ computedAt: '2026-12-23T18:00:00.000Z', dataClass: 'SIMULATED' }))
  const b = buildEngineScoreEnvelope(envelopeInput({ computedAt: '2026-12-23T18:15:00.000Z', dataClass: 'PAPER' }))
  const summary = summarizeEngineTelemetry('BIST', [a, b])
  assert.equal(summary.engine, 'BIST')
  assert.equal(summary.envelopeCount, 2)
  assert.deepEqual(summary.dataClasses.sort(), ['PAPER', 'SIMULATED'])
  assert.equal(summary.latestComputedAt, '2026-12-23T18:15:00.000Z')
})

test('returns a zero-count summary for an empty envelope list', () => {
  const summary = summarizeEngineTelemetry('US_EQUITY', [])
  assert.equal(summary.envelopeCount, 0)
  assert.equal(summary.latestComputedAt, null)
  assert.deepEqual(summary.dataClasses, [])
})

test('throws if any envelope belongs to a different engine than requested', () => {
  const a = buildEngineScoreEnvelope(envelopeInput({ engine: 'BIST' }))
  assert.throws(() => summarizeEngineTelemetry('US_OPTIONS', [a]), /different engine/)
})
