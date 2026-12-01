import assert from 'node:assert/strict'
import test from 'node:test'
import { bist100PilotSymbols } from '../../shared/bist100.ts'
import { testDataCedarConnection } from './datacedar.ts'

const key = 'fixture-datacedar-key'
const clock = () => Date.parse('2026-11-27T16:00:00Z')
const pause = async () => {}
const candle = (sid: string, start = '2026-11-27T14:45:00Z') => ({
  sid, ts_ms: String(Date.parse(start)), open: 10, high: 12, low: 9, close: 11, volume: '1234',
})
const requestedSymbols = (input: string | URL | Request) =>
  new URL(String(input)).searchParams.get('symbols')!.split(',')
const bars = (symbols: string[]) => Object.fromEntries(symbols.map(sid => [sid, [candle(sid)]]))

test('DataCedar checks the official 100 symbols in 34 batches of at most three', async () => {
  const requested: string[][] = []
  let waits = 0
  const result = await testDataCedarConnection(key, {
    clock,
    pause: async () => { waits++ },
    request: async (input, options) => {
      const url = new URL(String(input))
      assert.equal(url.origin + url.pathname, 'https://api.datacedar.com/v3/stocks/bars')
      assert.equal(url.searchParams.get('timeframe'), '15m')
      assert.equal(url.searchParams.get('to'), '2026-11-27T15:45:00.000Z')
      assert.ok(!url.href.includes(key))
      assert.equal(new Headers(options?.headers).get('X-API-Key'), key)
      assert.equal(options?.redirect, 'error')
      const symbols = requestedSymbols(input)
      assert.ok(symbols.length >= 1 && symbols.length <= 3)
      requested.push(symbols)
      return Response.json({ data: bars(symbols) })
    },
  })
  assert.equal(requested.length, 34)
  assert.equal(waits, 33)
  assert.equal(new Set(requested.flat()).size, 100)
  assert.deepEqual(requested.flat(), bist100PilotSymbols.map(symbol => 'bist:' + symbol))
  assert.equal(result.ok, true)
  assert.match(result.message, /100\/100 hisse kontrol edildi/)
  assert.match(result.message, /27\.11\.2026 oturumunda 100\/100/)
  assert.match(result.message, /18:00 TSİ/)
})

test('DataCedar isolates missing symbols and excludes open, invalid and older bars', async () => {
  let requests = 0
  const result = await testDataCedarConnection(key, {
    clock, pause,
    request: async input => {
      requests++
      const symbols = requestedSymbols(input)
      if (symbols.includes('bist:AEFES')) return Response.json({ error: { code: 'SYMBOL_NOT_FOUND' } }, { status: 404 })
      const data = bars(symbols)
      if (data['bist:AGHOL']) data['bist:AGHOL'] = [
        candle('bist:AGHOL', '2026-11-27T16:00:00Z'),
        { ...candle('bist:AGHOL'), high: 7 },
      ]
      if (data['bist:AHGAZ']) data['bist:AHGAZ'] = [candle('bist:AHGAZ', '2026-11-26T14:45:00Z')]
      return Response.json({ data })
    },
  })
  assert.equal(requests, 37)
  assert.equal(result.ok, false)
  assert.match(result.message, /100\/100 hisse kontrol edildi/)
  assert.match(result.message, /27\.11\.2026 oturumunda 97\/100/)
  assert.match(result.message, /Geçerli mum bulunamayan hisseler\. AEFES, AGHOL\./)
  assert.match(result.message, /Son mumu daha eski oturumdan olan hisseler\. AHGAZ\./)
})

test('DataCedar stops at the provider limit and reports only checked stocks', async () => {
  let requests = 0
  const result = await testDataCedarConnection(key, {
    clock, pause,
    request: async input => {
      requests++
      return requests === 1 ? Response.json({ data: bars(requestedSymbols(input)) })
        : new Response(key, { status: 429, headers: { 'Retry-After': '90' } })
    },
  })
  assert.equal(requests, 2)
  assert.equal(result.ok, false)
  assert.equal(result.retryAt, '2026-11-27T16:01:30.000Z')
  assert.match(result.message, /3\/100 hisse kontrol edildi/)
  assert.match(result.message, /istek sınırına ulaşıldı/)
  assert.ok(!result.message.includes(key))
})
