import assert from 'node:assert/strict'
import test from 'node:test'
import { bist100PilotSymbols } from '../../shared/bist100.ts'
import { startMarketCandles } from './market-candles.ts'

const clock = () => Date.parse('2026-11-28T11:00:00Z')
const burkutKey = 'bk_test_fixture'
const stockGroup = (input: string | URL | Request) => new URL(String(input)).searchParams.get('symbols')!.split(',')
const offline = { key: () => undefined, request: async () => { throw new Error('No request without a key') } }

test('reads weekly Bürküt bars in 20 batches and keeps TL turnover out of lot volume', async () => {
  const calls: string[][] = []
  const candle = { open: 200, high: 212, low: 199, close: 210 }
  const runtime = startMarketCandles({
    key: () => burkutKey, async request(input, init) {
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
    },
  }, clock)
  const report = await runtime.read()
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
    key: () => burkutKey, async request() {
      calls++
      return new Response('fixture', { status: 429, headers: { 'Retry-After': '90' } })
    },
  }, clock)
  assert.equal((await startMarketCandles(offline, clock).read()).status, 'SOURCE_NOT_CONFIGURED')
  const report = await runtime.read()
  assert.equal(report.status, 'RATE_LIMITED')
  assert.equal(report.retryAt, '2026-11-28T11:01:30.000Z')
  assert.equal(runtime.read(), report)
  assert.equal(calls, 1)
})
