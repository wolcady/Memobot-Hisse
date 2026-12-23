import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  crossEngineNewRiskGate, optionDayLimitDecision, optionPartialExitPlan,
  optionCancelReplaceDecision, optionOrphanPositionGuard,
} from '../../shared/option-single-leg-lifecycle.ts'
import type { CrossEngineGateInput } from '../../shared/option-single-leg-lifecycle.ts'
import type { GuardResult } from '../../shared/risk-guard.ts'
import type { RiskBudgetSnapshot } from '../../shared/risk-budget.ts'
import type { OptionExposureSnapshot } from '../../shared/option-risk-exposure.ts'

// --- crossEngineNewRiskGate (V6-XPH-0003) -------------------------------------------------------

function readyGuard(mode: 'ALLOW' | 'NO_NEW_RISK' | 'HALT' = 'ALLOW'): GuardResult {
  return {
    engines: [
      { engine: 'BIST', mode: 'ALLOW', poolId: null, reasons: [] },
      { engine: 'US_EQUITY', mode, poolId: 'us-1', reasons: [] },
      { engine: 'US_OPTIONS', mode, poolId: 'us-1', reasons: [] },
    ],
    pools: [], killSwitches: [], resets: [], recommendation: 'NONE',
  }
}
function readyBudget(availableCapital = 5000, availableRisk = 1000): RiskBudgetSnapshot {
  return {
    status: 'READY', reasons: [],
    pools: [{ id: 'us-1', currency: 'USD', availableCapital, availableRisk }],
    engines: [
      { engine: 'US_EQUITY', poolId: 'us-1', currency: 'USD', mode: 'PAPER', capitalAllocation: 0, riskBudget: 0, availableCapital, availableRisk },
      { engine: 'US_OPTIONS', poolId: 'us-1', currency: 'USD', mode: 'PAPER', capitalAllocation: 0, riskBudget: 0, availableCapital, availableRisk },
    ],
  }
}
function readyExposure(underlying = 'AAPL', grossAbsoluteDeltaExposureUsd = 1000): OptionExposureSnapshot {
  return {
    status: 'READY', accountId: 'acc-1', asOf: new Date().toISOString(), reasons: [],
    optionPositions: [],
    underlyings: [{
      underlying, equityShares: 0, equityExposureUsd: 0, optionDeltaEquivalentShares: 0,
      netDeltaEquivalentShares: 0, netDeltaExposureUsd: 0, grossAbsoluteDeltaExposureUsd,
      gammaPnlUsdForOnePercentMove: 0, vegaUsdPerVolPoint: 0, thetaUsdPerDay: 0, premiumAtRiskUsd: 0,
      optionMaximumLossUsd: 0, exerciseFlags: [], overlap: false,
    }],
    totals: { netDeltaExposureUsd: 0, grossAbsoluteDeltaExposureUsd, gammaPnlUsdForOnePercentMove: 0,
      vegaUsdPerVolPoint: 0, thetaUsdPerDay: 0, premiumAtRiskUsd: 0, optionMaximumLossUsd: 0 },
  }
}
function baseGateInput(overrides: Partial<CrossEngineGateInput> = {}): CrossEngineGateInput {
  return {
    engine: 'US_OPTIONS', guard: readyGuard(), budget: readyBudget(), exposure: readyExposure(),
    legacyEquityVeto: false, underlying: 'AAPL', maxUnderlyingGrossExposureUsd: 5000,
    requiredCapitalUsd: 500, requiredRiskUsd: 100, poolId: 'us-1',
    ...overrides,
  }
}

test('all-ready composed inputs under every limit yields ALLOW', () => {
  const result = crossEngineNewRiskGate(baseGateInput())
  assert.deepEqual(result, { status: 'ALLOW', reasons: [] })
})

test('the preserved legacy equity veto alone forces NO_NEW_RISK even if every new component is ready', () => {
  const result = crossEngineNewRiskGate(baseGateInput({ legacyEquityVeto: true }))
  assert.equal(result.status, 'NO_NEW_RISK')
  assert.ok(result.reasons.includes('LEGACY_EQUITY_VETO'))
})

test('a non-ALLOW guard mode on the shared pool forces NO_NEW_RISK for either engine', () => {
  const equity = crossEngineNewRiskGate(baseGateInput({ engine: 'US_EQUITY', guard: readyGuard('NO_NEW_RISK') }))
  assert.equal(equity.status, 'NO_NEW_RISK')
  const options = crossEngineNewRiskGate(baseGateInput({ guard: readyGuard('HALT') }))
  assert.equal(options.status, 'NO_NEW_RISK')
})

test('a blocked or insufficient shared budget forces NO_NEW_RISK', () => {
  const blockedBudget = crossEngineNewRiskGate(baseGateInput({ budget: { status: 'BLOCKED', reasons: ['X'], pools: [], engines: [] } }))
  assert.equal(blockedBudget.status, 'NO_NEW_RISK')
  const insufficient = crossEngineNewRiskGate(baseGateInput({ requiredCapitalUsd: 999_999 }))
  assert.equal(insufficient.status, 'NO_NEW_RISK')
  assert.ok(insufficient.reasons.includes('SHARED_BUDGET_INSUFFICIENT'))
})

test('a blocked exposure snapshot or an over-limit underlying forces NO_NEW_RISK', () => {
  const blockedExposure = crossEngineNewRiskGate(baseGateInput({ exposure: { status: 'BLOCKED', accountId: 'a', asOf: '', reasons: ['X'], optionPositions: [], underlyings: [], totals: null } }))
  assert.equal(blockedExposure.status, 'NO_NEW_RISK')
  const overLimit = crossEngineNewRiskGate(baseGateInput({ exposure: readyExposure('AAPL', 999_999) }))
  assert.equal(overLimit.status, 'NO_NEW_RISK')
  assert.ok(overLimit.reasons.includes('UNDERLYING_EXPOSURE_LIMIT_EXCEEDED'))
})

test('missing underlying exposure evidence (unknown account/position) never allows new risk', () => {
  const result = crossEngineNewRiskGate(baseGateInput({ underlying: 'MSFT' }))
  assert.equal(result.status, 'NO_NEW_RISK')
  assert.ok(result.reasons.includes('UNDERLYING_EXPOSURE_EVIDENCE_MISSING'))
})

// --- optionDayLimitDecision --------------------------------------------------------------------

test('an unfilled or partially filled entry near close is canceled; a fully filled one is held', () => {
  const now = Date.parse('2026-12-23T20:30:00.000Z')
  const nearClose = new Date(now + 30_000).toISOString()
  const farClose = new Date(now + 3_600_000).toISOString()
  const cancel = optionDayLimitDecision({ now, state: 'PENDING', filled: 0, qty: 2, sessionNextClose: nearClose, cancelBeforeCloseMs: 60_000 })
  assert.equal(cancel.action, 'CANCEL_REMAINDER')
  const partialCancel = optionDayLimitDecision({ now, state: 'PARTIAL', filled: 1, qty: 2, sessionNextClose: nearClose, cancelBeforeCloseMs: 60_000 })
  assert.equal(partialCancel.action, 'CANCEL_REMAINDER')
  const hold = optionDayLimitDecision({ now, state: 'PENDING', filled: 0, qty: 2, sessionNextClose: farClose, cancelBeforeCloseMs: 60_000 })
  assert.equal(hold.action, 'HOLD')
  const filled = optionDayLimitDecision({ now, state: 'FILLED', filled: 2, qty: 2, sessionNextClose: nearClose, cancelBeforeCloseMs: 60_000 })
  assert.equal(filled.action, 'HOLD')
  const fullyFilledButStillPartialState = optionDayLimitDecision({ now, state: 'PARTIAL', filled: 2, qty: 2, sessionNextClose: nearClose, cancelBeforeCloseMs: 60_000 })
  assert.equal(fullyFilledButStillPartialState.action, 'HOLD')
})

test('invalid day-limit input holds rather than guessing, and never throws', () => {
  assert.doesNotThrow(() => optionDayLimitDecision({ now: NaN, state: 'PENDING', filled: 0, qty: 1, sessionNextClose: 'x', cancelBeforeCloseMs: 1000 }))
  const result = optionDayLimitDecision({ now: NaN, state: 'PENDING', filled: 0, qty: 1, sessionNextClose: 'x', cancelBeforeCloseMs: 1000 })
  assert.equal(result.action, 'HOLD')
})

// --- optionPartialExitPlan ----------------------------------------------------------------------

test('a partial exit for less than the full remaining owned quantity is READY', () => {
  const result = optionPartialExitPlan({ ownedQty: 5, priorExitedQty: 0, requestedExitQty: 2 })
  assert.deepEqual(result, { status: 'READY', reasons: [], exitQty: 2 })
})

test('a second partial exit is validated against what remains after the first, never the original owned amount', () => {
  const result = optionPartialExitPlan({ ownedQty: 5, priorExitedQty: 2, requestedExitQty: 3 })
  assert.equal(result.status, 'READY')
  assert.equal(result.exitQty, 3)
  const overExit = optionPartialExitPlan({ ownedQty: 5, priorExitedQty: 2, requestedExitQty: 4 })
  assert.equal(overExit.status, 'BLOCKED')
})

test('exiting more than ever owned, or exiting a fully closed position, is blocked', () => {
  assert.equal(optionPartialExitPlan({ ownedQty: 2, priorExitedQty: 0, requestedExitQty: 3 }).status, 'BLOCKED')
  assert.equal(optionPartialExitPlan({ ownedQty: 2, priorExitedQty: 2, requestedExitQty: 1 }).status, 'BLOCKED')
})

// --- optionCancelReplaceDecision -----------------------------------------------------------------

test('a modest reprice on a still-cancelable order is READY; size or side change is impossible by construction', () => {
  const result = optionCancelReplaceDecision({ state: 'PENDING', side: 'buy', qty: 2, originalLimit: 5.0, replacementLimit: 5.2, replacementQty: 2, maxRepriceFraction: 0.1 })
  assert.equal(result.status, 'READY')
})

test('a reprice that changes quantity, exceeds the band, or targets a non-cancelable state is blocked', () => {
  assert.equal(optionCancelReplaceDecision({ state: 'PENDING', side: 'buy', qty: 2, originalLimit: 5.0, replacementLimit: 5.2, replacementQty: 3, maxRepriceFraction: 0.1 }).status, 'BLOCKED')
  assert.equal(optionCancelReplaceDecision({ state: 'PENDING', side: 'buy', qty: 2, originalLimit: 5.0, replacementLimit: 6.0, replacementQty: 2, maxRepriceFraction: 0.1 }).status, 'BLOCKED')
  assert.equal(optionCancelReplaceDecision({ state: 'FILLED', side: 'buy', qty: 2, originalLimit: 5.0, replacementLimit: 5.1, replacementQty: 2, maxRepriceFraction: 0.1 }).status, 'BLOCKED')
})

// --- optionOrphanPositionGuard --------------------------------------------------------------------

test('a broker order not found with a verified open position stays UNKNOWN_HOLD, never auto-voided', () => {
  assert.equal(optionOrphanPositionGuard({ brokerOrderNotFound: true, verifiedOpenPosition: true }), 'UNKNOWN_HOLD')
})

test('a broker order not found with no verified position is only then safe to void', () => {
  assert.equal(optionOrphanPositionGuard({ brokerOrderNotFound: true, verifiedOpenPosition: false }), 'SAFE_TO_VOID')
})

test('an order the broker can still find is never treated as orphaned, regardless of position state', () => {
  assert.equal(optionOrphanPositionGuard({ brokerOrderNotFound: false, verifiedOpenPosition: true }), 'NOT_ORPHANED')
  assert.equal(optionOrphanPositionGuard({ brokerOrderNotFound: false, verifiedOpenPosition: false }), 'NOT_ORPHANED')
})
