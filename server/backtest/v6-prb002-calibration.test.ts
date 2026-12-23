import test from 'node:test'
import assert from 'node:assert/strict'
import { compareCalibration, type CalibrationSample } from './v6-prb002-calibration.ts'
function rows(prefix: string, start: number, n: number, engine: CalibrationSample['engine'], seed = 0): CalibrationSample[] {
  return Array.from({ length: n }, (_, i) => {
    const p = 0.05 + 0.9 * ((i * 37 + seed) % n) / n
    return { sampleId: `${prefix}-${i}`, independentOutcomeId: `${prefix}-outcome-${i}`, engine, labelDefinitionId: 'barrier-success-v1',
      rawProbability: p, outcome: ((i * 17 + seed) % 10) < Math.round(p * 10) ? 1 : 0,
      decisionAt: start + i * 10, labelKnownAt: start + i * 10 + 1 }
  })
}
const makeInput = (engine: CalibrationSample['engine'] = 'BIST', count = 400) => ({ engine, labelDefinitionId: 'barrier-success-v1',
  fitAsOf: 10_000, holdoutStart: 10_001, evaluationAsOf: 20_000,
  fit: rows('fit', 1, count, engine), holdout: rows('test', 10_010, count, engine, 3) })
test('returns raw, logistic, isotonic and Bayesian holdout metrics for a sufficient independent sample', () => {
  const result = compareCalibration(makeInput())
  assert.equal(result.status, 'ELIGIBLE_FOR_RESEARCH_COMPARISON')
  assert.deepEqual(result.methods.map(m => m.method), ['raw', 'logistic', 'isotonic', 'bayesian'])
  for (const m of result.methods) {
    assert.ok(Number.isFinite(m.metrics.brier) && m.metrics.brier >= 0)
    assert.ok(Number.isFinite(m.metrics.logLoss) && m.metrics.logLoss >= 0)
    assert.ok(Number.isFinite(m.metrics.ece) && m.metrics.ece >= 0)
  }
  assert.equal(result.recommendation, 'NONE')
})
test('abstains when fit or holdout effective sample is below 300', () => {
  assert.equal(compareCalibration(makeInput('US', 299)).status, 'ABSTAIN_INSUFFICIENT_EFFECTIVE_SAMPLE')
})
test('retains distinct BIST, US and OPT namespaces in separate comparisons', () => {
  for (const engine of ['BIST', 'US', 'OPT'] as const) assert.equal(compareCalibration(makeInput(engine)).engine, engine)
})
test('rejects mixed-engine records', () => {
  const input = makeInput(); input.fit[0] = { ...input.fit[0], engine: 'US' }
  assert.throws(() => compareCalibration(input), /cross-engine/)
})
test('rejects fit/holdout sample reuse and duplicate independent outcomes', () => {
  const input = makeInput(); input.holdout[0] = { ...input.holdout[0], sampleId: input.fit[0].sampleId }
  assert.throws(() => compareCalibration(input), /overlap/)
  const dup = makeInput(); dup.fit[1] = { ...dup.fit[1], independentOutcomeId: dup.fit[0].independentOutcomeId }
  assert.throws(() => compareCalibration(dup), /duplicate independentOutcomeId/)
})
test('rejects independent outcome reuse across fit and holdout', () => {
  const input = makeInput(); input.holdout[0] = { ...input.holdout[0], independentOutcomeId: input.fit[0].independentOutcomeId }
  assert.throws(() => compareCalibration(input), /independent outcome IDs overlap/)
})
test('enforces point-in-time fit and holdout maturity cutoffs', () => {
  const lateFit = makeInput(); lateFit.fit[0] = { ...lateFit.fit[0], labelKnownAt: 10_001 }
  assert.throws(() => compareCalibration(lateFit), /unavailable at fit/)
  const lateHoldout = makeInput(); lateHoldout.holdout[0] = { ...lateHoldout.holdout[0], labelKnownAt: 20_001 }
  assert.throws(() => compareCalibration(lateHoldout), /unavailable at fit\/evaluation/)
})
test('rejects a nonchronological holdout decision', () => {
  const input = makeInput(); input.holdout[0] = { ...input.holdout[0], decisionAt: 9_999, labelKnownAt: 10_010 }
  assert.throws(() => compareCalibration(input), /holdout decision precedes/)
})
test('reports fit base rate independently of holdout base rate', () => {
  const input = makeInput(); input.holdout = input.holdout.map(s => ({ ...s, outcome: 0 as const }))
  const result = compareCalibration(input)
  assert.ok(result.fitBaseRate > 0 && result.fitBaseRate < 1)
  assert.equal(result.holdoutBaseRate, 0)
})
test('handles weighted effective sample size conservatively', () => {
  const input = makeInput(); input.fit = input.fit.map((s, i) => ({ ...s, weight: i === 0 ? 1000 : 0.01 }))
  assert.ok(compareCalibration(input).fitEffectiveN < 300)
  assert.equal(compareCalibration(input).status, 'ABSTAIN_INSUFFICIENT_EFFECTIVE_SAMPLE')
})
test('rejects invalid probabilities and nonpositive weights', () => {
  const badProbability = makeInput(); badProbability.fit[0] = { ...badProbability.fit[0], rawProbability: 1.2 }
  assert.throws(() => compareCalibration(badProbability), /probability must be in/)
  const badWeight = makeInput(); badWeight.fit[0] = { ...badWeight.fit[0], weight: 0 }
  assert.throws(() => compareCalibration(badWeight), /weight must be finite/)
})

test('isotonic calibration aggregates tied raw scores before the monotone pooling step', () => {
  const make = (prefix: string): CalibrationSample[] => Array.from({ length: 4 }, (_, i) => ({
    sampleId: `${prefix}-${i}`, independentOutcomeId: `${prefix}-ind-${i}`, engine: 'BIST', labelDefinitionId: 'barrier-success-v1',
    rawProbability: 0.5, outcome: (i % 2) as 0 | 1, decisionAt: prefix === 'fit' ? i + 1 : i + 20,
    labelKnownAt: prefix === 'fit' ? i + 2 : i + 21,
  }))
  const result = compareCalibration({ engine: 'BIST', labelDefinitionId: 'barrier-success-v1', fitAsOf: 10, holdoutStart: 11, evaluationAsOf: 40,
    minimumEffectiveN: 1, fit: make('fit'), holdout: make('hold') })
  const model = result.methods.find(m => m.method === 'isotonic')!.model
  assert.equal(model.method, 'isotonic')
  if (model.method === 'isotonic') {
    assert.equal(model.blocks.length, 1)
    assert.equal(model.blocks[0].probability, 0.5)
  }
})
test('rejects samples with a mixed target definition', () => {
  const input = makeInput(); input.holdout[0] = { ...input.holdout[0], labelDefinitionId: 'different-target' }
  assert.throws(() => compareCalibration(input), /mixed label definitions/)
})
test('rejects empty fit or holdout sets', () => {
  const input = makeInput(); input.fit = []
  assert.throws(() => compareCalibration(input), /fit and holdout samples are required/)
})
