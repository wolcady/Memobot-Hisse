import assert from 'node:assert/strict'
import test from 'node:test'
import { selectOqt002, type Oqt002SelectionProfile } from './v6-oqt002-selection.ts'
import type { OptionCandidateSnapshot, Oqt001Policy, UqtEnvelope } from './v6-oqt001-independent.ts'

const asOf = '2025-11-24T15:32:00.000Z'
const policy: Oqt001Policy = {
  version: 'p1', maxSignalAgeMs: 600_000, maxOptionAgeMs: 30_000,
  minCalendarDteDays: 7, maxCalendarDteDays: 60, maxSpreadBps: 500,
  minAbsDelta: 0.25, maxAbsDelta: 0.75, minIv: 0.05, maxIv: 2,
}
const equity = (direction: 'LONG' | 'SHORT' = 'LONG', eventContext: string | null = null): UqtEnvelope => ({
  sourceTask: 'V6-UQT-005', sourceId: 'uqt-1', sourceHash: 'a'.repeat(64), feed: 'SYNTHETIC',
  asOf, availableAt: asOf, observedAt: asOf, direction, horizonSessions: 5, eventContext,
  event: eventContext ? { id: eventContext, sourceId: 'calendar-fixture', eventAt: asOf,
    availableAt: asOf, observedAt: asOf } : null,
})
const candidate = (id: string, side: 'CALL' | 'PUT', opts: Partial<OptionCandidateSnapshot> = {}): OptionCandidateSnapshot => ({
  contractId: id, side, expiryDate: '2025-12-24', strike: 100, underlyingPrice: 100,
  feed: 'SYNTHETIC', sourceId: 'fixture', revision: 'r1', snapshotHash: (id.charCodeAt(0).toString(16).padStart(2, '0')).repeat(32),
  eventAt: asOf, availableAt: asOf, observedAt: asOf, bid: 1, ask: 1.02,
  bidSize: 10, askSize: 10, impliedVolatility: 0.3,
  greeks: { delta: side === 'CALL' ? 0.5 : -0.5, gamma: 0.02, theta: -0.01, vega: 0.1, rho: 0.02 },
  ...opts,
})
const profile = (opts: Partial<Oqt002SelectionProfile> = {}): Oqt002SelectionProfile => ({
  version: 'profile-1', targetAbsDelta: 0.5, targetCalendarDteDays: 30,
  targetSignedMoneynessBps: 0, minimumDisplayedSize: 5, ...opts,
})
const run = (candidates: OptionCandidateSnapshot[], p = profile(), e = equity()) =>
  selectOqt002({ decisionId: 'd1', asOf, equity: e, candidates, policy, profile: p })

test('direction independently selects matching long CALL or PUT and vetoes the other side', () => {
  const calls = run([candidate('call-a', 'CALL'), candidate('put-a', 'PUT')])
  assert.equal(calls.selectedContractId, 'call-a')
  assert.equal(calls.side, 'CALL')
  assert.deepEqual(calls.candidateResults.find(x => x.contractId === 'put-a')?.vetoReasons, ['SIDE_MISMATCH'])
  const puts = run([candidate('call-b', 'CALL'), candidate('put-b', 'PUT')], profile(), equity('SHORT'))
  assert.equal(puts.selectedContractId, 'put-b')
  assert.equal(puts.side, 'PUT')
  assert.equal(puts.action, 'NO_ORDER')
  assert.equal(puts.paperAllowed, false)
})

test('explicit synthetic profiles expose delta, DTE and signed-moneyness selection sensitivity', () => {
  const rows = [
    candidate('atm-30d-d50', 'CALL', { expiryDate: '2025-12-24', greeks: { delta: 0.5, gamma: 0.02, theta: -0.01, vega: 0.1, rho: 0.02 } }),
    candidate('atm-14d-d40', 'CALL', { expiryDate: '2025-12-08', greeks: { delta: 0.4, gamma: 0.02, theta: -0.01, vega: 0.1, rho: 0.02 }, ask: 1.01 }),
    candidate('otm-14d-d50', 'CALL', { expiryDate: '2025-12-08', strike: 103, greeks: { delta: 0.5, gamma: 0.02, theta: -0.01, vega: 0.1, rho: 0.02 } }),
  ]
  assert.equal(run(rows, profile()).selectedContractId, 'atm-30d-d50')
  assert.equal(run(rows, profile({ version: 'p-d40-14', targetAbsDelta: 0.4, targetCalendarDteDays: 14 })).selectedContractId, 'atm-14d-d40')
  assert.equal(run(rows, profile({ version: 'p-otm', targetCalendarDteDays: 14, targetSignedMoneynessBps: -290 })).selectedContractId, 'otm-14d-d50')
})

test('event context is a conservative veto and never uses untimestamped event text', () => {
  const result = run([candidate('event-call', 'CALL')], profile(), equity('LONG', 'earnings-event-ref'))
  assert.equal(result.status, 'NO_ELIGIBLE_CANDIDATE')
  assert.deepEqual(result.candidateResults[0].vetoReasons, ['EVENT_CONTEXT_PRESENT'])
  const untimestamped = { ...equity('LONG', 'earnings-event-ref'), event: null }
  const rejected = run([candidate('event-call-2', 'CALL')], profile(), untimestamped)
  assert.equal(rejected.status, 'NO_ELIGIBLE_CANDIDATE')
  assert.ok(rejected.candidateResults[0].vetoReasons.includes('OQT001_VETO'))
  assert.ok(rejected.candidateResults[0].vetoReasons.includes('EVENT_CONTEXT_PRESENT'))
})

test('OQT-001 stale, future, crossed and thin candidates remain vetoed with reasons', () => {
  const stale = candidate('stale-call', 'CALL', { eventAt: '2025-11-24T15:30:00.000Z', availableAt: '2025-11-24T15:30:00.000Z', observedAt: '2025-11-24T15:30:00.000Z' })
  const future = candidate('future-call', 'CALL', { eventAt: '2025-11-24T15:33:00.000Z', availableAt: '2025-11-24T15:33:00.000Z', observedAt: '2025-11-24T15:33:00.000Z' })
  const crossed = candidate('cross-call', 'CALL', { ask: 0.9 })
  const thin = candidate('thin-call', 'CALL', { bidSize: 1, askSize: 1 })
  const result = run([stale, future, crossed, thin])
  assert.equal(result.selectedContractId, null)
  assert.deepEqual(result.candidateResults.map(x => x.vetoReasons.includes('OQT001_VETO')), [true, true, true, false])
  assert.ok(result.candidateResults.find(x => x.contractId === 'stale-call')?.vetoReasons.includes('OQT001_OPTION_SNAPSHOT_STALE_OR_FUTURE'))
  assert.ok(result.candidateResults.find(x => x.contractId === 'thin-call')?.vetoReasons.includes('INSUFFICIENT_DISPLAYED_SIZE'))
})

test('non-synthetic feeds never mix into this synthetic selection experiment', () => {
  const result = run([candidate('opra-call', 'CALL', { feed: 'OPRA' })])
  assert.equal(result.selectedContractId, null)
  assert.ok(result.candidateResults[0].vetoReasons.includes('NON_SYNTHETIC_COHORT'))
})

test('candidate identifiers are unique and ranking is deterministic under input permutation', () => {
  assert.deepEqual(run([candidate('dup', 'CALL'), candidate('dup', 'CALL')]).vetoReasons, ['DUPLICATE_CONTRACT_ID'])
  const a = candidate('a-call', 'CALL')
  const b = candidate('b-call', 'CALL')
  assert.equal(run([a, b]).selectedContractId, run([b, a]).selectedContractId)
  assert.equal(run([]).status, 'NO_ELIGIBLE_CANDIDATE')
  assert.deepEqual(selectOqt002(null).vetoReasons, ['INVALID_INPUT'])
})

test('profiles must be explicit and within OQT-001 hard policy', () => {
  assert.deepEqual(run([candidate('call', 'CALL')], profile({ targetAbsDelta: 0.9 })).vetoReasons, ['PROFILE_INVALID'])
  assert.deepEqual(run([candidate('call', 'CALL')], profile({ targetCalendarDteDays: 100 })).vetoReasons, ['PROFILE_INVALID'])
  const invalidPolicy = selectOqt002({ decisionId: 'd', asOf, equity: equity(), candidates: [candidate('call', 'CALL')], policy: { ...policy, maxAbsDelta: 2 }, profile: profile() })
  assert.deepEqual(invalidPolicy.vetoReasons, ['POLICY_INVALID'])
})
