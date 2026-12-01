import assert from 'node:assert/strict'
import test from 'node:test'
import { bist100PilotSymbols } from '../../shared/bist100.ts'
import { startBurkutEod } from './burkut-eod.ts'

const date = '2026-11-27'
const now = Date.parse('2026-11-28T10:00:00Z')
const key = 'bk_live_fixture_only'
const stock = (symbol: string) => ({ symbol, open: 10, high: 13, low: 9, close: 12, shareVolume: 820, volume: 9_840 })

test('reads the entire market in one request and reports prices and lot coverage separately', async () => {
  let requests = 0
  let savedKey: string | undefined
  const market = startBurkutEod(() => savedKey, async (url, options) => {
    requests++
    assert.equal(String(url), 'https://api.burkutportfoy.com/api/public/v1/stocks/eod?assetClass=STOCK')
    assert.equal(new Headers(options?.headers).get('X-API-Key'), key)
    assert.equal(options?.redirect, 'error')
    const stocks = bist100PilotSymbols.map(symbol => symbol === 'THYAO'
      ? { ...stock(symbol), shareVolume: undefined }
      : stock(symbol))
    return Response.json({ data: { tradeDate: date, finalized: true, stocks: [...stocks, stock('KONTR')] } })
  }, () => now)

  assert.equal((await market.read()).status, 'SOURCE_NOT_CONFIGURED')
  assert.equal(requests, 0)
  savedKey = key
  const [result, coincident] = await Promise.all([market.read(), market.read()])
  assert.equal(result.status, 'READY')
  assert.equal(result.date, date)
  assert.equal(result.rows.length, 101)
  assert.equal(result.coverage?.prices, 100)
  assert.equal(result.coverage?.shares, 99)
  assert.equal(result.rows.find(row => row.symbol === 'THYAO')?.shareVolume, null)
  assert.deepEqual(result.coverage?.missing, [])
  assert.deepEqual(result, coincident)
  assert.deepEqual(result, await market.read())
  assert.equal(requests, 1)
})

test('excludes incomplete, malformed, and ambiguous rows from coverage', async () => {
  const stocks = [
    stock('THYAO'),
    { ...stock('ASELS'), finalized: false },
    { ...stock('GARAN'), high: 1 },
    { ...stock('AKBNK'), date: '2026-11-26' },
    { ...stock('ISCTR'), tradeDate: '2026-11-26' },
    stock('TUPRS'),
    stock('TUPRS'),
  ]
  const market = startBurkutEod(() => key, async () => Response.json({ date, stocks }), () => now)
  const result = await market.read()
  assert.equal(result.coverage?.prices, 1)
  assert.equal(result.coverage?.shares, 1)
  assert.deepEqual(result.rows.map(row => row.symbol), ['THYAO'])
  assert.ok(['ASELS', 'GARAN', 'AKBNK', 'ISCTR', 'TUPRS'].every(symbol => result.coverage?.missing.includes(symbol)))

  const unfinalized = startBurkutEod(() => key, async () => Response.json({ date, stocks, finalized: false }), () => now)
  assert.equal((await unfinalized.read()).status, 'NO_DATA')
})

test('honors retry-after and isolates a replacement key from the previous cache', async () => {
  let requests = 0
  let clock = now
  let savedKey = key
  const market = startBurkutEod(() => savedKey, async () => {
    requests++
    if (requests === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
    return Response.json({ date, stocks: [stock('THYAO')] })
  }, () => clock)

  const limited = await market.read()
  assert.equal(limited.status, 'RATE_LIMITED')
  assert.equal(limited.retryAt, '2026-11-28T10:01:00.000Z')
  assert.equal((await market.read()).status, 'RATE_LIMITED')
  assert.equal(requests, 1)
  clock += 60_000
  assert.equal((await market.read()).status, 'READY')
  savedKey = 'bk_live_replacement'
  assert.equal((await market.read()).status, 'READY')
  assert.equal(requests, 3)
})
