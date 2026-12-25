import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import pg from 'pg'
import { backtestPath } from '../../shared/backtest.ts'
import type { BacktestEvidence, BacktestPageData, BacktestReadiness, BacktestRun } from '../../shared/backtest.ts'
import { startBistRuntime } from '../bist/runtime.ts'
import { postgresStore } from '../bist/store.ts'
import { decisionStore } from '../decision/store.ts'
import { testMarket, testNewsSnapshot } from '../decision/test-fixtures.ts'
import { fundamentalStore } from '../fundamental/store.ts'
import { newsStore } from '../news/store.ts'
import { technicalStore } from '../strategy/store.ts'
import { readBacktestConfig, serveBacktests, startBacktestRuntime } from './runtime.ts'
import { outcomeCutoff, testConfig, testDecision, testEvent, testPriceFile } from './test-fixtures.ts'

test('rejects invented horizons and unknown scopes before reading any archives', async () => {
  const clock = () => Date.parse(outcomeCutoff)
  assert.throws(() => readBacktestConfig({ ...testConfig(), horizons: [3] }, clock()), /Ufuk/)
  assert.throws(() => readBacktestConfig({ ...testConfig(), frame: '1h' }, clock()), /aralığı/)
  assert.throws(() => readBacktestConfig({ ...testConfig(), from: '2026-11-31' }, clock()), /Tarih/)
  const runtime = startBacktestRuntime({}, startBistRuntime({}), clock)
  try {
    assert.equal((await runtime.get(undefined, 0)).canRecord, false)
    const check = await runtime.prepare(testConfig())
    assert.equal(check.canRun, false)
    assert.equal(check.matched, 0)
    assert.ok(check.warnings.some((message) => message.includes('PostgreSQL')))
  } finally {
    await runtime.stop()
  }
})

const database = process.env.BIST_TEST_DATABASE_URL
test('HTTP and PostgreSQL archive reproducible returns, preserve original decision and KAP versions, and page details',
  { skip: !database }, async () => {
    const symbol = 'BT' + randomUUID().slice(0, 8).toUpperCase()
    const newsId = 'bt-test-' + randomUUID()
    const temp = await mkdtemp(join(tmpdir(), 'memobot-backtest-test-'))
    const filename = join(temp, 'history.json')
    const store = decisionStore(database!)
    const technical = technicalStore(database!)
    const fundamental = fundamentalStore(database!)
    const news = newsStore(database!)
    const priceStore = postgresStore(database!)
    const cleanup = new pg.Pool({ connectionString: database })
    const input = testDecision(symbol)
    const event = testEvent(symbol, 'Net kâr arttı.', undefined, newsId)
    const edited = testEvent(symbol, 'Net kâr azaldı.', '2026-11-22T12:00:00.000Z', newsId)
    const newsState = { status: testNewsSnapshot([], newsId).sources[0], nextAt: 0, failures: 0, requests: 0 }
    const market = startBistRuntime({})
    const runtime = startBacktestRuntime({ DATABASE_URL: database, BIST_BACKTEST_HISTORY_FILE: filename }, market, () => Date.parse(outcomeCutoff))
    const server = createServer((request, response) => {
      void serveBacktests(request, response, runtime).then((handled) => {
        if (!handled) response.writeHead(404).end()
      })
    })
    const ids: string[] = []
    try {
      const prices = testPriceFile([symbol])
      await Promise.all([
        writeFile(filename, JSON.stringify(prices)),
        store.append(input.snapshot, input.evidence),
        technical.append('backtest-fixture', input.evidence.technical, {}),
        fundamental.append(input.evidence.fundamental, null, null),
        news.locked(newsId, async (session) => {
          await session.commit(newsState, [event])
          await session.commit(newsState, [edited])
        }),
      ])
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}${backtestPath}`
      const config = testConfig({ symbols: [symbol], horizons: [1, 5] })
      const post = (action: string, settings = config) => fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, config: settings }),
      })
      const run = async (options = config) => {
        const response = await post('run', options)
        assert.equal(response.status, 201, await response.clone().text())
        const result = await response.json() as { run: BacktestRun; totalObservations: number }
        ids.push(result.run.id)
        return result.run
      }
      const uri = (id: string, observation: string) => `${endpoint}?${new URLSearchParams({ run: id, observation })}`
      const ready = await post('prepare')
      assert.equal(ready.status, 200, await ready.clone().text())
      const check = await ready.json() as BacktestReadiness
      assert.equal(check.canRun, true)
      assert.equal(check.symbols[0].financialSnapshots, 1)
      assert.equal(check.symbols[0].newsEvents, 1)
      assert.equal(check.symbols[0].completeCombined, 1)
      const before = await run()
      assert.equal(before.observations.length, 1)
      assert.equal(before.rules[0].version, input.snapshot.model.version)
      const record = await fetch(uri(before.id, before.observations[0].key))
      assert.equal(record.status, 200)
      assert.deepEqual((await record.json() as BacktestEvidence).snapshot, input.snapshot)
      const partial = await run({ ...config, scope: 'technical' })
      assert.equal(partial.observations[0].ref.id, input.evidence.technical.id)
      const eventRun = await run({ ...config, scope: 'news' })
      assert.equal(eventRun.observations[0].label, 'OLUMLU')
      assert.equal((await (await fetch(uri(eventRun.id, eventRun.observations[0].key))).json() as BacktestEvidence).observation.ref.observedAt,
        event.lastSeenAt)
      const afterPrices = prices.equities[0].rows.find((row) => row.date === '2026-11-23')!
      afterPrices.close = afterPrices.open * 1.21
      prices.source.version = 'test-tape-2'
      await writeFile(filename, JSON.stringify(prices))
      const after = await run()
      assert.notEqual(after.observations[0].outcomes[0].gross, before.observations[0].outcomes[0].gross)
      const archived = await (await fetch(`${endpoint}?run=${before.id}`)).json() as BacktestPageData
      assert.deepEqual(archived.run, before)
      assert.equal((await fetch(uri(before.id, 'other'))).status, 404)
      assert.equal((await fetch(`${endpoint}?run=${before.id}&offset=40`).then((response) => response.json()) as BacktestPageData)
        .run?.observations.length, 0)
      assert.ok(archived.history.some((item) => item.id === after.id))
      const candles = testMarket(symbol, '2026-11-26T12:00:00.000Z')
      await priceStore.withLock(candles.status.provider, () => priceStore.write(candles.rows))
      const native = startBacktestRuntime({ DATABASE_URL: database, BIST_BACKTEST_ADJUSTMENT_METHOD: 'Verified fixture method',
        BIST_CALENDAR_REFERENCE: 'https://fixture.example.test/calendar' }, {
        ...market, status: () => candles.status, analysisContext: () => candles.context,
      }, () => Date.parse(outcomeCutoff))
      try {
        const source = await native.prepare({ ...config, scope: 'technical', horizons: [1] })
        assert.equal(source.canRun, true)
        assert.equal(source.source?.name, candles.status.provider)
        assert.equal(source.benchmarks.length, 0)
        assert.ok(source.warnings.some((warning) => warning.includes('XU100')))
      } finally {
        await native.stop()
      }
    } finally {
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()))
      if (ids.length) await cleanup.query('DELETE FROM memobot_bist_backtests WHERE id = ANY($1::uuid[])', [ids])
      await cleanup.query('DELETE FROM memobot_bist_decision_runs WHERE id = $1', [input.snapshot.id])
      await cleanup.query('DELETE FROM memobot_bist_technical_runs WHERE id = $1', [input.evidence.technical.id])
      await cleanup.query('DELETE FROM memobot_bist_fundamental_runs WHERE id = $1', [input.evidence.fundamental.id])
      await cleanup.query('DELETE FROM memobot_bist_news_event_versions WHERE source_id = $1', [newsId])
      await cleanup.query('DELETE FROM memobot_bist_news_events WHERE source_id = $1', [newsId])
      await cleanup.query('DELETE FROM memobot_bist_news_state WHERE source_id = $1', [newsId])
      await cleanup.query('DELETE FROM memobot_bist_candles WHERE symbol = $1', [symbol])
      await Promise.all([runtime.stop(), market.stop(), store.close(), technical.close(), fundamental.close(), news.close(), cleanup.end(),
        priceStore.close(), rm(temp, { recursive: true, force: true })])
    }
  })

test('BIST_BACKTEST_ARCHIVE_DB: canli endpoint arsivden okur (kisa omurlu baglanti, kalici tutulmaz)', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { DatabaseSync } = await import('node:sqlite')
  const { bistPriceArchiveSchema, recordBistDailyBars } = await import('../bist/price-archive.ts')
  const temp = await mkdtemp(join(tmpdir(), 'memobot-archive-runtime-test-'))
  const dbPath = join(temp, 'monitor.sqlite')
  const db = new DatabaseSync(dbPath)
  db.exec(bistPriceArchiveSchema)
  recordBistDailyBars(db, [
    { symbol: 'BTTEST', day: '2026-11-20', open: 10, high: 11, low: 9, close: 10.5, volume: 500 },
  ], { source: 'borsapy', adjustment: 'split', observedAt: '2026-11-20T19:00:00Z' })
  db.close()
  try {
    const clock = () => Date.parse(outcomeCutoff)
    const runtime = startBacktestRuntime({ BIST_BACKTEST_ARCHIVE_DB: dbPath }, startBistRuntime({}), clock)
    try {
      const check = await runtime.prepare(testConfig())
      assert.equal(check.symbols[0].prices, 1)
      assert.equal(check.symbols[0].firstPrice, '2026-11-20')
      // Bedelsiz/ruchan arsivde yok; adjustment dogrulanmis sayilmaz.
      assert.equal(check.symbols[0].adjustment, null)
    } finally {
      await runtime.stop()
    }
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})
