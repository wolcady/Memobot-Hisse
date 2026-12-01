import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import pg from 'pg'
import { decisionPath } from '../../shared/decision.ts'
import type { DecisionPage, DecisionRun } from '../../shared/decision.ts'
import { startBistRuntime } from '../bist/runtime.ts'
import { startFundamentalRuntime } from '../fundamental/runtime.ts'
import { fundamentalStore } from '../fundamental/store.ts'
import { startNewsRuntime } from '../news/runtime.ts'
import { newsStore } from '../news/store.ts'
import { startStrategyRuntime } from '../strategy/runtime.ts'
import { technicalStore } from '../strategy/store.ts'
import { serveDecisions, startDecisionRuntime } from './runtime.ts'
import { before, cutoff, testFundamental, testMarket, testNews, testNewsSnapshot, testRequest, testTechnical } from './test-fixtures.ts'

test('cannot claim a recorded decision without PostgreSQL', async () => {
  const data = startBistRuntime({})
  const strategy = startStrategyRuntime({}, data)
  const fundamental = startFundamentalRuntime({})
  const news = startNewsRuntime({})
  const runtime = startDecisionRuntime({}, { data, strategy, fundamental, news })
  try {
    const page = await runtime.get('DTEST', '1d')
    assert.equal(page.canRecord, false)
    assert.equal(page.run, null)
    assert.equal(page.model.version, 'bist-decision-3')
    await assert.rejects(runtime.run({ ...testRequest(), historical: false }), /PostgreSQL/)
  } finally {
    await Promise.all([runtime.stop(), data.stop(), strategy.stop(), fundamental.stop(), news.stop()])
  }
})

const database = process.env.BIST_TEST_DATABASE_URL
test('HTTP and PostgreSQL combine recorded inputs for each interval and preserve earlier evidence across KAP corrections',
  { skip: !database }, async () => {
    const env = { DATABASE_URL: database }
    const symbol = 'DT' + randomUUID().slice(0, 8).toUpperCase()
    const src = 'decision-test-' + randomUUID()
    const store = newsStore(database!)
    const tech = technicalStore(database!)
    const fund = fundamentalStore(database!)
    const cleanup = new pg.Pool({ connectionString: database })
    const recordedMarket = testMarket(symbol, before(cutoff, 60_000))
    let liveMarketReads = 0
    const data = {
      status: () => recordedMarket.status,
      analysisContext: () => recordedMarket.context,
      recent: async (requested: string) => {
        assert.equal(requested, symbol)
        liveMarketReads++
        return recordedMarket.rows
      },
      stop: async () => {},
    }
    const strategy = startStrategyRuntime(env, data)
    const fundamental = startFundamentalRuntime(env)
    const news = {
      async decisionSnapshot(requested: string, from: string, asOf: string) {
        const snapshot = await store.decisionEvents([src], requested, from, asOf)
        return { ...testNewsSnapshot([], src), ...snapshot, from }
      },
    }
    const runtime = startDecisionRuntime(env, { data, strategy, fundamental, news })
    const server = createServer((request, response) => {
      void serveDecisions(request, response, runtime).then((handled) => {
        if (!handled) response.writeHead(404).end()
      })
    })

    const active = testNews(symbol, {}, '2026-11-26T11:00:00.000Z', src)
    const observed = '2026-11-26T13:00:00.000Z'
    const updated = testNews(symbol, { title: 'Denetim düzeltmesi', content: 'Önceki açıklama düzeltilmiştir.',
      updatedAt: '2026-11-26T12:45:00.000Z' }, observed, src)
    const daily = testTechnical(symbol, 79.125, '1d', before(cutoff, 60_000))
    const weekly = testTechnical(symbol, 76, '1w', before(cutoff, 90_000))
    const later = { ...daily, id: randomUUID(), decidedAt: '2026-11-26T13:10:00.000Z', technical_score: 44 }
    const financial = testFundamental(symbol, 83)
    const lateFinancial = { ...financial, id: randomUUID(), asOf: before(cutoff, 60_000), recordedAt: observed }
    const state = { status: testNewsSnapshot([], src).sources[0], nextAt: 0, failures: 0, requests: 0 }
    const ids = [daily.id, weekly.id, later.id]
    try {
      await Promise.all([
        tech.append('decision-integration', daily, {}), tech.append('decision-integration', weekly, {}),
        tech.append('decision-integration', later, {}), fund.append(financial, null, null), fund.append(lateFinancial, null, null),
        store.locked(src, (session) => session.commit(state, [active])),
      ])
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}${decisionPath}`
      const post = (body: object) => fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol, ...body }),
      })
      const run = async (body: object) => {
        const response = await post(body)
        assert.equal(response.status, 201, await response.clone().text())
        return await response.json() as DecisionRun
      }
      const get = async (runId?: string, frame = '1d') => {
        const params = new URLSearchParams({ symbol, frame, ...(runId ? { run: runId } : {}) })
        const response = await fetch(`${endpoint}?${params}`)
        assert.equal(response.status, 200)
        return await response.json() as DecisionPage
      }
      assert.equal((await get()).canRecord, true)
      assert.equal((await post({ analysis_as_of: '9999-01-01T00:00:00Z' })).status, 400)
      assert.equal((await post({ analysis_as_of: cutoff, technical_run_id: later.id })).status, 404)
      assert.equal((await post({ analysis_as_of: cutoff, fundamental_run_id: lateFinancial.id })).status, 404)
      const request = { analysis_as_of: cutoff, frame: '1d' }
      const first = await run(request)
      assert.equal(first.technical?.id, daily.id)
      assert.equal(first.technical_score, 79.125)
      assert.equal(first.fundamental?.id, financial.id)
      assert.equal(first.market?.id, daily.market_snapshots!['1d'].id)
      assert.equal(first.news.affectedLabel, true)
      assert.equal(first.label, 'GÜÇLÜ SAT/YÜKSEK RİSK')
      assert.equal(liveMarketReads, 0)
      const week = await run({ analysis_as_of: cutoff, frame: '1w', holding: true })
      assert.equal(week.technical?.id, weekly.id)
      assert.equal(week.label, 'GÜÇLÜ SAT/YÜKSEK RİSK')
      assert.equal((await get(undefined, '1w')).history.length, 1)
      assert.equal((await fetch(`${endpoint}?symbol=${symbol}&frame=1w&run=${first.id}`)).status, 404)
      assert.equal((await fetch(`${endpoint}?symbol=OTHER&run=${first.id}`)).status, 404)

      await store.locked(src, (session) => session.commit(state, [updated]))
      const storedAt = (await store.decisionEvents([src], symbol, '2026-11-25T00:00:00Z', cutoff)).events[0]
      assert.equal(storedAt.title, active.title)
      assert.deepEqual((await get(first.id)).run, first)
      assert.equal((await run(request)).label, 'GÜÇLÜ SAT/YÜKSEK RİSK')
      const fresh = await run({ analysis_as_of: observed, technical_run_id: daily.id })
      assert.equal(fresh.news.items[0].event.title, updated.title)
      assert.equal(fresh.label, 'GÜÇLÜ AL')
      const archived = await cleanup.query(
        'SELECT evidence FROM memobot_bist_decision_runs WHERE id = $1', [first.id],
      )
      const evidence = archived.rows[0].evidence
      assert.equal(evidence.news.events[0].lastSeenAt, active.lastSeenAt)
      assert.equal(evidence.market.candle.end, first.technical?.priceAt)
      assert.equal(evidence.fundamental.modelVersion, financial.modelVersion)
      assert.equal(evidence.technical.ruleVersion, daily.ruleVersion)
      const live = await run({ frame: '1d' })
      assert.equal(liveMarketReads, 1)
      assert.equal(live.technical?.id, later.id)
      assert.notEqual(live.market?.id, later.market_snapshots!['1d'].id)
      assert.deepEqual((await get(first.id)).run, first)
    } finally {
      if (server.listening) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
      await cleanup.query('DELETE FROM memobot_bist_decision_runs WHERE symbol = $1', [symbol])
      await cleanup.query('DELETE FROM memobot_bist_fundamental_runs WHERE symbol = $1', [symbol])
      await cleanup.query('DELETE FROM memobot_bist_technical_runs WHERE id = ANY($1::uuid[])', [ids])
      await cleanup.query('DELETE FROM memobot_bist_news_event_versions WHERE source_id = $1', [src])
      await cleanup.query('DELETE FROM memobot_bist_news_events WHERE source_id = $1', [src])
      await cleanup.query('DELETE FROM memobot_bist_news_state WHERE source_id = $1', [src])
      await Promise.all([cleanup.end(), runtime.stop(), strategy.stop(), fundamental.stop(), store.close(), tech.close(), fund.close()])
    }
  })
