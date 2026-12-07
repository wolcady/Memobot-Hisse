import assert from 'node:assert/strict'
import test from 'node:test'
import { monitorRules } from '../../shared/monitor.ts'
import type { MonitorCandidate, MonitorOutcome, TradeRecord } from '../../shared/monitor.ts'
import { devStopDistance, marketRegime, positionPoints, priceContext, priceFeatures } from '../monitor/context.ts'
import type { PriceFeatures } from '../monitor/context.ts'
import { fundamentalScore } from '../monitor/fundamental.ts'
import { advanceTrade, openTrade, performanceStats, performanceView, wilson } from '../monitor/ledger.ts'
import { combinedScore, combinedThreshold, comparisonPricePlan, independentSignals, opportunity, rsiPoints, technicalScore, valuation } from '../monitor/scoring.ts'
import type { TechnicalBaseline, TechnicalScore } from '../monitor/scoring.ts'
import type { DailyBar, FundamentalSnapshot } from '../monitor/source.ts'
import { comparisonEvidence } from '../monitor/evidence-v2.ts'
import { comparisonExecution } from '../monitor/execution-v2.ts'
import { comparisonStatisticalObservations, qualifiedStatisticalEvidence } from '../monitor/statistics-v2.ts'
import type { StatisticQualification } from '../monitor/statistics-v2.ts'
import { compareV2Thresholds, reviewV2Release } from '../report/v2-calibration.ts'
import type { V2CalibrationCandidate } from '../report/v2-calibration.ts'
import { compareFrozenModel, compareV2ScoreFamilies } from '../report/v2-model-study.ts'
import type { FrozenModelStudy, V2EvidenceCandidate } from '../report/v2-model-study.ts'
import { memoryEvidence, memoryRanking } from '../monitor/memory-v2.ts'
import { applyScreen, newBook } from '../monitor/screen.ts'
import { sessionFor } from '../monitor/calendar.ts'
import { decisionV2 } from '../monitor/decision-v2.ts'
import type { DecisionV2Input } from '../monitor/decision-v2.ts'
import { technicalV2 } from '../monitor/technical-v2.ts'
import type { TechnicalV2Evidence } from '../monitor/technical-v2.ts'

const mutableRules = monitorRules as { -readonly [K in keyof typeof monitorRules]: (typeof monitorRules)[K] }

function series(closes: number[], options: { volume?: (i: number) => number } = {}): DailyBar[] {
  const start = Date.parse('2025-01-01T00:00:00Z')
  return closes.map((close, i) => ({
    date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
    open: close - 0.2, high: close + 0.5, low: close - 0.5, close, volume: options.volume?.(i) ?? 100_000,
  }))
}

const baseFeatures: PriceFeatures = {
  ema13Rising: true, macdHistRising: true, ema50: 95, ema200: 90, high52: 110, low52: 70, breakoutRecent: false,
  closeLocation: 0.6, volumeRatio: 1.1, volumeAverage: 100_000, close5: 105, bearishCandle: null, rsiDivergence: false,
  devStopDistance: 3, swingLow20: 95, swingHigh20: 105,
}
const contextFor = (price: number, features: Partial<PriceFeatures> = {}, extra: { rsi14?: number; ema20?: number } = {}) => priceContext({
  features: { ...baseFeatures, ...features }, ema20: extra.ema20 ?? price - 1, atr14: 2, rsi14: extra.rsi14 ?? 60,
  previousClose: price - 0.5, price, regime: 'NEUTRAL', meanReversion: false,
})

test('classifies 52-week zones and separates a volume breakout from an extended top', () => {
  const extended = contextFor(108, {}, { ema20: 100 })
  assert.equal(extended.zone, 'EXTENDED')
  assert.match(extended.vetoes[0], /EMA20’den 4 ATR uzakta/)
  const breakout = contextFor(111, { breakoutRecent: true, volumeRatio: 2, closeLocation: 0.9, high52: 110, close5: 108 })
  assert.equal(breakout.zone, 'BREAKOUT')
  assert.deepEqual(breakout.vetoes, [])
  assert.equal(positionPoints(breakout), 10)
  const quiet = contextFor(108)
  assert.equal(quiet.zone, 'AT_HIGH')
  assert.equal(contextFor(108, {}, { rsi14: 78 }).zone, 'EXTENDED')
  assert.equal(contextFor(101).zone, 'BELOW_HIGH')
  assert.equal(positionPoints(contextFor(101)), 8)
  assert.equal(contextFor(90).zone, 'MID')
  const knife = contextFor(75, { ema50: 85, ema200: 95 }, { ema20: 76 })
  assert.equal(knife.zone, 'FALLING_KNIFE')
  assert.match(knife.vetoes.join(' '), /düşen bıçak/)
  assert.equal(priceContext({ features: { ...baseFeatures, ema50: 85, ema200: 95 }, ema20: 76, atr14: 2, rsi14: 40,
    previousClose: 75, price: 75, regime: 'NEUTRAL', meanReversion: true }).vetoes.length, 0, 'S05 is exempt')
  assert.equal(contextFor(76).zone, 'LOW_RANGE')
  assert.match(contextFor(108, { bearishCandle: 'Kayan yıldız' }).vetoes.join(' '), /ayısal mum: Kayan yıldız/)
  assert.match(contextFor(108, { rsiDivergence: true }).vetoes.join(' '), /uyumsuzluğu/)
  assert.match(contextFor(100, { ema13Rising: false, macdHistRising: false }).vetoes.join(' '), /Elder impulse kırmızı/)
  assert.equal(contextFor(100).trendTemplate, true)
})

test('derives features from daily bars: 52-week range, recent breakout, candles and DevStop', () => {
  const flat = Array.from({ length: 270 }, (_, i) => 100 + Math.sin(i / 7) * 3)
  const rows = series([...flat, 110], { volume: i => i === 270 ? 300_000 : 100_000 })
  const features = priceFeatures(rows, 102)!
  assert.ok(features.breakoutRecent)
  assert.ok(Math.abs(features.high52 - 110.5) < 1e-9)
  assert.equal(features.volumeRatio, 3)
  assert.ok(features.devStopDistance! > 1)
  const star = [...rows.slice(0, -1), { date: '2026-01-01', open: 105, high: 112, low: 104.9, close: 105.2, volume: 100_000 }]
  assert.equal(priceFeatures(star, 102)!.bearishCandle, 'Kayan yıldız')
  const engulf = [...rows.slice(0, -2), { date: '2025-12-31', open: 104, high: 106.2, low: 103.8, close: 106, volume: 1 },
    { date: '2026-01-01', open: 106.5, high: 106.8, low: 103, close: 103.5, volume: 1 }]
  assert.equal(priceFeatures(engulf, 100)!.bearishCandle, 'Ayı yutan')
  assert.equal(devStopDistance(rows.slice(0, 10)), null)
})

test('reads the market regime from XU100 moving averages', () => {
  const rising = series(Array.from({ length: 230 }, (_, i) => 1000 + i * 5))
  const falling = series(Array.from({ length: 230 }, (_, i) => 3000 - i * 5))
  assert.equal(marketRegime(rising).regime, 'STRONG')
  assert.equal(marketRegime(falling).regime, 'WEAK')
  assert.equal(marketRegime(undefined).regime, 'UNKNOWN')
  assert.equal(combinedThreshold('WEAK'), monitorRules.combinedMin + monitorRules.weakRegimePenalty)
  assert.equal(combinedThreshold('STRONG'), monitorRules.combinedMin)
})

test('grades RSI and counts price-structure strategies as one confirmation', () => {
  assert.deepEqual([45, 50, 60, 68, 72, 80].map(rsiPoints), [5, 15, 15, 10, 5, 0])
  assert.equal(independentSignals([{ id: 'S03', structure: true }, { id: 'S13', structure: true }, { id: 'S01', structure: false }]), 2)
})

const instrument = { symbol: 'AAA', name: 'Fixture', indexes: ['XU100'] }
const snapshot: FundamentalSnapshot = { periodEnd: '2026-09-30', observedAt: '2026-11-01T00:00:00.000Z', finance: false,
  profit: 90, equity: 1000, roe: 20, roa: 6, equityRatio: 40, operatingCash: 130, currentRatio: 1.8, netDebtToEquity: 0, netProfitMargin: 15 }
const fundamentals = fundamentalScore(instrument, snapshot, '2026-11-30T00:00:00.000Z')!

function baseline(): TechnicalBaseline {
  return { bar: { date: '2026-11-27', open: 99, high: 101, low: 98, close: 100, volume: 150_000 }, ema20: 98, ema50: 95, rsi14: 60, atr14: 2,
    signals: [{ id: 'S01', label: 'AlphaTrend', structure: false }], features: { ...baseFeatures, high52: 130, low52: 60 } }
}

test('scores the graded technical model and blocks only fresh entries that chase a gap', () => {
  const base = baseline()
  const t = technicalScore(base, { symbol: 'AAA', price: 101, priceAt: '2026-11-30T08:00:00Z', previousClose: 100, volume: 10 })!
  // Trend 30 + RSI 15 + signal 30 + volume 5 + position (MID, pth 0.777 → 1).
  assert.equal(t.value, 81)
  assert.equal(t.legacy, 100)
  assert.deepEqual(t.signals, ['S01'])
  assert.ok(opportunity(instrument, base, fundamentals, t))
  const chase = technicalScore(base, { symbol: 'AAA', price: 102.6, priceAt: '2026-11-30T08:00:00Z', previousClose: 100, volume: 10 })!
  assert.ok(chase.context!.gapAtr > monitorRules.maxGapAtr)
  assert.equal(opportunity(instrument, base, fundamentals, chase), null)
  assert.ok(opportunity(instrument, base, fundamentals, chase, undefined, { existing: true }), 'an active candidate is not dropped for rising')
  const weak = technicalScore(base, { symbol: 'AAA', price: 101, priceAt: '2026-11-30T08:00:00Z', previousClose: 100, volume: 10 }, 'WEAK')!
  assert.equal(opportunity(instrument, base, { ...fundamentals, value: 65 }, { ...weak, value: 80 }), null, 'weak market needs 75')
  assert.ok(opportunity(instrument, base, { ...fundamentals, value: 65 }, { ...t, value: 80 }))
})

test('labels vetoes in shadow mode and enforces them (with the 52-week target cap) when switched on', () => {
  const base = { ...baseline(), features: { ...baseFeatures, high52: 105, low52: 60 } }
  const t = technicalScore(base, { symbol: 'AAA', price: 101, priceAt: '2026-11-30T08:00:00Z', previousClose: 100, volume: 10 })!
  assert.equal(t.context!.zone, 'BELOW_HIGH')
  const shadow = opportunity(instrument, base, fundamentals, t)!
  assert.equal(shadow.target, 107)
  assert.equal(shadow.context!.cappedTarget, 105)
  assert.match(shadow.reasons[0], /^Gölge uyarı \(aday engellenmedi\): Hedef 52H zirve direncine çarpıyor/)
  mutableRules.vetoMode = 'ENFORCE'
  try {
    assert.equal(opportunity(instrument, base, fundamentals, t), null)
    const existing = opportunity(instrument, base, fundamentals, t, undefined, { existing: true })!
    assert.equal(existing.target, 105)
  } finally {
    mutableRules.vetoMode = 'SHADOW'
  }
})

test('uses Kase DevStop and Fibonacci targets only when selected', () => {
  const base = baseline()
  const t = technicalScore(base, { symbol: 'AAA', price: 101, priceAt: '2026-11-30T08:00:00Z', previousClose: 100, volume: 10 })!
  mutableRules.stopMode = 'DEVSTOP'
  mutableRules.targetMode = 'FIB'
  try {
    const trade = opportunity(instrument, base, fundamentals, t)!
    assert.equal(trade.stop, 98)
    assert.equal(trade.target, t.context!.fibTarget)
  } finally {
    mutableRules.stopMode = 'ATR'
    mutableRules.targetMode = 'R'
  }
})

test('applies the Graham P/E × P/B valuation adjustment from the quote', () => {
  assert.equal(valuation(fundamentals, undefined), undefined)
  const cheap = valuation(fundamentals, { symbol: 'AAA', price: 1, priceAt: '', previousClose: 1, volume: 1, marketCap: 1200 })!
  assert.equal(cheap.pb, 1.2)
  assert.equal(cheap.pe, 10)
  assert.equal(cheap.points, 5)
  assert.equal(valuation(fundamentals, { symbol: 'AAA', price: 1, priceAt: '', previousClose: 1, volume: 1, marketCap: 9000 })!.points, -5)
  assert.equal(valuation(fundamentals, { symbol: 'AAA', price: 1, priceAt: '', previousClose: 1, volume: 1, marketCap: 3000, pe: 20 })!.points, 0)
})

const candidate: MonitorCandidate = {
  symbol: 'AAA', name: 'Fixture', fundamentalScore: 90, fundamentalQuarter: '2026/09', technicalScore: 80, combinedScore: 86,
  reasons: [], price: 100, priceAt: '', entry: 100, stop: 97, target: 106, publishedAt: '2026-11-30T07:30:00.000Z', signals: ['S01', 'S04'],
}
const outcome = (status: MonitorOutcome['status'], modelEntry: number | null = 100): MonitorOutcome => ({
  symbol: 'AAA', publishedAt: candidate.publishedAt, entryLevel: 100, modelEntry, activatedAt: null, close: 101, returnPercent: null,
  status, observedAt: null,
})
const bar = (date: string, open: number, high: number, low: number, close: number): DailyBar => ({ date, open, high, low, close, volume: 1 })

test('follows a recommendation across sessions until target, stop or timeout', () => {
  assert.equal(openTrade(candidate, outcome('DATA_MISSING'), '2026-11-30', undefined, null), null)
  const verifiedEntry = { ...outcome('DATA_MISSING'), close: null, returnPercent: null,
    activatedAt: '2026-11-30T08:00:00Z', entryObservedAt: '2026-11-30T08:15:00Z' }
  const openWithoutClose = openTrade(candidate, verifiedEntry, '2026-11-30', undefined, null)
  assert.equal(openWithoutClose?.status, 'OPEN')
  assert.equal(openWithoutClose?.rMultiple, null)
  assert.equal(openTrade(candidate, outcome('NO_TRIGGER', null), '2026-11-30', undefined, null)!.status, 'NO_TRIGGER')
  assert.equal(openTrade(candidate, outcome('STOP_SEEN'), '2026-11-30', undefined, null)!.rMultiple, -1)
  let trade = openTrade(candidate, outcome('AT_CLOSE'), '2026-11-30', bar('2026-11-30', 99, 102, 99, 101), 10_000)!
  assert.equal(trade.status, 'OPEN')
  assert.equal(trade.mfeR, null, 'lows and highs before activation are excluded')
  trade = advanceTrade(trade, bar('2026-12-01', 101, 104, 100, 103), 10_100)
  assert.equal(trade.status, 'OPEN')
  assert.equal(advanceTrade(trade, bar('2026-12-01', 101, 110, 90, 103), null), trade, 'the same day is applied once')
  const both = advanceTrade(trade, bar('2026-12-02', 101, 107, 96, 103), 10_200)
  assert.equal(both.status, 'AMBIGUOUS')
  assert.equal(both.rMultiple, null)
  assert.equal(performanceStats([both]).trades, 0)
  const gapDown = advanceTrade(trade, bar('2026-12-02', 95, 96, 94, 95), 10_200)
  assert.equal(gapDown.exitPrice, 95)
  assert.equal(gapDown.rMultiple, -1.667)
  const win = advanceTrade(trade, bar('2026-12-02', 103, 107, 102, 106), 10_200)
  assert.equal(win.status, 'TARGET')
  assert.equal(win.rMultiple, 2)
  assert.equal(win.sessions, 3)
  let slow = trade
  for (let day = 2; slow.status === 'OPEN'; day++) slow = advanceTrade(slow, bar('2026-12-' + String(day).padStart(2, '0'), 101, 102, 100, 101.5), 10_000)
  assert.equal(slow.status, 'TIMEOUT')
  assert.equal(slow.sessions, monitorRules.timeoutSessions)
  assert.equal(slow.rMultiple, 0.5)
})

test('reports win rate with a Wilson interval, expectancy, profit factor and breakdowns', () => {
  const make = (id: number, r: number, signals: string[], extra: Partial<TradeRecord> = {}): TradeRecord => ({
    ...openTrade(candidate, outcome('AT_CLOSE'), '2026-11-' + String(10 + id).padStart(2, '0'), undefined, 100)!,
    id: String(id), status: r > 0 ? 'TARGET' : 'STOP', rMultiple: r, returnPercent: r * 3, exitDate: '2026-11-' + String(10 + id),
    indexExit: 101, signals, ...extra,
  })
  const trades = [make(1, 2, ['S01']), make(2, -1, ['S01']), make(3, -1, ['S04']), make(4, 2, ['S04']), make(5, -1, ['S04']),
    { ...make(6, 0, []), status: 'NO_TRIGGER' as const, rMultiple: null }, { ...make(7, 0, []), status: 'OPEN' as const, rMultiple: null }]
  const stats = performanceStats(trades)
  assert.equal(stats.trades, 5)
  assert.equal(stats.winRate, 0.4)
  assert.equal(stats.expectancyR, 0.2)
  assert.equal(stats.profitFactor, 1.333)
  assert.equal(stats.maxLosingStreak, 2)
  assert.equal(stats.averageExcess, 0.6 - 1)
  assert.equal(stats.insufficient, true)
  const [low, high] = wilson(2, 5)
  assert.ok(low! < 0.4 && high! > 0.4)
  const view = performanceView(trades)
  assert.equal(view.open, 1)
  assert.equal(view.noTrigger, 1)
  const bySignal = view.breakdowns.find(group => group.id === 'signal')!
  assert.deepEqual(bySignal.rows.map(row => [row.key, row.trades, row.winRate]), [['S04', 3, 0.333], ['S01', 2, 0.5]])
})

test('casts the shadow flag on the technical score input', () => {
  const t: TechnicalScore = { value: 70, reasons: [], price: 1, priceAt: '', trigger: true, legacy: 70, signals: [] }
  assert.equal(t.context, undefined)
})


test('V2 comparison uses only timestamped evidence and counts each family once', () => {
  const cutoff = '2026-12-04T08:00:00Z'
  const at = '2026-12-03T15:10:00Z'
  const signal = (id: string, family: string, component: TechnicalV2Evidence['component'], points: number,
    observedAt = at): TechnicalV2Evidence => ({ id, family, component, points, approved: true, sourceAt: at, observedAt })
  const observed = [
    signal('trigger', 'setup', 'setup', 22), signal('ols', 'trend', 'statistics', 10),
    signal('ema', 'trend', 'statistics', 8), signal('future', 'risk', 'statistics', -15, '2026-12-04T09:00:00Z'),
    signal('resistance', 'levels', 'levels', 9), signal('breadth', 'market', 'market', 15),
    signal('volume', 'liquidity', 'liquidity', 12),
  ]
  const first = technicalV2(observed, cutoff)
  assert.equal(first.total, 68)
  assert.deepEqual(first, technicalV2([...observed].reverse(), cutoff))
  assert.equal(first.accepted.filter(item => item.family === 'trend').length, 1)
  assert.equal(first.accepted.some(item => item.id === 'future'), false)
  assert.equal(technicalV2([...observed, signal('retest', 'levels', 'levels', 21)], cutoff).total, 80)
  assert.equal(technicalV2(observed.filter(item => item.component !== 'liquidity'), cutoff).total, null)
  assert.equal(technicalV2([...observed, signal('penalty', 'new', 'statistics', -100)], cutoff).breakdown.statistics, -5)
})

test('V2 orders terminal protection before entry and requires a new closed setup for re-entry', () => {
  const input: DecisionV2Input = {
    tracking: false, terminal: null, terminalOrderUnknown: false,
    criticalDataReady: true, invalidated: false, riskVeto: false,
    confirmedBuy: true, confirmedSell: false, eligible: true,
    previousEpisode: 'NONE', freshSetup: false,
  }
  assert.equal(decisionV2(input).action, 'BUY_CANDIDATE')
  assert.equal(decisionV2({ ...input, previousEpisode: 'OPEN' }).action, 'CONTINUE')
  assert.equal(decisionV2({ ...input, previousEpisode: 'CLOSED' }).reason, 'FRESH_SETUP_REQUIRED')
  assert.equal(decisionV2({ ...input, previousEpisode: 'CLOSED', freshSetup: true }).reason, 'REENTRY_CONFIRMED')
  assert.equal(decisionV2({ ...input, tracking: true, terminal: 'STOP', criticalDataReady: false }).action, 'STOP')
  assert.equal(decisionV2({ ...input, tracking: true, terminalOrderUnknown: true }).action, 'AMBIGUOUS')
  assert.equal(decisionV2({ ...input, confirmedSell: true }).reason, 'SIGNAL_CONFLICT')
  const withVeto = decisionV2({ ...input, confirmedSell: true, riskVeto: true, policyPending: true })
  assert.deepEqual(withVeto, { action: 'WAIT', reason: 'RISK_VETO', supporting: ['SIGNAL_CONFLICT', 'POLICY_PENDING'] })
  assert.equal(decisionV2({ ...input, criticalDataReady: false, fundamentalRejected: true }).reason, 'FUNDAMENTAL_FILTER')
  assert.equal(decisionV2({ ...input, confirmedBuy: true, eligible: false, policyPending: true }).reason, 'POLICY_PENDING')
})


test('V2 uses the closed trigger and reduces room to the nearest overhead level', () => {
  const now = '2026-11-30T08:00:00.000Z'
  const closed = '2026-11-27T15:10:00.000Z'
  const base = baseline()
  base.signals[0].evidence = { strategy_id: 'S01', strategy_version: 'fixture', timeframe: '1d',
    side: 'AL', candleClosedAt: closed, conditions: [{ label: 'Kapanış', passed: true }] }
  const t = technicalScore(base, closed, 'STRONG')!
  const plan = { entry: 100, stop: 96, target: 108 }
  const score = (resistance: number) => {
    const withLevels = { ...base, features: { ...baseFeatures, swingHigh20: resistance, high52: 120 } }
    return technicalV2(comparisonEvidence(withLevels, t, 'STRONG', now, closed, plan), now)
  }
  assert.equal(score(103).breakdown.setup, 25)
  assert.equal(score(103).breakdown.levels + 6, score(109).breakdown.levels)
  const notYetAvailable = { ...base, receivedAt: '2026-12-01T09:00:00Z' }
  assert.deepEqual(comparisonEvidence(notYetAvailable, t, 'STRONG', now, closed, plan), [])
  assert.equal(score(109).accepted.some(row => row.family === 'RESISTANCE_ROOM'), true)
  assert.ok(score(109).missingFamilies.includes('BIST_BREADTH'))
  assert.ok(!score(109).missingFamilies.includes('RESISTANCE_ROOM'))
  assert.equal(technicalV2(comparisonEvidence(base, t, undefined, now, closed, plan), now).total, null)
})

test('V2 memory learns only from outcomes already observed and requires a later trigger', () => {
  const start = openTrade(candidate, outcome('AT_CLOSE'), '2026-11-30', undefined, 100)!
  const time = '2026-12-04T08:00:00Z'
  const closed = { ...start, status: 'STOP' as const, rMultiple: -1, exitDate: '2026-12-02',
    exitObservedAt: '2026-12-02T15:30:00Z' }
  const future = { ...closed, id: 'later', exitObservedAt: '2026-12-05T08:00:00Z' }
  assert.equal(memoryEvidence([future], candidate.symbol, ['S01'], 'STRONG', time, null).previousEpisode, 'OPEN')
  assert.equal(memoryEvidence([closed], candidate.symbol, ['S01'], 'STRONG', time, '2026-12-02T15:10:00Z').freshSetup, false)
  assert.equal(memoryEvidence([closed], candidate.symbol, ['S01'], 'STRONG', time, '2026-12-03T15:10:00Z').freshSetup, true)
  assert.equal(memoryEvidence([closed], candidate.symbol, ['S01'], 'STRONG', time, null).expectedR, null)
})


test('a repeated signal keeps an open plan across sessions and waits for a fresh re-entry', () => {
  const previousDay = '2026-11-30'
  const currentDay = '2026-12-02'
  const now = currentDay + 'T07:00:00.000Z'
  const previousCandle = '2026-11-27T15:10:00.000Z'
  const currentCandle = '2026-12-01T15:10:00.000Z'
  const prior = { ...candidate, entry: 98, target: 106, signal_id: previousDay + '/AAA',
    primaryStrategy: { strategy_id: 'S01', strategy_version: 'one', timeframe: '1d' as const, candleClosedAt: previousCandle } }
  const opened = openTrade(prior, outcome('AT_CLOSE'), previousDay, undefined, 100)!
  const base = baseline()
  const byTrigger = (candleClosedAt: string) => new Map([[prior.symbol, { ...base, signals: [{
    ...base.signals[0], evidence: { strategy_id: 'S01', strategy_version: 'one',
      timeframe: '1d' as const, candleClosedAt },
  }] }]])
  const input = {
    session: sessionFor(currentDay)!, symbols: [instrument], baselines: byTrigger(previousCandle),
    fundamentalScores: new Map([[prior.symbol, fundamentals]]), previousCloseAt: currentCandle,
    quotes: null, delay: 15, now, sample: 1, regime: 'STRONG' as const,
    priorPlans: new Map([[prior.symbol, prior]]), originalOpenPlans: new Map([[prior.symbol, prior]]),
  }
  const start = newBook(currentDay)
  const carried = applyScreen(start, { ...input, comparisonTrades: [opened] })
  assert.equal(carried.entries.length, 0)
  assert.equal(carried.resumptions[0]?.signal_id, prior.signal_id)
  assert.equal(carried.book.active.AAA.entry, 98)
  assert.equal(carried.book.active.AAA.stop, prior.stop)
  assert.equal(carried.book.tracked.AAA, undefined)
  const closed = { ...opened, status: 'STOP' as const, exitDate: previousDay,
    exitObservedAt: previousDay + 'T15:45:00.000Z' }
  const blocked = applyScreen(start, { ...input, comparisonTrades: [closed] })
  assert.equal(blocked.entries.length, 0)
  assert.match(blocked.book.evaluations[0].reason, /yeni kapanış teyidi/)
  const reentry = applyScreen(start, { ...input, baselines: byTrigger(currentCandle), comparisonTrades: [closed] })
  assert.equal(reentry.entries[0]?.previousSignalId, prior.signal_id)
  assert.equal(reentry.entries[0]?.signal_id, currentDay + '/AAA')
  assert.ok(reentry.book.tracked.AAA)
  assert.equal(applyScreen(reentry.book, { ...input, baselines: byTrigger(currentCandle), comparisonTrades: [closed] }).entries.length, 0)
})


test('V2 clamps approved statistical evidence, rejects future approvals and keeps the candidate gate ahead of memory', () => {
  const cutoff = '2026-12-02T08:00:00.000Z'
  const source = '2026-12-01T15:10:00.000Z'
  const base = baseline()
  base.signals[0].evidence = { strategy_id: 'S01', strategy_version: 'one', timeframe: '1d', candleClosedAt: source }
  base.bar.date = source.slice(0, 10)
  base.receivedAt = '2026-12-02T07:55:00.000Z'
  base.signals[0].observations = [{ id: 'SM05', metric: 'Test eğim', sample: 20, value: -0.5 }]
  const score = technicalScore(base, source)!
  const study: StatisticQualification = {
    strategyKey: 'bist.alpha_trend', strategyVersion: 'one', timeframe: '1d',
    model: 'SM05', modelVersion: 'bist-observation-1', metric: 'Test eğim',
    center: 0, scale: 0.25, direction: 1, maximumPoints: 4, validationCount: 80, netRSuperiority: 0.12,
    validationThrough: '2026-11-27', approvedAt: '2026-11-28', version: 'fixture',
  }
  const [record] = comparisonStatisticalObservations(base, score, source, cutoff)
  assert.equal(record.strategyKey, study.strategyKey)
  assert.equal(record.strategyVersion, study.strategyVersion)
  assert.equal(record.sourceAt, source)
  assert.equal(record.observedAt, base.receivedAt)
  assert.equal(record.overlapsScore, false)
  assert.deepEqual(comparisonStatisticalObservations({ ...base, receivedAt: undefined }, score, source, cutoff), [])
  assert.deepEqual(comparisonStatisticalObservations({ ...base, receivedAt: '2026-12-02T08:05:00.000Z' },
    score, source, cutoff), [])
  const alternate = { ...base, signals: [{ ...base.signals[0], evidence: {
    ...base.signals[0].evidence!, conditions: [{ label: 'EMA trendi', passed: true }],
  } }] }
  assert.equal(comparisonStatisticalObservations(alternate, score, source, cutoff)[0].overlapsScore, true)
  assert.deepEqual(qualifiedStatisticalEvidence(alternate, score, source, cutoff, [study]), [])
  const approved = qualifiedStatisticalEvidence(base, score, source, cutoff, [study])
  assert.equal(approved[0].points, -4)
  assert.deepEqual(approved[0].observation, { value: -0.5, sample: 20, version: 'fixture' })
  assert.equal(qualifiedStatisticalEvidence(base, score, source, cutoff, [{ ...study, approvedAt: '2026-12-03' }]).length, 0)
  assert.deepEqual(qualifiedStatisticalEvidence(base, score, source, cutoff, [{ ...study, timeframe: '1w' }]), [])
  assert.deepEqual(qualifiedStatisticalEvidence(base, score, source, cutoff, [{ ...study, modelVersion: 'older' }]), [])
  assert.equal(qualifiedStatisticalEvidence(base, score, source, cutoff).length, 0)
  assert.equal(memoryRanking(80, 100, false), undefined)
  assert.deepEqual(memoryRanking(80, 100, true), { base: 80, memoryAdjustment: 2, total: 82 })
  assert.deepEqual(memoryRanking(80, -100, true), { base: 80, memoryAdjustment: -2, total: 78 })
})

test('V2 checks verified official price margins before a new action', () => {
  const price = { symbol: 'AAA', price: 100, priceAt: '2026-12-02T08:00:00Z', previousClose: 100, volume: 10 }
  const margins = { lower: 90, upper: 110, reference: 100 }
  assert.equal(comparisonExecution(price, undefined).ready, false)
  assert.equal(comparisonExecution(price, margins).veto, false)
  assert.equal(comparisonExecution({ ...price, price: 110 }, margins).veto, true)
  assert.equal(comparisonExecution({ ...price, price: 111 }, margins).ready, false)
  assert.equal(comparisonExecution({ ...price, volume: 0 }, margins).ready, false)
})


test('threshold comparison fixes capacity before outcomes and leaves future outcomes unresolved', () => {
  const cutoff = '2026-12-04T12:00:00Z'
  const create = (symbol: string, baselineScore: number, combinedScore: number, baselineEligible: boolean,
    observedAt: string): V2CalibrationCandidate => ({
      session: '2026-12-01', id: symbol + '/first', symbol, decisionAt: '2026-12-01T08:00:00Z',
      baselineScore, baselineEligible, technicalScore: 75, combinedScore, memoryAdjustment: 0,
      targetForecast: { probability: 0.25, observedAt, target: true, horizon: 10 }, outcome: { observedAt, netR: 1.5, target: true },
    })
  const result = compareV2Thresholds([
    create('AAA', 88, 79, true, '2026-12-03T15:30:00Z'),
    create('BBB', 91, 84, false, '2026-12-05T15:30:00Z'),
    create('CCC', 90, 76, false, '2026-12-03T15:30:00Z'),
  ], [{ technical: 70, combined: 75 }], 3, cutoff)[0]
  assert.deepEqual(result.baseline.selections, ['AAA/first'])
  assert.deepEqual(result.technicalV2.selections, ['BBB/first'])
  assert.deepEqual(result.technicalV2WithMemory.selections, ['BBB/first'])
  assert.equal(result.baseline.brier, 0.5625)
  assert.equal(result.technicalV2.unresolved, 1)
  assert.equal(result.technicalV2.meanNetR, null)
})

test('V2 memory separates versions and backs off to peers when sector examples are scarce', () => {
  const cutoff = '2026-12-04T08:00:00Z'
  const strategy = { strategy_id: 'S01', strategy_version: 'alpha-fixture-v2', timeframe: '1d' as const }
  const fixture = { ...openTrade(candidate, outcome('AT_CLOSE'), '2026-11-30', undefined, null)!,
    context: contextFor(100), primaryStrategy: strategy, status: 'TARGET' as const,
    exitObservedAt: '2026-12-03T15:40:00Z' }
  const peers = Array.from({length: 20}, (_, i) => ({ ...fixture, id: 'P' + i, symbol: 'P' + i,
    signal_id: 'P' + i, sector: i < 8 ? 'Sanayi' : 'Bankalar', exitPrice: i < 8 ? 106 : 100, rMultiple: i < 8 ? 2 : 0 }))
  const older = { ...fixture, id: 'OLD', signal_id: 'OLD', symbol: 'OLD', sector: 'Sanayi', exitPrice: 111, rMultiple: 999,
    primaryStrategy: { ...strategy, strategy_version: 'alpha-fixture-v1' } }
  const personal = { ...fixture, id: 'LOCAL', signal_id: 'LOCAL', sector: 'Sanayi', exitPrice: 94, rMultiple: -2 }
  const evidence = memoryEvidence([...peers, older, personal], candidate.symbol, [], 'NEUTRAL', cutoff, null,
    { sector: 'Sanayi', strategies: [strategy] })
  assert.equal(evidence.poolSample, 20)
  assert.equal(evidence.sectorSample, 8)
  assert.equal(evidence.priorSource, 'SECTOR')
  assert.ok(evidence.expectedR! > 0 && evidence.expectedR! < 2)
  const other = memoryEvidence([...peers, older], candidate.symbol, [], 'NEUTRAL', cutoff, null,
    { sector: 'Diğer', strategies: [strategy] })
  assert.equal(other.priorSource, 'POOL')
  const expected = peers.reduce((sum, peer) => sum + (peer.exitPrice * 0.998 - 100 * 1.002) / 3, 0) / peers.length
  assert.ok(Math.abs(other.expectedR! - expected) < 1e-10)
  const deduped = memoryEvidence([...peers, { ...peers[0], id: 'duplicate' }], candidate.symbol, [], 'NEUTRAL', cutoff, null,
    { sector: 'Diğer', strategies: [strategy] })
  assert.equal(deduped.poolSample, 20)
  assert.equal(deduped.expectedR, other.expectedR)
})


test('V2 release review blocks missing evidence and never sets a live threshold', () => {
  const cutoff = '2026-12-04T12:00:00Z'
  const threshold = { technical: 70, combined: 75 }
  const missing = compareV2Thresholds([], [threshold], 3, cutoff)[0]
  const window = { thresholdFrozenAt: '2026-11-30T10:00:00Z', holdoutFrom: '2026-12-01T07:00:00Z',
    holdoutThrough: '2026-12-03T15:00:00Z', assessmentAt: cutoff }
  const rejected = reviewV2Release({ ...window, source: 'timestamped-audit-holdout', audits: 0, result: missing })
  assert.equal(rejected.status, 'BLOCKED')
  assert.ok(rejected.blockers.includes('NO_VERSIONED_AUDIT'))
  const qualified = {
    ...missing,
    baseline: { ...missing.baseline, selections: Array.from({ length: 30 },(_,i)=>'L'+i), resolved: 30, meanNetR: -0.02, drawdownR: 1 },
    technicalV2: { ...missing.technicalV2, selections: Array.from({ length: 30 },(_,i)=>'V'+i), resolved: 30, meanNetR: 0.2, drawdownR: 0.5 },
  }
  assert.equal(reviewV2Release({ ...window, source: 'historical-reconstruction', audits: 1, result: qualified }).status, 'BLOCKED')
  assert.equal(reviewV2Release({ ...window, thresholdFrozenAt: cutoff,
    source: 'timestamped-audit-holdout', audits: 1, result: qualified }).status, 'BLOCKED')
  const ready = reviewV2Release({ ...window, source: 'timestamped-audit-holdout', audits: 1, result: qualified })
  assert.deepEqual(ready, { status: 'REVIEW_REQUIRED', blockers: [], activeThreshold: null })
})


test('audit price plan can be frozen below the legacy cutoff without publishing a recommendation', () => {
  const base = baseline()
  const timestamp = '2026-12-04T09:00:00.000Z'
  const score = technicalScore(base, timestamp, 'NEUTRAL')!
  const belowThreshold = { ...score, value: 40 }
  const plan = comparisonPricePlan(base, belowThreshold)
  assert.ok(plan)
  assert.ok(plan.stop < plan.entry && plan.entry < plan.target)
  assert.equal(opportunity(instrument, base, fundamentals, belowThreshold), null)
})

test('frozen model studies and score ablations use the same capacity and dated outcomes', () => {
  const decisionAt = '2026-12-02T08:00:00Z'
  const observedAt = '2026-12-02T07:55:00Z'
  const sourceAt = '2026-12-01T15:10:00Z'
  const assessmentAt = '2026-12-04T12:00:00Z'
  const link = { strategyKey: 'bist.alpha_trend', strategyVersion: 'one', timeframe: '1d' as const,
    model: 'SM02', modelVersion: 'bist-observation-1', metric: 'Getiri Z-skoru' }
  const make = (symbol: string, points: number, netR: number): V2EvidenceCandidate => {
    const evidence: TechnicalV2Evidence[] = [
      { id: 'Kurulum', family: 'RULE_SETUP', component: 'setup', points: 20, approved: true, sourceAt, observedAt },
      { id: 'Direnç', family: 'RESISTANCE_ROOM', component: 'levels', points: 10, approved: true, sourceAt, observedAt },
      { id: 'Endeks', family: 'BIST_TREND', component: 'market', points: 5, approved: true, sourceAt, observedAt },
      { id: 'Hacim', family: 'TURNOVER', component: 'liquidity', points, approved: true, sourceAt, observedAt },
    ]
    const score = technicalV2(evidence, decisionAt)
    const technicalScore = score.total!
    return { session: '2026-12-02', id: symbol, symbol, decisionAt, baselineScore: 0, baselineEligible: true,
      v2Eligible: true, technicalScore, combinedScore: combinedScore(70, technicalScore).value,
      memoryAdjustment: 0, score, fundamentalScore: 70, regime: 'NEUTRAL', observations: [],
      outcome: { netR, target: netR > 0, observedAt: '2026-12-03T15:30:00Z' } }
  }
  const leading = make('ZZZ', 12, -0.5)
  const contender = make('AAA', 10, 1)
  contender.observations = [{ ...link, value: 1, sample: 20, sourceAt, observedAt, overlapsScore: false, family: 'DEVIATION' }]
  const threshold = { technical: 40, combined: 0 }
  const rows = [leading, contender]
  const study: FrozenModelStudy = { link, regime: 'NEUTRAL', scoreVersion: leading.score.version,
    frozenAt: sourceAt, holdoutFrom: '2026-12-02T00:00:00Z', holdoutThrough: '2026-12-02T23:59:59Z',
    center: 0, scale: 1, direction: 1, maximumPoints: 4, threshold }
  const result = compareFrozenModel(rows, study, 1, assessmentAt)
  assert.deepEqual(result.comparison?.baseline.selections, ['ZZZ'])
  assert.deepEqual(result.comparison?.technicalV2.selections, ['AAA'])
  assert.ok(result.blockers.includes('INSUFFICIENT_TIMESTAMPED_OUTCOMES'))
  assert.deepEqual(compareFrozenModel(rows, { ...study, frozenAt: decisionAt }, 1, assessmentAt).blockers, ['INVALID_HOLDOUT_WINDOW'])
  const family = compareV2ScoreFamilies(rows, threshold, 1, assessmentAt).find(row => row.family === 'TURNOVER')
  assert.deepEqual(family?.fullScore.selections, ['ZZZ'])
  assert.deepEqual(family?.withoutFamily.selections, ['AAA'])
})
