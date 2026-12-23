import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateOptionExposure, type OptionExposureRequest, type OptionPosition } from '../../shared/option-risk-exposure.ts'

const asOf = '2026-12-23T15:00:00.000Z'
const baseOption: OptionPosition = {
  accountId: 'paper-1', positionId: 'opt-1', contractId: 'XYZ-20270115-C-100', underlying: 'XYZ', right: 'CALL', side: 'LONG',
  quantity: 2, multiplier: 100, strikeUsd: 100, markPremiumUsdPerShare: 4.2, entryPremiumUsdPerShare: 4,
  entryAt: '2026-12-20T15:00:00.000Z', spotUsd: 102,
  expiryDate: '2027-01-15', exerciseStyle: 'AMERICAN', quoteAt: asOf, greeksAt: asOf,
  greeksContractId: 'XYZ-20270115-C-100', greeksQuoteAt: asOf,
  greeks: { delta: 0.6, gamma: 0.03, thetaUsdPerSharePerDay: -0.05, vegaUsdPerSharePerVolatility: 0.2 },
}
const baseRequest: OptionExposureRequest = {
  accountId: 'paper-1', asOf, maxEvidenceAgeMs: 120_000, expiryWarningDays: 7,
  equities: [], options: [baseOption],
}
const evaluate = (overrides: Partial<OptionExposureRequest> = {}) => evaluateOptionExposure({ ...baseRequest, ...overrides })

test('computes signed option Greeks, multiplier, premium risk and max loss with explicit units', () => {
  const result = evaluate()
  assert.equal(result.status, 'READY')
  const position = result.optionPositions[0]!
  assert.equal(position.signedDeltaEquivalentShares, 120)
  assert.equal(position.deltaExposureUsd, 12_240)
  assert.equal(position.gammaPnlUsdForOnePercentMove, 3.1212)
  assert.equal(position.vegaUsdPerVolPoint, 0.4)
  assert.equal(position.thetaUsdPerDay, -10)
  assert.equal(position.premiumAtRiskUsd, 800)
  assert.equal(position.maximumLossUsd, 800)
})

test('aggregates equity and option delta on the same underlying and marks overlap', () => {
  const result = evaluate({ equities: [{ accountId: 'paper-1', positionId: 'eq-1', underlying: 'XYZ', shares: 50, markUsd: 102, observedAt: asOf }] })
  assert.equal(result.status, 'READY')
  const row = result.underlyings[0]!
  assert.equal(row.equityExposureUsd, 5_100)
  assert.equal(row.optionDeltaEquivalentShares, 120)
  assert.equal(row.netDeltaEquivalentShares, 170)
  assert.equal(row.netDeltaExposureUsd, 17_340)
  assert.equal(row.overlap, true)
})

test('short puts use signed Greeks, zero premium debit and bounded expiry loss', () => {
  const result = evaluate({ options: [{ ...baseOption, side: 'SHORT', right: 'PUT', strikeUsd: 100,
    spotUsd: 98, markPremiumUsdPerShare: 2.8, entryPremiumUsdPerShare: 3,
    contractId: 'XYZ-20270115-P-100', greeksContractId: 'XYZ-20270115-P-100',
    greeks: { ...baseOption.greeks, delta: -0.4 } }] })
  assert.equal(result.status, 'READY')
  assert.equal(result.optionPositions[0]!.signedDeltaEquivalentShares, 80)
  assert.equal(result.optionPositions[0]!.premiumAtRiskUsd, 0)
  assert.equal(result.optionPositions[0]!.maximumLossUsd, 19_400)
  assert.equal(result.optionPositions[0]!.vegaUsdPerVolPoint, -0.4)
  assert.equal(result.optionPositions[0]!.thetaUsdPerDay, 10)
})

test('blocks an unbounded naked short call instead of reporting a finite maximum loss', () => {
  const result = evaluate({ options: [{ ...baseOption, side: 'SHORT' }] })
  assert.equal(result.status, 'BLOCKED')
  assert.ok(result.reasons.includes('UNBOUNDED_SHORT_CALL_MAX_LOSS'))
  assert.equal(result.totals, null)
})

test('surfaces expiry and exercise flags without inferring assignment', () => {
  const result = evaluate({ asOf: '2027-01-15T16:00:00.000Z', maxEvidenceAgeMs: 120_000,
    options: [{ ...baseOption, expiryDate: '2027-01-15', quoteAt: '2027-01-15T15:59:00.000Z',
      greeksAt: '2027-01-15T15:59:00.000Z', greeksQuoteAt: '2027-01-15T15:59:00.000Z', spotUsd: 102 }] })
  assert.equal(result.status, 'READY')
  assert.deepEqual(result.optionPositions[0]!.exerciseFlags, ['EXPIRY_TODAY', 'EXPIRING_SOON', 'IN_THE_MONEY'])
})

test('flags near-term American early exercise risk for an in-the-money option', () => {
  const result = evaluate({ options: [{ ...baseOption, expiryDate: '2026-12-27' }] })
  assert.equal(result.status, 'READY')
  assert.deepEqual(result.optionPositions[0]!.exerciseFlags,
    ['EXPIRING_SOON', 'IN_THE_MONEY', 'AMERICAN_EARLY_EXERCISE'])
})

test('blocks stale or future quote and Greeks timestamps', () => {
  const stale = evaluate({ options: [{ ...baseOption, quoteAt: '2026-12-23T14:00:00.000Z' }] })
  assert.equal(stale.status, 'BLOCKED')
  assert.ok(stale.reasons.includes('OPTION_QUOTE_STALE_FUTURE_OR_INVALID'))
  const future = evaluate({ options: [{ ...baseOption, greeksAt: '2026-12-23T15:00:00.001Z' }] })
  assert.equal(future.status, 'BLOCKED')
  assert.ok(future.reasons.includes('OPTION_GREEKS_STALE_FUTURE_OR_INVALID'))
})

test('blocks a position entry timestamp after the requested as-of time', () => {
  const future = evaluate({ options: [{ ...baseOption, entryAt: '2026-12-23T15:00:00.001Z' }] })
  assert.equal(future.status, 'BLOCKED')
  assert.ok(future.reasons.includes('OPTION_ENTRY_FUTURE_OR_INVALID'))
})

test('blocks expired contracts and invalid Greeks instead of partial aggregation', () => {
  const expired = evaluate({ asOf: '2027-01-16T16:00:00.000Z', maxEvidenceAgeMs: 120_000,
    options: [{ ...baseOption, expiryDate: '2027-01-15', quoteAt: '2027-01-16T15:59:00.000Z',
      greeksAt: '2027-01-16T15:59:00.000Z', greeksQuoteAt: '2027-01-16T15:59:00.000Z' }] })
  assert.equal(expired.status, 'BLOCKED')
  assert.ok(expired.reasons.includes('OPTION_EXPIRED_POSITION'))
  const invalid = evaluate({ options: [{ ...baseOption, greeks: { ...baseOption.greeks, delta: 1.5 } }] })
  assert.equal(invalid.status, 'BLOCKED')
  assert.ok(invalid.reasons.includes('OPTION_GREEKS_INVALID'))
})

test('blocks duplicate positions and mismatched equity versus option spot', () => {
  const duplicate = evaluate({ equities: [{ accountId: 'paper-1', positionId: 'opt-1', underlying: 'XYZ', shares: 1, markUsd: 102, observedAt: asOf }] })
  assert.equal(duplicate.status, 'BLOCKED')
  assert.ok(duplicate.reasons.includes('POSITION_ID_INVALID_OR_DUPLICATE'))
  const spotMismatch = evaluate({ equities: [{ accountId: 'paper-1', positionId: 'eq-1', underlying: 'XYZ', shares: 1, markUsd: 101, observedAt: asOf }] })
  assert.equal(spotMismatch.status, 'BLOCKED')
  assert.ok(spotMismatch.reasons.includes('OPTION_SPOT_MISMATCH'))
})

test('blocks unsupported multiplier and invalid expiry date', () => {
  const multiplier = evaluate({ options: [{ ...baseOption, multiplier: 10 }] })
  assert.equal(multiplier.status, 'BLOCKED')
  assert.ok(multiplier.reasons.includes('OPTION_POSITION_INVALID'))
  const expiry = evaluate({ options: [{ ...baseOption, expiryDate: '2027-02-30' }] })
  assert.equal(expiry.status, 'BLOCKED')
  assert.ok(expiry.reasons.includes('OPTION_POSITION_INVALID'))
})

test('blocks Greeks that do not identify the same option contract and quote', () => {
  const mismatch = evaluate({ options: [{ ...baseOption, greeksContractId: 'OTHER' }] })
  assert.equal(mismatch.status, 'BLOCKED')
  assert.ok(mismatch.reasons.includes('GREEKS_CONTRACT_OR_QUOTE_MISMATCH'))
})

test('blocks cross-account or stale equity evidence rather than mixing portfolio snapshots', () => {
  const mismatch = evaluate({ equities: [{ accountId: 'other-account', positionId: 'eq-1', underlying: 'XYZ',
    shares: 20, markUsd: 102, observedAt: asOf }] })
  assert.equal(mismatch.status, 'BLOCKED')
  assert.ok(mismatch.reasons.includes('POSITION_ACCOUNT_MISMATCH'))
  const stale = evaluate({ equities: [{ accountId: 'paper-1', positionId: 'eq-1', underlying: 'XYZ',
    shares: 20, markUsd: 102, observedAt: '2026-12-23T14:00:00.000Z' }] })
  assert.equal(stale.status, 'BLOCKED')
  assert.ok(stale.reasons.includes('EQUITY_MARK_STALE_FUTURE_OR_INVALID'))
})

test('aggregates long and short Greeks by underlying and keeps totals deterministic', () => {
  const put: OptionPosition = { ...baseOption, positionId: 'opt-2', contractId: 'XYZ-20270115-P-100',
    greeksContractId: 'XYZ-20270115-P-100',
    right: 'PUT', side: 'LONG', greeks: { ...baseOption.greeks, delta: -0.25 } }
  const result = evaluate({ options: [baseOption, put] })
  assert.equal(result.status, 'READY')
  assert.equal(result.optionPositions[1]!.signedDeltaEquivalentShares, -50)
  assert.equal(result.underlyings[0]!.optionDeltaEquivalentShares, 70)
  assert.equal(result.totals!.premiumAtRiskUsd, 1_600)
  assert.equal(result.totals!.optionMaximumLossUsd, 1_600)
})

