import assert from 'node:assert/strict'
import test from 'node:test'
import { iso, shiftDay } from './calendar.ts'
import { adjacentSession, sessionFor, weekEnd } from '../monitor/calendar.ts'
import { startMonitor } from '../monitor/runtime.ts'
import { fundamentalScore } from '../monitor/fundamental.ts'
import { applyStrategyV2, combinedScore, issuerActivities, issuerAdjustedScore, opportunity, technicalBaseline, verifiedBulletinOpinion } from '../monitor/scoring.ts'
import { FeedFailure } from '../monitor/source.ts'
import { telegramReportText } from '../monitor/telegram.ts'
import type { DailyBar, FundamentalSnapshot, MonitorFeed, ScanSymbol } from '../monitor/source.ts'

const day = '2026-11-30'
const prev = '2026-11-27'
const candidate = 'A000'
const local = (date: string, time: string) => Date.parse(date + 'T' + time + ':00+03:00')
function lastSessions(last: string, count: number): DailyBar[] {
  const dates: string[] = []
  for (let date = last; dates.length < count; date = shiftDay(date, -1)) {
    if (sessionFor(date)) dates.unshift(date)
  }
  return dates.map((date, index) => {
    const price = 50 + index
    return { date, open: price - 0.25, low: price - 1, high: price + 0.3, close: price,
      volume: index === dates.length - 1 ? 250_000 : 100_000 }
  })
}

const instrument = { symbol: candidate, name: 'Test company', indexes: ['XU100'] }
const goodFundamentals: FundamentalSnapshot = { periodEnd: '2026-09-30', observedAt: '2026-11-09T09:00:00.000Z', finance: false,
  profit: 1_000_000, equity: 1_000_000, roe: 20, roa: 6, equityRatio: 40, operatingCash: 1_300_000,
  currentRatio: 1.8, netDebtToEquity: 0, netProfitMargin: 15 }
const longHistory = lastSessions(prev, 240)
const bar = longHistory.at(-1)!
const latest = bar.close + 6

test('uses the full and half BIST sessions, weekends, holidays and the preceding trading session', () => {
  const full = sessionFor(day)!
  assert.equal(full.preOpenAt, '2026-11-30T06:40:00.000Z')
  assert.equal(full.openAt, '2026-11-30T07:00:00.000Z')
  assert.equal(full.closeAt, '2026-11-30T15:10:00.000Z')
  assert.equal(sessionFor('2026-10-28')?.closeAt, '2026-10-28T09:40:00.000Z')
  assert.equal(sessionFor('2027-03-08')?.halfDay, true)
  assert.equal(sessionFor('2027-03-09'), null)
  assert.equal(sessionFor('2026-11-29'), null)
  assert.equal(adjacentSession(day, -1)?.date, prev)
  assert.equal(weekEnd('2026-04-30'), true) // Friday 1 May is closed.
  assert.equal(weekEnd(day), false)
})

test('requires dated fundamental evidence and consecutive completed technical sessions', () => {
  const cutoff = iso(local(day, '09:40'))
  assert.equal(fundamentalScore(instrument, goodFundamentals, cutoff)?.value, 100)
  assert.equal(fundamentalScore(instrument, { ...goodFundamentals, periodEnd: '2026-08-31' }, cutoff)?.value, 100)
  assert.equal(fundamentalScore(instrument, { ...goodFundamentals, periodEnd: '2026-03-31' }, cutoff), null)
  assert.equal(fundamentalScore(instrument, { ...goodFundamentals, operatingCash: null }, cutoff)?.value, 80)
  const bank = { ...instrument, indexes: ['XU100', 'XBANK'] }
  assert.equal(fundamentalScore(bank, goodFundamentals, cutoff), null)
  assert.equal(fundamentalScore(bank, { ...goodFundamentals, finance: true, operatingCash: null, equityRatio: 10 }, cutoff)?.value, 100)
  assert.equal(fundamentalScore(instrument, { ...goodFundamentals, observedAt: iso(local(day, '10:00')) }, cutoff), null)
  assert.equal(fundamentalScore(instrument, { ...goodFundamentals, roe: null, equity: -1, equityRatio: -2 }, cutoff)?.eligible, false)
  const history = lastSessions(prev, 55)
  assert.ok(technicalBaseline(history, prev, candidate, cutoff))
  assert.equal(technicalBaseline(history.filter((_, i) => i !== 45), prev, candidate, cutoff), null)
  assert.equal(technicalBaseline(history.slice(1, -1), prev, candidate, cutoff), null)
  const altered = history.map((row, index) => index === 45 ? { ...row, open: row.open * 0.4 } : row)
  assert.equal(technicalBaseline(altered, prev, candidate, cutoff), null)
})

test('SuperTrend switch scores the full catalogue before the candidate fundamentals filter', async t => {
  const symbols: ScanSymbol[] = Array.from({ length: 105 }, (_, i) => ({
    ...instrument, symbol: 'A' + String(i).padStart(3, '0'),
    indexes: i < 100 ? ['XUTUM', 'XU100'] : ['XUTUM'],
  }))
  const priceRequests: string[][] = []
  const scoreRequests: string[][] = []
  const feed: MonitorFeed = {
    delayMinutes: 15,
    async symbols() { return symbols },
    async fundamentals() { return new Map([[candidate, goodFundamentals]]) },
    async daily(requested) {
      priceRequests.push(requested)
      return new Map(requested.map(symbol => [symbol, longHistory]))
    },
    async quotes() { return [] },
  }
  const runtime = startMonitor({ async connect() { return feed } }, {
    file: ':memory:', clock: () => local(day, '09:00'), auto: false,
    async supertrendWorker(input) {
      assert.equal(input.view, 'supertrend')
      if (input.view !== 'supertrend') return { status: 'NO_DATA' }
      scoreRequests.push(Object.keys(input.series))
      return { status: 'READY', supertrend: Object.fromEntries(Object.entries(input.series).map(([symbol, { main }]) => [
        symbol, { status: 'OK', bar_close_time: main.at(-1)![0], signal: 'NONE', raw_score: 0, penalty: 0, final_score: 0,
          grade: 'C', action: 'NO_TRADE', veto_reason: '', risk_multiplier: 0, breakout_score: 0, adx_score: 0,
          rsi_score: 0, rvol_score: 0, structure_score: 0, stop_loss_price: null, stop_distance_atr: null,
          atr: 1, rsi: 50, rvol: 1, adx: 24, ema_200: 50, htf_st_trend: 1 },
      ])) }
    },
  })
  t.after(() => runtime.stop())

  await runtime.tick()
  assert.deepEqual(priceRequests, [[candidate]])
  assert.equal(scoreRequests.length, 0)
  assert.equal(runtime.setSupertrendEnabled(true), true)
  await runtime.tick()
  const universe = symbols.map(row => row.symbol)
  assert.deepEqual(priceRequests[1], universe)
  assert.deepEqual(scoreRequests, [universe])
  assert.deepEqual(runtime.view().supertrend, { enabled: true, evaluated: universe.length, total: universe.length })
  assert.equal(runtime.view().preparedCoverage?.fundamentalPassed, 1)
  assert.equal(runtime.setSupertrendEnabled(false), false)
  await runtime.tick()
  assert.equal(scoreRequests.length, 1)
})

test('automatic candidates record only the selected AlphaTrend and EMA versions', async t => {
  let now = local(day, '09:00')
  let runs = 0
  let alphaRuns = 0
  const feed: MonitorFeed = {
    delayMinutes: 15,
    async symbols() { return [instrument] },
    async fundamentals() { return new Map([[candidate, goodFundamentals]]) },
    async daily(requested) { return new Map(requested.map(symbol => [symbol, longHistory])) },
    async quotes() { return [] },
  }
  const runtime = startMonitor({ async connect() { return feed } }, {
    file: ':memory:', clock: () => now, auto: false,
    async alphaWorker(input) {
      assert.equal(input.view, 'alpha-v2')
      if (input.view !== 'alpha-v2') return { status: 'NO_DATA' }
      alphaRuns++
      const last = input.series[candidate].main.at(-1)!
      return { status: 'READY', alphaV2: { [candidate]: {
        status: 'OK', ready: true, bar_close_time: last[0], signal_direction: 'BUY',
        action: 'EXECUTE_FULL', setup_grade: 'A+', final_score: 85, initial_stop_loss: last[4] - 2,
        close_line_confirmed: true, veto_status: false, veto_reason: '',
      } } }
    },
    async emaWorker(input) {
      assert.equal(input.view, 'ema-v2')
      if (input.view !== 'ema-v2') return { status: 'NO_DATA' }
      runs++
      const last = input.series[candidate].main.at(-1)!
      return { status: 'READY', emaV2: { [candidate]: {
        status: 'OK', ready: true, bar_close_time: last[0], signal: 'BUY',
        action: 'EXECUTE_FULL', grade: 'A+', final_score: 85, stop_loss_price: last[4] - 2,
      } } }
    },
  })
  t.after(() => runtime.stop())
  await runtime.tick()
  assert.equal(runtime.strategyVersion('S01'), 'V1')
  assert.equal(runtime.strategyVersion('S02'), 'V1')
  assert.equal(runs, 0)
  assert.equal(alphaRuns, 0)

  assert.equal(runtime.setStrategyVersion('S01', 'V2'), 'V2')
  assert.equal(runtime.setStrategyVersion('S02', 'V2'), 'V2')
  now = local(day, '09:40')
  await runtime.tick()
  assert.deepEqual(runtime.view().strategyVersions, { S01: 'V2', S02: 'V2' })
  assert.equal(runs, 1)
  assert.equal(alphaRuns, 1)
  const first = runtime.view().candidates[0]
  assert.ok(first)
  assert.ok([first.primaryStrategy, ...(first.supportingStrategies ?? [])]
    .some(signal => signal?.strategy_id === 'S02' && signal.nativeScore !== undefined))
  assert.equal(first.decision?.policyVersion, 'monitor-legacy-1')
  assert.deepEqual(first.decision?.selectedVersions, { S01: 'V2', S02: 'V2' })
  assert.ok(first.decision?.priceAt && first.decision.priceAt <= first.decision.decidedAt)
  assert.equal(runtime.view().evaluations?.find(row => row.symbol === candidate)?.decision?.scanId, first.decision?.scanId)
  const scanId = first.decision!.scanId
  const audit = runtime.store.decisionAudit(scanId)
  assert.equal(audit?.accepted[0]?.decision?.scanId, scanId)
  assert.equal(runtime.store.earlierEpisodes(shiftDay(day, 1)).get(candidate)?.signal_id, first.signal_id)
  assert.equal(audit?.evaluations[0]?.decision?.scanId, scanId)
  await runtime.tick()
  assert.equal(runtime.store.open().prepare('SELECT count(*) AS count FROM scan_decision_audit WHERE scan_id=?').get(scanId)?.count, 1)
  assert.deepEqual(runtime.store.decisionAudit(scanId), audit)
  const evidence = [first.primaryStrategy, ...(first.supportingStrategies ?? [])]
  assert.deepEqual(evidence.filter(strategy => strategy?.strategy_id === 'S01').map(strategy => strategy?.strategy_version), ['alpha-trend-v2'])
  assert.deepEqual(evidence.filter(strategy => strategy?.strategy_id === 'S02').map(strategy => strategy?.strategy_version), ['ema-trend-breakout-v2'])
  assert.equal(runtime.setStrategyVersion('S01', 'V1'), 'V1')
  assert.equal(runtime.strategyVersion('S02'), 'V2')

  assert.equal(runtime.setStrategyVersion('S02', 'V1'), 'V1')
  assert.equal(runtime.view().strategyVersions?.S02, 'V1')
  assert.deepEqual(runtime.view().candidates[0]?.decision?.selectedVersions, { S01: 'V2', S02: 'V2' })
  assert.equal(runs, 1)
  const baseline = technicalBaseline(longHistory, prev, candidate, iso(now))!
  assert.ok(baseline.decisions?.some(decision => decision.strategy_id === 'S02'))
  const missingV2 = applyStrategyV2(baseline, 'S02', undefined, sessionFor(prev)!.closeAt, 900)
  assert.ok(!missingV2.decisions?.some(decision => decision.strategy_id === 'S02'))
})

test('refreshes BIST Tüm fundamentals each quarter hour and reports candidates outside BIST 100', async t => {
  let now = local('2026-11-29', '10:00')
  let quoteMode = 'normal'
  let dailyCalls = 0
  let quoteCalls = 0
  let profitReads = 0
  let closingAvailable = false
  let candidateSnapshot = { ...goodFundamentals, periodEnd: '2026-06-30' }
  const sent: string[] = []
  const stages: string[] = []
  const symbols: ScanSymbol[] = Array.from({ length: 105 }, (_, i) => ({
    ...instrument, symbol: 'A' + String(i).padStart(3, '0'), sector: 'Sanayi',
    indexes: i > 0 && i <= 100 ? ['XUTUM', 'XU100', 'XUSIN'] : ['XUTUM', 'XUSIN'],
  }))
  const feed: MonitorFeed = {
    delayMinutes: 15,
    async symbols() { return symbols },
    async daily(symbols, through, limit) {
      stages.push('technical')
      dailyCalls++
      assert.deepEqual(symbols, [candidate])
      const rows = through === prev ? longHistory :
        closingAvailable ? [{ ...bar, date: day, close: latest, high: latest + 1 }] : [bar]
      return new Map(symbols.map(symbol => [symbol, rows.slice(-limit)]))
    },
    async fundamentals(rows) {
      stages.push('fundamental')
      profitReads++
      return new Map(rows.map(({ symbol }) => [symbol, symbol === candidate ? candidateSnapshot : { ...goodFundamentals, profit: -1 }]))
    },
    async quotes(requested) {
      quoteCalls++
      assert.deepEqual(requested, [candidate])
      return symbols.filter(row => requested.includes(row.symbol) && quoteMode !== 'missing').map(row => ({
        symbol: row.symbol, price: row.symbol === candidate && quoteMode === 'drop' ? bar.close - 10 : bar.close + 0.7,
        volume: 200_000, previousClose: bar.close, priceAt: iso(now - 15 * 60_000),
      }))
    },
  }
  const runtime = startMonitor({ async connect() { return feed } }, {
    file: ':memory:', clock: () => now, auto: false,
    telegram: { target: () => 'test-chat', async send(report) { sent.push(report.kind); return 'sent' } },
    bulletinAnalysis(cutoff) {
      if (cutoff !== iso(local(day, '10:20'))) return undefined
      return { market: { direction: 'SELL' as const, reasons: ['Endeks günü düşüşle kapattı.'] }, quotes: [],
        transactions: [{ symbol: candidate, kind: 'SALE' as const, shares: 50_000, price: 40 }] }
    },
    bulletinSnapshot(symbol, cutoff) {
      return { affectedLabel: false, items: symbol === candidate && cutoff === iso(local(day, '10:20'))
        ? [{ id: 'same-day', source: 'osmanli', subject: 'Bülten', receivedAt: cutoff, observedAt: cutoff,
          points: [], opinion: 'SAT/ÇIKIŞ', authenticated: true }] : [] }
    },
  })
  t.after(() => runtime.stop())

  await Promise.all([runtime.tick(), runtime.tick()])
  const profitReadsAfterPreparation = profitReads
  assert.ok(profitReadsAfterPreparation > 0)
  assert.equal(dailyCalls, 1)
  assert.equal(runtime.view().source, 'borsapy')
  assert.equal(runtime.view().status, 'CLOSED')
  assert.equal(runtime.view().preparedThrough, prev)
  assert.deepEqual(stages, ['fundamental', 'technical'])
  assert.deepEqual(runtime.view().preparedCoverage, { total: symbols.length, technical: 1, fundamentals: symbols.length, fundamentalPassed: 1, evaluated: symbols.length })
  assert.equal(runtime.view().reports.length, 0)
  assert.equal(runtime.view().nextScanAt, iso(local(day, '09:40')))

  now = local(day, '09:40')
  await Promise.all([runtime.tick(), runtime.tick()])
  assert.equal(dailyCalls, 1)
  let state = runtime.view()
  assert.equal(state.coverage?.evaluated, symbols.length)
  assert.equal(state.universe?.length, symbols.length)
  assert.equal(state.evaluations[0].sector, 'Sanayi')
  assert.equal(state.evaluations.find(row => row.symbol === 'A001')?.technicalScore, null)
  assert.deepEqual(state.candidates.map(row => row.symbol), [candidate])
  assert.equal(state.reports[0].kind, 'PREOPEN')
  assert.equal(state.reports[0].entries[0].symbol, candidate)
  assert.equal(state.reports[0].entries[0].sector, 'Sanayi')
  assert.match(telegramReportText(state.reports[0]), /A000 · Sanayi · Yeni aday/)
  assert.equal(state.reports[0].dataAt, sessionFor(prev)?.closeAt)
  assert.equal(state.candidates[0].publishedAt, iso(now))

  now = local(day, '10:05')
  await runtime.tick()
  assert.equal(quoteCalls, 0)
  now = local(day, '10:20')
  await runtime.tick()
  assert.equal(runtime.view().reports[0].kind, 'OPEN_SESSION')
  assert.deepEqual(runtime.view().reports[0].bulletinUpdates, [{ symbol: candidate, opinion: 'SAT/ÇIKIŞ', points: -3 }])
  assert.ok(telegramReportText(runtime.view().reports[0]).includes('Osmanlı bülteni SAT/ÇIKIŞ · -3 puan'))
  assert.equal(runtime.view().evaluations[0].bulletin?.points, -3)
  assert.equal(runtime.view().evaluations[0].fundamentalScore, 98)
  assert.equal(runtime.view().reports[0].issuerUpdates?.[0].points, -2)
  assert.match(telegramReportText(runtime.view().reports[0]), /Satıma uygun/)
  assert.match(telegramReportText(runtime.view().reports[0]), /Temel -2 puan/)
  assert.equal(runtime.view().candidates[0].entry, bar.close)

  quoteMode = 'missing'
  now = local(day, '11:00')
  await runtime.tick()
  state = runtime.view()
  assert.equal(state.reports[0].kind, 'SCAN')
  assert.equal(state.coverage?.evaluated, symbols.length - 1)
  assert.deepEqual(state.coverage?.missing, [candidate])
  assert.deepEqual(state.candidates.map(row => row.symbol), [candidate])
  assert.equal(state.reports[0].exits.length, 0)
  await runtime.tick()
  assert.equal(quoteCalls, 2)

  quoteMode = 'drop'
  now = local(day, '11:10')
  await runtime.tick()
  assert.equal(quoteCalls, 2)
  assert.equal(runtime.view().nextScanAt, iso(local(day, '11:15')))
  now = local(day, '11:15')
  candidateSnapshot = { ...goodFundamentals, roa: 1 }
  await runtime.tick()
  state = runtime.view()
  assert.deepEqual(state.candidates, [])
  assert.equal(state.reports[0].kind, 'OPPORTUNITY')
  assert.equal(state.reports[0].exits[0].reason, 'Zarar kes seviyesi gözlendi')
  assert.equal(profitReads - profitReadsAfterPreparation, 4)
  const [update] = state.reports[0].financialUpdates ?? []
  assert.equal(update.periodEnd, '2026-09-30')
  assert.equal(update.previousPeriodEnd, '2026-06-30')
  assert.equal(update.score, 93.5)
  assert.equal(update.previousScore, 100)
  assert.match(update.reason, /Aktif kârlılığı/)
  assert.deepEqual(sent, ['PREOPEN', 'OPEN_SESSION', 'SCAN', 'OPPORTUNITY'])

  now = local(day, '18:25')
  await runtime.tick()
  assert.equal(runtime.view().reports.some(report => report.kind === 'CLOSE'), false)
  assert.equal(runtime.view().retryAt, iso(now + 15 * 60_000))
  closingAvailable = true
  now = local(day, '18:40')
  await runtime.tick()
  state = runtime.view()
  assert.equal(state.reports[0].kind, 'CLOSE')
  const outcome = state.reports[0].outcomes[0]
  assert.equal(outcome.modelEntry, bar.close + 0.7)
  assert.equal(outcome.activatedAt, iso(local(day, '10:05')))
  assert.equal(outcome.close, latest)
  assert.equal(outcome.returnPercent, (latest / (bar.close + 0.7) - 1) * 100)
  assert.equal(outcome.status, 'STOP_SEEN')
  const performance = runtime.view().performance!
  assert.equal(performance.recent.length, 1)
  assert.equal(performance.recent[0].status, 'STOP')
  assert.equal(performance.recent[0].rMultiple, -1)
  assert.equal(performance.overall.trades, 1)
  assert.equal(performance.overall.winRate, 0)
  assert.ok(performance.recent[0].context, 'the 52-week context travels with the trade')
  assert.match(telegramReportText(state.reports[0]), /Performans \(kapanan 1 öneri\)/)
  await runtime.tick()
  assert.equal(runtime.view().reports.filter(item => item.kind === 'CLOSE').length, 1)
  assert.deepEqual(sent, ['PREOPEN', 'OPEN_SESSION', 'SCAN', 'OPPORTUNITY', 'CLOSE'])
})

test('shows a missing runtime and waits for a rate-limited source without publishing a report', async t => {
  let installed = false
  let now = local(day, '09:45')
  let calls = 0
  const runtime = startMonitor({
    async connect() {
      calls++
      if (!installed) throw new FeedFailure('SOURCE_REQUIRED')
      throw new FeedFailure('RATE_LIMITED', iso(now + 5 * 60_000))
    },
  }, { file: ':memory:', auto: false, clock: () => now })
  t.after(() => runtime.stop())
  await runtime.tick()
  assert.equal(calls, 1)
  assert.equal(runtime.view().status, 'SOURCE_REQUIRED')
  assert.deepEqual(runtime.view().evaluations, [])
  installed = true
  now += 60_000
  await runtime.tick()
  assert.equal(runtime.view().status, 'RATE_LIMITED')
  now += 60_000
  await runtime.tick()
  assert.equal(calls, 2)
  assert.deepEqual(runtime.view().reports, [])
})

test('repairs transient gaps in prepared snapshots by retrying only the affected symbols', async t => {
  let now = local('2026-11-29', '20:00')
  const symbols: ScanSymbol[] = Array.from({ length: 100 }, (_, i) => ({ ...instrument, symbol: 'A' + String(i).padStart(3, '0') }))
  const fundamentalReads: string[][] = []
  const dailyReads: string[][] = []
  const feed: MonitorFeed = {
    delayMinutes: 15,
    async symbols() { return symbols },
    async daily(requested) {
      dailyReads.push(requested)
      return new Map(requested.map(symbol => [symbol, longHistory]))
    },
    async fundamentals(requested) {
      fundamentalReads.push(requested.map(row => row.symbol))
      return new Map(requested.filter(row => fundamentalReads.length > 1 || row.symbol !== candidate)
        .map(row => [row.symbol, goodFundamentals]))
    },
    async quotes() { return [] },
  }
  const runtime = startMonitor({ async connect() { return feed } }, { file: ':memory:', auto: false, clock: () => now })
  t.after(() => runtime.stop())
  await runtime.tick()
  assert.equal(runtime.view().preparedCoverage?.evaluated, 99)
  now += 60_000
  await runtime.tick()
  assert.equal(runtime.view().preparedCoverage?.evaluated, 100)
  assert.deepEqual(fundamentalReads.map(read => read.length), [100, 1])
  assert.deepEqual(fundamentalReads[1], [candidate])
  assert.deepEqual(dailyReads.map(read => read.length), [99, 1])
  assert.deepEqual(runtime.view().reports, [])
})


test('caps the bulletin contribution and preserves fundamental and technical eligibility gates', () => {
  const cutoff = iso(local(day, '09:40'))
  const base = technicalBaseline(longHistory, prev, candidate, cutoff)!
  const fundamentals = fundamentalScore(instrument, goodFundamentals, cutoff)!
  const technical = { value: 65, trigger: true, price: base.bar.close, priceAt: cutoff, reasons: [], legacy: 65, signals: ['S01'] }
  assert.equal(opportunity(instrument, base, { ...fundamentals, value: 65 }, technical), null)
  assert.equal(opportunity(instrument, base, { ...fundamentals, value: 65 }, technical, 'GÜÇLÜ AL')?.combinedScore, 70)
  assert.equal(opportunity(instrument, base, { ...fundamentals, value: 64 }, technical, 'GÜÇLÜ AL'), null)
  assert.equal(opportunity(instrument, base, fundamentals, { ...technical, value: 64 }, 'GÜÇLÜ AL'), null)
  assert.equal(combinedScore(100, 100, 'GÜÇLÜ AL').value, 100)
  assert.equal(combinedScore(100, 100, 'SAT/ÇIKIŞ').value, 97)
  assert.equal(verifiedBulletinOpinion({ affectedLabel: false, items: [{
    id: 'unverified', source: 'osmanli', subject: 'Bülten', receivedAt: cutoff, observedAt: cutoff,
    points: [], opinion: 'GÜÇLÜ SAT', authenticated: false,
  }] }), undefined)
})


test('uses net issuer transactions to adjust the fundamental score without bypassing profitability gates', () => {
  const cutoff = iso(local(day, '09:40'))
  const grade = { ...fundamentalScore(instrument, goodFundamentals, cutoff)!, value: 64 }
  const trades = issuerActivities([
    { symbol: candidate, kind: 'BUYBACK', shares: 120_000, price: 30 },
    { symbol: candidate, kind: 'SALE', shares: 80_000, price: 31 },
    { symbol: 'SALE', kind: 'SALE', shares: 50_000, price: 40 },
  ])
  assert.equal(issuerAdjustedScore(grade, trades.get(candidate)).score?.value, 66)
  assert.equal(issuerAdjustedScore(grade, trades.get(candidate)).activity?.netShares, 40_000)
  assert.equal(issuerAdjustedScore(grade, trades.get('SALE')).score?.value, 62)
  assert.equal(issuerAdjustedScore({ ...grade, eligible: false }, trades.get(candidate)).score?.eligible, false)
  assert.equal(issuerAdjustedScore(null, trades.get(candidate)).score, null)
})
