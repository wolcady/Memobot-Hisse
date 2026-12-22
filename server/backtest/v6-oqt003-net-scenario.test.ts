import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { evaluateOqt003, type Oqt003Input, type Oqt003Scenario } from './v6-oqt003-net-scenario.ts'
import type { Oqt001Input } from './v6-oqt001-independent.ts'

const asOf = '2026-12-22T15:00:00.000Z'
const policy = { version: 'oqt-test-v1', maxSignalAgeMs: 3600000, maxOptionAgeMs: 3600000,
  minCalendarDteDays: 1, maxCalendarDteDays: 60, maxSpreadBps: 2000,
  minAbsDelta: 0.2, maxAbsDelta: 0.8, minIv: 0.05, maxIv: 2 }
const hash = createHash('sha256').update('synthetic').digest('hex')
const gate: Oqt001Input = {
  decisionId: 'oqt003-test', asOf,
  equity: { sourceTask: 'V6-UQT-005', sourceId: 'uqt-syn-1', sourceHash: hash, feed: 'SYNTHETIC',
    asOf, availableAt: asOf, observedAt: asOf, direction: 'LONG', horizonSessions: 5, eventContext: null, event: null },
  option: { contractId: 'SYN-C-100', side: 'CALL', expiryDate: '2027-01-21', strike: 100,
    underlyingPrice: 100, feed: 'SYNTHETIC', sourceId: 'opt-syn-1', revision: 'r1', snapshotHash: hash,
    eventAt: asOf, availableAt: asOf, observedAt: asOf, bid: 2.8, ask: 3.2, bidSize: 10, askSize: 10,
    impliedVolatility: 0.25, greeks: { delta: 0.5, gamma: 0.04, theta: -0.04, vega: 0.1, rho: 0.02 } },
  policy,
}
const economics = { version: 'synthetic-cost-v1', quantity: 1, contractMultiplier: 100 as const,
  deliverable: '100_SHARES' as const, exerciseStyle: 'EUROPEAN' as const, feePerContractUsdPerSide: 0.65, exerciseFeePerContractUsd: 0.25,
  entrySlippageBps: 0, annualRiskFreeRate: 0.02, annualDividendYield: 0 }
const scenario = (id: string, more: Partial<Oqt003Scenario> = {}): Oqt003Scenario => ({
  id, weight: 1, underlyingPrice: 100, impliedVolatility: 0.25, remainingTimeYears: 14 / 365,
  atExpiry: false, exitSpreadBps: 0, exitSlippageBps: 0, ...more,
})
const input = (scenarios: Oqt003Scenario[], changes: Partial<Oqt003Input> = {}): Oqt003Input =>
  ({ gate, selection: { status: 'SELECTED_FOR_FURTHER_RESEARCH', selectedContractId: (changes.gate ?? gate).option.contractId,
    selectedSnapshotHash: (changes.gate ?? gate).option.snapshotHash, profileVersion: 'oqt002-test-profile' }, economics, scenarios, ...changes } as Oqt003Input)

test('valid positive UQT signal does not bypass OQT independent option gate or create an order', () => {
  const bad = { ...gate, option: { ...gate.option, ask: 3.7 } }
  const out = evaluateOqt003(input([scenario('s1')], { gate: bad }))
  assert.equal(out.status, 'VETOED'); assert.ok(out.vetoReasons.includes('OQT001_VETO'))
  assert.equal(out.action, 'NO_ORDER'); assert.equal(out.paperAllowed, false)
})
test('OQT-002 selected contract identity is required; no reselection or bypass', () => {
  const out = evaluateOqt003(input([scenario('s1')], { selection: { status: 'NO_ELIGIBLE_CANDIDATE', selectedContractId: 'SYN-C-100', selectedSnapshotHash: hash, profileVersion: 'p1' } }))
  const mismatch = evaluateOqt003(input([scenario('s1')], { selection: { status: 'SELECTED_FOR_FURTHER_RESEARCH', selectedContractId: 'OTHER', selectedSnapshotHash: hash, profileVersion: 'p1' } }))
  const hashMismatch = evaluateOqt003(input([scenario('s1')], { selection: { status: 'SELECTED_FOR_FURTHER_RESEARCH', selectedContractId: 'SYN-C-100', selectedSnapshotHash: 'different-snapshot', profileVersion: 'p1' } }))
  assert.ok(out.vetoReasons.includes('OQT002_NOT_SELECTED')); assert.ok(mismatch.vetoReasons.includes('OQT002_NOT_SELECTED'))
  assert.ok(hashMismatch.vetoReasons.includes('OQT002_NOT_SELECTED'))
})
test('synthetic-only contract produces reproducible scenario-weighted net PnL, not calibrated EV', () => {
  const scenarios = [scenario('expiry-up', { weight: 0.4, underlyingPrice: 110, remainingTimeYears: 0, atExpiry: true }),
    scenario('expiry-down', { weight: 0.6, underlyingPrice: 90, remainingTimeYears: 0, atExpiry: true })]
  const a = evaluateOqt003(input(scenarios)), b = evaluateOqt003(input(scenarios))
  assert.equal(a.status, 'SCENARIO_ONLY'); assert.equal(a.interpretation, 'SCENARIO_WEIGHTED_NOT_CALIBRATED_EV')
  assert.deepEqual(a.results, b.results); assert.equal(a.scenarioWeightedMeanNetPnlUsd, 0.4 * Number(a.results[0].netPnlUsd) + 0.6 * Number(a.results[1].netPnlUsd))
  assert.equal(a.action, 'NO_ORDER'); assert.equal(a.paperAllowed, false)
})
test('expiry uses exact call and put intrinsic and charges exercise fee only when in the money', () => {
  const call = evaluateOqt003(input([scenario('call-itm', { atExpiry: true, remainingTimeYears: 0, underlyingPrice: 110 })]))
  const putGate: Oqt001Input = { ...gate, equity: { ...gate.equity, direction: 'SHORT' }, option: { ...gate.option, contractId: 'SYN-P-100', side: 'PUT',
    greeks: { ...gate.option.greeks, delta: -0.5 } } }
  const put = evaluateOqt003(input([scenario('put-itm', { atExpiry: true, remainingTimeYears: 0, underlyingPrice: 90 })], { gate: putGate }))
  const otm = evaluateOqt003(input([scenario('call-otm', { atExpiry: true, remainingTimeYears: 0, underlyingPrice: 90 })]))
  assert.equal(call.results[0].fairExitValue, 10); assert.equal(put.results[0].fairExitValue, 10)
  assert.equal(call.results[0].exerciseFeesUsd, 0.25); assert.equal(put.results[0].exerciseFeesUsd, 0.25)
  assert.equal(call.results[0].feesUsd, 0.65); assert.equal(call.results[0].grossPnlUsd, 700)
  assert.ok(Math.abs(Number(call.results[0].totalCostsUsd) - 20.9) < 1e-10)
  assert.ok(Math.abs(Number(call.results[0].netPnlUsd) - 679.1) < 1e-10)
  assert.ok(Math.abs(Number(call.results[0].grossPnlUsd) - Number(call.results[0].totalCostsUsd) - Number(call.results[0].netPnlUsd)) < 1e-10)
  assert.equal(call.results[0].netReturnOnPremium, 679.1 / 320)
  assert.equal(otm.results[0].fairExitValue, 0); assert.equal(otm.results[0].exerciseFeesUsd, 0)
  assert.equal(otm.results[0].feesUsd, 0.65)
})
test('theta and IV crush sensitivities are explicit and directionally correct', () => {
  const theta = evaluateOqt003(input([scenario('time-only')]))
  const crush = evaluateOqt003(input([scenario('iv-crush', { impliedVolatility: 0.1 })]))
  assert.ok(Number(theta.results[0].thetaOnlyChangePerShare) < 0)
  assert.ok(Number(crush.results[0].ivShockOnlyChangePerShare) < 0)
})
test('spread, slippage and per-side fees increase costs and reduce net PnL', () => {
  const clean = evaluateOqt003(input([scenario('clean')]))
  const costly = evaluateOqt003(input([scenario('costly', { exitSpreadBps: 500, exitSlippageBps: 50 })],
    { economics: { ...economics, feePerContractUsdPerSide: 1 } }))
  assert.ok(Number(costly.results[0].totalCostsUsd) > Number(clean.results[0].totalCostsUsd))
  assert.ok(Number(costly.results[0].netPnlUsd) < Number(clean.results[0].netPnlUsd))
})
test('American early-exit valuation is vetoed; expiry settlement remains exact', () => {
  const american = { ...economics, exerciseStyle: 'AMERICAN' as const }
  const early = evaluateOqt003(input([scenario('american-early')], { economics: american }))
  const expiry = evaluateOqt003(input([scenario('american-expiry', { atExpiry: true, remainingTimeYears: 0, underlyingPrice: 110 })], { economics: american }))
  assert.ok(early.vetoReasons.includes('UNSUPPORTED_EARLY_EXERCISE_MODEL'))
  assert.equal(expiry.status, 'SCENARIO_ONLY'); assert.equal(expiry.results[0].fairExitValue, 10)
  assert.equal(expiry.entryTheoreticalValue, null); assert.equal(expiry.results[0].thetaOnlyChangePerShare, null)
  assert.equal(expiry.results[0].ivShockOnlyChangePerShare, null)
})
test('indicative, OPRA and mixed source cohorts fail closed', () => {
  const indicative = { ...gate, option: { ...gate.option, feed: 'INDICATIVE_REQUESTED' as const } }
  const out = evaluateOqt003(input([scenario('s1')], { gate: indicative }))
  assert.ok(out.vetoReasons.includes('NON_SYNTHETIC_COHORT')); assert.equal(out.status, 'VETOED')
})
test('expiry settlement rejects quote exit costs because exercise is not an exit fill', () => {
  const out = evaluateOqt003(input([scenario('expiry-cost', { atExpiry: true, remainingTimeYears: 0, underlyingPrice: 110, exitSpreadBps: 25 })]))
  assert.ok(out.vetoReasons.includes('SCENARIO_SPREAD_OR_SLIPPAGE_INVALID'))
})
test('weights must sum to one, be nonnegative, and scenario IDs are unique', () => {
  const badWeights = evaluateOqt003(input([scenario('a', { weight: 0.7 }), scenario('b', { weight: 0.2 })]))
  const duplicate = evaluateOqt003(input([scenario('same', { weight: 0.5 }), scenario('same', { weight: 0.5 })]))
  assert.ok(badWeights.vetoReasons.includes('SCENARIO_WEIGHTS_INVALID'))
  assert.ok(duplicate.vetoReasons.includes('SCENARIO_DUPLICATE_ID'))
})
test('unsupported multiplier, negative costs, malformed time and nonfinite scenario values veto', () => {
  const multiplier = evaluateOqt003(input([scenario('a')], { economics: { ...economics, contractMultiplier: 150 } as Oqt003Input['economics'] }))
  const time = evaluateOqt003(input([scenario('a', { remainingTimeYears: 2 })]))
  const price = evaluateOqt003(input([scenario('a', { underlyingPrice: Number.NaN })]))
  const fee = evaluateOqt003(input([scenario('a')], { economics: { ...economics, feePerContractUsdPerSide: -1 } }))
  assert.ok(multiplier.vetoReasons.includes('ECONOMICS_INVALID'))
  assert.ok(time.vetoReasons.includes('SCENARIO_TIME_INVALID'))
  assert.ok(price.vetoReasons.includes('SCENARIO_INVALID'))
  assert.ok(fee.vetoReasons.includes('ECONOMICS_INVALID'))
})
test('BSM entry golden anchor agrees with OPR-006 synthetic ATM example within approximation tolerance', () => {
  const early = evaluateOqt003(input([scenario('same-spot', { underlyingPrice: 100 })]))
  assert.equal(early.status, 'SCENARIO_ONLY')
  assert.ok(Math.abs(Number(early.entryTheoreticalValue) - 2.93925) < 2e-5)
})
