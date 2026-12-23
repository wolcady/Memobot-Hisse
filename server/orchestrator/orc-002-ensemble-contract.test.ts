import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  assertSingleEngineScope,
  correlationAdjustedWeights,
  compareEnsembleToBaseline,
} from '../../shared/ensemble-weighting-contract.ts'
import type { StrategyComponent, EnsembleComparisonInput } from '../../shared/ensemble-weighting-contract.ts'

function components(overrides: Partial<StrategyComponent>[] = []): StrategyComponent[] {
  const base: StrategyComponent[] = [
    { engine: 'BIST', strategyId: 'S01', rawWeight: 0.5 },
    { engine: 'BIST', strategyId: 'S09', rawWeight: 0.5 },
  ]
  return overrides.length ? overrides.map((o, i) => ({ ...base[i], ...o })) : base
}

// --- assertSingleEngineScope ---------------------------------------------------------------------

test('allows components that all share the declared engine', () => {
  assert.doesNotThrow(() => assertSingleEngineScope('BIST', components()))
})

test('throws when a component belongs to a different engine', () => {
  const mixed = [...components(), { engine: 'US_EQUITY' as const, strategyId: 'UX1', rawWeight: 0.1 }]
  assert.throws(() => assertSingleEngineScope('BIST', mixed), /does not belong to declared engine/)
})

// --- correlationAdjustedWeights -------------------------------------------------------------------

test('returns an empty array for no components', () => {
  assert.deepEqual(correlationAdjustedWeights([], []), [])
})

test('keeps full weight share for uncorrelated strategies (identity correlation)', () => {
  const result = correlationAdjustedWeights(components(), [[1, 0], [0, 1]])
  assert.equal(result.length, 2)
  // equal raw weights, zero cross-correlation -> equal post-adjustment weights, summing to 1
  assert.ok(Math.abs(result[0].weight - result[1].weight) < 1e-9)
  const total = result.reduce((s, r) => s + r.weight, 0)
  assert.ok(Math.abs(total - 1) < 1e-9)
})

test('shrinks but does not zero out a fully correlated strategy pair', () => {
  const result = correlationAdjustedWeights(components(), [[1, 1], [1, 1]])
  for (const r of result) assert.ok(r.weight > 0)
  const total = result.reduce((s, r) => s + r.weight, 0)
  assert.ok(Math.abs(total - 1) < 1e-9)
})

test('gives more post-adjustment weight to the less-correlated strategy', () => {
  // S01 correlated 0.9 with S09; S09 correlated only 0.1 with S01 is not physically valid (correlation
  // must be symmetric) so use a 3-strategy set where one strategy is uncorrelated with the other two.
  const threeComponents: StrategyComponent[] = [
    { engine: 'BIST', strategyId: 'A', rawWeight: 1 / 3 },
    { engine: 'BIST', strategyId: 'B', rawWeight: 1 / 3 },
    { engine: 'BIST', strategyId: 'C', rawWeight: 1 / 3 },
  ]
  const correlation = [
    [1, 0.9, 0],
    [0.9, 1, 0],
    [0, 0, 1],
  ]
  const result = correlationAdjustedWeights(threeComponents, correlation)
  const byId = Object.fromEntries(result.map(r => [r.strategyId, r.weight]))
  assert.ok(byId.C > byId.A)
  assert.ok(byId.C > byId.B)
  assert.ok(Math.abs(byId.A - byId.B) < 1e-9)
})

test('rejects mismatched correlation matrix dimensions', () => {
  assert.throws(() => correlationAdjustedWeights(components(), [[1]]), /dimensions must match/)
})

test('rejects an out-of-range correlation value', () => {
  assert.throws(() => correlationAdjustedWeights(components(), [[1, 1.5], [1.5, 1]]), /invalid correlation value/)
})

test('rejects a negative raw weight', () => {
  assert.throws(() => correlationAdjustedWeights(components([{ rawWeight: -0.1 }, { rawWeight: 0.5 }]), [[1, 0], [0, 1]]), /invalid raw weight/)
})

test('returns all-zero weights when raw weights sum to zero', () => {
  const result = correlationAdjustedWeights(components([{ rawWeight: 0 }, { rawWeight: 0 }]), [[1, 0], [0, 1]])
  assert.deepEqual(result.map(r => r.weight), [0, 0])
})

// --- compareEnsembleToBaseline ---------------------------------------------------------------------

function comparisonInput(overrides: Partial<EnsembleComparisonInput> = {}): EnsembleComparisonInput {
  return {
    engine: 'BIST',
    dataProvenance: 'REAL_AUTHORIZED_SNAPSHOT',
    candidateMethod: 'IC_WEIGHTED',
    baseline: { status: 'READY', expectedNetMinor: 1000 },
    candidate: { status: 'READY', expectedNetMinor: 1500 },
    ...overrides,
  }
}

test('blocks without real authorized snapshot data', () => {
  const result = compareEnsembleToBaseline(comparisonInput({ dataProvenance: 'SYNTHETIC_OR_UNAVAILABLE' }))
  assert.equal(result.decision, 'BLOCKED_NO_REAL_DATA')
})

test('adopts the candidate when its net EV strictly beats the baseline', () => {
  const result = compareEnsembleToBaseline(comparisonInput())
  assert.equal(result.decision, 'ADOPT_CANDIDATE')
  assert.equal(result.candidateMethod, 'IC_WEIGHTED')
})

test('keeps V5 baseline when candidate net EV does not beat it', () => {
  const result = compareEnsembleToBaseline(comparisonInput({ candidate: { status: 'READY', expectedNetMinor: 900 } }))
  assert.equal(result.decision, 'KEEP_V5_BASELINE')
})

test('keeps V5 baseline on an exact tie (no strict improvement)', () => {
  const result = compareEnsembleToBaseline(comparisonInput({ candidate: { status: 'READY', expectedNetMinor: 1000 } }))
  assert.equal(result.decision, 'KEEP_V5_BASELINE')
})

test('blocks-abstain when the baseline EV evaluation itself abstained', () => {
  const result = compareEnsembleToBaseline(comparisonInput({ baseline: { status: 'ABSTAIN_INSUFFICIENT_OUTCOMES', expectedNetMinor: null } }))
  assert.equal(result.decision, 'BLOCKED_ABSTAIN')
})

test('blocks-abstain when the candidate EV evaluation itself abstained', () => {
  const result = compareEnsembleToBaseline(comparisonInput({ candidate: { status: 'ABSTAIN_INSUFFICIENT_OUTCOMES', expectedNetMinor: null } }))
  assert.equal(result.decision, 'BLOCKED_ABSTAIN')
})

test('blocks-abstain when a supplied meta-label confirmation could not run', () => {
  const result = compareEnsembleToBaseline(comparisonInput({ metaLabel: { status: 'ABSTAIN_INSUFFICIENT_CLASS', bestBrier: null } }))
  assert.equal(result.decision, 'BLOCKED_ABSTAIN')
})

test('keeps V5 baseline when meta-label confirmation ran but calibration is worse than a coin flip', () => {
  const result = compareEnsembleToBaseline(comparisonInput({ metaLabel: { status: 'COMPARISON_READY', bestBrier: 0.6 } }))
  assert.equal(result.decision, 'KEEP_V5_BASELINE')
})

test('adopts the candidate when meta-label confirmation ran with good calibration', () => {
  const result = compareEnsembleToBaseline(comparisonInput({ metaLabel: { status: 'COMPARISON_READY', bestBrier: 0.15 } }))
  assert.equal(result.decision, 'ADOPT_CANDIDATE')
})

test('rejects an invalid meta-label brier value', () => {
  assert.throws(() => compareEnsembleToBaseline(comparisonInput({ metaLabel: { status: 'COMPARISON_READY', bestBrier: -0.1 } })), /invalid meta-label brier/)
})

test('rejects a malformed EV summary', () => {
  assert.throws(() => compareEnsembleToBaseline(comparisonInput({ baseline: { status: 'READY', expectedNetMinor: null } })), /invalid EV summary/)
})
