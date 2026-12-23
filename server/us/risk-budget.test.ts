import assert from 'node:assert/strict'
import test from 'node:test'
import { convertRiskBudgetCurrency, evaluateRiskBudgets, type EngineRiskBudgetRequest, type RiskBudgetPool } from '../../shared/risk-budget.ts'

const now = Date.parse('2026-12-23T08:00:00Z')
const at = new Date(now).toISOString()
const pool = (id: string, currency: 'TRY' | 'USD', capital: number | null, risk: number | null): RiskBudgetPool => ({
  id, currency, maxAgeMs: 60_000,
  capital: { amount: capital, currency, source: capital === null ? null : 'verified-fixture', observedAt: capital === null ? null : at },
  riskCapacity: { amount: risk, currency, source: risk === null ? null : 'verified-fixture', observedAt: risk === null ? null : at },
})
const requests: EngineRiskBudgetRequest[] = [
  { engine: 'BIST', poolId: 'bist-virtual', currency: 'TRY', mode: 'RECOMMENDATION_ONLY', capitalAllocation: 100_000,
    riskBudget: 5_000, reservedCapital: 0, reservedRisk: 0, v5CapitalCeiling: 200_000, v5RiskCeiling: 10_000 },
  { engine: 'US_EQUITY', poolId: 'us-paper-shared', currency: 'USD', mode: 'PAPER', capitalAllocation: 4_000,
    riskBudget: 200, reservedCapital: 1_000, reservedRisk: 50, v5CapitalCeiling: 5_000, v5RiskCeiling: 250 },
  { engine: 'US_OPTIONS', poolId: 'us-paper-shared', currency: 'USD', mode: 'PAPER', capitalAllocation: 2_000,
    riskBudget: 100, reservedCapital: 500, reservedRisk: 25, v5CapitalCeiling: 3_000, v5RiskCeiling: 150 },
]
const pools = [pool('bist-virtual', 'TRY', 300_000, 20_000), pool('us-paper-shared', 'USD', 10_000, 500)]
const evaluate = (requestRows = requests, poolRows = pools) => evaluateRiskBudgets({ pools: poolRows, requests: requestRows, now })

test('separate BIST and shared US budgets stay inside V5 ceilings', () => {
  const result = evaluate()
  assert.equal(result.status, 'READY')
  assert.deepEqual(result.engines.map(row => row.engine), ['BIST', 'US_EQUITY', 'US_OPTIONS'])
  assert.equal(result.engines[0]?.currency, 'TRY')
  assert.equal(result.engines[0]?.mode, 'RECOMMENDATION_ONLY')
  assert.equal(result.pools.find(row => row.id === 'us-paper-shared')?.availableCapital, 2_500)
  assert.equal(result.pools.find(row => row.id === 'us-paper-shared')?.availableRisk, 125)
})

test('shared US account capital and risk are counted once across both engines', () => {
  const low = [pool('bist-virtual', 'TRY', 300_000, 20_000), pool('us-paper-shared', 'USD', 7_000, 350)]
  const result = evaluate(requests, low)
  assert.equal(result.status, 'BLOCKED')
  assert.ok(result.reasons.includes('SHARED_CAPITAL_POOL_EXCEEDED:us-paper-shared'))
  assert.ok(result.reasons.includes('SHARED_RISK_POOL_EXCEEDED:us-paper-shared'))
  assert.ok(result.engines.every(row => row.capitalAllocation === null && row.riskBudget === null))
})

test('unknown account capital or risk capacity blocks all new allocations', () => {
  const result = evaluate(requests, [pool('bist-virtual', 'TRY', 300_000, 20_000), pool('us-paper-shared', 'USD', null, null)])
  assert.equal(result.status, 'BLOCKED')
  assert.ok(result.reasons.includes('CAPITAL_EVIDENCE_UNKNOWN_OR_INVALID:us-paper-shared'))
  assert.ok(result.reasons.includes('RISK_CAPACITY_UNKNOWN_OR_INVALID:us-paper-shared'))
})

test('stale or future capital evidence fails closed', () => {
  const stale = pool('bist-virtual', 'TRY', 300_000, 20_000)
  stale.capital.observedAt = new Date(now - 60_001).toISOString()
  const future = pool('us-paper-shared', 'USD', 10_000, 500)
  future.riskCapacity.observedAt = new Date(now + 1).toISOString()
  const result = evaluate(requests, [stale, future])
  assert.equal(result.status, 'BLOCKED')
  assert.ok(result.reasons.includes('CAPITAL_EVIDENCE_UNKNOWN_OR_INVALID:bist-virtual'))
  assert.ok(result.reasons.includes('RISK_CAPACITY_UNKNOWN_OR_INVALID:us-paper-shared'))
})

test('V5 hard ceilings cannot be exceeded or replaced with a larger risk allocation', () => {
  const tooHigh = requests.map(row => row.engine === 'US_OPTIONS' ? { ...row, riskBudget: row.v5RiskCeiling + 0.01 } : row)
  const result = evaluate(tooHigh)
  assert.equal(result.status, 'BLOCKED')
  assert.ok(result.reasons.includes('V5_HARD_CEILING_EXCEEDED:US_OPTIONS'))
})

test('BIST cannot share the US account pool or enter PAPER mode', () => {
  const shared = requests.map(row => row.engine === 'BIST' ? { ...row, poolId: 'us-paper-shared' } : row)
  assert.ok(evaluate(shared).reasons.includes('BIST_POOL_MUST_BE_INDEPENDENT'))
  const paper = requests.map(row => row.engine === 'BIST' ? { ...row, mode: 'PAPER' as const } : row)
  assert.ok(evaluate(paper).reasons.includes('BIST_ORDERS_NOT_ALLOWED'))
})

test('duplicate or incomplete engine entries block the whole snapshot', () => {
  assert.ok(evaluate(requests.slice(1)).reasons.includes('ENGINE_SET_INCOMPLETE_OR_DUPLICATE'))
  assert.ok(evaluate([...requests, requests[0]!]).reasons.includes('ENGINE_SET_INCOMPLETE_OR_DUPLICATE'))
})

test('FX conversion requires a matching fresh source observation', () => {
  const fx = { base: 'USD' as const, quote: 'TRY' as const, rate: 35, source: 'fixture', observedAt: at }
  assert.equal(convertRiskBudgetCurrency(100, 'USD', 'TRY', fx, now, 60_000), 3_500)
  assert.equal(convertRiskBudgetCurrency(100, 'USD', 'TRY', { ...fx, observedAt: new Date(now - 60_001).toISOString() }, now, 60_000), null)
  assert.equal(convertRiskBudgetCurrency(100, 'USD', 'TRY', { ...fx, quote: 'USD' }, now, 60_000), null)
  assert.equal(convertRiskBudgetCurrency(100, 'USD', 'TRY', null, now, 60_000), null)
  assert.equal(convertRiskBudgetCurrency(100, 'TRY', 'TRY', null, now, 60_000), 100)
})
