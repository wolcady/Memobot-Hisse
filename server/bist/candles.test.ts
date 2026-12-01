import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readCalendar, utcTime } from './calendar.ts'
import { aggregate, normalizeCandles } from './candles.ts'
import { DataFailure, gatewayProvider, retryAfter } from './provider.ts'

const instrument = { symbol: 'ORNEK', companyName: 'Örnek', indices: [] }
const start = '2026-01-05T07:00:00.000Z'
const end = '2026-01-05T07:15:00.000Z'
const later = '2026-01-05T07:30:00.000Z'
const received = '2026-01-05T08:00:00.000Z'
const slots = [{ start, end }, { start: end, end: later }]
const requested = new Map([[instrument.symbol, { instrument, slots: new Map(slots.map((slot) => [slot.start, slot])) }]])
const raw = {
  symbol: instrument.symbol, timeframe: '15m', start, end, sourceAt: end, publishedAt: later,
  open: 100, high: 110, low: 99, close: 107, volume: 50, closed: true,
  adjustment: 'ADJUSTED', corporateActionsVerified: true, corporateActionAffectsSeries: false,
}
const second = { ...raw, start: end, end: later, sourceAt: later, publishedAt: '2026-01-05T07:45:00Z', volume: 12, high: 120, close: 112 }

test('validates late evidence, future records, OHLC, duplicates, order and open periods', () => {
  const normalized = normalizeCandles([
    second, raw, raw, { ...raw, low: 108 }, { ...raw, sourceAt: '2026-01-05T08:15:00Z' },
    { ...raw, closed: false }, { ...raw, timeframe: '1w' },
  ], requested, '15m', 'test-source', received, 900)
  assert.equal(normalized.data.length, 2)
  assert.equal(normalized.invalid, 3)
  assert.deepEqual([...normalized.reasons].sort(), ['DUPLICATE_CANDLE', 'FUTURE_TIMESTAMP', 'INVALID_CANDLE', 'OUT_OF_ORDER', 'SCHEMA_ERROR'])
  assert.equal(normalized.data[1].delaySeconds, 2700)
  assert.equal(normalized.data[1].mode, 'DELAYED_15M')
  const ambiguous = normalizeCandles([{ ...raw, publishedAt: undefined, adjustment: 'UNKNOWN' }], requested, '15m', 'test-source', received, 900)
  assert.equal(ambiguous.data[0].mode, 'INTRADAY')
  assert.deepEqual(ambiguous.data[0].reasons, ['DELAY_UNVERIFIED', 'CORPORATE_ACTION_UNVERIFIED'])
  const conflicting = normalizeCandles([{ ...raw, publishedAt: '2026-01-05T07:45:00Z' }], requested, '15m', 'test-source', received, 900)
  assert.equal(conflicting.data[0].mode, 'INTRADAY')
})

test('aggregates only complete compatible 15-minute slots and sums actual volumes', () => {
  const { data } = normalizeCandles([raw, second], requested, '15m', 'test-source', received, 900)
  const period = { start, end: later, bars: slots }
  assert.equal(aggregate(new Map([[start, data[0]]]), period, '1d'), undefined)
  assert.equal(aggregate(new Map([[start, data[0]], [end, { ...data[1], provider: 'other' }]]), period, '1d'), undefined)
  assert.equal(aggregate(new Map([[start, data[0]], [end, { ...data[1], adjustment: 'RAW', corporateActionAffectsSeries: true }]]), period, '1w'), undefined)
  const candle = aggregate(new Map(data.map((item) => [item.start, item])), period, '1d')
  assert.ok(candle)
  assert.deepEqual([candle.open, candle.high, candle.low, candle.close, candle.volume], [100, 120, 99, 112, 62])
  assert.equal(candle.origin, 'aggregate')
  assert.equal(candle.receivedAt, received)
})

test('calendar requires explicit holiday dates, honours partial sessions and local bounds', () => {
  const from = '2026-01-05'
  const through = '2026-01-11'
  const days = Array.from({ length: 7 }, (_, index) => ({ date: `2026-01-${String(5 + index).padStart(2, '0')}`, bars: index === 0 ? slots : [] }))
  days[1].bars = [{ start: '2026-01-06T10:00:00+03:00', end: '2026-01-06T10:10:00+03:00' }]
  const raw = { reference: 'test-calendar', timezone: 'Europe/Istanbul', days }
  const calendar = readCalendar(raw, from, through, raw.reference)
  assert.equal(calendar['15m'].length, 3)
  assert.equal(calendar['1d'].length, 2)
  assert.deepEqual(calendar['1w'].map((period) => [period.start, period.end]), [[start, '2026-01-06T07:10:00.000Z']])
  assert.throws(() => readCalendar({ ...raw, days: days.slice(0, -1) }, from, through, raw.reference), { message: 'CALENDAR_UNVERIFIED' })
  assert.throws(() => utcTime('2026-02-30T00:00:00Z'), { message: 'SCHEMA_ERROR' })
  assert.throws(() => utcTime('2026-01-05T07:00:00'), { message: 'SCHEMA_ERROR' })
})

test('gateway charges requests before HTTP, obeys 429 and rejects malformed responses', async () => {
  let reservations = 0
  const request: typeof fetch = async (url, init) => {
    assert.equal(reservations, 1)
    assert.equal(String(url), 'https://gateway.example.test/bist/catalog')
    assert.equal(init?.redirect, 'error')
    return new Response(null, { status: 429, headers: { 'Retry-After': '120' } })
  }
  const options = { id: 'test', url: new URL('https://gateway.example.test/bist/') }
  const provider = gatewayProvider(options, async () => { reservations++ }, request)
  await assert.rejects(provider.catalog(), (error) =>
    error instanceof DataFailure && error.code === 'RATE_LIMITED' && Date.parse(error.retryAt ?? '') > Date.now() + 100_000)
  assert.equal(retryAfter('120', Date.parse(start)), '2026-01-05T07:02:00.000Z')
  assert.equal(retryAfter('Mon, 05 Jan 2026 09:00:00 GMT', Date.parse(start)), '2026-01-05T09:00:00.000Z')
  const invalid = gatewayProvider(options, async () => {}, async () => new Response('html'))
  await assert.rejects(invalid.catalog(), { message: 'SCHEMA_ERROR' })
})
