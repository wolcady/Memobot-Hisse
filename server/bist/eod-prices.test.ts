import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startEodPrices } from './eod-prices.ts'

const now = Date.parse('2026-11-26T22:15:00Z')
const env = { BIST_EODHD_API_KEY: 'key-for-test-only' }
const row = { date: '2026-11-26', open: 281, high: 288, low: 279, close: 286, volume: 800, adjusted_close: 285 }

test('daily prices make no requests without a configured key', async () => {
  let calls = 0
  const upstream = async () => { calls++; return Response.json([row]) }
  const result = await startEodPrices({}, upstream).read('THYAO')
  assert.equal(result.status, 'SOURCE_NOT_CONFIGURED')
  assert.equal(result.rows.length, 0)
  assert.equal(calls, 0)
})

test('daily prices use Istanbul calendar dates and reuse the same symbol request', async () => {
  let calls = 0
  const upstream: typeof fetch = async (input, options) => {
    calls++
    const url = new URL(String(input))
    assert.equal(url.origin + url.pathname, 'https://eodhd.com/api/eod/THYAO.IS')
    assert.equal(url.searchParams.get('period'), 'd')
    assert.equal(url.searchParams.get('api_token'), env.BIST_EODHD_API_KEY)
    assert.equal(url.searchParams.get('to'), '2026-11-26')
    assert.equal(options?.redirect, 'error')
    return Response.json([{ ...row, date: '2026-11-25' }, row])
  }

  const runtime = startEodPrices(env, upstream, () => now)
  const [first, second] = await Promise.all([runtime.read('THYAO'), runtime.read('THYAO')])
  assert.equal(first.status, 'READY')
  assert.equal(first.rows[0].date, row.date)
  assert.equal(first.rows[0].close, row.close)
  assert.equal(first.rows[0].adjustedClose, row.adjusted_close)
  assert.deepEqual(first, second)
  assert.deepEqual(await runtime.read('THYAO'), first)
  assert.equal(calls, 1)
  assert.doesNotMatch(JSON.stringify(first), /key-for-test-only/)
})

test('future, duplicate and inconsistent rows cannot appear as prices', async () => {
  const invalid = [[row, row], [{ ...row, date: '2026-11-27' }], [{ ...row, high: 280 }]]
  for (const rows of invalid) {
    const result = await startEodPrices(env, async () => Response.json(rows), () => now).read('THYAO')
    assert.equal(result.status, 'SCHEMA_ERROR')
    assert.deepEqual(result.rows, [])
  }
})

test('a provider denial preserves the previous fetch time and pauses other requests', async () => {
  let clock = now
  let calls = 0
  const upstream = async () => {
    calls++
    return calls === 1 ? Response.json([row]) : new Response(env.BIST_EODHD_API_KEY, { status: 403 })
  }
  const runtime = startEodPrices(env, upstream, () => clock)
  const first = await runtime.read('THYAO')
  clock += 61 * 60_000

  const denied = await runtime.read('THYAO')
  assert.equal(denied.status, 'ACCESS_DENIED')
  assert.deepEqual(denied.rows, first.rows)
  assert.equal(denied.fetchedAt, first.fetchedAt)
  assert.doesNotMatch(JSON.stringify(denied), /key-for-test-only/)
  assert.equal((await runtime.read('ASELS')).status, 'ACCESS_DENIED')
  assert.equal(calls, 2)
})
