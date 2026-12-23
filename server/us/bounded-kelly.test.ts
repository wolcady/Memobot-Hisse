import assert from 'node:assert/strict'
import test from 'node:test'
import { boundedKellySize, empiricalKellyFraction, kellyBudgetFromSnapshot, kellyLogGrowth, KELLY_HARD_MAX_FRACTION } from '../../shared/bounded-kelly.ts'
import type { BoundedKellyInput } from '../../shared/bounded-kelly.ts'
import { evaluateRiskBudgets } from '../../shared/risk-budget.ts'

const NOW = Date.parse('2026-12-23T15:00:00Z')
const at = (ms: number) => new Date(NOW - ms).toISOString()
// Binary bet: 60% win +1, 40% lose -1 => exact Kelly f* = p - q = 0.2.
const binary = [...Array(36).fill(1), ...Array(24).fill(-1)] as number[]

function base(over: Partial<BoundedKellyInput> = {}): BoundedKellyInput {
  return {
    engine: 'US_EQUITY', currency: 'USD', mode: 'PAPER', instrumentId: 'SYN-1', now: NOW, maxEvidenceAgeMs: 60_000,
    account: { equityMinor: 1_000_000, cashMinor: 1_000_000, source: 'synthetic-fixture', observedAt: at(1_000) },
    budget: { capitalMinor: 1_000_000, riskMinor: 100_000, source: 'RSK-001' },
    outcomes: { netReturns: binary, source: 'synthetic-fixture', asOf: at(10_000) },
    confidenceZ: 0,
    instrument: { unitPriceMinor: 5_000, lotUnits: 1, maxLossPerUnitMinor: 500, currentLots: 0 },
    costs: { fixedPerOrderMinor: 100 },
    kelly: { requestedFraction: 0.5, approvedFraction: 0.5 },
    limits: { v5MaxPositionNotionalMinor: 1_000_000, v5MaxPositionRiskMinor: 100_000, approvedMaxNotionalMinor: 1_000_000,
      cashReserveFraction: 0.1, maxTurnoverFraction: 1, noTradeBandFraction: 0 },
    ...over,
  }
}

test('empirical Kelly matches the analytic binary-bet solution and is concave-optimal', () => {
  const { fraction, solver } = empiricalKellyFraction(binary)
  assert.equal(solver, 'interior')
  assert.ok(Math.abs(fraction - 0.2) < 1e-12)
  // Independent dense grid check on a three-outcome distribution.
  const r = [0.3, 0.3, -0.2, 0.05, -0.2, 0.3, 0.05, -0.2, 0.3, 0.05]
  const k = empiricalKellyFraction(r).fraction
  let best = 0, bestG = -Infinity
  for (let i = 0; i <= 100_000; i++) { const f = i / 100_000, g = kellyLogGrowth(r, f); if (g > bestG) { bestG = g; best = f } }
  assert.ok(Math.abs(k - best) < 2e-5)
  assert.ok(kellyLogGrowth(r, k) >= bestG - 1e-12)
})

test('small-edge Kelly approaches mu/sigma^2; zero or negative edge gives zero; boundary capped at no leverage', () => {
  const small = Array.from({ length: 200 }, (_, i) => (i % 2 ? 0.102 : -0.098))
  const mean = 0.002, varp = small.reduce((s, x) => s + (x - mean) ** 2, 0) / small.length
  assert.ok(Math.abs(empiricalKellyFraction(small).fraction - mean / varp) / (mean / varp) < 0.02)
  assert.deepEqual(empiricalKellyFraction([0.1, -0.1]), { fraction: 0, solver: 'zero-edge' })
  assert.deepEqual(empiricalKellyFraction([0.01, 0.02]), { fraction: 1, solver: 'boundary' })
  assert.throws(() => empiricalKellyFraction([0.1, -1.5]), /KELLY_RETURNS_INVALID/)
})

test('fractional Kelly sizes in whole lots within all limits', () => {
  const r = boundedKellySize(base())
  assert.equal(r.status, 'SIZED')
  assert.equal(r.recommendation, 'NONE')
  assert.equal(r.researchOnly, true)
  assert.ok(Math.abs(r.kelly!.fullFraction - 0.2) < 1e-12)
  assert.ok(Math.abs(r.kelly!.appliedFraction - 0.1) < 1e-12)
  // 0.1 * 10,000.00 USD / 50.00 USD = 20 shares.
  assert.equal(r.sizing!.targetLots, 20)
  assert.equal(r.sizing!.targetNotionalMinor, 100_000)
  assert.equal(r.sizing!.targetMaxLossMinor, 10_000)
  assert.equal(r.sizing!.binding, 'KELLY')
  assert.ok(r.kelly!.logGrowthApplied > 0 && r.kelly!.logGrowthApplied < r.kelly!.logGrowthFull)
})

test('estimation uncertainty shrinks the size and removes it when the lower bound is not positive', () => {
  const shrunk = boundedKellySize(base({ confidenceZ: 1.0 }))
  assert.ok(shrunk.kelly!.lowerBoundMean < shrunk.kelly!.meanNetReturn)
  assert.ok(shrunk.kelly!.fullFraction < 0.2)
  assert.ok(shrunk.sizing!.targetLots < 20 && shrunk.sizing!.targetLots > 0)
  const none = boundedKellySize(base({ confidenceZ: 1.645 }))
  assert.ok(none.kelly!.lowerBoundMean <= 0)
  assert.ok(none.reasons.includes('EDGE_NOT_POSITIVE_AFTER_UNCERTAINTY'))
  assert.equal(none.sizing!.targetLots, 0)
  assert.equal(none.status, 'HOLD')
})

test('automatic risk increase is forbidden: requested fraction above approval is clamped, hard max 0.5 enforced', () => {
  const r = boundedKellySize(base({ kelly: { requestedFraction: 1, approvedFraction: 0.25 } }))
  assert.ok(r.reasons.includes('FRACTION_INCREASE_REQUIRES_APPROVAL'))
  assert.ok(Math.abs(r.kelly!.appliedFraction - 0.05) < 1e-12)
  assert.equal(r.sizing!.targetLots, 10)
  const over = boundedKellySize(base({ kelly: { requestedFraction: 0.6, approvedFraction: KELLY_HARD_MAX_FRACTION + 0.01 } }))
  assert.equal(over.status, 'BLOCKED')
  assert.ok(over.reasons.includes('APPROVED_FRACTION_OUT_OF_BOUNDS'))
  const capped = boundedKellySize(base({ limits: { ...base().limits, approvedMaxNotionalMinor: 40_000 } }))
  assert.equal(capped.sizing!.targetLots, 8)
  assert.equal(capped.sizing!.binding, 'APPROVED_CAP')
  assert.ok(capped.reasons.includes('APPROVED_CAP_NOT_RAISED'))
})

test('V5 per-position notional and risk ceilings bound the total position', () => {
  const notional = boundedKellySize(base({ limits: { ...base().limits, v5MaxPositionNotionalMinor: 60_000 } }))
  assert.equal(notional.sizing!.targetLots, 12)
  assert.equal(notional.sizing!.binding, 'V5_NOTIONAL')
  const risk = boundedKellySize(base({ limits: { ...base().limits, v5MaxPositionRiskMinor: 3_000 } }))
  assert.equal(risk.sizing!.targetLots, 6)
  assert.equal(risk.sizing!.binding, 'V5_RISK')
  assert.ok(risk.sizing!.targetMaxLossMinor <= 3_000)
})

test('increases are bounded by RSK-001 engine budget, cash reserve and turnover', () => {
  const cash = boundedKellySize(base({ account: { ...base().account, cashMinor: 140_000 } }))
  // (140,000 - 100,000 reserve - 100 fixed) / 5,000 = 7 lots.
  assert.equal(cash.sizing!.targetLots, 7)
  assert.equal(cash.sizing!.binding, 'CASH_RESERVE')
  const budget = boundedKellySize(base({ budget: { capitalMinor: 1_000_000, riskMinor: 2_500, source: 'RSK-001' } }))
  assert.equal(budget.sizing!.targetLots, 5)
  assert.equal(budget.sizing!.binding, 'ENGINE_BUDGET_RISK')
  const turnover = boundedKellySize(base({ instrument: { ...base().instrument, currentLots: 4 }, limits: { ...base().limits, maxTurnoverFraction: 0.03 } }))
  assert.equal(turnover.sizing!.targetLots, 10)
  assert.equal(turnover.sizing!.deltaLots, 6)
  assert.equal(turnover.sizing!.binding, 'TURNOVER')
})

test('lot cost: whole-lot rounding never rounds up; fixed order cost can veto; options use 100 multiplier', () => {
  const pricey = boundedKellySize(base({ instrument: { ...base().instrument, unitPriceMinor: 150_000, maxLossPerUnitMinor: 10_000 } }))
  assert.equal(pricey.sizing!.targetLots, 0)
  assert.equal(pricey.status, 'HOLD')
  const costly = boundedKellySize(base({ costs: { fixedPerOrderMinor: 15_000 } }))
  assert.ok(costly.reasons.includes('LOT_COST_EXCEEDS_EDGE'))
  assert.equal(costly.sizing!.targetLots, 0)
  const opt = boundedKellySize(base({ engine: 'US_OPTIONS', instrument: { unitPriceMinor: 250, lotUnits: 100, maxLossPerUnitMinor: 250, currentLots: 0 } }))
  assert.equal(opt.status, 'SIZED')
  assert.equal(opt.sizing!.targetLots, 4)
  assert.equal(opt.sizing!.targetQuantity, 400)
  assert.equal(opt.sizing!.targetMaxLossMinor, 100_000)
  assert.equal(boundedKellySize(base({ engine: 'US_OPTIONS', instrument: { unitPriceMinor: 250, lotUnits: 10, maxLossPerUnitMinor: 250, currentLots: 0 } })).status, 'BLOCKED')
})

test('no-trade band holds small changes; over-cap positions must reduce; reductions bypass turnover/cost', () => {
  const band = boundedKellySize(base({ instrument: { ...base().instrument, currentLots: 18 }, limits: { ...base().limits, noTradeBandFraction: 0.02 } }))
  assert.equal(band.status, 'HOLD')
  assert.equal(band.sizing!.targetLots, 18)
  assert.ok(band.reasons.includes('INSIDE_NO_TRADE_BAND'))
  const reduce = boundedKellySize(base({ instrument: { ...base().instrument, currentLots: 30 }, limits: { ...base().limits, noTradeBandFraction: 0.5, maxTurnoverFraction: 0.001, v5MaxPositionNotionalMinor: 100_000 } }))
  assert.equal(reduce.status, 'REDUCE')
  assert.equal(reduce.sizing!.targetLots, 20)
  assert.ok(reduce.reasons.includes('CURRENT_EXCEEDS_HARD_CAP'))
  const exit = boundedKellySize(base({ confidenceZ: 3, instrument: { ...base().instrument, currentLots: 30 } }))
  assert.equal(exit.status, 'REDUCE')
  assert.equal(exit.sizing!.targetLots, 0)
})

test('insufficient outcomes abstain from new risk but still reduce above the hard cap', () => {
  const few = boundedKellySize(base({ outcomes: { ...base().outcomes, netReturns: binary.slice(0, 29) } }))
  assert.equal(few.status, 'ABSTAIN')
  assert.equal(few.kelly, null)
  assert.equal(few.sizing!.targetLots, 0)
  const over = boundedKellySize(base({ outcomes: { ...base().outcomes, netReturns: binary.slice(0, 10) },
    instrument: { ...base().instrument, currentLots: 30 }, limits: { ...base().limits, v5MaxPositionNotionalMinor: 50_000 } }))
  assert.equal(over.status, 'REDUCE')
  assert.equal(over.sizing!.targetLots, 10)
})

test('fails closed on unknown, stale, future or mode-violating evidence', () => {
  const cases: [Partial<BoundedKellyInput>, string][] = [
    [{ account: { ...base().account, observedAt: at(120_000) } }, 'ACCOUNT_EVIDENCE_UNKNOWN_OR_STALE'],
    [{ account: { ...base().account, observedAt: new Date(NOW + 1_000).toISOString() } }, 'ACCOUNT_EVIDENCE_UNKNOWN_OR_STALE'],
    [{ budget: null }, 'ENGINE_BUDGET_UNKNOWN'],
    [{ outcomes: { ...base().outcomes, asOf: new Date(NOW + 1).toISOString() } }, 'OUTCOME_EVIDENCE_NOT_POINT_IN_TIME'],
    [{ outcomes: { ...base().outcomes, netReturns: [...binary, NaN] } }, 'OUTCOME_RETURNS_INVALID'],
    [{ engine: 'BIST', currency: 'TRY', mode: 'PAPER' }, 'BIST_MUST_BE_TRY_RECOMMENDATION_ONLY'],
    [{ mode: 'RECOMMENDATION_ONLY' }, 'US_ENGINES_MUST_BE_USD_PAPER'],
    [{ instrument: { ...base().instrument, maxLossPerUnitMinor: 6_000 } }, 'MAX_LOSS_PER_UNIT_INVALID_LONG_ONLY'],
    [{ limits: { ...base().limits, cashReserveFraction: 0 } }, 'CASH_RESERVE_INVALID'],
  ]
  for (const [over, reason] of cases) {
    const r = boundedKellySize(base(over))
    assert.equal(r.status, 'BLOCKED', reason)
    assert.ok(r.reasons.includes(reason), reason + ' in ' + r.reasons.join(','))
    assert.equal(r.sizing, null)
  }
  const bist = boundedKellySize(base({ engine: 'BIST', currency: 'TRY', mode: 'RECOMMENDATION_ONLY' }))
  assert.equal(bist.status, 'SIZED')
  assert.equal(bist.mode, 'RECOMMENDATION_ONLY')
})

test('RSK-001 snapshot adapter requires READY evidence; results are deterministic', () => {
  const money = (amount: number | null, currency: 'TRY' | 'USD') => ({ amount, currency, source: amount === null ? null : 'synthetic', observedAt: at(1_000) })
  const pools = [
    { id: 'TR', currency: 'TRY' as const, maxAgeMs: 60_000, capital: money(100_000, 'TRY'), riskCapacity: money(10_000, 'TRY') },
    { id: 'US', currency: 'USD' as const, maxAgeMs: 60_000, capital: money(10_000, 'USD'), riskCapacity: money(1_000, 'USD') },
  ]
  const req = (engine: 'BIST' | 'US_EQUITY' | 'US_OPTIONS', poolId: string, currency: 'TRY' | 'USD', mode: 'RECOMMENDATION_ONLY' | 'PAPER', cap: number, risk: number) =>
    ({ engine, poolId, currency, mode, capitalAllocation: cap, riskBudget: risk, reservedCapital: 0, reservedRisk: 0, v5CapitalCeiling: cap, v5RiskCeiling: risk })
  const requests = [req('BIST', 'TR', 'TRY', 'RECOMMENDATION_ONLY', 1_000, 100), req('US_EQUITY', 'US', 'USD', 'PAPER', 2_000, 150.5), req('US_OPTIONS', 'US', 'USD', 'PAPER', 500, 50)]
  const ready = evaluateRiskBudgets({ pools, requests, now: NOW })
  assert.equal(ready.status, 'READY')
  assert.deepEqual(kellyBudgetFromSnapshot(ready, 'US_EQUITY', 100), { capitalMinor: 200_000, riskMinor: 15_050, source: 'RSK-001' })
  const stale = evaluateRiskBudgets({ pools: [pools[0]!, { ...pools[1]!, capital: money(null, 'USD') }], requests, now: NOW })
  assert.equal(kellyBudgetFromSnapshot(stale, 'US_EQUITY', 100), null)
  assert.deepEqual(boundedKellySize(base()), boundedKellySize(base()))
})
