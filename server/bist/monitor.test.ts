import assert from 'node:assert/strict'
import test from 'node:test'
import { iso, shiftDay } from './calendar.ts'
import { adjacentSession, sessionFor, weekEnd } from '../monitor/calendar.ts'
import { startMonitor } from '../monitor/runtime.ts'
import { fundamentalScore } from '../monitor/fundamental.ts'
import { combinedScore, issuerActivities, issuerAdjustedScore, opportunity, technicalBaseline, verifiedBulletinOpinion } from '../monitor/scoring.ts'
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
  profit: 1_000_000, equity: 1_000_000, roe: 14, roa: 2, equityRatio: 22, operatingCash: 1_100_000,
  currentRatio: 1.5, netDebtToEquity: 50, netProfitMargin: 8 }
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
  assert.equal(fundamentalScore(bank, { ...goodFundamentals, finance: true, operatingCash: null, equityRatio: 6 }, cutoff)?.value, 100)
  assert.equal(fundamentalScore(instrument, { ...goodFundamentals, observedAt: iso(local(day, '10:00')) }, cutoff), null)
  assert.equal(fundamentalScore(instrument, { ...goodFundamentals, roe: null, equity: -1, equityRatio: -2 }, cutoff)?.eligible, false)
  const history = lastSessions(prev, 55)
  assert.ok(technicalBaseline(history, prev, candidate, cutoff))
  assert.equal(technicalBaseline(history.filter((_, i) => i !== 45), prev, candidate, cutoff), null)
  assert.equal(technicalBaseline(history.slice(1, -1), prev, candidate, cutoff), null)
  const altered = history.map((row, index) => index === 45 ? { ...row, open: row.open * 0.4 } : row)
  assert.equal(technicalBaseline(altered, prev, candidate, cutoff), null)
})

test('refreshes fundamental evidence each quarter hour and keeps daily reports', async t => {
  let now = local('2026-11-29', '10:00')
  let quoteMode = 'normal'
  let dailyCalls = 0
  let quoteCalls = 0
  let profitReads = 0
  let closingAvailable = false
  let candidateSnapshot = { ...goodFundamentals, periodEnd: '2026-06-30' }
  const sent: string[] = []
  const stages: string[] = []
  const symbols: ScanSymbol[] = Array.from({ length: 100 }, (_, i) => ({ ...instrument, symbol: 'A' + String(i).padStart(3, '0') }))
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
  assert.deepEqual(runtime.view().preparedCoverage, { total: 100, technical: 1, fundamentals: 100, fundamentalPassed: 1, evaluated: 100 })
  assert.equal(runtime.view().reports.length, 0)
  assert.equal(runtime.view().nextScanAt, iso(local(day, '09:40')))

  now = local(day, '09:40')
  await Promise.all([runtime.tick(), runtime.tick()])
  assert.equal(dailyCalls, 1)
  let state = runtime.view()
  assert.equal(state.coverage?.evaluated, 100)
  assert.equal(state.evaluations.find(row => row.symbol === 'A001')?.technicalScore, null)
  assert.deepEqual(state.candidates.map(row => row.symbol), [candidate])
  assert.equal(state.reports[0].kind, 'PREOPEN')
  assert.equal(state.reports[0].entries[0].symbol, candidate)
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
  assert.equal(state.coverage?.evaluated, 99)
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
  assert.equal(update.score, 90)
  assert.equal(update.previousScore, 100)
  assert.match(update.reason, /Aktif kârlılığı/)
  assert.deepEqual(sent, ['PREOPEN', 'OPEN_SESSION', 'OPPORTUNITY'])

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
  await runtime.tick()
  assert.equal(runtime.view().reports.filter(item => item.kind === 'CLOSE').length, 1)
  assert.deepEqual(sent, ['PREOPEN', 'OPEN_SESSION', 'OPPORTUNITY', 'CLOSE'])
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
  const technical = { value: 65, trigger: true, price: base.bar.close, priceAt: cutoff, reasons: [] }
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
