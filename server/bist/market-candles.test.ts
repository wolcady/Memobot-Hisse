import assert from 'node:assert/strict'
import test from 'node:test'
import { bist100PilotSymbols } from '../../shared/bist100.ts'
import { startMarketCandles } from './market-candles.ts'

const clock = () => Date.parse('2026-11-28T11:00:00Z')
const sessionOpen = Date.parse('2026-11-27T07:00:00Z')
const dataCedarKey = 'datacedar-fixture-key'
const burkutKey = 'bk_test_fixture'
const stockGroup = (input: string | URL | Request) => new URL(String(input)).searchParams.get('symbols')!.split(',')
const offline = { key: () => undefined, request: async () => { throw new Error('No request without a key') } }

function rawBar(sid: string, index: number) {
  return { sid, ts_ms: String(sessionOpen + index * 900_000), open: 100 + index, high: 102 + index,
    low: 99 + index, close: 101 + index, volume: String(index + 1000) }
}

test('scans 100 stocks once in Explorer batches and derives complete 30m, 1h and 4h OHLCV', async () => {
  const calls: string[][] = []
  const runtime = startMarketCandles({
    weekly: offline,
    intraday: { key: () => dataCedarKey, async request(input, init) {
      const url = new URL(String(input))
      const symbols = stockGroup(input)
      assert.ok(symbols.length <= 3)
      assert.equal(url.origin, 'https://api.datacedar.com')
      assert.equal(url.searchParams.get('timeframe'), '15m')
      assert.equal(new Headers(init?.headers).get('X-API-Key'), dataCedarKey)
      assert.equal(init?.redirect, 'error')
      calls.push(symbols)
      return Response.json({ data: Object.fromEntries(symbols.map(sid =>
        [sid, Array.from({ length: 32 }, (_, index) => rawBar(sid, index)).reverse()])) })
    } },
  }, clock)

  const first = runtime.read('intraday')
  assert.equal(runtime.read('intraday'), first)
  const result = await first
  assert.equal(result.status, 'READY')
  assert.equal(result.checked, 100)
  assert.equal(calls.length, 34)
  assert.deepEqual(calls.flat(), bist100PilotSymbols.map(symbol => 'bist:' + symbol))
  assert.equal(result.frames['15m']?.start, '2026-11-27T14:45:00.000Z')
  assert.deepEqual(result.frames['30m']?.rows[0], {
    symbol: 'AEFES', start: '2026-11-27T14:30:00.000Z', open: 130, high: 133, low: 129, close: 132, volume: 2061,
  })
  assert.equal(result.frames['1h']?.start, '2026-11-27T14:00:00.000Z')
  assert.equal(result.frames['4h']?.start, '2026-11-27T11:00:00.000Z')
  assert.equal(result.frames['4h']?.rows[0].volume, 16_376)
  assert.ok(Object.values(result.frames).every(frame => frame.rows.length === 100))
  assert.equal(runtime.read('intraday'), result)
})

test('keeps gaps out of derived intervals and reports missing stocks for the latest common period', async () => {
  const runtime = startMarketCandles({
    weekly: offline,
    intraday: { key: () => dataCedarKey, async request(input) {
      const data = Object.fromEntries(stockGroup(input).map(sid => {
        const rows = Array.from({ length: 32 }, (_, index) => rawBar(sid, index))
        const series = sid === 'bist:AEFES' ? rows.filter((_, index) => index !== 30) : rows
        return [sid, series]
      }))
      return Response.json({ data })
    } },
  }, clock)
  const report = await runtime.read('intraday')
  assert.equal(report.status, 'PARTIAL')
  assert.equal(report.frames['15m']?.rows.length, 100)
  for (const frame of ['30m', '1h', '4h'] as const) {
    assert.equal(report.frames[frame]?.rows.length, 99)
    assert.deepEqual(report.frames[frame]?.missing, ['AEFES'])
  }
})

test('reads weekly Bürküt bars in 20 batches and keeps TL turnover out of lot volume', async () => {
  const calls: string[][] = []
  const candle = { open: 200, high: 212, low: 199, close: 210 }
  const runtime = startMarketCandles({
    intraday: offline,
    weekly: { key: () => burkutKey, async request(input, init) {
      const url = new URL(String(input))
      assert.equal(url.origin + url.pathname, 'https://api.burkutportfoy.com/api/public/v1/stocks/history')
      assert.equal(url.searchParams.get('interval'), '1wk')
      assert.equal(new Headers(init?.headers).get('X-API-Key'), burkutKey)
      const symbols = stockGroup(input)
      assert.equal(symbols.length, 5)
      calls.push(symbols)
      return Response.json({ data: {
        currency: 'TRY', interval: '1wk',
        results: Object.fromEntries(symbols.map(symbol => [symbol, [
          { ...candle, date: '2026-11-23', volume: 4_000_000, shareVolume: symbol === 'AEFES' ? undefined : 25_000 },
          { ...candle, date: '2026-11-30', shareVolume: 99 },
        ]])),
      } })
    } },
  }, clock)
  const report = await runtime.read('weekly')
  assert.equal(report.status, 'READY')
  assert.deepEqual(calls.flat(), bist100PilotSymbols)
  assert.equal(calls.length, 20)
  assert.equal(report.frames['1w']?.start, '2026-11-23')
  assert.equal(report.frames['1w']?.rows[0].volume, null)
  assert.equal(report.frames['1w']?.rows[1].volume, 25_000)
})

test('reports missing credentials without network activity and honors provider Retry-After', async () => {
  let calls = 0
  const runtime = startMarketCandles({
    weekly: offline,
    intraday: { key: () => dataCedarKey, async request() {
      calls++
      return new Response('fixture', { status: 429, headers: { 'Retry-After': '90' } })
    } },
  }, clock)
  assert.equal((await runtime.read('weekly')).status, 'SOURCE_NOT_CONFIGURED')
  const report = await runtime.read('intraday')
  assert.equal(report.status, 'RATE_LIMITED')
  assert.equal(report.retryAt, '2026-11-28T11:01:30.000Z')
  assert.equal(runtime.read('intraday'), report)
  assert.equal(calls, 1)
})
