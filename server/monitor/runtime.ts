import type { BrokerDisclosure } from '../../shared/disclosure.ts'
import type { BulletinAnalysis } from '../../shared/bulletins.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { monitorPath, monitorRules } from '../../shared/monitor.ts'
import { isVersionedStrategy, strategyVersionPath, supertrendPath, versionedStrategies } from '../../shared/strategy.ts'
import type { StrategyVersion, VersionedStrategyId } from '../../shared/strategy.ts'
import type { BorsapyWorker } from '../bist/borsapy.ts'
import { closeFrames } from '../strategy/borsapy.ts'
import type { Frames } from '../strategy/data.ts'
import { evaluateAlphaV2Batch } from '../strategy/alpha-trend-v2.ts'
import { emaV2History, evaluateEmaV2Batch } from '../strategy/ema-v2.ts'
import { evaluateSupertrendBatch } from '../strategy/supertrend.ts'
import type { RuleEvaluation } from '../strategy/rules.ts'
import type { MarketRegime, MonitorCandidate, MonitorReport, MonitorReportKind, MonitorStatus, MonitorView, SessionTimes } from '../../shared/monitor.ts'
import { marketRegime } from './context.ts'
import { advanceTrade, openTrade, performanceStats, performanceView } from './ledger.ts'
import { iso, localDay, monday } from '../bist/calendar.ts'
import { uiRequest } from '../ui-request.ts'
import { adjacentSession, calendarKnown, sessionFor, weekEnd } from './calendar.ts'
import { borsapyDelayMinutes } from './borsapy.ts'
import { activeCandidates, applyScreen, closeOutcomes, newBook } from './screen.ts'
import type { ScreenInput, SessionBook } from './screen.ts'
import { fundamentalScore } from './fundamental.ts'
import type { FundamentalScore } from './fundamental.ts'
import { applyStrategyV2, applySupertrend, issuerActivities, issuerAdjustedScore, passesFundamentals, technicalBaseline } from './scoring.ts'
import type { TechnicalBaseline } from './scoring.ts'
import { FeedFailure } from './source.ts'
import type { DailyBar, MonitorFeed, MonitorSource, ScanSymbol } from './source.ts'
import { monitorStore } from './store.ts'
import { recordFundamentalVintages } from '../quant/fundamental-archive.ts'
import { recordUniverseObservation } from '../quant/universe-archive.ts'
import { verifiedSessionMargins } from '../research/margin.ts'
import { analyzeMarket } from '../analysis/market.ts'
import { renderPicture } from '../research/picture.ts'
import { cache, history as cachedHistory } from '../research/storage.ts'
import type { MonitorTelegram } from './telegram.ts'

const minute = 60_000
/** 52 haftalık zirve/dip (252 seans) ve EMA200 için günlük geçmiş uzunluğu. */
export const dailyHistory = 260
const cadence = monitorRules.scanMinutes * minute
const lastSample = (book: SessionBook) => book.scanMinutes === monitorRules.scanMinutes ? book.sample :
  book.lastScanAt ? Math.floor(Date.parse(book.lastScanAt) / cadence) : -1

interface SessionInputs {
  date: string
  previous: SessionTimes
  feed: MonitorFeed
  symbols: ScanSymbol[]
  baselines: Map<string, TechnicalBaseline>
  supertrend: Map<string, RuleEvaluation>
  versionsV2: Record<VersionedStrategyId, Map<string, RuleEvaluation>>
  fundamentalScores: Map<string, FundamentalScore>
  preparedAt: string | null
  repairAt: number
  financialRefreshed: Set<string>
  financialOffset: number
  regime?: MarketRegime
}

function reportKey(date: string, kind: MonitorReportKind, suffix?: string | number) {
  return [date, kind, suffix].filter(part => part !== undefined).join('/')
}

function cover(book: SessionBook) {
  return book.coverage ?? { total: 0, technical: 0, fundamentals: 0, fundamentalPassed: 0, evaluated: 0, missing: [] }
}

function report(book: SessionBook, kind: MonitorReportKind, publishedAt: string, dataAt: string | null, key?: string | number): MonitorReport {
  const candidates = activeCandidates(book)
  return { id: reportKey(book.date, kind, key), kind, sessionDate: book.date, publishedAt, dataAt,
    coverage: cover(book), entries: [], exits: [], activeCount: candidates.length, candidates, outcomes: [], marketContext: book.marketContext }
}

function commitScreen(store: ReturnType<typeof monitorStore>, input: ScreenInput, telegramTarget: string | null) {
  return store.transaction(() => {
    const day = input.session.date
    const existing = store.book(day)
    const previous = store.earlier(day)
    const before = existing ?? newBook(day, previous)
    const pre = input.quotes === null
    if (store.hasReport(reportKey(day, 'CLOSE')) || lastSample(before) >= input.sample ||
      (pre && store.hasReport(reportKey(day, 'PREOPEN')))) return before

    const portfolioTrades = [...(input.comparisonTrades ?? [])].sort((a, b) =>
      Number(b.status === 'OPEN') - Number(a.status === 'OPEN') || b.publishedAt.localeCompare(a.publishedAt))
    const priorPlans = store.earlierEpisodes(day)
    const loadOlderPlan = (symbol: string, candidate: MonitorCandidate) => {
      const stored = priorPlans.get(symbol)
      if (!stored || candidate.publishedAt > stored.publishedAt) priorPlans.set(symbol, candidate)
    }
    for (const [symbol, candidate] of Object.entries(previous?.active ?? {})) loadOlderPlan(symbol, candidate)
    for (const [symbol, tracked] of Object.entries(previous?.tracked ?? {})) loadOlderPlan(symbol, tracked.candidate)
    const originalOpenPlans = new Map<string, MonitorCandidate>()
    const books = new Map<string, ReturnType<typeof store.book>>()
    for (const trade of portfolioTrades) {
      if (trade.status !== 'OPEN' || trade.sessionDate >= day || originalOpenPlans.has(trade.symbol)) continue
      if (!books.has(trade.sessionDate)) books.set(trade.sessionDate, store.book(trade.sessionDate))
      const matches = (plan: MonitorCandidate) => plan.symbol === trade.symbol && plan.publishedAt === trade.publishedAt &&
        (!plan.signal_id || !trade.signal_id || plan.signal_id === trade.signal_id)
      const archived = books.get(trade.sessionDate)?.tracked[trade.symbol]?.candidate
      const plan = archived && matches(archived) ? archived :
        store.journal.reports(trade.sessionDate).flatMap(row => [...row.entries, ...row.candidates]).find(matches)
      if (plan) originalOpenPlans.set(trade.symbol, plan)
    }
    const result = applyScreen(before, { ...input, comparisonTrades: portfolioTrades, priorPlans, originalOpenPlans,
      previousEvaluations: existing ? undefined : previous?.evaluations })
    const { book, dataAt, entries, resumptions, exits, financialUpdates, bulletinUpdates, issuerUpdates } = result
    const prior = new Set(Object.values(before.active).flatMap(row => row.disclosures?.map(event => event.symbol + '/' + event.id) ?? []))
    const disclosureUpdates = activeCandidates(book).flatMap(row => row.disclosures ?? [])
      .filter(event => event.important && !prior.has(event.symbol + '/' + event.id))
    const marketChanged = input.marketContext && JSON.stringify(input.marketContext) !== JSON.stringify(before.marketContext)
    const firstInSession = !pre && !store.hasReport(reportKey(day, 'OPEN_SESSION'))
    const kind = pre ? 'PREOPEN' : firstInSession ? 'OPEN_SESSION' :
      entries.length || resumptions.length || exits.length ? 'OPPORTUNITY' : 'SCAN'
    store.saveBook(book)
    store.saveDecisionAudit(book)
    store.saveEpisodeEntries(day, entries)
    const key = kind === 'OPPORTUNITY' || kind === 'SCAN' ? input.sample : undefined
    store.saveReport({ ...report(book, kind, input.now, dataAt, key), entries, ...(resumptions.length && { resumptions }), exits,
      financialUpdates, bulletinUpdates, issuerUpdates, disclosureUpdates, financialRefreshed: input.financialRefreshed?.size },
      telegramTarget, Boolean(kind !== 'SCAN' || financialUpdates.length > 0 || bulletinUpdates.length > 0 || issuerUpdates.length > 0 || disclosureUpdates.length > 0 || marketChanged))
    return book
  })
}

interface MonitorOptions {
  file?: string
  clock?: () => number
  auto?: boolean
  pulseMs?: number
  telegram?: MonitorTelegram
  bulletinSnapshot?: ScreenInput['bulletinSnapshot']
  bulletinAnalysis?: (cutoff: string) => BulletinAnalysis | undefined
  disclosures?: (day: string, cutoff: string) => BrokerDisclosure[]
  supertrendWorker?: BorsapyWorker
  emaWorker?: BorsapyWorker
  alphaWorker?: BorsapyWorker
}

export function startMonitor(source: MonitorSource, {
  file = resolve('runtime', 'bist-monitor.sqlite'), clock = Date.now, auto = true, pulseMs = 20_000, telegram, bulletinSnapshot, bulletinAnalysis, disclosures, supertrendWorker, emaWorker, alphaWorker,
}: MonitorOptions = {}) {
  const store = monitorStore(file)
  const controller = new AbortController()
  let status: MonitorStatus = 'WAITING'
  let delayMinutes: number | null = null
  let nextScanAt: string | null = null
  let retryAt: string | null = null
  let inputs: SessionInputs | undefined
  let active: Promise<void> | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let settingsRevision = 0

  function supertrendEnabled() {
    return Boolean(supertrendWorker && store.supertrendEnabled())
  }

  function setSupertrendEnabled(enabled: boolean) {
    if (!supertrendWorker) throw new Error('SuperTrend motoru hazır değil.')
    if (supertrendEnabled() !== enabled) {
      store.setSupertrendEnabled(enabled)
      settingsRevision++
      if (inputs) inputs.repairAt = 0
    }
    return supertrendEnabled()
  }

  function setStrategyVersion(id: VersionedStrategyId, version: StrategyVersion) {
    if (version === 'V2' && !(id === 'S01' ? alphaWorker : emaWorker)) throw new Error('V2 motoru hazır değil.')
    if (store.strategyVersion(id) !== version) {
      store.saveStrategyVersion(id, version)
      settingsRevision++
      if (inputs) inputs.repairAt = 0
    }
    return store.strategyVersion(id)
  }

  function storage<T>(read: () => T) {
    try { return read() } catch {
      status = 'STORAGE_ERROR'
      throw new Error('Monitor storage is unavailable')
    }
  }

  async function prepare(session: SessionTimes, signal: AbortSignal, refresh = false,
    issuerTrades?: ScreenInput['issuerTrades']): Promise<SessionInputs> {
    if (inputs?.date !== session.date) {
      const previous = adjacentSession(session.date, -1)
      if (!previous) throw new FeedFailure('SOURCE_UNAVAILABLE')
      const feed = await source.connect(signal)
      const symbols = await feed.symbols(signal)
      if (!symbols.length || new Set(symbols.map(row => row.symbol)).size !== symbols.length) throw new FeedFailure('SOURCE_UNAVAILABLE')
      inputs = { date: session.date, previous, feed, symbols, baselines: new Map(), supertrend: new Map(), versionsV2: { S01: new Map(), S02: new Map() }, fundamentalScores: new Map(),
        preparedAt: null, repairAt: 0, financialRefreshed: new Set(), financialOffset: 0 }
    }
    const state = inputs
    delayMinutes = state.feed.delayMinutes
    if (!refresh && state.repairAt > clock()) return state
    state.financialRefreshed.clear()
    const firstPreparation = state.preparedAt === null
    const revision = settingsRevision
    const scoreAll = supertrendWorker && supertrendEnabled() ? supertrendWorker : undefined
    const offset = state.financialOffset
    const fundamentals = refresh ? [...state.symbols.slice(offset), ...state.symbols.slice(0, offset)] :
      state.symbols.filter(row => !state.fundamentalScores.has(row.symbol))
    // A slow source must not repeatedly omit the same tail of the universe.
    if (refresh && state.symbols.length > 100) state.financialOffset = (offset + 97) % state.symbols.length
    if (fundamentals.length) {
      status = 'SCANNING'
      const financials = await state.feed.fundamentals(fundamentals, signal).catch((error: unknown) => {
        signal.throwIfAborted()
        if (!(error instanceof FeedFailure) || (!state.fundamentalScores.size && !scoreAll)) throw error
        return null
      })
      signal.throwIfAborted()
      const verifiedAt = iso(clock())
      // Temel veri vintage arsivi: saglayici mali tablolari canli veriyor ve hicbir yerde
      // saklanmiyordu. Point-in-time bir faktor ya da backtest, bir degerin NE ZAMAN bilindigini
      // bilmeden kurulamaz; arsiv ancak ileriye dogru birikir, geriye donuk doldurma yok. Veri
      // zaten buradan geciyor, bu yuzden ek bir cagri maliyeti olmadan yaziliyor.
      if (financials?.size) {
        try { recordFundamentalVintages(store.open(), financials, clock) }
        catch { /* Arsiv yazimi taramayi durdurmaz; tarama asil istir. */ }
      }
      // Endeks uyeligi gozlemi. BistPit survivorship-bias'siz bir evren istiyor ve arsivde yalnizca
      // bugunun listesi vardi. Gecmis uyelik degisimleri hicbir kaynaktan geri alinamaz, bu yuzden
      // kayit bugun baslamazsa o gun de kaybedilir.
      try {
        recordUniverseObservation(store.open(), {
          day: localDay(clock()), observedAt: verifiedAt,
          rows: state.symbols.map(row => ({ symbol: row.symbol, indexes: row.indexes })),
        })
      } catch { /* Arsiv yazimi taramayi durdurmaz. */ }
      for (const row of fundamentals) {
        const snapshot = financials?.get(row.symbol)
        const old = state.fundamentalScores.get(row.symbol)
        if (!snapshot || (old && snapshot.periodEnd < old.periodEnd)) continue
        const grade = fundamentalScore(row, snapshot, verifiedAt)
        if (grade) {
          state.fundamentalScores.set(row.symbol, grade)
          state.financialRefreshed.add(row.symbol)
        } else if (old && /^\d{4}-\d{2}-\d{2}$/.test(snapshot.periodEnd) && snapshot.periodEnd > old.periodEnd &&
          Date.parse(snapshot.periodEnd) <= Date.parse(verifiedAt) && Date.parse(snapshot.observedAt) <= Date.parse(verifiedAt)) {
          state.fundamentalScores.delete(row.symbol)
        }
      }
    }
    const eligible = state.symbols.filter(row => passesFundamentals(issuerAdjustedScore(state.fundamentalScores.get(row.symbol) ?? null, issuerTrades?.get(row.symbol)).score))
    const prices = eligible.filter(({ symbol }) => !state.baselines.has(symbol)).map(({ symbol }) => symbol)
    const extra = scoreAll ? state.symbols.map(row => row.symbol).filter(symbol => !state.supertrend.has(symbol)) : []
    const requested = new Set(prices)
    const series = new Map<string, DailyBar[]>()
    const lookupAt = iso(clock())
    const versionWorkers = [
      { id: 'S01', worker: alphaWorker, history: 240, evaluate: (worker: BorsapyWorker, frames: Map<string, Frames>, at: string) =>
        evaluateAlphaV2Batch(worker, frames, at, '1d', signal) },
      { id: 'S02', worker: emaWorker, history: emaV2History, evaluate: (worker: BorsapyWorker, frames: Map<string, Frames>, at: string) =>
        evaluateEmaV2Batch(worker, frames, at, '1d', false, signal) },
    ] as const
    const versionsPending = versionWorkers.flatMap(config => config.worker && store.strategyVersion(config.id) === 'V2'
      ? [{ ...config, worker: config.worker, symbols: eligible.map(row => row.symbol).filter(symbol => !state.versionsV2[config.id].has(symbol)) }]
      : [])
    const readCached = (symbol: string, minimum: number) => {
      if (requested.has(symbol) || series.has(symbol)) return
      const rows = cachedHistory(store.open(), symbol, state.previous.date, lookupAt)
      if (rows.at(-1)?.date === state.previous.date && rows.length >= minimum) series.set(symbol, rows)
      else requested.add(symbol)
    }
    for (const symbol of extra) readCached(symbol, dailyHistory)
    for (const config of [...versionsPending].sort((left, right) => right.history - left.history)) {
      for (const symbol of config.symbols) readCached(symbol, config.history)
    }
    if (requested.size) {
      status = 'SCANNING'
      const fetched = await state.feed.daily([...requested], state.previous.date, dailyHistory, signal).catch((error: unknown) => {
        signal.throwIfAborted()
        if (prices.length || !(error instanceof FeedFailure)) throw error
        return new Map<string, DailyBar[]>()
      })
      signal.throwIfAborted()
      store.transaction(() => cache(store.open(), fetched, iso(clock())))
      for (const [symbol, rows] of fetched) series.set(symbol, rows)
    }
    const receivedAt = iso(clock())
    for (const symbol of prices) {
      const rows = series.get(symbol)
      if (!rows) continue
      const baseline = technicalBaseline(rows, state.previous.date, symbol, receivedAt)
      if (baseline) state.baselines.set(symbol, baseline)
    }
    if (scoreAll && extra.length && supertrendEnabled()) {
      const frames = new Map(extra.flatMap(symbol => {
        const rows = series.get(symbol)
        return rows?.length ? [[symbol, closeFrames(rows, state.previous.date, receivedAt)] as const] : []
      }))
      if (frames.size) {
        status = 'SCANNING'
        const reports = await evaluateSupertrendBatch(scoreAll, frames, receivedAt, '1d', '1w', signal)
        for (const [symbol, result] of reports) state.supertrend.set(symbol, result)
      }
    }
    await Promise.all(versionsPending.map(async config => {
      if (store.strategyVersion(config.id) !== 'V2') return
      const frames = new Map(config.symbols.flatMap(symbol => {
        const rows = series.get(symbol)
        return rows?.length ? [[symbol, closeFrames(rows, state.previous.date, receivedAt, config.history)] as const] : []
      }))
      if (frames.size) {
        status = 'SCANNING'
        const reports = await config.evaluate(config.worker, frames, receivedAt)
        for (const [symbol, result] of reports) state.versionsV2[config.id].set(symbol, result)
      }
    }))
    if (state.regime === undefined && state.feed.index) {
      const index = await state.feed.index(state.previous.date, dailyHistory, signal).catch(() => undefined)
      signal.throwIfAborted()
      state.regime = marketRegime(index).regime
    }
    const finishedAt = iso(clock())
    if (prices.length || fundamentals.length || firstPreparation) state.preparedAt = finishedAt
    const gaps = state.fundamentalScores.size < state.symbols.length ||
      eligible.some(({ symbol }) => !state.baselines.has(symbol))
    state.repairAt = revision === settingsRevision ? clock() + (firstPreparation && gaps ? 1 : 60) * minute : 0
    return state
  }

  async function warm(session: SessionTimes | null, signal: AbortSignal, phase: 'WAITING' | 'CLOSED') {
    if (session) await prepare(session, signal)
    status = phase
    nextScanAt = session?.preOpenAt ?? null
  }

  async function settledClose(session: SessionTimes, book: SessionBook, feed: MonitorFeed, signal: AbortSignal) {
    const closing = new Map<string, number>()
    const bars = new Map<string, DailyBar>()
    const all = Object.keys(book.tracked)
    const ledger = storage(() => store.openTrades()).filter(trade => trade.lastDate < session.date)
    const requested = [...new Set([...all, ...ledger.map(trade => trade.symbol)])]
    if (requested.length) {
      const history = await feed.daily(requested, session.date, 1, signal).catch((error: unknown) => {
        if (error instanceof FeedFailure && error.code === 'SOURCE_UNAVAILABLE') return new Map<string, DailyBar[]>()
        throw error
      })
      for (const [symbol, rows] of history) {
        const bar = rows.find(row => row.date === session.date)
        if (bar) {
          bars.set(symbol, bar)
          if (Object.hasOwn(book.tracked, symbol)) closing.set(symbol, bar.close)
        }
      }
    }

    const now = clock()
    if (closing.size < all.length && now < Date.parse(session.closeAt) + 90 * minute) {
      status = 'PARTIAL'
      retryAt = nextScanAt = iso(now + cadence)
      return false
    }
    const indexBar = feed.index && (bars.size || all.length)
      ? (await feed.index(session.date, 1, signal).catch(() => [])).find(row => row.date === session.date) : undefined
    const indexClose = indexBar?.close ?? null
    storage(() => store.transaction(() => {
      if (store.hasReport(reportKey(book.date, 'CLOSE'))) return
      const finalBook = store.book(book.date) ?? book
      const at = iso(now)
      const out = closeOutcomes(finalBook, closing, session.closeAt)
      // Performans defteri: açık kayıtları ilerlet, yeni önerileri ekle.
      const openSymbols = new Set<string>()
      for (const trade of store.openTrades()) {
        const bar = bars.get(trade.symbol)
        const next = bar && trade.lastDate < session.date ? advanceTrade(trade, bar, indexClose) : trade
        if (next !== trade) store.saveTrade(next.exitDate ? { ...next, exitObservedAt: at } : next)
        if (next.status === 'OPEN') openSymbols.add(next.symbol)
      }
      for (const outcome of out) {
        const tracked = finalBook.tracked[outcome.symbol]
        const id = session.date + '/' + outcome.symbol
        if (!tracked || store.hasTrade(id)) continue
        if (openSymbols.has(outcome.symbol) && outcome.modelEntry !== null) {
          outcome.status = 'CANCELLED'
          outcome.resolutionReason = 'Aynı hissede önceki model pozisyonu açık.'
          outcome.returnPercent = null
          continue
        }
        const trade = openTrade(tracked.candidate, outcome, session.date, bars.get(outcome.symbol), indexClose)
        if (trade) store.saveTrade(trade.exitDate ? { ...trade, exitObservedAt: at } : trade)
      }
      const performance = performanceStats(store.trades())
      store.saveReport({ ...report(finalBook, 'CLOSE', at, closing.size ? session.closeAt : null), outcomes: out, performance },
        telegram?.target() ?? null)
      if (weekEnd(book.date)) {
        const outcomes = store.weeklyOutcomes(monday(book.date), book.date)
        store.saveReport({ ...report(finalBook, 'WEEKLY', at, closing.size ? session.closeAt : null), outcomes, performance },
          telegram?.target() ?? null)
      }
    }))
    status = closing.size < all.length ? 'PARTIAL' : 'READY'
    return true
  }

  async function step(signal: AbortSignal) {
    const now = clock()
    if (retryAt && now < Date.parse(retryAt)) return
    retryAt = null
    const day = localDay(now)
    if (!calendarKnown(day)) {
      status = 'CALENDAR_UNKNOWN'
      nextScanAt = null
      return
    }

    const session = sessionFor(day)
    const previous = storage(() => store.earlier(day))
    const previousSession = previous && sessionFor(previous.date)
    if (previous && previousSession && !storage(() => store.hasReport(reportKey(previous.date, 'CLOSE')))) {
      status = 'SCANNING'
      const feed = await source.connect(signal)
      delayMinutes = feed.delayMinutes
      if (!await settledClose(previousSession, previous, feed, signal)) return
    }
    if (!session) {
      await warm(adjacentSession(day, 1), signal, 'CLOSED')
      return
    }

    const pre = Date.parse(session.preOpenAt)
    const open = Date.parse(session.openAt)
    const close = Date.parse(session.closeAt)
    const closeReady = close + (delayMinutes ?? borsapyDelayMinutes) * minute
    const book = storage(() => store.book(day))
    if (now < pre) {
      await warm(session, signal, 'WAITING')
      return
    }
    if (now >= closeReady) {
      if (!book || storage(() => store.hasReport(reportKey(day, 'CLOSE')))) {
        await warm(adjacentSession(day, 1), signal, 'CLOSED')
        return
      }
      status = 'SCANNING'
      const feed = inputs?.date === day ? inputs.feed : await source.connect(signal)
      delayMinutes = feed.delayMinutes
      if (await settledClose(session, book, feed, signal)) nextScanAt = adjacentSession(day, 1)?.preOpenAt ?? null
      return
    }
    const firstQuote = open + (delayMinutes ?? borsapyDelayMinutes) * minute
    if (now >= open && now < firstQuote) {
      status = 'WAITING'
      nextScanAt = iso(firstQuote)
      return
    }
    if (now < open && storage(() => store.hasReport(reportKey(day, 'PREOPEN')))) {
      status = book?.coverage && book.coverage.evaluated < book.coverage.total ? 'PARTIAL' : 'WAITING'
      nextScanAt = iso(firstQuote)
      return
    }
    if (now >= open && book && Math.floor(now / cadence) <= lastSample(book)) {
      status = cover(book).evaluated === cover(book).total ? 'READY' : 'PARTIAL'
      nextScanAt = iso(Math.min((lastSample(book) + 1) * cadence, closeReady))
      return
    }
    status = 'SCANNING'
    nextScanAt = null
    const analysis = bulletinAnalysis?.(iso(now))
    const issuerTrades = issuerActivities(analysis?.transactions)
    const marketContext = analysis && { market: analysis.market, quotes: analysis.quotes }
    const sourceData = await prepare(session, signal, true, issuerTrades)
    const preparedAt = clock()
    if (localDay(preparedAt) !== day || preparedAt < pre || (now < open && preparedAt >= open) ||
      preparedAt >= close + sourceData.feed.delayMinutes * minute) {
      status = 'WAITING'
      nextScanAt = iso(Math.max(pre, preparedAt))
      return
    }
    const preMarket = preparedAt < open
    const quoteSymbols = sourceData.symbols.filter(row => Object.hasOwn(book?.tracked ?? {}, row.symbol) ||
      passesFundamentals(issuerAdjustedScore(sourceData.fundamentalScores.get(row.symbol) ?? null, issuerTrades.get(row.symbol)).score))
    const quotes = preMarket ? null : await sourceData.feed.quotes(quoteSymbols.map(row => row.symbol), signal)
    const sampledAt = clock()
    if (localDay(sampledAt) !== day || (preMarket && sampledAt >= open) ||
      sampledAt >= close + sourceData.feed.delayMinutes * minute) return
    const bySymbol = new Map<string, BrokerDisclosure[]>()
    for (const event of disclosures?.(day, iso(sampledAt)) ?? []) {
      const events = bySymbol.get(event.symbol) ?? []
      events.push(event)
      bySymbol.set(event.symbol, events)
    }
    const includeSupertrend = supertrendEnabled()
    const selectedVersions = { S01: store.strategyVersion('S01'), S02: store.strategyVersion('S02') }
    const activeV2 = (['S01', 'S02'] as const).filter(id => selectedVersions[id] === 'V2')
    const candle = sourceData.previous.closeAt
    const delay = sourceData.feed.delayMinutes * 60
    const baselines = includeSupertrend || activeV2.length ? new Map([...sourceData.baselines].map(([symbol, base]) => {
      const selected = activeV2.reduce((current, id) =>
        applyStrategyV2(current, id, sourceData.versionsV2[id].get(symbol), candle, delay), base)
      return [symbol, includeSupertrend ? applySupertrend(selected, sourceData.supertrend.get(symbol), candle, delay) : selected] as const
    })) : sourceData.baselines
    const snapshot = store.journal.snapshot(sourceData.previous.date)
    const market = snapshot && snapshot.observedAt <= iso(sampledAt) ? analyzeMarket(snapshot, []) : null
    const instruments = new Map(sourceData.symbols.map(row => [row.symbol, row]))
    const comparisonMarket: ScreenInput['comparisonMarket'] = symbol => snapshot && market ? {
      analysis: market, feature: snapshot.features[symbol], sector: instruments.get(symbol)?.sector, sourceAt: candle,
    } : undefined
    const next = storage(() => commitScreen(store, {
      session, symbols: sourceData.symbols, previousCloseAt: sourceData.previous.closeAt,
      baselines, fundamentalScores: sourceData.fundamentalScores, quotes, selectedVersions, supertrendEnabled: includeSupertrend, comparisonMarket,
      comparisonMargins: verifiedSessionMargins(store.open(), day, iso(sampledAt)), comparisonTrades: store.trades(),
      financialRefreshed: sourceData.financialRefreshed, bulletinSnapshot, issuerTrades, marketContext, disclosures: bySymbol,
      delay: sourceData.feed.delayMinutes, now: iso(sampledAt), sample: Math.floor(now / cadence), regime: sourceData.regime,
    }, telegram?.target() ?? null))
    status = cover(next).evaluated === cover(next).total ? 'READY' : 'PARTIAL'
    nextScanAt = iso(preMarket ? open + sourceData.feed.delayMinutes * minute :
      Math.min((lastSample(next) + 1) * cadence, close + sourceData.feed.delayMinutes * minute))
  }

  let delivering: Promise<void> | undefined
  async function deliverTelegram() {
    const target = telegram?.target()
    if (!telegram || !target || controller.signal.aborted) return
    const pending = store.transaction(() => store.alerts.next(target,clock()))
    if (!pending) return
    let result: import('./telegram.ts').Delivery
    try {
      if (pending.notice && telegram.notify) {
        const image = pending.notice.image ? await renderPicture(pending.notice.image) : undefined
        result = await telegram.notify(pending.notice.text,controller.signal,image)
      } else if (pending.report) result = await telegram.send(pending.report,controller.signal)
      else result = {retryAfterMs:0,permanent:true,reason:'Bildirim içeriği eksik'}
    } catch {
      result = {retryAfterMs:0,reason:'Bildirim hazırlanamadı'}
    }
    const at = clock()
    store.transaction(() => {
      if (result === 'sent') return store.alerts.finish(pending.id,at,'SENT')
      const terminal = result.uncertain ? 'UNCERTAIN' : result.permanent || pending.attempts >= 9 ? 'FAILED' : null
      const wait = Math.max(result.retryAfterMs,Math.min(60,2 ** pending.attempts)*minute)
      store.alerts.finish(pending.id,at,terminal ?? 'RETRY',result.reason,terminal ? undefined : at+wait)
    })
  }
  const flush = () => delivering ??= deliverTelegram().catch(() => {
    console.error('Telegram bildirim kuyruğu işlenemedi.')
  }).finally(() => { delivering = undefined })
  const deliveryTimer = auto ? setInterval(() => void flush(),5000) : undefined
  deliveryTimer?.unref()

  function tick() {
    if (controller.signal.aborted) return Promise.resolve()
    if (active) return active
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(14 * minute)])
    active = step(signal).catch((error: unknown) => {
      if (controller.signal.aborted || status === 'STORAGE_ERROR') return
      status = error instanceof FeedFailure ? error.code : 'SOURCE_UNAVAILABLE'
      retryAt = error instanceof FeedFailure && error.retryAt ? error.retryAt : iso(clock() + minute)
      nextScanAt = retryAt
    }).then(flush).finally(() => { active = null })
    return active
  }

  function run() {
    void tick().finally(() => {
      if (!controller.signal.aborted) {
        timer = setTimeout(run, pulseMs)
        timer.unref()
      }
    })
  }
  if (auto) run()

  function view(): MonitorView {
    const now = clock()
    const session = sessionFor(localDay(now))
    const prepared = inputs
    const evaluated = { total: prepared?.symbols.length ?? 0, technical: 0, fundamentals: 0, fundamentalPassed: 0, evaluated: 0 }
    if (prepared) {
      for (const [symbol, grade] of prepared.fundamentalScores) {
        evaluated.fundamentals++
        if (passesFundamentals(grade)) {
          evaluated.fundamentalPassed++
          if (!prepared.baselines.has(symbol)) continue
          evaluated.technical++
        }
        evaluated.evaluated++
      }
    }
    const currentBulletin = bulletinAnalysis?.(iso(now))
    const summary = { marketContext: currentBulletin && { market: currentBulletin.market, quotes: currentBulletin.quotes }, source: 'borsapy' as const, fundamentalSource: 'İş Yatırım' as const, session, delayMinutes, nextScanAt, retryAt,
      universe: prepared?.symbols.map(({ symbol, name, sector }) => ({ symbol, name, sector })),
      preparedAt: prepared?.preparedAt ?? null, preparedThrough: prepared?.previous.date ?? null,
      preparedCoverage: prepared?.preparedAt ? evaluated : null }
    try {
      const last = store.book()
      const enabled = supertrendEnabled()
      const supertrend = {
        enabled, evaluated: enabled && prepared ? [...prepared.supertrend.values()].filter(result => !result.failure).length : 0,
        total: prepared?.symbols.length ?? 0,
      }
      return { ...summary, supertrend, strategyVersions: { S01: store.strategyVersion('S01'), S02: store.strategyVersion('S02') }, status, lastScanAt: last?.lastScanAt ?? null, coverage: last?.coverage ?? null,
        candidates: activeCandidates(last), evaluations: last?.evaluations ?? [], reports: store.getReports(),
        performance: performanceView(store.trades()) }
    } catch {
      return { ...summary, status: 'STORAGE_ERROR', lastScanAt: null, coverage: null, candidates: [], evaluations: [], reports: [] }
    }
  }

  return { tick, view, store, telegram, setSupertrendEnabled, setStrategyVersion, strategyVersion: store.strategyVersion, journal: store.journal,
    closingRegime: () => inputs ? { day: inputs.previous.date, regime: inputs.regime } : null, busy: () => status === 'SCANNING', async stop() {
    controller.abort()
    clearTimeout(timer)
    clearInterval(deliveryTimer)
    await Promise.all([active,delivering])
    store.close()
  } }
}

export async function serveStrategySettings(request: IncomingMessage, response: ServerResponse, runtime: ReturnType<typeof startMonitor>) {
  const path = request.url?.split('?')[0]
  if (path !== supertrendPath && path !== strategyVersionPath) return false
  response.setHeader('Cache-Control', 'no-store')
  if (!uiRequest(request)) response.writeHead(403).end()
  else if (request.method !== 'POST') response.writeHead(405, { Allow: 'POST' }).end()
  else if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) response.writeHead(415).end()
  else {
    let raw = ''
    request.setEncoding('utf8')
    for await (const chunk of request) {
      raw += chunk
      if (raw.length > 1000) {
        response.writeHead(413).end()
        return true
      }
    }
    let body: { enabled?: unknown; id?: unknown; version?: unknown } | undefined
    try { body = JSON.parse(raw) } catch { /* handled as invalid input */ }
    const { enabled, id, version } = body ?? {}
    let save: (() => object) | undefined
    if (path === supertrendPath && typeof enabled === 'boolean') {
      save = () => ({ enabled: runtime.setSupertrendEnabled(enabled) })
    } else if (path === strategyVersionPath && isVersionedStrategy(id) && (version === 'V1' || version === 'V2') &&
      versionedStrategies[id].includes(version)) {
      save = () => ({ id, version: runtime.setStrategyVersion(id, version) })
    }
    if (!save) response.writeHead(400).end()
    else {
      try {
        const saved = save()
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(saved))
      } catch {
        response.writeHead(503).end()
      }
    }
  }
  return true
}

export function serveMonitor(request: IncomingMessage, response: ServerResponse, runtime: ReturnType<typeof startMonitor>) {
  if (request.url?.split('?')[0] !== monitorPath) return false
  response.setHeader('Cache-Control', 'no-store')
  if (!uiRequest(request)) response.writeHead(403).end()
  else if (request.method !== 'GET' && request.method !== 'HEAD') response.writeHead(405, { Allow: 'GET, HEAD' }).end()
  else response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    .end(request.method === 'GET' ? JSON.stringify(runtime.view()) : undefined)
  return true
}
