import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  assertNoCrossEngineSignalCoupling,
  evaluateEnginesIndependently,
  applyCentralAccountRiskVeto,
} from '../../shared/engine-isolation-contract.ts'
import type { RiskBudgetSnapshot } from '../../shared/risk-budget.ts'

// --- assertNoCrossEngineSignalCoupling ------------------------------------------------------------

test('ORC-004 assertNoCrossEngineSignalCoupling: allows a clean self-derived decision per engine', () => {
  assert.doesNotThrow(() => assertNoCrossEngineSignalCoupling([
    { engine: 'US_EQUITY', underlying: 'AAPL', derivedFromEngines: ['US_EQUITY'] },
    { engine: 'US_OPTIONS', underlying: 'AAPL', derivedFromEngines: ['US_OPTIONS'] },
    { engine: 'BIST', underlying: 'THYAO', derivedFromEngines: [] },
  ]))
})

test('ORC-004 assertNoCrossEngineSignalCoupling: rejects a US_EQUITY signal driving the US_OPTIONS decision on the same underlying', () => {
  assert.throws(
    () => assertNoCrossEngineSignalCoupling([
      { engine: 'US_OPTIONS', underlying: 'AAPL', derivedFromEngines: ['US_EQUITY'] },
    ]),
    /cross-engine signal coupling detected: US_OPTIONS decision for AAPL was derived from US_EQUITY/
  )
})

test('ORC-004 assertNoCrossEngineSignalCoupling: rejects the reverse direction (US_OPTIONS leaking into US_EQUITY)', () => {
  assert.throws(() => assertNoCrossEngineSignalCoupling([
    { engine: 'US_EQUITY', underlying: 'MSFT', derivedFromEngines: ['US_OPTIONS'] },
  ]))
})

test('ORC-004 assertNoCrossEngineSignalCoupling: rejects BIST coupling too (engine-pair-agnostic)', () => {
  assert.throws(() => assertNoCrossEngineSignalCoupling([
    { engine: 'BIST', underlying: 'THYAO', derivedFromEngines: ['US_EQUITY'] },
  ]))
})

test('ORC-004 assertNoCrossEngineSignalCoupling: a shared ticker string across engines is fine as long as neither derives from the other', () => {
  assert.doesNotThrow(() => assertNoCrossEngineSignalCoupling([
    { engine: 'US_EQUITY', underlying: 'SAME', derivedFromEngines: ['US_EQUITY'] },
    { engine: 'US_OPTIONS', underlying: 'SAME', derivedFromEngines: ['US_OPTIONS'] },
  ]))
})

test('ORC-004 assertNoCrossEngineSignalCoupling: rejects invalid engine id', () => {
  assert.throws(() => assertNoCrossEngineSignalCoupling([
    { engine: 'CRYPTO' as never, underlying: 'AAPL', derivedFromEngines: [] },
  ]), /invalid engine id/)
})

test('ORC-004 assertNoCrossEngineSignalCoupling: rejects blank underlying', () => {
  assert.throws(() => assertNoCrossEngineSignalCoupling([
    { engine: 'US_EQUITY', underlying: '  ', derivedFromEngines: ['US_EQUITY'] },
  ]), /invalid underlying/)
})

test('ORC-004 assertNoCrossEngineSignalCoupling: rejects malformed derivedFromEngines', () => {
  assert.throws(() => assertNoCrossEngineSignalCoupling([
    { engine: 'US_EQUITY', underlying: 'AAPL', derivedFromEngines: null as never },
  ]), /invalid derivedFromEngines/)
  assert.throws(() => assertNoCrossEngineSignalCoupling([
    { engine: 'US_EQUITY', underlying: 'AAPL', derivedFromEngines: ['NOT_AN_ENGINE' as never] },
  ]), /invalid derivedFromEngines entry/)
})

// --- evaluateEnginesIndependently ------------------------------------------------------------------

test('ORC-004 evaluateEnginesIndependently: all three engines evaluate OK when none fail', () => {
  const outcomes = evaluateEnginesIndependently(['BIST', 'US_EQUITY', 'US_OPTIONS'], engine => `${engine}-result`)
  assert.equal(outcomes.length, 3)
  for (const outcome of outcomes) {
    assert.equal(outcome.status, 'OK')
    if (outcome.status === 'OK') assert.equal(outcome.result, `${outcome.engine}-result`)
  }
})

test('ORC-004 evaluateEnginesIndependently: one engine throwing does not affect or skip the others', () => {
  const outcomes = evaluateEnginesIndependently(['BIST', 'US_EQUITY', 'US_OPTIONS'], engine => {
    if (engine === 'US_EQUITY') throw new Error('US_EQUITY pipeline exploded')
    return `${engine}-ok`
  })
  const bist = outcomes.find(o => o.engine === 'BIST')!
  const equity = outcomes.find(o => o.engine === 'US_EQUITY')!
  const options = outcomes.find(o => o.engine === 'US_OPTIONS')!
  assert.equal(bist.status, 'OK')
  if (bist.status === 'OK') assert.equal(bist.result, 'BIST-ok')
  assert.equal(options.status, 'OK')
  if (options.status === 'OK') assert.equal(options.result, 'US_OPTIONS-ok')
  assert.equal(equity.status, 'ENGINE_FAILED')
  if (equity.status === 'ENGINE_FAILED') assert.equal(equity.reason, 'US_EQUITY pipeline exploded')
})

test('ORC-004 evaluateEnginesIndependently: a non-Error throw is still captured as a string reason without propagating', () => {
  const outcomes = evaluateEnginesIndependently(['BIST', 'US_EQUITY'], engine => {
    if (engine === 'BIST') throw 'string failure'
    return 'fine'
  })
  const bist = outcomes.find(o => o.engine === 'BIST')!
  assert.equal(bist.status, 'ENGINE_FAILED')
  if (bist.status === 'ENGINE_FAILED') assert.equal(bist.reason, 'string failure')
  const equity = outcomes.find(o => o.engine === 'US_EQUITY')!
  assert.equal(equity.status, 'OK')
})

test('ORC-004 evaluateEnginesIndependently: every engine can fail independently without a batch-level throw', () => {
  const outcomes = evaluateEnginesIndependently(['BIST', 'US_EQUITY', 'US_OPTIONS'], () => {
    throw new Error('all down')
  })
  assert.equal(outcomes.length, 3)
  assert.ok(outcomes.every(o => o.status === 'ENGINE_FAILED'))
})

test('ORC-004 evaluateEnginesIndependently: rejects empty engines list', () => {
  assert.throws(() => evaluateEnginesIndependently([], () => 1), /invalid engines list/)
})

test('ORC-004 evaluateEnginesIndependently: rejects duplicate engine in batch', () => {
  assert.throws(() => evaluateEnginesIndependently(['BIST', 'BIST'], () => 1), /duplicate engine in batch: BIST/)
})

test('ORC-004 evaluateEnginesIndependently: rejects invalid engine id in batch', () => {
  assert.throws(() => evaluateEnginesIndependently(['CRYPTO' as never], () => 1), /invalid engine id/)
})

// --- applyCentralAccountRiskVeto --------------------------------------------------------------------

function readySnapshot(overrides?: Partial<RiskBudgetSnapshot>): RiskBudgetSnapshot {
  return {
    status: 'READY',
    reasons: [],
    pools: [{ id: 'us-shared', currency: 'USD', availableCapital: 5000, availableRisk: 500 }],
    engines: [
      { engine: 'BIST', poolId: 'bist-pool', currency: 'TRY', mode: 'RECOMMENDATION_ONLY', capitalAllocation: 0, riskBudget: 0, availableCapital: 10000, availableRisk: 1000 },
      { engine: 'US_EQUITY', poolId: 'us-shared', currency: 'USD', mode: 'PAPER', capitalAllocation: 1000, riskBudget: 100, availableCapital: 5000, availableRisk: 500 },
      { engine: 'US_OPTIONS', poolId: 'us-shared', currency: 'USD', mode: 'PAPER', capitalAllocation: 500, riskBudget: 50, availableCapital: 5000, availableRisk: 500 },
    ],
    ...overrides,
  }
}

test('ORC-004 applyCentralAccountRiskVeto: ENTER passes through when the shared account budget is READY with available capital/risk', () => {
  const result = applyCentralAccountRiskVeto({ engine: 'US_EQUITY', action: 'ENTER' as const }, readySnapshot())
  assert.equal(result.action, 'ENTER')
  assert.equal(result.centralVetoApplied, false)
})

test('ORC-004 applyCentralAccountRiskVeto: NO_TRADE decisions pass through unchanged, never upgraded to ENTER', () => {
  const result = applyCentralAccountRiskVeto({ engine: 'US_OPTIONS', action: 'NO_TRADE' as const }, readySnapshot({ status: 'BLOCKED', reasons: ['X'] }))
  assert.equal(result.action, 'NO_TRADE')
  assert.equal(result.centralVetoApplied, false)
})

test('ORC-004 applyCentralAccountRiskVeto: downgrades ENTER to NO_TRADE when the shared snapshot is BLOCKED', () => {
  const blocked = readySnapshot({ status: 'BLOCKED', reasons: ['SHARED_RISK_POOL_EXCEEDED:us-shared'] })
  const result = applyCentralAccountRiskVeto({ engine: 'US_OPTIONS', action: 'ENTER' as const }, blocked)
  assert.equal(result.action, 'NO_TRADE')
  assert.equal(result.centralVetoApplied, true)
  if (result.centralVetoApplied) assert.deepEqual(result.centralVetoReasons, ['SHARED_RISK_POOL_EXCEEDED:us-shared'])
})

test('ORC-004 applyCentralAccountRiskVeto: downgrades ENTER when the engine has no evidence row in the snapshot', () => {
  const noRow = readySnapshot({ engines: [] })
  const result = applyCentralAccountRiskVeto({ engine: 'US_EQUITY', action: 'ENTER' as const }, noRow)
  assert.equal(result.action, 'NO_TRADE')
  assert.equal(result.centralVetoApplied, true)
  if (result.centralVetoApplied) assert.deepEqual(result.centralVetoReasons, ['CENTRAL_BUDGET_EVIDENCE_MISSING_FOR_ENGINE'])
})

test('ORC-004 applyCentralAccountRiskVeto: downgrades ENTER when the engine\'s own available capital is exhausted (null)', () => {
  const noCapital = readySnapshot({
    engines: [{ engine: 'US_OPTIONS', poolId: 'us-shared', currency: 'USD', mode: 'PAPER', capitalAllocation: 500, riskBudget: 50, availableCapital: null, availableRisk: 500 }],
  })
  const result = applyCentralAccountRiskVeto({ engine: 'US_OPTIONS', action: 'ENTER' as const }, noCapital)
  assert.equal(result.action, 'NO_TRADE')
  if (result.centralVetoApplied) assert.deepEqual(result.centralVetoReasons, ['CENTRAL_CAPITAL_EXHAUSTED'])
})

test('ORC-004 applyCentralAccountRiskVeto: downgrades ENTER when the engine\'s own available risk is non-positive', () => {
  const noRisk = readySnapshot({
    engines: [{ engine: 'US_EQUITY', poolId: 'us-shared', currency: 'USD', mode: 'PAPER', capitalAllocation: 1000, riskBudget: 100, availableCapital: 5000, availableRisk: 0 }],
  })
  const result = applyCentralAccountRiskVeto({ engine: 'US_EQUITY', action: 'ENTER' as const }, noRisk)
  assert.equal(result.action, 'NO_TRADE')
  if (result.centralVetoApplied) assert.deepEqual(result.centralVetoReasons, ['CENTRAL_RISK_BUDGET_EXHAUSTED'])
})

test('ORC-004 applyCentralAccountRiskVeto: BIST ENTER passes on its own independent, healthy pool', () => {
  const result = applyCentralAccountRiskVeto({ engine: 'BIST', action: 'ENTER' as const }, readySnapshot())
  assert.equal(result.action, 'ENTER')
  assert.equal(result.centralVetoApplied, false)
})

test('ORC-004 applyCentralAccountRiskVeto: a US_OPTIONS exhaustion does not affect the independent BIST pool (central veto is per-engine, not blanket)', () => {
  const optionsExhausted = readySnapshot({
    engines: [
      { engine: 'BIST', poolId: 'bist-pool', currency: 'TRY', mode: 'RECOMMENDATION_ONLY', capitalAllocation: 0, riskBudget: 0, availableCapital: 10000, availableRisk: 1000 },
      { engine: 'US_OPTIONS', poolId: 'us-shared', currency: 'USD', mode: 'PAPER', capitalAllocation: 500, riskBudget: 50, availableCapital: 0, availableRisk: 500 },
    ],
  })
  const bistResult = applyCentralAccountRiskVeto({ engine: 'BIST', action: 'ENTER' as const }, optionsExhausted)
  const optionsResult = applyCentralAccountRiskVeto({ engine: 'US_OPTIONS', action: 'ENTER' as const }, optionsExhausted)
  assert.equal(bistResult.action, 'ENTER')
  assert.equal(optionsResult.action, 'NO_TRADE')
})

test('ORC-004 applyCentralAccountRiskVeto: rejects invalid engine id', () => {
  assert.throws(() => applyCentralAccountRiskVeto({ engine: 'CRYPTO' as never, action: 'ENTER' as const }, readySnapshot()), /invalid engine id/)
})

test('ORC-004 applyCentralAccountRiskVeto: rejects invalid action', () => {
  assert.throws(() => applyCentralAccountRiskVeto({ engine: 'BIST', action: 'MAYBE' as never }, readySnapshot()), /invalid action/)
})

test('ORC-004 applyCentralAccountRiskVeto: preserves extra fields on the decision through both the pass-through and veto paths', () => {
  const decision = { engine: 'US_EQUITY' as const, action: 'ENTER' as const, confidence: 0.7, strategyId: 'mean-reversion' }
  const passed = applyCentralAccountRiskVeto(decision, readySnapshot())
  assert.equal((passed as typeof decision).confidence, 0.7)
  const blocked = applyCentralAccountRiskVeto(decision, readySnapshot({ status: 'BLOCKED', reasons: ['X'] }))
  assert.equal((blocked as typeof decision & { strategyId: string }).strategyId, 'mean-reversion')
  assert.equal(blocked.action, 'NO_TRADE')
})
