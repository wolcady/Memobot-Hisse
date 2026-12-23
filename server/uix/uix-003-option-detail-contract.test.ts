import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildOptionDetailSnapshot,
  assertUnderlyingContractConsistency,
  assertNoCrossLedgerMixing,
  type OptionDetailSnapshotInput,
  type OptionLedgerView,
  type OptionGreeksPerShare,
} from '../../shared/option-detail-contract.ts'

const greeks: OptionGreeksPerShare = { delta: 0.45, gamma: 0.02, thetaUsdPerSharePerDay: -0.03, vegaUsdPerSharePerVolatility: 0.11 }

function baseInput(overrides: Partial<OptionDetailSnapshotInput> = {}): OptionDetailSnapshotInput {
  return {
    generatedAt: '2026-12-24T12:00:00.000Z',
    underlying: { state: 'EMPTY', instrumentId: 'AAPL', source: null, currency: null, asOf: null, lastPrice: null },
    engine: 'US_OPTIONS',
    tradeDataClass: 'PAPER',
    contract: { state: 'EMPTY', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', right: 'CALL', expiry: null, strike: null, multiplier: null, exerciseStyle: null, feed: 'indicative', bid: null, ask: null, quoteAt: null },
    chain: [],
    ivSurface: [],
    greeks: { state: 'EMPTY', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', greeksAt: null, greeks: null },
    evDistribution: { state: 'EMPTY', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', bins: [], sampleSize: null, reliabilityGate: 'UNKNOWN' },
    ledger: [],
    risk: { state: 'EMPTY', underlying: 'AAPL', regimeLabel: null, maxLossUsd: null, correlatedPremiumUsd: null, vetoActive: null, vetoReason: null },
    exit: { state: 'EMPTY', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', plannedStopLossUsd: null, dteRemaining: null, exitPolicy: null, invalidation: null },
    ...overrides,
  }
}

test('packages a clean empty (no data) snapshot', () => {
  const snap = buildOptionDetailSnapshot(baseInput())
  assert.equal(snap.activationEligible, false)
  assert.equal(snap.underlying.instrumentId, 'AAPL')
})

test('packages a clean fully-available snapshot', () => {
  const snap = buildOptionDetailSnapshot(baseInput({
    underlying: { state: 'AVAILABLE', instrumentId: 'AAPL', source: 'exchange-feed', currency: 'USD', asOf: '2026-12-24T10:00:00.000Z', lastPrice: 195.5 },
    contract: { state: 'AVAILABLE', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', right: 'CALL', expiry: '2027-01-15', strike: 200, multiplier: 100, exerciseStyle: 'AMERICAN', feed: 'opra', bid: 5.1, ask: 5.3, quoteAt: '2026-12-24T10:00:00.000Z' },
    greeks: { state: 'AVAILABLE', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', greeksAt: '2026-12-24T10:00:00.000Z', greeks },
  }))
  assert.equal(snap.contract.strike, 200)
  assert.deepEqual(snap.greeks.greeks, greeks)
})

test('rejects invalid generatedAt', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({ generatedAt: 'not-a-date' } as any)), /invalid generatedAt/)
})

test('rejects a non-US_OPTIONS engine', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({ engine: 'BIST' as any })), /invalid engine/)
})

test('rejects invalid field state', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({ underlying: { ...baseInput().underlying, state: 'HEALTHY' as any } })), /invalid underlying state/)
})

test('rejects invalid option right', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({ contract: { ...baseInput().contract, right: 'BOTH' as any } })), /invalid contract right/)
})

test('rejects invalid feed value', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({ contract: { ...baseInput().contract, feed: 'live' as any } })), /invalid contract feed/)
})

// --- assertUnderlyingContractConsistency ---

test('underlying-consistency: empty root underlying throws', () => {
  assert.throws(() => assertUnderlyingContractConsistency('', []), /invalid underlying/)
})

test('underlying-consistency: matching records pass', () => {
  assert.doesNotThrow(() => assertUnderlyingContractConsistency('AAPL', [{ underlying: 'AAPL' }, { underlying: 'AAPL' }]))
})

test('underlying-consistency: mismatched record throws', () => {
  assert.throws(() => assertUnderlyingContractConsistency('AAPL', [{ underlying: 'MSFT' }]), /underlying mismatch/)
})

test('end-to-end: contract naming a different underlying than root is rejected', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({
    contract: { ...baseInput().contract, underlying: 'MSFT' },
  })), /underlying mismatch/)
})

test('end-to-end: chain entry naming a different underlying than root is rejected', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({
    chain: [{ state: 'AVAILABLE', underlying: 'MSFT', contractId: 'X', right: 'PUT', expiry: '2027-01-15', strike: 190, feed: 'opra', bid: 2, ask: 2.2, impliedVolatility: 0.3 }],
  })), /underlying mismatch/)
})

// --- assertNoCrossLedgerMixing ---

const ledgerRow = (ledgerType: OptionLedgerView['ledgerType']): OptionLedgerView => ({
  state: 'AVAILABLE', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', ledgerType, tradeDataClass: 'PAPER', quantity: 1, markPremiumUsdPerShare: 5.2,
})

test('cross-ledger: distinct ledger types for same contract pass', () => {
  assert.doesNotThrow(() => assertNoCrossLedgerMixing([ledgerRow('VIRTUAL_MODEL'), ledgerRow('PAPER_BROKER_VERIFIED')]))
})

test('cross-ledger: duplicate ledger type for same contract throws', () => {
  assert.throws(() => assertNoCrossLedgerMixing([ledgerRow('VIRTUAL_MODEL'), ledgerRow('VIRTUAL_MODEL')]), /cross-ledger mixing/)
})

test('end-to-end: duplicate ledger record is rejected', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({
    ledger: [ledgerRow('PAPER_BROKER_VERIFIED'), ledgerRow('PAPER_BROKER_VERIFIED')],
  })), /cross-ledger mixing/)
})

// --- activationEligible is always false, never a caller input ---

test('activationEligible is always false regardless of other fields', () => {
  const snap = buildOptionDetailSnapshot(baseInput({
    ledger: [ledgerRow('PAPER_BROKER_VERIFIED')],
  }))
  assert.equal(snap.activationEligible, false)
})

test('activationEligible is not part of the input type (structural check via any-cast ignored)', () => {
  const input: any = baseInput()
  input.activationEligible = true
  const snap = buildOptionDetailSnapshot(input)
  assert.equal(snap.activationEligible, false)
})

// --- placeholder enforcement across cards ---

test('placeholder: STALE contract carrying a bid/ask throws (no invented quote)', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({
    contract: { state: 'STALE', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', right: 'CALL', expiry: null, strike: null, multiplier: null, exerciseStyle: null, feed: 'opra', bid: 5.1, ask: 5.3, quoteAt: null },
  })), /placeholder violation: contract/)
})

test('placeholder: ERROR chain entry carrying an IV throws', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({
    chain: [{ state: 'ERROR', underlying: 'AAPL', contractId: 'X', right: 'PUT', expiry: null, strike: null, feed: 'indicative', bid: null, ask: null, impliedVolatility: 0.4 }],
  })), /placeholder violation: chain/)
})

test('placeholder: DISABLED risk carrying a vetoActive flag throws', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({
    risk: { state: 'DISABLED', underlying: 'AAPL', regimeLabel: null, maxLossUsd: null, correlatedPremiumUsd: null, vetoActive: true, vetoReason: null },
  })), /placeholder violation: risk/)
})

test('placeholder: UNKNOWN exit carrying a plannedStopLossUsd throws', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({
    exit: { state: 'UNKNOWN', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', plannedStopLossUsd: 150, dteRemaining: null, exitPolicy: null, invalidation: null },
  })), /placeholder violation: exit/)
})

// --- Greeks card: state governs object presence ---

test('greeks: AVAILABLE state without a greeks object throws', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({
    greeks: { state: 'AVAILABLE', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', greeksAt: '2026-12-24T10:00:00.000Z', greeks: null },
  })), /AVAILABLE state requires a greeks object/)
})

test('greeks: non-AVAILABLE state carrying a greeks object throws', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({
    greeks: { state: 'STALE', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', greeksAt: '2026-12-24T10:00:00.000Z', greeks },
  })), /placeholder violation: greeks/)
})

test('greeks: a non-finite greek value throws', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({
    greeks: { state: 'AVAILABLE', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', greeksAt: '2026-12-24T10:00:00.000Z', greeks: { ...greeks, delta: NaN } },
  })), /invalid greeks.delta/)
})

// --- EV distribution ---

test('evDistribution: invalid reliability gate throws', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({
    evDistribution: { state: 'AVAILABLE', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', bins: [], sampleSize: 100, reliabilityGate: 'MAYBE' as any },
  })), /invalid evDistribution.reliabilityGate/)
})

test('evDistribution: bin with empty bucket label throws', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({
    evDistribution: { state: 'AVAILABLE', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', bins: [{ bucket: '', probability: 0.5, evUsd: 10 }], sampleSize: 100, reliabilityGate: 'PASS' },
  })), /invalid evDistribution bin.bucket/)
})

test('evDistribution: valid bins with PASS gate accepted', () => {
  const snap = buildOptionDetailSnapshot(baseInput({
    evDistribution: { state: 'AVAILABLE', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', bins: [{ bucket: '0-5%', probability: 0.6, evUsd: 12 }], sampleSize: 500, reliabilityGate: 'PASS' },
  }))
  assert.equal(snap.evDistribution.bins.length, 1)
})

// --- immutability ---

test('immutability: mutating returned chain array does not affect a second build', () => {
  const input = baseInput({ chain: [{ state: 'AVAILABLE', underlying: 'AAPL', contractId: 'X', right: 'CALL', expiry: '2027-01-15', strike: 200, feed: 'opra', bid: 5, ask: 5.2, impliedVolatility: 0.25 }] })
  const snap1 = buildOptionDetailSnapshot(input)
  snap1.chain.push({ state: 'EMPTY', underlying: 'AAPL', contractId: 'Y', right: 'PUT', expiry: null, strike: null, feed: 'indicative', bid: null, ask: null, impliedVolatility: null })
  const snap2 = buildOptionDetailSnapshot(input)
  assert.equal(snap2.chain.length, 1)
})

test('immutability: mutating returned greeks object does not affect the source input', () => {
  const g = { ...greeks }
  const input = baseInput({ greeks: { state: 'AVAILABLE', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', greeksAt: '2026-12-24T10:00:00.000Z', greeks: g } })
  const snap = buildOptionDetailSnapshot(input)
  snap.greeks.greeks!.delta = 999
  assert.equal(g.delta, 0.45)
})

test('immutability: mutating returned evDistribution.bins does not affect the source input', () => {
  const bins = [{ bucket: '0-5%', probability: 0.6, evUsd: 12 }]
  const input = baseInput({ evDistribution: { state: 'AVAILABLE', underlying: 'AAPL', contractId: 'AAPL-2027-01-15-C-200', bins, sampleSize: 500, reliabilityGate: 'PASS' } })
  const snap = buildOptionDetailSnapshot(input)
  snap.evDistribution.bins.push({ bucket: '5-10%', probability: 0.4, evUsd: 8 })
  assert.equal(bins.length, 1)
})

test('ledger: valid ledger types accepted', () => {
  const snap = buildOptionDetailSnapshot(baseInput({ ledger: [ledgerRow('VIRTUAL_MODEL')] }))
  assert.equal(snap.ledger[0].ledgerType, 'VIRTUAL_MODEL')
})

test('ledger: invalid ledger type throws', () => {
  assert.throws(() => buildOptionDetailSnapshot(baseInput({
    ledger: [{ ...ledgerRow('VIRTUAL_MODEL'), ledgerType: 'MANUAL_CONFIRMED' as any }],
  })), /invalid ledger.ledgerType/)
})
