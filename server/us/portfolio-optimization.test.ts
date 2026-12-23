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

// --- RSK-004 extended mathematical verification (synthetic fixtures; goldens from
// isolated CVXPY/Clarabel and Riskfolio-Lib 7.4.1 runs recorded in RSK-004-OPTIMIZATION.md).
import { readFileSync } from 'node:fs'
import { fractionalExpectedShortfall } from '../../shared/portfolio-optimization.ts'

const fixtures: Record<string, { assets: string[]; covariance: number[][]; returns: number[][]; maximum_weight: number; cvar_confidence: number }> =
  Object.fromEntries(JSON.parse(readFileSync(new URL('../../docs/v6/RSK-004-FIXTURES.json', import.meta.url), 'utf8')).fixtures.map((f: { name: string }) => [f.name, f]))
const inputOf = (name: string) => {
  const f = fixtures[name]
  return { assetIds: f.assets, covariance: f.covariance, scenarios: f.returns, maximumWeight: f.maximum_weight, cvarConfidence: f.cvar_confidence }
}
const shares = (cov: number[][], w: number[]) => {
  const rc = w.map((x, i) => x * cov[i].reduce((s, c, j) => s + c * w[j], 0))
  const total = rc.reduce((a, b) => a + b, 0)
  return rc.map(v => v / total)
}

test('ERC equalizes risk contributions under negative correlation (former multiplicative update failed)', () => {
  const out = equalRiskContribution(inputOf('negative_correlation'))
  const s = shares(fixtures.negative_correlation.covariance, out.weights)
  assert.ok(Math.max(...s) - Math.min(...s) < 1e-9)
  assert.equal(out.converged, true)
  assert.ok((out.diagnostics.riskContributionResidual ?? 1) < 1e-9)
})

test('capped ERC: capped assets at the cap carry RC <= common free RC; no false convergence', () => {
  const input = inputOf('weight_cap')
  const out = equalRiskContribution(input)
  const s = shares(input.covariance, out.weights)
  const capped = out.weights.map((w, i) => (w >= input.maximumWeight - 1e-12 ? i : -1)).filter(i => i >= 0)
  const free = out.weights.map((w, i) => (w < input.maximumWeight - 1e-12 ? i : -1)).filter(i => i >= 0)
  assert.ok(capped.length > 0 && free.length > 0)
  const level = s[free[0]]
  for (const i of free) assert.ok(Math.abs(s[i] - level) < 1e-9)
  for (const i of capped) assert.ok(s[i] <= level + 1e-9)
  assert.ok(Math.max(...out.weights) <= input.maximumWeight + 1e-12)
  assert.equal(out.converged, true)
  assert.deepEqual(out.diagnostics.cappedAssets, capped.map(i => input.assetIds[i]))
})

test('fractional expected shortfall handles fractional tail size and ties deterministically', () => {
  assert.ok(Math.abs(fractionalExpectedShortfall([4, 3, 2, 1], 0.625).value - (4 + 0.5 * 3) / 1.5) < 1e-12)
  assert.equal(fractionalExpectedShortfall([5, 5, 5, 1], 0.5).value, 5)
  const tied = fractionalExpectedShortfall([2, 2, 2, 2], 0.75)
  assert.equal(tied.value, 2)
  assert.deepEqual(tied.tailWeights, [1, 0, 0, 0])
  // (1 - 0.95) * 100 = 4.999999999999999 must be treated as an exact 5-row tail.
  const losses = Array.from({ length: 100 }, (_, i) => i)
  assert.ok(Math.abs(fractionalExpectedShortfall(losses, 0.95).value - 97) < 1e-12)
})

test('historical CVaR matches the Rockafellar-Uryasev LP oracle objective', () => {
  const goldens: Record<string, number> = { tail_loss: 0.015601223815953632, tied_observations: 0.008321122122299162, regime_stress: 0.01960261049882175 }
  for (const [name, oracle] of Object.entries(goldens)) {
    const out = historicalCvar(inputOf(name))
    assert.ok((out.objective - oracle) / oracle < 1e-4, `${name} gap ${(out.objective - oracle) / oracle}`)
    assert.ok(out.objective >= oracle * (1 - 1e-6), `${name} below oracle`)
    assert.ok(out.weights.every(w => w >= 0) && Math.abs(out.weights.reduce((a, b) => a + b, 0) - 1) < 1e-8)
  }
})

test('HRP canonical bisection matches Riskfolio-Lib single-linkage HRP; tree variant is explicit', () => {
  const golden: Record<string, number[]> = {
    multi_asset_8: [0.218143441797, 0.148050502742, 0.145686699934, 0.143213946421, 0.107230332371, 0.072139286621, 0.09581177147, 0.069724018644],
    regime_stress: [0.215880673478, 0.091840866278, 0.078324660312, 0.372268122134, 0.241685677798],
  }
  for (const [name, expected] of Object.entries(golden)) {
    const out = hierarchicalRiskParity(inputOf(name))
    out.weights.forEach((w, i) => assert.ok(Math.abs(w - expected[i]) < 1e-9, `${name}[${i}]`))
    assert.equal(out.diagnostics.leafOrder?.length, expected.length)
  }
  const tree = hierarchicalRiskParity({ ...inputOf('multi_asset_8'), hrpSplit: 'tree' })
  assert.ok(Math.max(...tree.weights.map((w, i) => Math.abs(w - golden.multi_asset_8[i]))) > 1e-3)
  assert.throws(() => hierarchicalRiskParity({ ...inputOf('multi_asset_8'), hrpSplit: 'other' as never }), /OPT_HRP_SPLIT_INVALID/)
})

test('minimum variance reports a KKT certificate and never claims convergence when stopped early', () => {
  const full = minimumVariance(inputOf('weight_cap'))
  assert.equal(full.converged, true)
  assert.ok((full.diagnostics.kktResidual ?? 1) < 1e-6)
  assert.ok(full.diagnostics.constraintViolation === 0 && full.diagnostics.maxWeight <= 0.14 + 1e-12)
  const early = minimumVariance({ ...inputOf('weight_cap'), iterations: 1 })
  assert.equal(early.converged, false)
  assert.equal(early.diagnostics.stopping, 'max-iterations')
})

test('near-singular covariance and infeasible caps fail closed; results are deterministic', () => {
  const near = fixtures.near_singular
  assert.throws(() => minimumVariance({ assetIds: near.assets, covariance: near.covariance }), /OPT_COVARIANCE_NOT_POSITIVE_DEFINITE/)
  assert.throws(() => equalRiskContribution(inputOf('infeasible_cap')), /OPT_WEIGHT_CAP_INFEASIBLE/)
  for (const fn of [minimumVariance, equalRiskContribution, hierarchicalRiskParity]) assert.deepEqual(fn(inputOf('multi_asset_8')), fn(inputOf('multi_asset_8')))
})
