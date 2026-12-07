import assert from 'node:assert/strict'
import test from 'node:test'
import type { AnalysisBar } from '../../shared/daily-analysis.ts'
import type { MonitorReport } from '../../shared/monitor.ts'
import { analyzeMarket, priceFeatures, sessionDates } from '../analysis/market.ts'
import { startDailyAnalysis } from '../analysis/runtime.ts'
import { monitorStore } from '../monitor/store.ts'
import type { MonitorFeed } from '../monitor/source.ts'

const day = '2026-12-02'
const sessions = sessionDates(day, 65)

function bars(growth: number, volume = 1_000_000): AnalysisBar[] {
  return sessions.map((date, i) => {
    const close = 20 * Math.exp(i * growth) * (1 + Math.sin(i) * 0.01)
    return { date, open: close, high: close, low: close, close, volume: volume + i * 100 }
  })
}

test('market analysis uses actual preceding sessions and separates price coverage from momentum eligibility', () => {
  const benchmark = new Map(bars(0.001).map(row => [row.date, row.close]))
  const strong = priceFeatures(bars(0.014), sessions, benchmark)!
  const lower = priceFeatures(bars(0.002), sessions, benchmark)!
  const weak = priceFeatures(bars(-0.014), sessions, benchmark)!
  const lowLiquidity = priceFeatures(bars(0.02, 100), sessions, benchmark)!
  const gap = priceFeatures(bars(0.01).filter(row => row.date !== sessions.at(-2)), sessions, benchmark)!
  assert.ok(strong.momentum! > lower.momentum!)
  assert.ok(strong.volatility! > 0)
  assert.ok(Number.isFinite(strong.volumeZ!))
  assert.equal(lowLiquidity.momentum, null)
  assert.equal(gap.day, null)
  assert.equal(gap.momentum, null)
  assert.equal(priceFeatures(bars(0.01).slice(0, -1), sessions, benchmark), null)
  const market = analyzeMarket({
    date: day, observedAt: day + 'T16:00:00Z', checked: 5,
    universe: ['HIGH', 'MID', 'LOW', 'THIN', 'GAP'].map(symbol => ({ symbol, name: symbol, sector: 'Sanayi' })),
    index: [...benchmark].map(([date, close]) => ({ date, close })),
    features: { HIGH: strong, MID: lower, LOW: weak, THIN: lowLiquidity, GAP: gap },
  }, [])
  assert.equal(market.ranking.eligible, 3)
  assert.deepEqual(market.ranking.rows.map(row => row.symbol), ['HIGH', 'MID', 'LOW'])
  assert.equal(market.rising + market.falling + market.flat, 4)
  assert.equal(market.sectors[0].covered, 4)
  assert.equal(market.ranking.rows[0].sectorRank, 1)
})

test('session journal archives real closing data in batches and retains the original reports', async t => {
  const store = monitorStore(':memory:')
  t.after(() => store.close())
  let now = Date.parse(day + 'T18:05:00+03:00')
  const members = Array.from({ length: 208 }, (_, i) => ({ symbol: 'PAY' + i, name: 'Pay ' + i, sector: 'Sanayi', indexes: ['XUTUM'] }))
  const requested: string[][] = []
  let fxRequests = 0
  const feed: MonitorFeed = {
    delayMinutes: 15,
    async symbols() { return members },
    async index(through) { assert.equal(through, day); return bars(0.001) },
    async usdTry(through) {
      assert.equal(through, day)
      fxRequests++
      return sessions.map((date, i) => ({ date, close: 40 + i * 0.07 }))
    },
    async daily(symbols, through) {
      assert.equal(through, day)
      requested.push(symbols)
      return new Map(symbols.map(symbol => [symbol, bars(0.012)]))
    },
    async fundamentals() { throw new Error('Closing analysis must be independent of fundamentals') },
    async quotes() { throw new Error('Closing analysis must not use live quotes') },
  }
  const report: MonitorReport = {
    id: day + '/CLOSE', kind: 'CLOSE', sessionDate: day, publishedAt: day + 'T15:27:00Z', dataAt: null,
    coverage: { total: 208, technical: 0, fundamentals: 0, evaluated: 0, missing: [] },
    activeCount: 0, entries: [], exits: [], candidates: [], outcomes: [],
  }
  store.saveReport(report)
  const runtime = startDailyAnalysis({
    source: { async connect() { return feed } },
    monitor: { journal: store.journal, busy: () => false },
    history: async () => ({ status: 'NO_DATA', rows: [] }),
    news: async () => ({ version: '', from: '', events: [], sources: [], truncated: false }),
    clock: () => now, auto: false,
  })
  await runtime.tick()
  assert.equal(requested.length, 0)
  now = Date.parse(day + 'T18:26:00+03:00')
  await runtime.tick()
  assert.equal(runtime.view(day).status, 'COLLECTING')
  assert.equal(runtime.view(day).market?.checked, 200)
  await runtime.tick()
  await runtime.tick()
  assert.deepEqual(requested.map(slice => slice.length), [200, 8])
  assert.equal(runtime.view(day).status, 'READY')
  assert.equal(fxRequests, 1)
  const review = runtime.view(day).market!
  assert.equal(review.usdEquivalent?.source, 'XU100_USDTRY_PROXY')
  assert.ok(review.usdEquivalent?.week != null)
  assert.notEqual(review.usdEquivalent?.week, review.indexWeek)
  const snapshot = store.journal.snapshot(day)!
  const missing = analyzeMarket({ ...snapshot, usdTry: snapshot.usdTry?.filter(row => row.date !== day) }, [])
  assert.equal(missing.usdEquivalent?.week, null)
  assert.equal(missing.indexWeek, review.indexWeek)
  assert.equal(review.ranking.eligible, 208)
  assert.deepEqual(runtime.view(day).reports, [report])
  assert.equal(await runtime.candidateChart(day, 'PAY0'), null)
  await runtime.stop()
})
