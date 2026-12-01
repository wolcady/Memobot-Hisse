import { randomUUID } from 'node:crypto'
import { initialBistStatus } from '../../shared/bist.ts'
import type { BistCandle, BistInstrument, DecisionFrame } from '../../shared/bist.ts'
import type { FundamentalRun } from '../../shared/fundamental.ts'
import { newSourceStatus } from '../../shared/news.ts'
import { initialStrategySelection, strategyCatalog } from '../../shared/strategy.ts'
import type { StrategyDecision, StrategyId, TechnicalRun } from '../../shared/strategy.ts'
import { iso, readCalendar, shiftDay } from '../bist/calendar.ts'
import { marketSnapshots } from '../bist/decision-market.ts'
import { combineFundamentals, technicalEvidence } from '../fundamental/combine.ts'
import { fundamentalConfig } from '../fundamental/config.ts'
import { readDataset } from '../fundamental/reports.ts'
import { evaluateFundamentals } from '../fundamental/scoring.ts'
import { fixtureDataset } from '../fundamental/test-fixtures.ts'
import { issuerDirectory, normalizeEvent } from '../news/normalize.ts'
import type { DecisionRequest } from './evaluate.ts'

export const cutoff = '2026-11-26T12:00:00.000Z'
export const before = (at: string, ms: number) => iso(Date.parse(at) - ms)

export function testMarket(symbol: string, asOf = cutoff) {
  const instrument: BistInstrument = { symbol, companyName: 'Yalnızca test', indices: ['BIST100'] }
  const from = '2026-10-12'
  const through = '2026-11-29'
  const reference = 'TEST-BIST'
  const days = []
  for (let date = from; date <= through; date = shiftDay(date, 1)) {
    const weekday = new Date(date).getUTCDay()
    days.push({ date, bars: weekday >= 1 && weekday <= 5 ? [
      { start: date + 'T10:00:00.000Z', end: date + 'T10:15:00.000Z' },
    ] : [] })
  }
  const schedule = readCalendar({ reference, days, timezone: 'Europe/Istanbul' }, from, through, reference)
  const catalog = { instruments: [instrument], intervals: ['1d', '1w'] as DecisionFrame[], maxBatchSize: 1, documentedDelaySeconds: 0 }
  const provider = 'test-market'
  const rows: BistCandle[] = catalog.intervals.flatMap((frame) =>
    schedule[frame].filter((slot) => slot.end <= asOf).map(({ start, end }) => ({
      market: 'BIST', assetType: 'equity', currency: 'TRY', instrument, timeframe: frame, start, end,
      sourceAt: end, receivedAt: end, delaySeconds: 0, open: 100, high: 101, low: 99, close: 100, volume: 200,
      provider, mode: 'EOD_ONLY', closed: true, adjustment: 'ADJUSTED', corporateActionsVerified: true,
      corporateActionAffectsSeries: false, origin: 'native', quality: 'EOD_ONLY', reasons: [],
    })))
  const status = { ...initialBistStatus('EOD_ONLY'), provider, mode: 'EOD_ONLY' as const, lastRunAt: before(asOf, 1000),
    receivedAt: [...rows].sort((a, b) => b.end.localeCompare(a.end))[0]?.end ?? null, checkedSymbols: 1, symbolsWithData: 1 }
  const context = { schedule, catalog }
  return { status, rows, context, snapshots: marketSnapshots(symbol, asOf, status, context, rows) }
}

export function testFundamental(symbol: string, score = 82, asOf = cutoff): FundamentalRun {
  const statementAt = before(asOf, 60 * 60_000)
  const source = fixtureDataset(symbol, statementAt)
  const evaluation = evaluateFundamentals(readDataset(source, symbol, statementAt), statementAt)
  const fundamental = { ...evaluation, fundamental_score: score }
  const technical = technicalEvidence(null)
  return {
    id: randomUUID(), symbol, asOf: statementAt, recordedAt: before(asOf, 59 * 60_000),
    weights: { fundamental: .6, technical: .4, peer: .7, ownHistory: .3, minCoverage: 75 },
    modelVersion: fundamentalConfig.version, fundamental, technical, combined: combineFundamentals(fundamental, technical, false),
  }
}

export function testTechnical(symbol: string, score = 80, frame: DecisionFrame = '1d', asOf = cutoff, exit = false): TechnicalRun {
  const snapshots = testMarket(symbol, asOf).snapshots
  const candle = snapshots[frame].candle!
  const selection = initialStrategySelection()
  const decisions = strategyCatalog.map((strategy): StrategyDecision => {
    const id = strategy.id as StrategyId
    const ready = id === 'S04' || (id === 'S02' && exit)
    const unavailable = id === 'S08' || id === 'S11'
    const status = ready ? 'READY' : unavailable ? 'NOT_APPLICABLE' : id === 'S10' ? 'DATA_UNAVAILABLE' : 'DISABLED'
    const recommendation = ready ? id === 'S02' ? 'SAT/ÇIKIŞ' : 'AL' : unavailable
      ? 'UYGULANAMAZ' : status === 'DATA_UNAVAILABLE' ? 'VERİ YETERSİZ' : 'BEKLE'
    return {
      id, name: strategy.name, symbol, status, recommendation, frame: ready ? frame : strategy.frame,
      decisionAt: asOf, candleClosedAt: ready ? candle.end : null, asOf: ready ? candle.sourceAt : null,
      delaySeconds: ready ? candle.delaySeconds : null, sourceQuality: 'EOD_ONLY', sourceReasons: [],
      provider: candle.provider, parameters: {}, indicators: {}, conditions: [], levels: {},
      inputs: ready ? [{ frame, count: 21, from: candle.start, through: candle.end,
        asOf: candle.sourceAt, receivedAt: candle.receivedAt, delaySeconds: candle.delaySeconds }] : [],
      explanation: ready ? 'Test strateji kanıtı.' : 'Test kalite durumu.',
      refusal: ready ? null : 'Test kalite durumu.',
    }
  })
  return {
    id: randomUUID(), symbol, decidedAt: asOf, ruleVersion: 'technical-fixture',
    scope: { universe: 'bist100', watchlist: [] }, selection, decisions,
    technical_score: score, technical_frame: frame, technical_reason: 'Teknik Ajanın kayıtlı test gerekçesi.',
    market_snapshots: snapshots,
  }
}

export function testNews(symbol: string, overrides: object = {}, seen = '2026-11-26T11:00:00.000Z', sourceId = 'test-kap') {
  const source = { id: sourceId, name: 'Test KAP', kind: 'kap' as const, linkHosts: ['fixture.example.test'], delaySeconds: 0 }
  const directory = issuerDirectory({ issuers: [{ companyName: 'Yalnızca test', symbol, kapIssuerId: 'test-issuer',
    currency: 'TRY', market: 'BIST', assetType: 'equity', active: true, indices: ['BIST100'] }] })
  return normalizeEvent({
    id: '1001', title: 'Test KAP açıklaması', category: 'audit', originalCategory: 'Denetim', issuers: [{ symbol }],
    url: 'https://fixture.example.test/public/1001', publishedAt: '2026-11-26T10:30:00.000Z',
    content: 'Bağımsız denetçi olumsuz görüş bildirdi.', ...overrides,
  }, source, directory, seen)
}

export function testNewsSnapshot(events = [testNews('DTEST')], sourceId = 'test-kap') {
  return { version: 'bist-news-evidence-1', from: '2026-08-28T12:00:00.000Z', events, truncated: false,
    sources: [{ ...newSourceStatus(sourceId, 'Test KAP', 'kap', 'READY'), lastSuccessAt: '2026-11-26T11:00:00.000Z' }] }
}

export const testRequest = (symbol = 'DTEST', frame: DecisionFrame = '1d'): DecisionRequest =>
  ({ symbol, frame, holding: null, analysis_as_of: cutoff })
