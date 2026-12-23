import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  evaluateHardVeto,
  evaluateCalibratedEv,
  evaluatePortfolioFit,
  evaluateVetoPriorityDecision,
} from '../../shared/veto-priority-decision-contract.ts'
import type {
  HardVetoInput,
  PortfolioFitInput,
  VetoPriorityDecisionInput,
} from '../../shared/veto-priority-decision-contract.ts'
import type { GuardResult } from '../../shared/risk-guard.ts'
import type { CrossEngineGateInput } from '../../shared/option-single-leg-lifecycle.ts'
import type { EnsembleEvSummary } from '../../shared/ensemble-weighting-contract.ts'

function guardResult(mode: 'ALLOW' | 'NO_NEW_RISK' | 'HALT', engine: 'BIST' | 'US_EQUITY' | 'US_OPTIONS' = 'BIST', reasons: string[] = []): GuardResult {
  return {
    engines: [{ engine, mode, poolId: 'POOL-1', reasons }],
    pools: [],
    killSwitches: [],
    resets: [],
    recommendation: 'NONE',
  }
}

function crossEngineGateInput(overrides: Partial<CrossEngineGateInput> = {}): CrossEngineGateInput {
  return {
    engine: 'US_EQUITY',
    guard: guardResult('ALLOW', 'US_EQUITY'),
    budget: {
      status: 'READY',
      reasons: [],
      pools: [{ id: 'POOL-US', currency: 'USD', availableCapital: 10000, availableRisk: 2000 }],
      engines: [{ engine: 'US_EQUITY', poolId: 'POOL-US', currency: 'USD', mode: 'PAPER', capitalAllocation: 5000, riskBudget: 1000, availableCapital: 10000, availableRisk: 2000 }],
    },
    exposure: { status: 'READY', reasons: [], underlyings: [{ underlying: 'AAPL', grossAbsoluteDeltaExposureUsd: 100 }] } as any,
    legacyEquityVeto: false,
    underlying: 'AAPL',
    maxUnderlyingGrossExposureUsd: 5000,
    requiredCapitalUsd: 500,
    requiredRiskUsd: 100,
    poolId: 'POOL-US',
    ...overrides,
  }
}

// --- evaluateHardVeto: BIST -----------------------------------------------------------------------

test('BIST hard veto ALLOWs when guard mode is ALLOW', () => {
  const input: HardVetoInput = { engine: 'BIST', guard: guardResult('ALLOW', 'BIST') }
  assert.deepEqual(evaluateHardVeto(input), { verdict: 'ALLOW', reasons: [] })
})

test('BIST hard veto is NO_NEW_RISK when guard mode is NO_NEW_RISK', () => {
  const input: HardVetoInput = { engine: 'BIST', guard: guardResult('NO_NEW_RISK', 'BIST', ['WEIGHT_DRIFT']) }
  const result = evaluateHardVeto(input)
  assert.equal(result.verdict, 'NO_NEW_RISK')
  assert.deepEqual(result.reasons, ['WEIGHT_DRIFT'])
})

test('BIST hard veto is HALT when guard mode is HALT', () => {
  const input: HardVetoInput = { engine: 'BIST', guard: guardResult('HALT', 'BIST', ['KILL_SWITCH_TRIPPED']) }
  assert.equal(evaluateHardVeto(input).verdict, 'HALT')
})

test('BIST hard veto fails closed to HALT when guard evidence is missing for the engine', () => {
  const input: HardVetoInput = { engine: 'BIST', guard: guardResult('ALLOW', 'US_EQUITY') }
  const result = evaluateHardVeto(input)
  assert.equal(result.verdict, 'HALT')
  assert.deepEqual(result.reasons, ['GUARD_EVIDENCE_MISSING_FOR_ENGINE'])
})

// --- evaluateHardVeto: US_EQUITY / US_OPTIONS (reuses crossEngineNewRiskGate) ----------------------

test('US_EQUITY hard veto ALLOWs via crossEngineNewRiskGate when every component is clean', () => {
  const input: HardVetoInput = { engine: 'US_EQUITY', crossEngineGate: crossEngineGateInput() }
  assert.deepEqual(evaluateHardVeto(input), { verdict: 'ALLOW', reasons: [] })
})

test('US_EQUITY hard veto is NO_NEW_RISK when the legacy equity veto is set', () => {
  const input: HardVetoInput = { engine: 'US_EQUITY', crossEngineGate: crossEngineGateInput({ legacyEquityVeto: true }) }
  const result = evaluateHardVeto(input)
  assert.equal(result.verdict, 'NO_NEW_RISK')
  assert.ok(result.reasons.includes('LEGACY_EQUITY_VETO'))
})

test('US_EQUITY hard veto is NO_NEW_RISK when the shared budget is insufficient', () => {
  const input: HardVetoInput = {
    engine: 'US_EQUITY',
    crossEngineGate: crossEngineGateInput({ requiredCapitalUsd: 999999 }),
  }
  const result = evaluateHardVeto(input)
  assert.equal(result.verdict, 'NO_NEW_RISK')
  assert.ok(result.reasons.includes('SHARED_BUDGET_INSUFFICIENT'))
})

test('US_OPTIONS hard veto is HALT when guard mode is HALT for that engine', () => {
  const input: HardVetoInput = {
    engine: 'US_OPTIONS',
    crossEngineGate: crossEngineGateInput({ engine: 'US_OPTIONS', guard: guardResult('HALT', 'US_OPTIONS', ['KILL_SWITCH_TRIPPED']) }),
  }
  assert.equal(evaluateHardVeto(input).verdict, 'HALT')
})

test('US_EQUITY hard veto fails closed to HALT when guard evidence is missing for the engine', () => {
  const input: HardVetoInput = {
    engine: 'US_EQUITY',
    crossEngineGate: crossEngineGateInput({ guard: guardResult('ALLOW', 'US_OPTIONS') }),
  }
  assert.equal(evaluateHardVeto(input).verdict, 'HALT')
})

// --- evaluateCalibratedEv --------------------------------------------------------------------------

test('calibrated EV is READY_POSITIVE for a positive ready EV summary', () => {
  assert.equal(evaluateCalibratedEv({ status: 'READY', expectedNetMinor: 500 }), 'READY_POSITIVE')
})

test('calibrated EV is READY_NONPOSITIVE for a zero or negative ready EV summary', () => {
  assert.equal(evaluateCalibratedEv({ status: 'READY', expectedNetMinor: 0 }), 'READY_NONPOSITIVE')
  assert.equal(evaluateCalibratedEv({ status: 'READY', expectedNetMinor: -10 }), 'READY_NONPOSITIVE')
})

test('calibrated EV is ABSTAIN for an abstained EV summary', () => {
  assert.equal(evaluateCalibratedEv({ status: 'ABSTAIN_INSUFFICIENT_OUTCOMES', expectedNetMinor: null }), 'ABSTAIN')
})

test('calibrated EV rejects a malformed EV summary', () => {
  assert.throws(() => evaluateCalibratedEv({ status: 'READY', expectedNetMinor: null } as EnsembleEvSummary), /invalid EV summary/)
  assert.throws(() => evaluateCalibratedEv({ status: 'ABSTAIN_INSUFFICIENT_OUTCOMES', expectedNetMinor: 1 } as EnsembleEvSummary), /must carry a null expectedNetMinor/)
})

// --- evaluatePortfolioFit ---------------------------------------------------------------------------

test('portfolio fit is SUITABLE when the correlation-adjusted weight meets the minimum', () => {
  const input: PortfolioFitInput = { strategyId: 'S01', correlationAdjustedWeight: 0.3, minSuitableWeight: 0.2 }
  assert.deepEqual(evaluatePortfolioFit(input), { verdict: 'SUITABLE', reasons: [] })
})

test('portfolio fit is UNSUITABLE when the correlation-adjusted weight is below the minimum', () => {
  const input: PortfolioFitInput = { strategyId: 'S01', correlationAdjustedWeight: 0.05, minSuitableWeight: 0.2 }
  const result = evaluatePortfolioFit(input)
  assert.equal(result.verdict, 'UNSUITABLE')
  assert.deepEqual(result.reasons, ['CORRELATION_ADJUSTED_WEIGHT_BELOW_MINIMUM'])
})

test('portfolio fit rejects invalid inputs', () => {
  assert.throws(() => evaluatePortfolioFit({ strategyId: 'S01', correlationAdjustedWeight: -1, minSuitableWeight: 0.2 }), /invalid correlationAdjustedWeight/)
  assert.throws(() => evaluatePortfolioFit({ strategyId: 'S01', correlationAdjustedWeight: 0.3, minSuitableWeight: -1 }), /invalid minSuitableWeight/)
})

// --- evaluateVetoPriorityDecision: full sequencing -------------------------------------------------

function decisionInput(overrides: Partial<VetoPriorityDecisionInput> = {}): VetoPriorityDecisionInput {
  return {
    engine: 'BIST',
    hardVeto: { engine: 'BIST', guard: guardResult('ALLOW', 'BIST') },
    ev: { status: 'READY', expectedNetMinor: 5000 },
    portfolioFit: { strategyId: 'S01', correlationAdjustedWeight: 0.3, minSuitableWeight: 0.2 },
    confidenceScaleMinor: 10000,
    ...overrides,
  }
}

test('ENTERs with a deterministic confidence figure when every step clears', () => {
  const result = evaluateVetoPriorityDecision(decisionInput())
  assert.equal(result.action, 'ENTER')
  assert.equal(result.noTradeReason, null)
  assert.equal(result.confidence, 0.5) // 5000 / 10000
  assert.equal(result.evDecision, 'READY_POSITIVE')
  assert.equal(result.portfolioFit.verdict, 'SUITABLE')
})

test('confidence saturates to 1 and never exceeds it', () => {
  const result = evaluateVetoPriorityDecision(decisionInput({ ev: { status: 'READY', expectedNetMinor: 999999 } }))
  assert.equal(result.action, 'ENTER')
  assert.equal(result.confidence, 1)
})

test('NO_TRADE with zero confidence when the hard veto does not ALLOW (fails before EV is ever read)', () => {
  const result = evaluateVetoPriorityDecision(decisionInput({ hardVeto: { engine: 'BIST', guard: guardResult('NO_NEW_RISK', 'BIST', ['DRIFT']) } }))
  assert.equal(result.action, 'NO_TRADE')
  assert.equal(result.confidence, 0)
  assert.deepEqual(result.noTradeReason, ['DRIFT'])
  assert.equal(result.evDecision, 'ABSTAIN')
  assert.deepEqual(result.portfolioFit.reasons, ['NOT_EVALUATED_HARD_VETO_FIRST'])
})

test('NO_TRADE when the hard veto is HALT', () => {
  const result = evaluateVetoPriorityDecision(decisionInput({ hardVeto: { engine: 'BIST', guard: guardResult('HALT', 'BIST', ['KILL_SWITCH_TRIPPED']) } }))
  assert.equal(result.action, 'NO_TRADE')
  assert.deepEqual(result.noTradeReason, ['KILL_SWITCH_TRIPPED'])
})

test('NO_TRADE when EV abstains for insufficient outcomes (portfolio fit never evaluated)', () => {
  const result = evaluateVetoPriorityDecision(decisionInput({ ev: { status: 'ABSTAIN_INSUFFICIENT_OUTCOMES', expectedNetMinor: null } }))
  assert.equal(result.action, 'NO_TRADE')
  assert.deepEqual(result.noTradeReason, ['EV_ABSTAIN_INSUFFICIENT_OUTCOMES'])
  assert.deepEqual(result.portfolioFit.reasons, ['NOT_EVALUATED_EV_FIRST'])
})

test('NO_TRADE when EV is ready but not positive', () => {
  const result = evaluateVetoPriorityDecision(decisionInput({ ev: { status: 'READY', expectedNetMinor: 0 } }))
  assert.equal(result.action, 'NO_TRADE')
  assert.deepEqual(result.noTradeReason, ['EV_NOT_POSITIVE'])
})

test('NO_TRADE when portfolio fit is unsuitable despite a clean veto and positive EV', () => {
  const result = evaluateVetoPriorityDecision(decisionInput({ portfolioFit: { strategyId: 'S01', correlationAdjustedWeight: 0.01, minSuitableWeight: 0.2 } }))
  assert.equal(result.action, 'NO_TRADE')
  assert.equal(result.confidence, 0)
  assert.deepEqual(result.noTradeReason, ['CORRELATION_ADJUSTED_WEIGHT_BELOW_MINIMUM'])
})

test('rejects an invalid confidenceScaleMinor only once every prior step has cleared', () => {
  assert.throws(() => evaluateVetoPriorityDecision(decisionInput({ confidenceScaleMinor: 0 })), /invalid confidenceScaleMinor/)
  // but an earlier NO_TRADE never reaches the confidenceScaleMinor check at all
  assert.doesNotThrow(() => evaluateVetoPriorityDecision(decisionInput({
    confidenceScaleMinor: 0,
    hardVeto: { engine: 'BIST', guard: guardResult('HALT', 'BIST') },
  })))
})

test('full US_EQUITY path composes crossEngineNewRiskGate end to end', () => {
  const result = evaluateVetoPriorityDecision(decisionInput({
    engine: 'US_EQUITY',
    hardVeto: { engine: 'US_EQUITY', crossEngineGate: crossEngineGateInput() },
  }))
  assert.equal(result.action, 'ENTER')
})
