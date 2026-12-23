import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateExpectedNetValue, type EVInput, type EVOutcome, type EVScenario } from './v6-prb003-ev.ts'
const decisionAt = 10_000
function equityRows(prefix: string, count: number, gross: number, cost: number): EVOutcome[] {
  return Array.from({ length: count }, (_, i) => ({ kind: 'EQUITY' as const,
    independentOutcomeId: `${prefix}-${i}`, outcomeAt: 1_000 + i, knownAt: 2_000 + i, costsKnownAt: 3_000,
    grossPnlMinor: gross, costsMinor: { commission: cost, exchangeFee: 0, tax: 0, spread: 0, slippage: 0, funding: 0 } }))
}
function stockInput(engine: 'BIST' | 'US' = 'BIST', count = 30): EVInput {
  return { engine, currency: engine === 'BIST' ? 'TRY' : 'USD', decisionAt, seed: 23,
    scenarios: [
      { scenarioId: 'gain', probability: 0.25, probabilityKnownAt: 9_000, outcomes: equityRows('g', count, 10_000, 1_000) },
      { scenarioId: 'loss', probability: 0.75, probabilityKnownAt: 9_000, outcomes: equityRows('l', count, -3_000, 500) },
    ] }
}
function withScenario(input: EVInput, index: number, scenario: EVScenario): EVInput {
  return { ...input, scenarios: input.scenarios.map((s, i) => i === index ? scenario : s) }
}
function optionInput(): EVInput {
  const outcomes: EVOutcome[] = Array.from({ length: 30 }, (_, i) => ({ kind: 'OPTION_CONTRACT' as const,
    contractId: 'OPT-202701-C100', entryPremiumMinor: 200, exitPremiumMinor: 350,
    entryPremiumAt: 1_000 + i, entryPremiumKnownAt: 1_100 + i, exitPremiumAt: 2_000 + i, exitPremiumKnownAt: 2_100 + i,
    independentOutcomeId: `option-${i}`, outcomeAt: 2_000 + i, knownAt: 2_200 + i, costsKnownAt: 3_000,
    costsMinor: { commission: 200, exchangeFee: 50, tax: 0, spread: 150, slippage: 100, funding: 0 } }))
  return { engine: 'OPT', currency: 'USD', contractId: 'OPT-202701-C100', side: 'LONG', multiplier: 100,
    contracts: 1, decisionAt, seed: 13, scenarios: [{ scenarioId: 'contract-up', probability: 1, probabilityKnownAt: 9_000, outcomes }] }
}
test('computes probability-weighted net EV after each stock cost item and a conditional CI', () => {
  const result = evaluateExpectedNetValue(stockInput())
  assert.equal(result.status, 'READY')
  assert.equal(result.expectedGrossMinor, 250)
  assert.equal(result.expectedCostsMinor?.commission, 625)
  assert.equal(result.expectedNetMinor, -375)
  assert.deepEqual(result.confidenceInterval95, { low: -375, high: -375, method: 'stratified-percentile-bootstrap-conditional-on-fixed-probabilities' })
  assert.equal(result.recommendation, 'NONE')
})
test('keeps BIST and US currency domains separate', () => {
  assert.equal(evaluateExpectedNetValue(stockInput('BIST')).currency, 'TRY')
  assert.equal(evaluateExpectedNetValue(stockInput('US')).currency, 'USD')
})
test('computes option PnL from the named option contract premium series and multiplier', () => {
  const result = evaluateExpectedNetValue(optionInput())
  assert.equal(result.engine, 'OPT')
  assert.equal(result.expectedGrossMinor, 15_000)
  assert.equal(result.expectedCostsMinor?.commission, 200)
  assert.equal(result.expectedCostsMinor?.spread, 150)
  assert.equal(result.expectedNetMinor, 14_500)
  assert.equal(result.confidenceInterval95?.low, 14_500)
  assert.equal(result.confidenceInterval95?.high, 14_500)
})
test('computes a short option position from the named contract premium series', () => {
  const long = optionInput(); const base = long.scenarios[0]!
  const short = { ...long, side: 'SHORT' as const, scenarios: [{ ...base, outcomes: base.outcomes.map(o => ({ ...o, exitPremiumMinor: 100 })) }] }
  const result = evaluateExpectedNetValue(short)
  assert.equal(result.expectedGrossMinor, 10_000)
  assert.equal(result.expectedNetMinor, 9_500)
})
test('abstains if any scenario has fewer than 30 independent mature outcomes', () => {
  const base = stockInput(); const input = withScenario(base, 1, { ...base.scenarios[1]!, outcomes: equityRows('short', 29, -3_000, 500) })
  const result = evaluateExpectedNetValue(input)
  assert.equal(result.status, 'ABSTAIN_INSUFFICIENT_OUTCOMES')
  assert.equal(result.expectedNetMinor, null)
  assert.equal(result.confidenceInterval95, null)
})
test('requires scenario probabilities to sum to one and be known at decision time', () => {
  const base = stockInput(); const invalid = withScenario(base, 0, { ...base.scenarios[0]!, probability: 0.5 })
  assert.throws(() => evaluateExpectedNetValue(invalid), /sum to one/)
  const future = withScenario(base, 0, { ...base.scenarios[0]!, probabilityKnownAt: decisionAt + 1 })
  assert.throws(() => evaluateExpectedNetValue(future), /not known at decision/)
})
test('rejects future or immature outcomes and nonunique outcome identities', () => {
  const base = stockInput(); const future = withScenario(base, 0, { ...base.scenarios[0]!, outcomes: equityRows('future', 30, 1, 0).map(x => ({ ...x, knownAt: decisionAt + 1 })) })
  assert.throws(() => evaluateExpectedNetValue(future), /not mature and point-in-time/)
  const duplicate = withScenario(base, 1, { ...base.scenarios[1]!, outcomes: equityRows('g', 30, -3_000, 500) })
  assert.throws(() => evaluateExpectedNetValue(duplicate), /unique and nonempty/)
})
test('rejects engine/currency mixing, negative costs and malformed outcomes', () => {
  const mismatch = stockInput(); (mismatch as { currency: 'TRY' | 'USD' }).currency = 'USD'
  assert.throws(() => evaluateExpectedNetValue(mismatch), /engine\/currency mismatch/)
  const base = stockInput(); const badCost = withScenario(base, 0, { ...base.scenarios[0]!, outcomes: equityRows('bad', 30, 1_000, -1) })
  assert.throws(() => evaluateExpectedNetValue(badCost), /invalid commission cost/)
})
test('rejects mismatched option contract identity and premium chronology', () => {
  const base = optionInput(); const mismatch = withScenario(base, 0, { ...base.scenarios[0]!, outcomes: base.scenarios[0]!.outcomes.map(o => ({ ...o, contractId: 'OTHER' })) })
  assert.throws(() => evaluateExpectedNetValue(mismatch), /contract identity mismatch/)
  const chronology = withScenario(base, 0, { ...base.scenarios[0]!, outcomes: base.scenarios[0]!.outcomes.map(o => ({ ...o, exitPremiumAt: decisionAt + 1 })) })
  assert.throws(() => evaluateExpectedNetValue(chronology), /premium chronology\/PIT mismatch/)
})
test('uses a deterministic stratified bootstrap for nonconstant outcome samples', () => {
  const base = stockInput(); const input = withScenario(base, 0, { ...base.scenarios[0]!, outcomes: equityRows('var', 40, 10_000, 100).map((o, i) => ({ ...o, grossPnlMinor: i % 2 ? 10_000 : 8_000 })) })
  const a = evaluateExpectedNetValue(input), b = evaluateExpectedNetValue(input)
  assert.deepEqual(a.confidenceInterval95, b.confidenceInterval95)
  assert.ok(a.confidenceInterval95!.low < a.expectedNetMinor!)
  assert.ok(a.confidenceInterval95!.high > a.expectedNetMinor!)
})
test('bounds bootstrap configuration, computational work and scenario count', () => {
  const reps = stockInput(); reps.bootstrapReplicates = 999
  assert.throws(() => evaluateExpectedNetValue(reps), /bootstrap repetitions/)
  const heavy = { ...stockInput(), bootstrapReplicates: 20_000, scenarios: [ { scenarioId: 'huge', probability: 1, probabilityKnownAt: 9_000, outcomes: equityRows('huge', 600, 0, 0) } ] }
  assert.throws(() => evaluateExpectedNetValue(heavy), /bootstrap work exceeds/)
  const tooMany = { ...stockInput(), scenarios: Array.from({ length: 65 }, (_, i) => ({ scenarioId: `s${i}`, probability: 1 / 65, probabilityKnownAt: 9_000, outcomes: equityRows(`s${i}`, 1, 0, 0) })) }
  assert.throws(() => evaluateExpectedNetValue(tooMany), /scenario bounds/)
})
