import test from 'node:test'
import assert from 'node:assert/strict'
import { borsapyMonitorSource } from '../monitor/borsapy.ts'
import type { BorsapyWorker } from './borsapy.ts'
import type { FundamentalSnapshot } from '../monitor/source.ts'

test('BIST Tüm preserves sector memberships and scans the full universe in bounded batches', async () => {
  const members = Array.from({ length: 219 }, (_, index) => 'PAY' + index)
  const bist100 = members.slice(0, 100)
  const bank = members[105]
  const names = Object.fromEntries(members.map(symbol => [symbol, symbol]))
  const signal = new AbortController().signal
  const snapshot: FundamentalSnapshot = {
    periodEnd: '2026-09-30', observedAt: '2026-12-02T09:00:00Z', finance: false,
    profit: 12, equity: 15, roe: null, roa: null, equityRatio: null, operatingCash: null,
  }
  const visited: Record<string, string[]> = {}
  const worker: BorsapyWorker = async (request) => {
    if (request.view === 'monitor-catalog') return {
      status: 'READY', members, names, bist100, sectors: { [bank]: 'Banka' }, sectorIndexes: { [bank]: ['XBANK', 'XUMAL'] },
    }
    if (!('symbols' in request)) return { status: 'SOURCE_UNAVAILABLE' }
    assert.ok(request.symbols.length <= 100)
    const seen = visited[request.view] ??= []
    seen.push(...request.symbols)
    switch (request.view) {
      case 'monitor-financials': {
        assert.deepEqual(request.regulated, request.symbols.includes(bank) ? [bank] : [])
        return { status: 'READY', snapshots: Object.fromEntries(request.symbols.map(symbol => [symbol, { ...snapshot, finance: symbol === bank }])) }
      }
      case 'monitor-daily':
        if (request.symbols.includes(members[100])) return { status: 'SOURCE_UNAVAILABLE' }
        return { status: 'READY', series: Object.fromEntries(request.symbols.map(symbol => [symbol, [{
          symbol, start: '2026-12-01', open: 4, high: 5, low: 3, close: 4, volume: 10,
        }]])) }
      case 'monitor-quotes':
        return { status: 'READY', quotes: request.symbols.map(symbol => ({
          symbol, price: 4, priceAt: '2026-12-02T09:00:00Z', previousClose: 4, volume: 10,
        })) }
      default: return { status: 'SOURCE_UNAVAILABLE' }
    }
  }
  const feed = await borsapyMonitorSource({}, worker).connect(signal)
  const universe = await feed.symbols(signal)
  assert.equal(universe.length, members.length)
  assert.deepEqual(universe[105], { symbol: bank, name: bank, sector: 'Banka', indexes: ['XUTUM', 'XBANK', 'XUMAL'] })
  assert.deepEqual(universe[0].indexes, ['XUTUM', 'XU100'])
  assert.equal((await feed.fundamentals(universe, signal)).get(bank)?.finance, true)
  const daily = await feed.daily(members, '2026-12-01', 10, signal)
  assert.equal(daily.size, 119)
  assert.ok(daily.has(members.at(-1)!))
  assert.equal((await feed.quotes(members, signal)).length, members.length)
  for (const seen of Object.values(visited)) {
    assert.equal(seen.length, members.length)
    assert.deepEqual(new Set(seen), new Set(members))
  }
})
