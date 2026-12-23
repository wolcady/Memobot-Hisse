import test from 'node:test'
import assert from 'node:assert/strict'
import { equalWeight, equalRiskContribution, historicalCvar, hierarchicalRiskParity, inverseVolatility, minimumVariance } from '../../shared/portfolio-optimization.ts'

const base = { assetIds: ['LOW_VOL', 'HIGH_VOL'], covariance: [[0.04, 0], [0, 0.09]] }

test('equal weight and inverse volatility are normalized and respect the cap', () => {
  assert.deepEqual(equalWeight(base).weights, [0.5, 0.5])
  const inverse = inverseVolatility(base)
  assert.ok(Math.abs(inverse.weights[0] - 0.6) < 1e-8)
  assert.ok(Math.abs(inverse.weights[1] - 0.4) < 1e-8)
  const capped = inverseVolatility({ ...base, maximumWeight: 0.5 })
  assert.deepEqual(capped.weights, [0.5, 0.5])
})

test('minimum variance converges to the analytic two-asset solution', () => {
  const out = minimumVariance(base)
  assert.ok(Math.abs(out.weights[0] - 0.6923076923) < 1e-6)
  assert.ok(Math.abs(out.weights[1] - 0.3076923077) < 1e-6)
  assert.ok(out.iterations > 0)
})

test('risk parity and HRP produce finite fully invested deterministic weights', () => {
  for (const method of [equalRiskContribution, hierarchicalRiskParity]) {
    const first = method(base)
    const second = method(base)
    assert.deepEqual(first, second)
    assert.ok(first.weights.every(v => Number.isFinite(v) && v >= 0 && v <= 1))
    assert.ok(Math.abs(first.weights.reduce((a, b) => a + b, 0) - 1) < 1e-8)
  }
  const rp = equalRiskContribution(base)
  assert.ok(Math.abs(rp.weights[0] - 0.6) < 1e-5)
  const correlated = equalRiskContribution({ assetIds: ['A', 'B'], covariance: [[0.04, 0.03], [0.03, 0.09]] })
  const [a, b] = correlated.weights
  const contributionA = a * (0.04 * a + 0.03 * b)
  const contributionB = b * (0.03 * a + 0.09 * b)
  assert.ok(Math.abs(contributionA - contributionB) / (contributionA + contributionB) < 1e-6)
})

test('historical CVaR requires aligned complete scenarios and returns feasible weights', () => {
  const scenarios = Array.from({ length: 40 }, (_, i) => i < 5 ? [-0.1, -0.03] : [0.002, 0.001])
  const out = historicalCvar({ ...base, scenarios, cvarConfidence: 0.9, iterations: 500 })
  assert.ok(Number.isFinite(out.objective))
  assert.equal(out.converged, true)
  assert.ok(Math.abs(out.weights[0]) < 1e-8)
  assert.ok(Math.abs(out.weights[1] - 1) < 1e-8)
  assert.ok(Math.abs(out.weights.reduce((a, b) => a + b, 0) - 1) < 1e-8)
  assert.throws(() => historicalCvar({ ...base, scenarios: [[0, 0]] }), /OPT_CVAR_SCENARIOS_INVALID/)
})

test('invalid roster, covariance, cap and non-finite inputs fail closed', () => {
  assert.throws(() => equalWeight({ ...base, assetIds: ['X', 'X'] }), /OPT_ASSET_ROSTER_INVALID/)
  assert.throws(() => equalWeight({ ...base, covariance: [[1]] }), /OPT_COVARIANCE_SHAPE_INVALID/)
  assert.throws(() => equalWeight({ ...base, maximumWeight: 0.4 }), /OPT_WEIGHT_CAP_INFEASIBLE/)
  assert.throws(() => equalWeight({ ...base, covariance: [[0, 0], [0, 1]] }), /OPT_VARIANCE_NONPOSITIVE/)
  assert.throws(() => equalWeight({ ...base, covariance: [[1, Number.NaN], [Number.NaN, 1]] }), /OPT_COVARIANCE_SHAPE_INVALID/)
  assert.throws(() => equalWeight({ ...base, covariance: [[1, 1], [1, 1]] }), /OPT_COVARIANCE_NOT_POSITIVE_DEFINITE/)
})
