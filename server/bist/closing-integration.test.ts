import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { canonicalStrategyId, modelStrategyId, strategyModels } from '../../shared/models.ts'
import { supertrendId } from '../../shared/strategy.ts'
import type { DailyAnalysisView } from '../../shared/daily-analysis.ts'
import type { MonitorCandidate, MonitorOutcome, MonitorReport } from '../../shared/monitor.ts'
import type { PortfolioInput } from '../../shared/portfolio.ts'
import { monitorStore } from '../monitor/store.ts'
import { telegramReportText } from '../monitor/telegram.ts'
import { startPortfolio } from '../portfolio/runtime.ts'
import { modelPortfolioPlan } from '../model-portfolio/plan.ts'
import { initialModelAccount, settleModelPortfolio } from '../model-portfolio/account.ts'
import { archivedModelLiquidity, modelPortfolioPreview, startModelPortfolio } from '../model-portfolio/runtime.ts'
import { buildReport, markdownReport } from '../report/content.ts'
import { officialDisclosures } from '../report/evidence.ts'
import { sendClosingReport } from '../report/smtp.ts'
import { strategyJournal } from '../monitor/signal-journal.ts'
import { shadowExperiments } from '../report/experiments.ts'
import { sessionDates } from '../analysis/market.ts'
import { shiftDay } from '../bist/calendar.ts'
import type { SignalJournalRow } from '../../shared/signal-journal.ts'
import { openTrade } from '../monitor/ledger.ts'

const day = '2026-12-02'
const stamp = (time: string) => day + 'T' + time + ':00.000Z'
const candidate = (symbol: string, confirmed = true): MonitorCandidate => ({
  symbol, name: symbol, sector: 'Banka', publishedAt: stamp('07:45'), priceAt: stamp('07:30'),
  price: 11, entry: 11, stop: 9, target: 15, combinedScore: 84, fundamentalScore: 90,
  technicalScore: 75, fundamentalQuarter: '2026-09-30', reasons: ['EMA Trend Kırılımı · Günlük'],
  ...(confirmed ? { signal_id: day + '/' + symbol, signals: ['S02'], primaryStrategy: {
    strategy_id: 'S02', strategy_version: 'fixture-v1', timeframe: '1d' as const, candleClosedAt: '2026-12-01T15:10:00.000Z',
  } } : {}),
})
const outcome = (row: MonitorCandidate): MonitorOutcome => ({
  signal_id: row.signal_id, symbol: row.symbol, status: 'AT_CLOSE',
  publishedAt: row.publishedAt, entryLevel: row.entry, modelEntry: 11, activatedAt: stamp('08:00'),
  close: 14, returnPercent: (14 / 11 - 1) * 100, observedAt: stamp('15:10'),
})
const archive = (candidates: MonitorCandidate[]) => ({
  id: day + '/close', kind: 'CLOSE' as const, sessionDate: day, publishedAt: stamp('15:35'), dataAt: stamp('15:10'),
  coverage: { total: candidates.length, fundamentals: candidates.length, technical: candidates.length, evaluated: candidates.length, missing: [] },
  entries: [], exits: [], activeCount: candidates.length, candidates, outcomes: candidates.map(outcome),
}) satisfies MonitorReport
const viewOf = (report: MonitorReport): DailyAnalysisView => ({
  date: day, dates: [day], reports: [report], market: null, preopenComparison: null, status: 'PARTIAL',
})

test('structured signal, legacy open outcome, actual fills and Gmail MIME attachments share the closing record', async t => {
  const store = monitorStore(':memory:')
  t.after(() => store.close())
  const report = archive([candidate('GARAN'), candidate('THYAO'), candidate('EREGL', false)])
  store.saveReport(report)
  const portfolio = startPortfolio({
    file: ':memory:', clock: () => Date.parse(stamp('16:15')), snapshot: () => undefined, signals: store.journal.signals,
    history: async symbol => ({ status: 'READY', rows: [
      { symbol, start: day, open: 11, low: 10, high: 15, close: 14, volume: 10000 },
    ] }),
  })
  t.after(() => portfolio.stop())
  const actual: PortfolioInput = { id: randomUUID(), date: day, side: 'BUY', symbol: 'GARAN',
    quantity: 10, price: 10, fee: 5, origin: 'MEMOBOT', executedAt: stamp('08:01'), actor: 'Mehmet', recordedBy: 'Ceyda',
    botAdvice: 'YES', signalId: day + '/GARAN' }
  assert.throws(() => portfolio.save({ ...actual, signalId: day + '/THYAO' }), /doğrulanamadı/)
  assert.throws(() => portfolio.save({ ...actual, executedAt: stamp('07:40') }), /doğrulanamadı/)
  assert.throws(() => portfolio.save({ ...actual, signalId: day + '/EREGL', symbol: 'EREGL' }), /doğrulanamadı/)
  portfolio.save({ ...actual, id: randomUUID(), symbol: 'AKBNK', botAdvice: 'NO', signalId: undefined, origin: 'MANUAL', quantity: 2, fee: 0 })
  portfolio.save(actual)
  portfolio.save({ ...actual, side: 'SELL', id: randomUUID(), executedAt: stamp('09:01'), signalId: undefined,
    botAdvice: 'UNKNOWN', price: 14, fee: 1, quantity: 4 })
  portfolio.save({ id: randomUUID(), date: day, amount: 1000, kind: 'DEPOSIT' })
  const positions = await portfolio.view(day)
  assert.equal(positions.trades.length, 3)
  assert.equal(positions.realized, 13)
  assert.equal(positions.knownValue, 112)
  assert.equal(positions.unrealized, 29)
  assert.equal(positions.analytics?.cash, 930)
  assert.equal(positions.analytics?.own.length, 1)
  assert.equal(positions.analytics?.botSupported.length, 2)
  assert.equal(positions.analytics?.botSupported[0].operation, 'PARTIAL')
  assert.equal(positions.analytics?.botSupported[1].attribution, 'MEMOBOT_MATCHED')
  assert.equal(positions.analytics?.matches[0].delaySeconds, 60)
  assert.equal(positions.analytics?.matches[0].actualNetPercent, 13 / 42 * 100)
  assert.deepEqual(positions.analytics?.modelOnly.map(row => row.symbol).sort(), ['EREGL', 'THYAO'])
  const doc = buildReport({ day, generatedAt: stamp('16:15'), view: viewOf(report), manual: portfolio.records(day),
    portfolio: positions, evaluations: [], trades: [], signals: store.journal.signals(day) })
  assert.equal(doc.schema_version, 2)
  assert.equal(doc.summary.realizedTodayTl, positions.realizedToday)
  assert.equal(doc.summary.modeledOpen, 3)
  assert.equal(doc.summary.modeledClosed, 0)
  assert.equal(doc.signal_journal.find(row => row.candidate.symbol === 'EREGL')?.primaryStrategy, null)
  assert.equal(doc.strategy_statistics.find(row => row.id === 'S02')?.periods[0].candidates, 2)
  assert.equal(doc.strategy_statistics.find(row => row.id === 'S02')?.periods[0].closed, 0)
  const json = JSON.stringify(doc), markdown = markdownReport(doc)
  assert.match(markdown, /Kısmi satış/)
  assert.match(markdown, /Mehmet/)
  let transmissions = 0
  await sendClosingReport({ host: 'imap.gmail.com', user: 'fixture@gmail.com', password: 'fixture', port: 993, folder: 'INBOX', senders: [] },
    { day, json, markdown }, () => ({
      close() {},
      async sendMail(message) {
        transmissions++
        const out = message as { to: { address: string }[]; attachments: { filename: string; content: string }[] }
        assert.equal(out.to[0].address, 'fixture@gmail.com')
        assert.deepEqual(out.attachments.map(row => row.filename), ['memobot_hisse_gunluk_2026-12-02.json', 'memobot_hisse_gunluk_2026-12-02.md'])
        assert.deepEqual(out.attachments.map(row => row.content), [json, markdown])
        return { accepted: ['fixture@gmail.com'] }
      },
    }))
  assert.equal(transmissions, 1)
})

test('KAP groups one official ID while retaining issuer coverage; open trades never produce realized samples', () => {
  const basic = { id: '99001', url: 'https://www.kap.org.tr/tr/Bildirim/99001', receivedAt: stamp('08:00'),
    observedAt: stamp('08:01'), impact: 'OLUMLU' as const, category: 'Test', reason: 'Test', important: false, symbol: 'GARAN' }
  const events = officialDisclosures([basic, { ...basic, observedAt: stamp('08:15') }, { ...basic, symbol: 'AKBNK' }])
  assert.equal(events.length, 1)
  assert.equal(events[0].symbols.length, 2)
  assert.equal(events[0].firstSeenAt, stamp('08:01'))
  assert.equal(events[0].publishedAt, null)
  assert.equal(events[0].symbols[0].relativeAfterAnnouncement, null)
  const empty = strategyJournal([], day).find(row => row.id === 'S02')!
  assert.equal(empty.periods[0].winRate, null)
  assert.equal(empty.periods[0].expectancyR, null)
  assert.ok(shadowExperiments([]).hypotheses.every(row => row.status === 'INSUFFICIENT'))
})

test('EMA shadow test produces chronological out-of-sample blocks with the same fees and auditable signal IDs', () => {
  const signals: SignalJournalRow[] = Array.from({ length: 31 }, (_, index) => shiftDay(day, index - 30)).flatMap(date =>
    ['GARAN', 'AKBNK', 'THYAO', 'EREGL'].map((symbol, i) => {
      const base = candidate(symbol)
      const row = { ...base, signal_id: date + '/' + symbol, publishedAt: date + 'T07:45:00.000Z',
        primaryStrategy: { ...base.primaryStrategy!, candleClosedAt: shiftDay(date, -1) + 'T15:10:00.000Z' },
        technicalEvidence: { candle: { date: shiftDay(date, -1), open: 10, high: 12, low: 9, close: 11, volume: 100 },
          delayMinutes: 15, evaluatedAt: date + 'T07:45:00.000Z', relativeDailyVolume: i === 3 ? 0.7 : 1.4 } }
      const result = { ...outcome(row), status: i === 3 ? 'STOP_SEEN' as const : 'TARGET_SEEN' as const }
      const trade = openTrade(row, result, date, undefined, 100)!
      return { signal_id: row.signal_id, day: date, candidate: row, primaryStrategy: row.primaryStrategy!,
        supportingStrategies: [], legacyStrategyLabels: [], status: trade.status, outcome: result, trade } satisfies SignalJournalRow
    }))
  const technical = shadowExperiments(signals).hypotheses[0]
  assert.equal(technical.status, 'MEASURED')
  assert.equal(technical.baseline.sample, 44)
  assert.equal(technical.shadow.sample, 33)
  assert.ok(technical.difference.meanNetPercent! > 0)
  assert.ok(technical.windows.every(window => window.trainingThrough! < window.testFrom))
  assert.ok(technical.windows.every(window => window.shadow.signalIds.every(id => window.baseline.signalIds.includes(id))))
  assert.equal(shadowExperiments(signals).hypotheses[1].status, 'INSUFFICIENT')
})


test('separates SuperTrend and Pairs Trading without guessing the bare S17 code', () => {
  assert.equal(canonicalStrategyId(supertrendId), 'bist.supertrend')
  assert.equal(modelStrategyId(supertrendId), 'bist.supertrend')
  assert.equal(canonicalStrategyId('S17_PAIRS_TRADING'), 'research.pairs_trading')
  assert.equal(canonicalStrategyId('S17'), null)
  assert.equal(canonicalStrategyId('S17_UNKNOWN'), null)
  assert.equal(canonicalStrategyId('S16_SMART_MONEY_STRUCTURE_LIQUIDITY'), 'bist.smart_money')
  assert.ok(!strategyModels['bist.supertrend'].includes('SM10'))
  assert.ok(strategyModels['research.pairs_trading'].includes('SM10'))
  const fixture = (id: string): SignalJournalRow => ({
    signal_id: id, day, candidate: candidate(id), primaryStrategy: {
      strategy_id: id, strategy_version: null, timeframe: '1d',
    }, supportingStrategies: [], legacyStrategyLabels: [], status: 'CANDIDATE', outcome: null, trade: null,
  })
  const report = strategyJournal([fixture(supertrendId), fixture('S17_PAIRS_TRADING'), fixture('S17')], day)
  assert.equal(report.find(row => row.id === 'bist.supertrend')?.periods[0].candidates, 1)
  assert.equal(report.find(row => row.id === 'research.pairs_trading')?.periods[0].candidates, 1)
})


test('model portfolio preview preserves holdings without evidence and applies replacement constraints', () => {
  const rules = { size: 3, positionLimit: .15, sectorLimit: .3, replacementGain: 5 }
  const holdings = [
    { symbol: 'KEEP', sector: 'Banka', weight: .15, score: 74 },
    { symbol: 'WEAK', sector: 'Banka', weight: .15, score: 71 },
    { symbol: 'EXIT', sector: 'Sanayi', weight: .15, score: 75 },
  ]
  const planned = modelPortfolioPlan(holdings, [
    { symbol: 'WEAK', sector: 'Banka', score: 71, decision: 'HOLD', reason: 'Eski kurulum geçerli' },
    { symbol: 'EXIT', sector: 'Sanayi', score: 70, decision: 'EXIT', reason: 'Stop teyitli' },
    { symbol: 'NEW', sector: 'Banka', score: 88, decision: 'BUY', reason: 'Yeni teyit' },
    { symbol: 'ADD', sector: 'Sanayi', score: 80, decision: 'BUY', reason: 'Yeni teyit' },
  ], rules)
  assert.equal(planned.decisions.find(row => row.symbol === 'KEEP')?.action, 'TUT')
  assert.equal(planned.decisions.find(row => row.symbol === 'EXIT')?.action, 'ÇIKAR')
  assert.equal(planned.decisions.find(row => row.symbol === 'ADD')?.action, 'AL')
  assert.equal(planned.decisions.find(row => row.symbol === 'NEW'), undefined, 'sector sleeve is full')
  const replacement = modelPortfolioPlan(holdings, [
    { symbol: 'WEAK', sector: 'Banka', score: 71, decision: 'HOLD', reason: 'Eski kurulum geçerli' },
    { symbol: 'NEW', sector: 'Banka', score: 88, decision: 'BUY', reason: 'Yeni teyit' },
  ], rules)
  assert.equal(replacement.decisions.find(row => row.symbol === 'WEAK')?.action, 'ÇIKAR')
  assert.equal(replacement.decisions.find(row => row.symbol === 'NEW')?.targetWeight, .15)
  assert.deepEqual(modelPortfolioPreview([]), { state: 'POLICY_PENDING', preview: null })
})


test('weekly model portfolio persists one revision, fills next session and preserves its ledger after restart', t => {
  const friday = '2026-12-04'
  const monday = '2026-12-07'
  const nextFriday = '2026-12-11'
  const nextMonday = '2026-12-14'
  const file = join(tmpdir(), 'memobot-test-' + randomUUID() + '.sqlite')
  const scans = new Map<string, MonitorReport>()
  const close = (date: string, entries: MonitorCandidate[]): MonitorReport => ({
    ...archive(entries), id: date + '/CLOSE', sessionDate: date,
    publishedAt: date + 'T15:40:00.000Z', dataAt: date + 'T15:10:00.000Z', outcomes: [],
  })
  scans.set(friday, close(friday, [{ ...candidate('GARAN'), publishedAt: friday + 'T07:00:00.000Z' }]))
  let now = Date.parse(friday + 'T16:00:00Z')
  const options = {
    auto: false, file, clock: () => now, dates: () => [...scans.keys()],
    reports: (date: string) => scans.has(date) ? [scans.get(date)!] : [],
    price: (_: string, date: string) => date === monday ? { open: 11, high: 12, low: 10, close: 12, upper: 13, lower: 9, volume: 4000 } :
      date === nextFriday || date === nextMonday ? { open: 8, high: 8.5, low: 7.5, close: 8, upper: 10, lower: 7, volume: 4000 } : null,
  }
  let bot = startModelPortfolio(options)
  t.after(() => { bot.stop(); rmSync(file, { force: true }) })
  bot.tick()
  bot.tick()
  assert.equal(bot.view().revisions?.length, 1)
  assert.equal(bot.view().account?.positions.length, 0)
  assert.equal(bot.view().revisions?.[0].executeDay, monday)
  bot.stop()
  bot = startModelPortfolio(options)
  now = Date.parse(monday + 'T16:00:00Z')
  bot.tick()
  bot.tick()
  assert.equal(bot.view().account?.positions.length, 1)
  assert.equal(bot.view().revisions?.[0].fills[0].state, 'FILLED')
  assert.equal(bot.view().revisions?.[0].fills[0].action, 'AL')
  assert.ok(bot.view().account!.cash < 100_000)
  scans.set(nextFriday, close(nextFriday, []))
  now = Date.parse(nextFriday + 'T16:00:00Z')
  bot.tick()
  assert.equal(bot.view().revisions?.[0].decisions[0].action, 'ÇIKAR')
  now = Date.parse(nextMonday + 'T16:00:00Z')
  bot.tick()
  assert.equal(bot.view().account?.positions.length, 0)
  assert.equal(bot.view().revisions?.[0].fills[0].action, 'ÇIKAR')
  assert.equal(bot.view().revisions?.length, 2)
})


test('model portfolio skips a limit-locked opening and an opening through the planned stop', () => {
  const make = (symbol: string) => ({ symbol, sector: 'Banka', action: 'AL' as const, score: 85,
    previousWeight: 0, targetWeight: .15, reason: 'Geçerli aday' })
  const initial = initialModelAccount()
  const output = settleModelPortfolio(initial, {
    week: '2026-11-30', day: '2026-12-04', executeDay: '2026-12-07',
    recordedAt: '2026-12-04T15:35:00Z', settledAt: null, sourceReport: 'fixture', sourcePolicy: 'monitor-legacy-1',
    decisions: [make('LOCKED'), make('GAP')], fills: [], value: null, cash: null, benchmark: null, stops: { GAP: 9 },
  }, new Map([
    ['LOCKED', { open: 11, high: 11, low: 11, close: 11, lower: 9, upper: 11, volume: 300 }],
    ['GAP', { open: 8, high: 8.5, low: 7.9, close: 8, lower: 7, upper: 10, volume: 300 }],
  ]), '2026-12-07T16:00:00Z')
  assert.equal(output.account.cash, initial.cash)
  assert.equal(output.account.positions.length, 0)
  assert.equal(output.revision.fills.filter(fill => fill.state === 'SKIPPED').length, 2)
})


test('a resumed episode has a single outbox event and keeps its existing decision identity', t => {
  const store = monitorStore(':memory:')
  t.after(() => store.close())
  const original = { ...candidate('GARAN'), decision_id: 'decision-original' }
  const recordedAt = stamp('10:00')
  const report: MonitorReport = { ...archive([original]), id: day + '/resumption', kind: 'OPPORTUNITY',
    entries: [], outcomes: [], resumptions: [original], publishedAt: recordedAt }
  const target = 'mock-chat'
  store.alerts.save({ ...store.alerts.config(), enabled: true })
  store.transaction(() => store.saveReport(report, target))
  store.transaction(() => store.saveReport(report, target))
  const pending = store.transaction(() => store.alerts.next(target, Date.parse(recordedAt)))
  assert.ok(pending?.report)
  const text = telegramReportText(pending.report)
  assert.match(text, /Önceki planla devam · Karar decision-original/)
  assert.doesNotMatch(text, /Yeni aday/)
  assert.equal(store.transaction(() => store.alerts.next(target, Date.parse(recordedAt))), undefined)
  store.transaction(() => store.alerts.finish(report.id, Date.parse(recordedAt), 'SENT'))
  const log = store.alerts.status().history.filter(row => row.id === report.id)
  assert.equal(log.filter(row => row.state === 'QUEUED').length, 1)
  assert.equal(log.filter(row => row.state === 'SENT').length, 1)
})


test('model portfolio uses the final half-day of a holiday week and waits for the next verified execution session', t => {
  const date = '2026-05-26'
  const next = '2026-06-01'
  const report = {
    ...archive([{ ...candidate('GARAN'), publishedAt: date + 'T07:00:00.000Z' }]),
    id: date + '/CLOSE', sessionDate: date, publishedAt: date + 'T10:05:00.000Z', dataAt: date + 'T09:40:00.000Z',
  }
  let now = Date.parse(date + 'T10:10:00.000Z')
  let publishedPrices = false
  const bot = startModelPortfolio({
    file: ':memory:', auto: false, clock: () => now, dates: () => [date], reports: () => [report],
    price: (symbol, day) => publishedPrices && day === next ?
      { open: 11, high: 12, low: 10, close: symbol === 'XU100' ? 110 : 11.5, upper: 13, lower: 9, volume: 600 } : null,
  })
  t.after(() => bot.stop())
  bot.tick()
  assert.equal(bot.view().revisions?.[0].executeDay, next)
  assert.ok(bot.view().nextReview!.sessionDate > date)
  now = Date.parse(next + 'T16:00:00.000Z')
  bot.tick()
  assert.equal(bot.view().revisions?.[0].settledAt, null)
  assert.equal(bot.view().account?.positions.length, 0)
  publishedPrices = true
  bot.tick()
  assert.equal(bot.view().revisions?.[0].settledBenchmark, 110)
  assert.equal(bot.view().revisions?.[0].fills[0].state, 'FILLED')
  assert.equal(bot.view().revisions?.length, 1)
})


test('model portfolio waits on missing liquidity and excludes late or illiquid observations', t => {
  const day = '2026-12-04'
  const store = monitorStore(':memory:')
  const rows = sessionDates(day, 20)
  const insert = store.open().prepare('INSERT INTO research_prices VALUES (?,?,?,?)')
  for (const symbol of ['AAA', 'BBB', 'CCC']) for (const date of rows) {
    insert.run(symbol, date, JSON.stringify({ close: 20, volume: symbol === 'BBB' ? 150_000 : 500_000 }),
      symbol === 'CCC' ? '2026-12-04T18:30:00.000Z' : '2026-12-04T18:00:00.000Z')
  }
  let now = Date.parse('2026-12-04T17:00:00Z')
  const rec = (symbol: string) => ({ ...candidate(symbol), publishedAt: day + 'T07:15:00Z' })
  const report: MonitorReport = { ...archive([rec('AAA'),rec('BBB'),rec('CCC')]),
    id: day + '/CLOSE', sessionDate: day, dataAt: day + 'T15:10:00Z',
    publishedAt: day + 'T15:45:00Z' }
  const bot = startModelPortfolio({ auto: false, file: ':memory:', dates: () => [day], reports: () => [report],
    price: () => null, clock: () => now,
    liquidity: (symbol,date,cutoff) => archivedModelLiquidity(store.open(),symbol,date,cutoff) })
  t.after(() => { bot.stop(); store.close() })
  bot.tick()
  assert.equal(bot.view().revisions?.length, 0)
  now = Date.parse('2026-12-04T18:01:00Z')
  bot.tick()
  const revision = bot.view().revisions?.[0]
  assert.deepEqual(revision?.decisions.map(row => row.symbol), ['AAA'])
  assert.deepEqual(revision?.liquidityChecks?.map(row => [row.symbol, row.status, row.sample]),
    [['AAA','PASSED',20],['BBB','BELOW_FLOOR',20],['CCC','MISSING_HISTORY',0]])
  now = Date.parse('2026-12-04T18:40:00Z')
  bot.tick()
  assert.equal(bot.view().revisions?.length, 1)
  assert.deepEqual(bot.view().revisions?.[0].decisions.map(row => row.symbol), ['AAA'])
})
