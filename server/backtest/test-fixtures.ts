import { before, testFundamental, testNews, testNewsSnapshot, testTechnical } from '../decision/test-fixtures.ts'
import { evaluateDecision } from '../decision/evaluate.ts'
import { shiftDay } from '../bist/calendar.ts'
import type { BacktestConfig } from '../../shared/backtest.ts'

export const signalAt = '2026-11-20T12:00:00.000Z'
export const outcomeCutoff = '2026-12-31T20:00:00.000Z'

export function testConfig(overrides: Partial<BacktestConfig> = {}): BacktestConfig {
  return { from: '2026-11-20', through: '2026-11-20', universe: 'selected', symbols: ['BTTEST'],
    scope: 'combined', frame: '1d', horizons: [1, 5, 20], benchmark: 'both', commissionBps: 20, slippageBps: 10,
    strategy: null, sector: null, label: null, minScore: null, maxScore: null, ...overrides }
}

export function testPriceFile(symbols: string[] = ['BTTEST'], through = '2026-12-30', updatedAt = outcomeCutoff) {
  const from = '2026-11-02'
  const days: { date: string; openAt: string | null; closeAt: string | null }[] = []
  for (let date = from; date <= through; date = shiftDay(date, 1)) {
    const weekday = new Date(date).getUTCDay()
    const tradable = weekday > 0 && weekday < 6
    days.push({ date, openAt: tradable ? date + 'T10:00:00.000Z' : null, closeAt: tradable ? date + 'T10:15:00.000Z' : null })
  }
  const rows = (multiplier: number, capital: number) => days.flatMap(({ date, closeAt }, i) => closeAt && closeAt <= updatedAt
    ? [{ date, open: capital + i * 2, close: (capital + i * 2) * multiplier, availableAt: closeAt, volume: 200 }] : [])
  return {
    source: { name: 'Test verisi', version: 'test-tape-1', updatedAt, reference: 'https://fixture.example.test/prices' },
    calendar: { from, through, timezone: 'Europe/Istanbul', reference: 'https://fixture.example.test/calendar', days },
    equities: symbols.map((symbol) => ({ symbol, rows: rows(1.1, 100), noTrade: [] as string[],
      adjustment: { method: 'Test fiyat düzeltmesi', verified: true, actions: ['SPLIT', 'CASH_DIVIDEND', 'CAPITAL_INCREASE'] } })),
    benchmarks: [
      { symbol: 'XU100', name: 'Test BIST 100', kind: 'price', rows: rows(1.02, 1000) },
      { symbol: 'XUSIN', name: 'Test sektör', kind: 'total_return', rows: rows(1.03, 600) },
    ],
    universe: { from, through, includesDelisted: true, reference: 'https://fixture.example.test/universe',
      members: symbols.map((symbol, i) => ({ symbol, from, through, sector: 'Sanayi', benchmark: 'XUSIN', delisted: i > 0 })) },
  }
}

export function testDecision(symbol = 'BTTEST', options: { at?: string; f?: number; t?: number } = {}) {
  const at = options.at ?? signalAt
  const technical = testTechnical(symbol, options.t ?? 80, '1d', before(at, 60_000))
  const fundamental = testFundamental(symbol, options.f ?? 82, at)
  const base = testNewsSnapshot([])
  const news = { ...base, sources: base.sources.map((source) => ({ ...source, lastSuccessAt: before(at, 60_000) })) }
  const market = { ...technical.market_snapshots!['1d'], observedAt: at }
  const evidence = { technical, fundamental, market, news }
  const snapshot = evaluateDecision({ symbol, frame: '1d', analysis_as_of: at, holding: null }, evidence, before(at, -10_000))
  snapshot.evaluationMode = 'LIVE'
  return { snapshot, evidence, sector: 'Sanayi', cvd: null, cvdDecision: null, fundamentalCategories: fundamental.fundamental.categories }
}

export function testEvent(symbol = 'BTTEST', content = 'Net kâr arttı.', seen = signalAt, sourceId = 'backtest-test-kap') {
  return testNews(symbol, { content, publishedAt: before(seen, 3_600_000), category: 'financial' }, seen, sourceId)
}
