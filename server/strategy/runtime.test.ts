import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import pg from 'pg'
import { initialBistStatus } from '../../shared/bist.ts'
import type { BistCandle, BistInstrument } from '../../shared/bist.ts'
import { initialStrategySelection, strategies } from '../../shared/strategy.ts'
import { iso, localDay, monday, readCalendar, shiftDay } from '../bist/calendar.ts'
import { startBistRuntime } from '../bist/runtime.ts'
import { postgresStore } from '../bist/store.ts'
import { startStrategyRuntime } from './runtime.ts'

test('unconfigured runtime lists no unsolicited symbols and preserves the explicitly provided watchlist', async () => {
  const runtime = startStrategyRuntime({}, startBistRuntime({}))
  const page = await runtime.get({ universe: 'bist100', watchlist: [] })
  assert.deepEqual(page.symbols, [])
  assert.deepEqual(page.availableFrames, [])
  assert.equal(page.data.quality, 'SOURCE_NOT_CONFIGURED')
  assert.equal(page.canRecord, false)
  const selected = await runtime.get({ universe: 'watchlist', watchlist: ['ORNEK'] }, 'ORNEK')
  assert.deepEqual(selected.symbols.map(({ symbol }) => symbol), ['ORNEK'])
  await assert.rejects(runtime.run({ universe: 'watchlist', watchlist: ['ORNEK'] }, 'ORNEK', initialStrategySelection()),
    { message: 'Değerlendirme kaydı için PostgreSQL bağlantısı gerekli.' })
  await runtime.stop()
})

const database = process.env.BIST_TEST_DATABASE_URL
test('PostgreSQL validates the selected provider scope, snapshots exact candle evidence, and never recalculates a prior decision',
  { skip: !database }, async () => {
    const provider = `fixture-${randomUUID()}`
    const symbol = 'ORNEK'
    const instrument: BistInstrument = { symbol, companyName: 'Yalnızca test', indices: ['BIST100'] }
    const now = Date.now()
    const today = localDay(now)
    const from = monday(shiftDay(today, -40))
    const through = shiftDay(monday(today), 6)
    const days = []
    for (let date = from; date <= through; date = shiftDay(date, 1)) {
      const weekday = new Date(date).getUTCDay()
      days.push({ date, bars: weekday >= 1 && weekday <= 5 && date < today
        ? [{ start: `${date}T07:00:00.000Z`, end: `${date}T07:15:00.000Z` }] : [] })
    }
    const schedule = readCalendar({ reference: 'fixture', days, timezone: 'Europe/Istanbul' }, from, through, 'fixture')
    const candles: BistCandle[] = schedule['1d'].map(({ start, end }, i) => {
      const close = i === schedule['1d'].length - 1 ? 108 : 100
      return {
        market: 'BIST', assetType: 'equity', currency: 'TRY', timeframe: '1d', start, end, instrument,
        closed: true, provider, sourceAt: end, receivedAt: end, delaySeconds: 0, open: close,
        low: close - 1, high: close + 1, close, volume: 100, mode: 'EOD_ONLY', adjustment: 'ADJUSTED',
        corporateActionsVerified: true, quality: 'EOD_ONLY', reasons: [], origin: 'native',
      }
    })
    const store = postgresStore(database!)
    const cleanup = new pg.Pool({ connectionString: database })
    const universe = { universe: 'bist100' as const, watchlist: [] }
    let sourceAvailable = true
    const source = {
      status: () => ({ ...initialBistStatus(sourceAvailable ? 'EOD_ONLY' : 'STALE'), provider }),
      analysisContext: () => ({
        catalog: { instruments: [instrument], intervals: ['1d' as const], maxBatchSize: 1, documentedDelaySeconds: 0 },
        schedule,
      }),
      recent: async (symbol: string) => store.recent(provider, symbol),
      stop: async () => {},
    }
    const runtime = startStrategyRuntime({ DATABASE_URL: database }, source)
    const ids: string[] = []
    try {
      await store.withLock(provider, async () => { assert.equal(await store.write(candles), candles.length) })
      assert.equal((await runtime.get(universe)).symbols[0].symbol, symbol)
      await assert.rejects(runtime.run(universe, 'YOK', initialStrategySelection()), /Sembol/)
      const settings = initialStrategySelection()
      settings.eodFrames.S04 = '1d'
      const first = await runtime.run(universe, symbol, settings)
      ids.push(first.id)
      // Her strateji için bir karar; sabit sayı yazılmaz, yoksa yeni strateji eklendiğinde sessizce bayatlar.
      assert.equal(first.decisions.length, strategies.length)
      const signal = first.decisions.find(({ id }) => id === 'S04')!
      assert.equal(signal.recommendation, 'AL')
      assert.equal(signal.asOf, candles.at(-1)?.sourceAt)
      assert.equal(signal.inputs[0].count, candles.length)
      assert.equal(signal.indicators['Önceki 20 yüksek'], 101)
      const input = await cleanup.query<{ candle_inputs: { '1d': { close: number }[] } }>(
        'SELECT candle_inputs FROM memobot_bist_technical_runs WHERE id = $1', [first.id],
      )
      assert.equal(input.rows[0].candle_inputs['1d'].at(-1)?.close, 108)
      sourceAvailable = false
      const second = await runtime.run(universe, symbol, settings)
      ids.push(second.id)
      assert.equal(second.decisions.find(({ id }) => id === 'S04')!.status, 'DATA_UNAVAILABLE')
      const archived = (await runtime.get(universe, symbol, first.id)).run!
      assert.deepEqual(archived, first)
      assert.equal((await runtime.get(universe, 'YOK', first.id)).run, null)
      assert.equal((await runtime.get({ universe: 'bist30', watchlist: [] }, symbol, first.id)).run, null)
      assert.equal((await runtime.get(universe, symbol)).history.filter(({ id }) => ids.includes(id)).length, 2)
      assert.ok(Date.parse(archived.decidedAt) <= Date.parse(iso(Date.now())))
    } finally {
      if (ids.length) await cleanup.query('DELETE FROM memobot_bist_technical_runs WHERE id = ANY($1::uuid[])', [ids])
      await cleanup.query('DELETE FROM memobot_bist_candles WHERE provider = $1', [provider])
      await cleanup.end()
      await runtime.stop()
      await store.close()
    }
  })
