import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyStressScenarios,
  correlationClusters,
  correlationMatrix,
  estimateBeta,
  ewmaCovariance,
  historicalTailRisk,
  ledoitWolfCovariance,
  maximumDrawdown,
  sampleCovariance,
  sectorClusters,
  validateReturnPanel,
} from '../../shared/risk-statistics.ts'

const close = (actual: number, expected: number, tolerance = 1e-10) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`)

test('V6-RSK-002 sample covariance is symmetric with unbiased denominator', () => {
  const result = sampleCovariance([[1, 2], [2, 4], [3, 6]])
  close(result[0][0], 1)
  close(result[1][1], 4)
  close(result[0][1], 2)
  close(result[1][0], result[0][1])
})

test('V6-RSK-002 Ledoit-Wolf shrinks toward scaled identity and stays symmetric', () => {
  const input = [[0.01, 0.02], [0.02, 0.01], [-0.01, -0.02], [0, -0.01], [0.03, 0.01]]
  const raw = sampleCovariance(input)
  const estimate = ledoitWolfCovariance(input)
  close(estimate.shrinkage, 0.3887780548628429)
  close(estimate.covariance[0][1], 0.00009779551122194513, 1e-14)
  assert.ok(estimate.shrinkage >= 0 && estimate.shrinkage <= 1)
  assert.ok(Math.abs(estimate.covariance[0][1]) <= Math.abs(raw[0][1]))
  close(estimate.covariance[0][1], estimate.covariance[1][0])
  close((estimate.covariance[0][0] + estimate.covariance[1][1]) / 2, estimate.targetVariance)
})

test('V6-RSK-002 EWMA gives the newest shock more influence and validates decay', () => {
  const oldShock = ewmaCovariance([[0.2], [0], [0]], 0.8)[0][0]
  const newShock = ewmaCovariance([[0], [0], [0.2]], 0.8)[0][0]
  assert.ok(newShock > oldShock)
  assert.throws(() => ewmaCovariance([[0], [0.1]], 1), /EWMA_DECAY_INVALID/)
})

test('V6-RSK-002 panel rejects nonaligned, nonchronological and future rows', () => {
  const base = { assetIds: ['A', 'B'], timestamps: ['2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z'],
    returns: [[0.01, -0.01], [0.02, 0]], asOf: '2026-12-02T00:00:00Z' }
  assert.deepEqual(validateReturnPanel(base), { observations: 2, assets: 2, asOf: Date.parse(base.asOf) })
  assert.throws(() => validateReturnPanel({ ...base, returns: [[0.01], [0.02, 0]] }), /RETURN_MATRIX_SHAPE_INVALID/)
  assert.throws(() => validateReturnPanel({ ...base, timestamps: [base.timestamps[1], base.timestamps[0]] }), /TIMESTAMP_ORDER_OR_AS_OF_INVALID/)
  assert.throws(() => validateReturnPanel({ ...base, asOf: '2026-12-01T12:00:00Z' }), /TIMESTAMP_ORDER_OR_AS_OF_INVALID/)
  assert.throws(() => validateReturnPanel({ ...base, returns: [[0.01, Number.NaN], [0.02, 0]] }), /RETURN_VALUE_INVALID/)
})

test('V6-RSK-002 beta is invariant to the sample covariance denominator', () => {
  const benchmark = [-0.03, -0.01, 0, 0.02, 0.04]
  const asset = benchmark.map(value => 0.005 + 1.5 * value)
  close(estimateBeta(asset, benchmark)!, 1.5)
  assert.equal(estimateBeta([0.01, 0.02], [0.03, 0.03]), null)
})

test('V6-RSK-002 correlations form deterministic positive-co-movement clusters', () => {
  const covariance = [[4, 3.6, -3.8], [3.6, 4, -3.5], [-3.8, -3.5, 4]]
  const correlations = correlationMatrix(covariance)
  assert.deepEqual(correlationClusters(['A', 'B', 'C'], correlations, 0.8), [['A', 'B']])
  assert.deepEqual(sectorClusters(['A', 'B', 'C'], { A: 'Tech', B: 'Tech', C: null }), [['A', 'B']])
})

test('V6-RSK-002 historical VaR and CVaR use explicit loss-tail interpolation', () => {
  const result = historicalTailRisk([0.1, 0.05, 0, -0.01, -0.02, -0.03, -0.04, -0.05, -0.06, -0.07], 0.8)
  close(result.varLoss, 0.05)
  close(result.cvarLoss, 0.065)
  close(result.expectedShortfall, result.cvarLoss)
  assert.throws(() => historicalTailRisk([0, 0.1], 1), /TAIL_CONFIDENCE_INVALID/)
})

test('V6-RSK-002 drawdown is peak-to-trough wealth loss with indices', () => {
  const result = maximumDrawdown([0.1, 0, -0.2, 0.1, -0.1])
  close(result.maxDrawdown, 0.208)
  assert.equal(result.peakIndex, 0)
  assert.equal(result.troughIndex, 4)
})

test('V6-RSK-002 multi-day gap stress compounds each asset buy-and-hold', () => {
  const result = applyStressScenarios([0.6, 0.4], 1000, [{ id: 'two-day-gap', returns: [[-0.1, -0.05], [0.05, -0.1]] }])[0]
  close(result.portfolioReturn, -0.091)
  close(result.pnl, -91)
  close(result.loss, 91)
  assert.throws(() => applyStressScenarios([1, 0], 100, [{ id: 'bad-shape', returns: [[0.1]] }]), /STRESS_ASSET_ALIGNMENT_INVALID/)
})
