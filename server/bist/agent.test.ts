import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import pg from 'pg'
import type { BistInstrument, Timeframe } from '../../shared/bist.ts'
import { createBistAgent, resolveUniverse } from './agent.ts'
import { iso, readCalendar, shiftDay } from './calendar.ts'
import { DataFailure } from './provider.ts'
import type { BistProvider, CandleRange, Catalog } from './provider.ts'
import { startBistRuntime } from './runtime.ts'
import { postgresStore, seriesKey } from './store.ts'

const instrument: BistInstrument = { symbol: 'ORNEK', companyName: 'Yalnızca test verisi', indices: ['BIST30', 'BIST100'] }
const extra: BistInstrument = { symbol: 'DIS', companyName: 'İkincil test sembolü', indices: [] }
const catalog: Catalog = { instruments: [instrument, extra], intervals: ['15m'], maxBatchSize: 5, documentedDelaySeconds: 900 }
const reference = 'test-calendar'
const options = { universe: 'bist100' as const, watchlist: [], calendarReference: reference, intradayDays: 7, historyDays: 7, batchSize: 10 }

function fixtureCalendar(from: string, through: string) {
  const days = []
  for (let date = from; date <= through; date = shiftDay(date, 1)) {
    const active = ['2026-01-05', '2026-01-06', '2026-01-08', '2026-01-09', '2026-01-12'].includes(date)
    const bars = active ? [
      { start: `${date}T07:00:00Z`, end: `${date}T07:15:00Z` },
      ...(date === '2026-01-06' ? [] : [{ start: `${date}T07:15:00Z`, end: `${date}T07:30:00Z` }]),
    ] : []
    days.push({ date, bars })
  }
  return { reference, timezone: 'Europe/Istanbul', days }
}

function gatewayFixture(id: string, intervals: Timeframe[] = ['15m']) {
  const calendar = readCalendar(fixtureCalendar('2025-12-29', '2026-01-18'), '2025-12-29', '2026-01-18', reference)
  const log: { timeframe: Timeframe; ranges: CandleRange[] }[] = []
  let retryAt: string | undefined
  const provider: BistProvider = {
    id,
    async catalog() { return { ...catalog, intervals } },
    async calendar(from, through) { return fixtureCalendar(from, through) },
    async candles(timeframe, ranges) {
      log.push({ timeframe, ranges })
      if (retryAt) throw new DataFailure('RATE_LIMITED', retryAt)
      return ranges.flatMap(({ symbol, from, through }) =>
        calendar[timeframe].filter((slot) => slot.start >= from && slot.end <= through).map((slot) => ({
          ...slot, symbol, timeframe, sourceAt: slot.end,
          publishedAt: timeframe === '15m' ? iso(Date.parse(slot.end) + 900_000) : slot.end,
          open: 100, high: 105, low: 98, close: 101, volume: 10, adjustment: 'ADJUSTED',
          closed: true, corporateActionsVerified: true, corporateActionAffectsSeries: false,
        })))
    },
  }
  return { provider, log, fail: (at?: string) => { retryAt = at } }
}

test('universe matches catalogue membership and reports unseen watchlist symbols', () => {
  assert.deepEqual(resolveUniverse(catalog, 'bist100', []).instruments.map(({ symbol }) => symbol), ['ORNEK'])
  assert.deepEqual(resolveUniverse(catalog, 'bist30', []).instruments.map(({ symbol }) => symbol), ['ORNEK'])
  assert.equal(resolveUniverse(catalog, 'all', []).instruments.length, 2)
  assert.deepEqual(resolveUniverse(catalog, 'watchlist', ['DIS', 'YOK', 'YOK']), { instruments: [extra], uncovered: 1 })
})

test('runtime is disabled until the source, usage, calendar and storage are configured', async () => {
  const env = { BIST_SOURCE_URL: 'https://gateway.example.test/bist/', BIST_SOURCE_ID: 'test' }
  assert.equal(startBistRuntime({}).status().quality, 'SOURCE_NOT_CONFIGURED')
  assert.equal(startBistRuntime(env).status().quality, 'LICENSE_UNVERIFIED')
  const terms = { ...env, BIST_USAGE_REFERENCE: 'https://gateway.example.test/terms' }
  assert.equal(startBistRuntime(terms).status().quality, 'CALENDAR_UNVERIFIED')
  const runtime = startBistRuntime({ ...terms, BIST_CALENDAR_REFERENCE: 'https://gateway.example.test/calendar' })
  assert.equal(runtime.status().quality, 'STORAGE_UNAVAILABLE')
  await runtime.stop()
})

const database = process.env.BIST_TEST_DATABASE_URL

test('PostgreSQL persists closed UTC OHLCV, idempotent updates, coverage, native bars and quota backoff',
  { skip: !database }, async () => {
    const store = postgresStore(database!)
    const cleanup = new pg.Pool({ connectionString: database })
    const primaryId = `test-${randomUUID()}`
    const eodId = `test-${randomUUID()}`
    const fixture = gatewayFixture(primaryId)
    const eod = gatewayFixture(eodId, ['1d', '1w'])
    let now = Date.parse('2026-01-09T07:45:30Z')
    const agent = createBistAgent(fixture.provider, store, options, () => now)
    try {
      const firstPromise = agent.tick()
      assert.equal(firstPromise, agent.tick())
      const first = await firstPromise
      assert.equal(fixture.log.length, 1)
      assert.equal(first.mode, 'DELAYED_15M')
      assert.equal(first.quality, 'INSUFFICIENT_HISTORY')
      assert.equal(first.symbolsWithData, 1)
      assert.equal(first.missingCandles, 0)
      assert.equal(first.delaySeconds, 930)
      const overview = await store.summary(primaryId, [instrument.symbol])
      assert.equal(overview.get(seriesKey(instrument.symbol, '15m'))?.count, 7)
      assert.equal(overview.get(seriesKey(instrument.symbol, '1d'))?.count, 4)
      const weekly = overview.get(seriesKey(instrument.symbol, '1w'))!.latest
      assert.equal(weekly.origin, 'aggregate')
      assert.equal(weekly.volume, 70)
      assert.equal(weekly.start, '2026-01-05T07:00:00.000Z')
      assert.equal(weekly.end, '2026-01-09T07:30:00.000Z')
      assert.equal(await store.write([{ ...weekly, receivedAt: '2026-01-10T00:00:00Z', delaySeconds: 100_000 }]), 0)
      assert.equal(await store.write([{ ...weekly, origin: 'native', mode: 'EOD_ONLY' }]), 1)
      assert.equal(await store.write([weekly]), 0)
      const expected = [{ start: weekly.start, end: weekly.end }, { start: '2026-01-12T07:00:00Z', end: '2026-01-16T07:30:00Z' }]
      assert.deepEqual((await store.coverage(primaryId, '1w', [instrument.symbol], expected)).get(instrument.symbol),
        { missing: 1, latestMissing: true })

      now = Date.parse('2026-01-10T12:00:00Z')
      const closed = await agent.tick()
      assert.equal(fixture.log.length, 1)
      assert.equal(closed.usingCache, true)
      assert.ok(closed.cacheAgeSeconds! > 86400)
      assert.equal(closed.receivedAt, first.receivedAt)

      now = Date.parse('2026-01-12T07:31:00Z')
      const retry = '2026-01-12T07:40:00.000Z'
      fixture.fail(retry)
      assert.equal((await agent.tick()).quality, 'RATE_LIMITED')
      assert.equal((await store.quota(primaryId))?.retryAt, retry)
      assert.equal((await agent.tick()).usingCache, true)
      assert.equal(fixture.log.length, 2)
      fixture.fail()
      now = Date.parse('2026-01-12T07:41:00Z')
      assert.equal((await agent.tick()).mode, 'DELAYED_15M')
      assert.ok(Date.parse(fixture.log.at(-1)!.ranges[0].from) >= Date.parse('2026-01-08T00:00:00Z'))

      now = Date.parse('2026-01-09T07:45:30Z')
      const daily = await createBistAgent(eod.provider, store, options, () => now).tick()
      assert.equal(daily.mode, 'EOD_ONLY')
      assert.deepEqual(eod.log.map(({ timeframe }) => timeframe), ['1d', '1w'])
      assert.equal((await store.summary(eodId, [instrument.symbol])).get(seriesKey(instrument.symbol, '1w'))!.latest.origin, 'native')
    } finally {
      const providers = [primaryId, eodId]
      await cleanup.query('DELETE FROM memobot_bist_candles WHERE provider = ANY($1)', [providers])
      await cleanup.query('DELETE FROM memobot_bist_agent_state WHERE provider = ANY($1) OR provider = ANY($2)',
        [providers, providers.map((id) => `${id}::bist100::`)])
      await cleanup.end()
      await store.close()
    }
  })
