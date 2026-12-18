import test from 'node:test'
import assert from 'node:assert/strict'
import { BistPit, validIsin } from './pit-universe.ts'
import type { Action, Coverage, Listing, Membership, PitData, RawClose } from './pit-universe.ts'

const t = (day: number, hour = 0) => new Date(Date.UTC(2025, 0, day, hour)).toISOString()
const point = (day: number, hour = 0) => ({ effectiveAt: t(day, hour), knownAt: t(day, hour) })
const ver = (id: string, observed = t(1), revision = 1) => ({
  id, revision, announcedAt: observed, availableAt: observed, observedAt: observed, cancelled: false,
  provenance: { sourceId: 'FIXTURE', eventId: id, reference: 'https://example.invalid/' + id, kind: 'SYNTHETIC' as const },
})
function isin(i: number) {
  const prefix = 'TR' + String(i).padStart(9, '0')
  const value = Array.from({ length: 10 }, (_, j) => prefix + j).find(validIsin)
  assert.ok(value); return value
}
function listing(instrumentId: string, code: string, n: number, from = t(1), until: string | null = null): Listing {
  return { ...ver('listing-' + instrumentId + '-' + code), instrumentId, isin: isin(n), symbol: code, from, until, endReason: until === null ? null : 'UNKNOWN' }
}
function coverage(scope: Coverage['scope'], observed = t(1), from = t(1), until: string | null = t(32)): Coverage {
  return { ...ver('coverage-' + scope, observed), scope, from, until, state: 'COMPLETE', includesDelisted: true }
}
function member(instrumentId: string, index: string, from = t(1), until: string | null = null): Membership {
  return { ...ver('member-' + instrumentId + '-' + index), instrumentId, index, from, until }
}
const base = (): PitData => ({ listings: [], memberships: [], actions: [], coverage: [] })
const pit = (data: PitData) => new BistPit(data, 'SYNTHETIC')
const action = (instrumentId: string, id: string, fields: Omit<Extract<Action, { kind: 'CASH_DIVIDEND' }>, keyof ReturnType<typeof ver> | 'instrumentId'>): Action => ({
  ...ver(id), instrumentId, ...fields,
})
const close = (day: number, price: number, availableHour = 1): RawClose => ({
  at: t(day), availableAt: t(day, availableHour), observedAt: t(day, availableHour), provenance: ver('raw-close').provenance,
  instrumentId: 'A', close: price, currency: 'TRY', basis: 'RAW',
})

test('entire synthetic BIST universe is not limited to top 100; indexes are independent', () => {
  const data = base()
  data.listings = Array.from({ length: 850 }, (_, i) => listing('I' + i, 'PAY' + i, i))
  data.memberships = data.listings.slice(0, 100).map(r => member(r.instrumentId, 'XU100'))
  data.coverage = [coverage('BIST_EQUITIES'), coverage('INDEX:XU100')]
  const model = pit(data)
  assert.equal(model.universe(point(2)).members.length, 850)
  assert.equal(model.universe(point(2), 'XU100').members.length, 100)
  assert.equal(model.universe(point(2)).survivorshipRisk, false)
  assert.equal(model.universe(point(2), 'XU030').coverage, 'UNKNOWN')
})
test('symbol changes, delisting, reused ticker and ISIN aliases retain distinct identities', () => {
  const data = base()
  data.listings = [{ ...listing('A', 'OLD', 1, t(1), t(5)), endReason: 'SYMBOL_CHANGE' },
    { ...listing('A', 'NEW', 2, t(5), t(8)), endReason: 'DELISTED' }, listing('B', 'OLD', 3, t(9))]
  data.coverage = [coverage('BIST_EQUITIES')]
  const model = pit(data)
  assert.equal(model.resolveSymbol('OLD', point(4)).member?.instrumentId, 'A')
  assert.equal(model.resolveSymbol('NEW', point(5)).member?.instrumentId, 'A')
  assert.equal(model.resolveSymbol('NEW', point(8)).status, 'ABSENT')
  assert.equal(model.resolveSymbol('OLD', point(9)).member?.instrumentId, 'B')
  assert.equal(model.universe(point(7)).members[0].isin, isin(2))
})
test('effective membership and availability are separate; known future additions never appear early', () => {
  const data = base()
  data.listings = [listing('A', 'AAA', 1), listing('B', 'BBB', 2)]
  data.memberships = [member('A', 'XU100', t(1), t(5)), member('B', 'XU100', t(5))]
  data.coverage = [coverage('BIST_EQUITIES'), coverage('INDEX:XU100')]
  const model = pit(data)
  assert.deepEqual(model.universe(point(4), 'XU100').members.map(r => r.symbol), ['AAA'])
  assert.deepEqual(model.universe(point(5), 'XU100').members.map(r => r.symbol), ['BBB'])
  assert.throws(() => model.universe({ effectiveAt: t(4), knownAt: t(5) }), /future knowledge/)
})
test('post-hoc snapshot and missing delisted coverage cannot prove historical membership or absence', () => {
  const data = base()
  data.listings = [{ ...listing('A', 'AAA', 1), ...ver('late', t(7)), availableAt: null }]
  data.coverage = [{ ...coverage('BIST_EQUITIES', t(7)), includesDelisted: false }]
  const model = pit(data)
  assert.equal(model.universe(point(3)).members.length, 0)
  assert.equal(model.resolveSymbol('AAA', point(3)).status, 'UNKNOWN')
  assert.equal(model.resolveSymbol('AAA', point(8)).status, 'KNOWN')
  assert.equal(model.universe(point(8)).survivorshipRisk, true)
  assert.equal(model.resolveSymbol('ZZZ', point(8)).status, 'UNKNOWN')
})
test('missing identity and conflicting coverage cannot masquerade as complete', () => {
  const data = base()
  data.memberships = [member('A', 'XU100')]
  data.coverage = [coverage('BIST_EQUITIES'), coverage('INDEX:XU100')]
  const result = pit(data).universe(point(2), 'XU100')
  assert.deepEqual(result.unresolved, ['A'])
  assert.equal(result.coverage, 'PARTIAL')
  data.coverage.push({ ...coverage('BIST_EQUITIES'), ...ver('conflict'), state: 'UNKNOWN' })
  assert.equal(pit(data).universe(point(2)).survivorshipRisk, true)
})
test('late correction and cancellation change only knowledge-time eligible results', () => {
  const data = base()
  const row = listing('A', 'AAA', 1)
  data.listings = [row, { ...row, ...ver(row.id, t(6), 2), until: t(3), endReason: 'DELISTED' }]
  const model = pit(data)
  assert.equal(model.universe(point(4)).members.length, 1)
  assert.equal(model.universe(point(6)).members.length, 0)
  const event = action('A', 'div', { kind: 'CASH_DIVIDEND', effectiveAt: t(4), grossCashPerShare: 2, currency: 'TRY' })
  data.actions = [event, { ...event, ...ver('div', t(7), 2), cancelled: true }]
  const corrected = pit(data)
  assert.equal(corrected.corporateActions('A', t(1), point(3)).actions.length, 0)
  assert.equal(corrected.corporateActions('A', t(1), point(5)).actions.length, 1)
  assert.equal(corrected.corporateActions('A', t(1), point(7)).actions.length, 0)
})
test('split and dividend return use raw closes, availability and explicit complete actions', () => {
  const data = base()
  data.coverage = [coverage('ACTIONS:A', t(5, 1), t(1), new Date(Date.parse(t(5, 1)) + 1).toISOString())]
  data.actions = [
    { ...ver('split'), instrumentId: 'A', kind: 'SPLIT', effectiveAt: t(3), sharesAfterPerBefore: 2 },
    action('A', 'div', { kind: 'CASH_DIVIDEND', effectiveAt: t(4), grossCashPerShare: 1, currency: 'TRY' }),
    action('A', 'later', { kind: 'CASH_DIVIDEND', effectiveAt: t(5, 2), grossCashPerShare: 50, currency: 'TRY' }),
  ]
  const model = pit(data)
  const result = model.returnBetween('A', close(2, 100), close(5, 49), point(5, 3))
  assert.equal(result.status, 'KNOWN')
  assert.ok(Math.abs(result.priceReturn! + .02) < 1e-12)
  assert.equal(result.totalReturn, 0)
  assert.throws(() => model.returnBetween('A', close(2, 100), close(5, 49), point(5)), /availability/)
  assert.throws(() => model.returnBetween('A', { ...close(2, 100), basis: 'ADJUSTED' as 'RAW' }, close(5, 49), point(5, 3)), /raw close/)
})
test('rights and simultaneous actions need documented treatment; incomplete actions veto returns', () => {
  const data = base()
  const args = ['A', close(2, 100), close(5, 49), point(5, 1)] as const
  assert.equal(pit(data).returnBetween(...args).status, 'UNKNOWN_COVERAGE')
  data.coverage = [coverage('ACTIONS:A', t(5, 1), t(1), new Date(Date.parse(t(5, 1)) + 1).toISOString())]
  data.actions = [{ ...ver('rights'), instrumentId: 'A', kind: 'RIGHTS', effectiveAt: t(3), newSharesPerOld: 1, subscriptionPrice: 20, currency: 'TRY' }]
  assert.equal(pit(data).returnBetween(...args).status, 'UNSUPPORTED_ACTION_COMBINATION')
  data.actions = [
    { ...ver('split'), instrumentId: 'A', kind: 'BONUS', effectiveAt: t(3), sharesAfterPerBefore: 2 },
    action('A', 'div', { kind: 'CASH_DIVIDEND', effectiveAt: t(3), grossCashPerShare: 2, currency: 'TRY' }),
  ]
  assert.equal(pit(data).returnBetween(...args).status, 'UNSUPPORTED_ACTION_COMBINATION')
})
test('bad identity, overlapping ticker, malformed times, revision gaps and fixture leakage fail closed', () => {
  const data = base()
  data.listings = [listing('A', 'AAA', 1), listing('B', 'AAA', 2)]
  assert.throws(() => pit(data).universe(point(2)), /ambiguous/)
  assert.throws(() => new BistPit(data), /fixture mode/)
  data.listings = [{ ...listing('A', 'AAA', 1), isin: 'TR0000000000' === isin(0) ? 'TR0000000001' : 'TR0000000000' }]
  assert.throws(() => pit(data), /listing identity/)
  const row = listing('A', 'AAA', 1)
  data.listings = [{ ...row, revision: 2 }]
  assert.throws(() => pit(data), /missing original/)
  data.listings = [{ ...row, from: '2025-02-30T00:00:00.000Z' }]
  assert.throws(() => pit(data), /canonical UTC/)
  data.listings = [{ ...row, availableAt: t(2) }]
  assert.throws(() => pit(data), /chronology/)
})
test('immutable input and output provenance; coverage must explicitly include delisted securities', () => {
  const data = base()
  data.listings = [listing('A', 'AAA', 1)]
  data.coverage = [coverage('BIST_EQUITIES')]
  const model = pit(data)
  data.listings[0].symbol = 'ZZZ'
  model.universe(point(2)).members[0].evidence.eventId = 'MUTATED'
  assert.equal(model.universe(point(2)).members[0].symbol, 'AAA')
  assert.notEqual(model.universe(point(2)).members[0].evidence.eventId, 'MUTATED')
  data.coverage[0].availableAt = null
  assert.throws(() => pit(data), /unproven complete/)
})

test('open-ended completeness and future corporate-action coverage are rejected', () => {
  const data = base()
  data.coverage = [coverage('BIST_EQUITIES', t(1), t(1), null)]
  assert.throws(() => pit(data), /unproven complete/)
  data.coverage = [coverage('ACTIONS:A')]
  assert.throws(() => pit(data), /future action coverage/)
})
