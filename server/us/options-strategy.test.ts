import assert from 'node:assert/strict'
import test from 'node:test'
import type { UsOptionContract, UsOptionRecommendation, UsScanReport } from '../../shared/us-market.ts'
import { observeOption, optionDirection, optionModel, selectOption } from './options-strategy.ts'

const now = Date.parse('2025-11-24T15:32:00Z')
const at = new Date(now).toISOString()
const end = '2025-11-24T15:30:00Z'
const scan: UsScanReport = {
  at, id: 'scan', eligible: 1, marketBarEnd: end, policyVersion: 'p1',
  settings: { automatic: false, feed: 'iex', strategies: ['EMA_V2'], maxSymbols: 1 },
  results: [{
    symbol: 'ACME', exchange: 'NYSE', barEnd: end, support: 95, resistance: 110, regime: 'NÖTR',
    chart: [{ at: '2025-11-24T15:15:00Z', end, open: 98, high: 102, low: 98, close: 100, volume: 500 }],
    signals: [{ strategy: 'EMA_V2', version: 'v2', direction: 'AL', score: 80, reason: 'Teyit', entry: 100, stop: 95, target: 110 }],
  }],
}
const settings = { automatic: false, feed: 'opra' as const, minDays: 14, maxDays: 45, maxSpreadPercent: 15, stopPercent: 30, targetPercent: 60 }
const contract: UsOptionContract = {
  symbol: 'ACME251219C00100000', expiration: '2025-12-19', side: 'CALL', strike: 100, bid: 2, ask: 2.1, delta: 0.48, quoteAt: '2025-11-24T15:31:59Z',
}

function example() {
  const { choice } = optionDirection(scan.results[0], scan, now)
  assert.ok(choice)
  const item = selectOption([contract], scan.results[0], choice, scan, settings, [], now)
  assert.ok(item)
  return { item, choice }
}

test('Opsiyon önerisi tetik sonrası uygun kotasyonu kullanır ve çelişen dayanak yönünde bekler', () => {
  const { choice, item } = example()
  assert.equal(item.contract.side, 'CALL')
  assert.equal(item.entry, 2.1)
  assert.equal(item.status, 'OPEN')
  assert.equal(selectOption([{ ...contract, quoteAt: '2025-11-24T15:29:59Z' }], scan.results[0], choice, scan, settings, [], now), null)
  const conflict = { ...scan.results[0], signals: [...scan.results[0].signals, { ...scan.results[0].signals[0], direction: 'SAT' as const }] }
  assert.equal(optionDirection(conflict, scan, now).choice, undefined)
})

test('Sanal çıkış yalnızca sonraki teklif fiyatını kullanır ve dayanak yönünü ayrı ölçer', () => {
  const { item } = example()
  const future = '2025-11-24T15:33:00Z'
  assert.equal(observeOption(item, { at, bid: 3.6, ask: 3.8 }, now + 60000), item)
  const ended = observeOption(item, { at: future, bid: 3.6, ask: 3.8 }, now + 60000,
    { at: future, bid: 92, ask: 93 })
  assert.equal(ended.status, 'INVALIDATED')
  assert.equal(ended.exitBid, 3.6)
  assert.equal(ended.directionCorrect, false)
  assert.equal(observeOption(item, undefined, Date.parse('2025-12-20T06:00:00Z')).status, 'EXPIRED_UNMEASURED')
})

test('Opsiyon modeli yalnızca öneriden önce kapanmış eğitim kayıtlarıyla ileri değer ölçer', () => {
  const { item } = example()
  const start = Date.parse('2025-01-01T15:00:00Z')
  const examples: UsOptionRecommendation[] = Array.from({ length: 72 }, (_, index) => {
    const signalTime = start + index * 60_000
    const target = index % 2 === 0
    return {
      ...item, id: 'example-' + index, at: new Date(signalTime).toISOString(), closedAt: new Date(signalTime + 20000).toISOString(),
      status: target ? 'TARGET' : 'STOP', contract: { ...item.contract, delta: target ? 0.4 : 0.6 },
    }
  })
  assert.equal(optionModel(examples, new Date(start + 10 * 60_000).toISOString()).model.active, false)
  const mature = optionModel(examples, '2025-02-01T00:00:00Z').model
  assert.equal(mature.completed, 72)
  assert.equal(mature.active, true)
  assert.ok(mature.holdout >= 12)
})

test('Opsiyon motoru bozuk kotasyonları ve uyumsuz dayanak mumunu reddeder', () => {
  const { item, choice } = example()
  for (const invalid of [{ ...contract, ask: Infinity }, { ...contract, delta: NaN }, { ...contract, strike: 0 }]) {
    assert.equal(selectOption([invalid], scan.results[0], choice, scan, settings, [], now), null)
  }
  const row = scan.results[0]
  assert.equal(optionDirection({ ...row, chart: row.chart!.map(bar => ({ ...bar, end: '2025-11-24T15:15:00Z' })) }, scan, now).choice, undefined)
  const future = '2025-11-24T15:33:00Z'
  const closed = observeOption(item, { at: future, bid: 3.6, ask: 3.8 }, now + 60000,
    { at: future, bid: 92, ask: 90 })
  assert.equal(closed.status, 'TARGET')
  assert.equal(closed.directionCorrect, null)
  const exampleRecord = { ...item, status: 'TARGET' as const, closedAt: future }
  assert.equal(optionModel([exampleRecord, exampleRecord], '2025-11-25T00:00:00Z').model.completed, 0)
})
