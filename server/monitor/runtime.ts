import type { BulletinAnalysis } from '../../shared/bulletins.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { monitorPath, monitorRules } from '../../shared/monitor.ts'
import type { MonitorReport, MonitorReportKind, MonitorStatus, MonitorView, SessionTimes } from '../../shared/monitor.ts'
import { iso, localDay, monday } from '../bist/calendar.ts'
import { uiRequest } from '../ui-request.ts'
import { adjacentSession, calendarKnown, sessionFor, weekEnd } from './calendar.ts'
import { borsapyDelayMinutes } from './borsapy.ts'
import { activeCandidates, applyScreen, closeOutcomes, newBook } from './screen.ts'
import type { ScreenInput, SessionBook } from './screen.ts'
import { fundamentalScore } from './fundamental.ts'
import type { FundamentalScore } from './fundamental.ts'
import { issuerActivities, issuerAdjustedScore, passesFundamentals, technicalBaseline } from './scoring.ts'
import type { TechnicalBaseline } from './scoring.ts'
import { FeedFailure } from './source.ts'
import type { DailyBar, MonitorFeed, MonitorSource, ScanSymbol } from './source.ts'
import { monitorStore } from './store.ts'
import type { MonitorTelegram } from './telegram.ts'

const minute = 60_000
const cadence = monitorRules.scanMinutes * minute
const lastSample = (book: SessionBook) => book.scanMinutes === monitorRules.scanMinutes ? book.sample :
  book.lastScanAt ? Math.floor(Date.parse(book.lastScanAt) / cadence) : -1

interface SessionInputs {
  date: string
  previous: SessionTimes
  feed: MonitorFeed
  symbols: ScanSymbol[]
  baselines: Map<string, TechnicalBaseline>
  fundamentalScores: Map<string, FundamentalScore>
  preparedAt: string | null
  repairAt: number
  financialRefreshed: Set<string>
}

function reportKey(date: string, kind: MonitorReportKind, suffix?: string | number) {
  return [date, kind, suffix].filter(part => part !== undefined).join('/')
}

function cover(book: SessionBook) {
  return book.coverage ?? { total: 100, technical: 0, fundamentals: 0, fundamentalPassed: 0, evaluated: 0, missing: [] }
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
    const previous = existing ? undefined : store.earlier(day)
    const before = existing ?? newBook(day, previous)
    const pre = input.quotes === null
    if (store.hasReport(reportKey(day, 'CLOSE')) || lastSample(before) >= input.sample ||
      (pre && store.hasReport(reportKey(day, 'PREOPEN')))) return before

    const result = applyScreen(before, { ...input, previousEvaluations: previous?.evaluations })
    const { book, dataAt, entries, exits, financialUpdates, bulletinUpdates, issuerUpdates } = result
    const marketChanged = input.marketContext && JSON.stringify(input.marketContext) !== JSON.stringify(before.marketContext)
    const firstInSession = !pre && !store.hasReport(reportKey(day, 'OPEN_SESSION'))
    const kind = pre ? 'PREOPEN' : firstInSession ? 'OPEN_SESSION' :
      entries.length || exits.length ? 'OPPORTUNITY' : 'SCAN'
    store.saveBook(book)
    const key = kind === 'OPPORTUNITY' || kind === 'SCAN' ? input.sample : undefined
    store.saveReport({ ...report(book, kind, input.now, dataAt, key), entries, exits,
      financialUpdates, bulletinUpdates, issuerUpdates, financialRefreshed: input.financialRefreshed?.size },
      kind !== 'SCAN' || financialUpdates.length > 0 || bulletinUpdates.length > 0 || issuerUpdates.length > 0 || marketChanged ? telegramTarget : null)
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
}

export function startMonitor(source: MonitorSource, {
  file = resolve('runtime', 'bist-monitor.sqlite'), clock = Date.now, auto = true, pulseMs = 20_000, telegram, bulletinSnapshot, bulletinAnalysis,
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
      if (symbols.length !== 100 || new Set(symbols.map(row => row.symbol)).size !== 100) throw new FeedFailure('SOURCE_UNAVAILABLE')
      inputs = { date: session.date, previous, feed, symbols, baselines: new Map(), fundamentalScores: new Map(),
        preparedAt: null, repairAt: 0, financialRefreshed: new Set() }
    }
    const state = inputs
    delayMinutes = state.feed.delayMinutes
    if (!refresh && state.repairAt > clock()) return state
    state.financialRefreshed.clear()
    const firstPreparation = state.preparedAt === null
    const fundamentals = state.symbols.filter(row => refresh || !state.fundamentalScores.has(row.symbol))
    if (fundamentals.length) {
      status = 'SCANNING'
      const financials = await state.feed.fundamentals(fundamentals, signal).catch((error: unknown) => {
        signal.throwIfAborted()
        if (!(error instanceof FeedFailure) || !state.fundamentalScores.size) throw error
        return null
      })
      signal.throwIfAborted()
      const verifiedAt = iso(clock())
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
    if (prices.length) {
      status = 'SCANNING'
      const history = await state.feed.daily(prices, state.previous.date, 240, signal)
      signal.throwIfAborted()
      const receivedAt = iso(clock())
      for (const [symbol, rows] of history) {
        const baseline = technicalBaseline(rows, state.previous.date, symbol, receivedAt)
        if (baseline) state.baselines.set(symbol, baseline)
      }
    }
    const finishedAt = iso(clock())
    if (prices.length || fundamentals.length || firstPreparation) state.preparedAt = finishedAt
    const gaps = state.fundamentalScores.size < state.symbols.length ||
      eligible.some(({ symbol }) => !state.baselines.has(symbol))
    state.repairAt = clock() + (firstPreparation && gaps ? 1 : 60) * minute
    return state
  }

  async function warm(session: SessionTimes | null, signal: AbortSignal, phase: 'WAITING' | 'CLOSED') {
    if (session) await prepare(session, signal)
    status = phase
    nextScanAt = session?.preOpenAt ?? null
  }

  async function settledClose(session: SessionTimes, book: SessionBook, feed: MonitorFeed, signal: AbortSignal) {
    const closing = new Map<string, number>()
    const all = Object.keys(book.tracked)
    if (all.length) {
      const history = await feed.daily(all, session.date, 1, signal).catch((error: unknown) => {
        if (error instanceof FeedFailure && error.code === 'SOURCE_UNAVAILABLE') return new Map<string, DailyBar[]>()
        throw error
      })
      for (const [symbol, rows] of history) {
        const bar = rows.find(row => row.date === session.date)
        if (bar) closing.set(symbol, bar.close)
      }
    }

    const now = clock()
    if (closing.size < all.length && now < Date.parse(session.closeAt) + 90 * minute) {
      status = 'PARTIAL'
      retryAt = nextScanAt = iso(now + cadence)
      return false
    }
    storage(() => store.transaction(() => {
      if (store.hasReport(reportKey(book.date, 'CLOSE'))) return
      const finalBook = store.book(book.date) ?? book
      const at = iso(now)
      const out = closeOutcomes(finalBook, closing, session.closeAt)
      store.saveReport({ ...report(finalBook, 'CLOSE', at, closing.size ? session.closeAt : null), outcomes: out }, telegram?.target() ?? null)
      if (weekEnd(book.date)) {
        const outcomes = store.weeklyOutcomes(monday(book.date), book.date)
        store.saveReport({ ...report(finalBook, 'WEEKLY', at, closing.size ? session.closeAt : null), outcomes }, telegram?.target() ?? null)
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
    const next = storage(() => commitScreen(store, {
      session, symbols: sourceData.symbols, previousCloseAt: sourceData.previous.closeAt,
      baselines: sourceData.baselines, fundamentalScores: sourceData.fundamentalScores, quotes,
      financialRefreshed: sourceData.financialRefreshed, bulletinSnapshot, issuerTrades, marketContext,
      delay: sourceData.feed.delayMinutes, now: iso(sampledAt), sample: Math.floor(now / cadence),
    }, telegram?.target() ?? null))
    status = cover(next).evaluated === cover(next).total ? 'READY' : 'PARTIAL'
    nextScanAt = iso(preMarket ? open + sourceData.feed.delayMinutes * minute :
      Math.min((lastSample(next) + 1) * cadence, close + sourceData.feed.delayMinutes * minute))
  }

  async function deliverTelegram() {
    if (!telegram || controller.signal.aborted) return
    const target = telegram.target()
    if (!target) return
    const now = clock()
    const pending = store.pendingTelegram(target, now)
    if (!pending) return
    const result = await telegram.send(pending.report, controller.signal)
    if (controller.signal.aborted) return
    if (result === 'sent') store.finishTelegram(pending.report.id)
    else store.retryTelegram(pending.report.id, now + Math.max(result.retryAfterMs, Math.min(60, 2 ** Math.min(pending.attempts, 6)) * minute))
  }

  function tick() {
    if (controller.signal.aborted) return Promise.resolve()
    if (active) return active
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(14 * minute)])
    active = step(signal).catch((error: unknown) => {
      if (controller.signal.aborted || status === 'STORAGE_ERROR') return
      status = error instanceof FeedFailure ? error.code : 'SOURCE_UNAVAILABLE'
      retryAt = error instanceof FeedFailure && error.retryAt ? error.retryAt : iso(clock() + minute)
      nextScanAt = retryAt
    }).then(() => deliverTelegram().catch(() => {
      if (!controller.signal.aborted) console.error('Telegram bildirim kuyruğu işlenemedi.')
    })).finally(() => { active = null })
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
      preparedAt: prepared?.preparedAt ?? null, preparedThrough: prepared?.previous.date ?? null,
      preparedCoverage: prepared?.preparedAt ? evaluated : null }
    try {
      const last = store.book()
      return { ...summary, status, lastScanAt: last?.lastScanAt ?? null, coverage: last?.coverage ?? null,
        candidates: activeCandidates(last), evaluations: last?.evaluations ?? [], reports: store.getReports() }
    } catch {
      return { ...summary, status: 'STORAGE_ERROR', lastScanAt: null, coverage: null, candidates: [], evaluations: [], reports: [] }
    }
  }

  return { tick, view, async stop() {
    controller.abort()
    clearTimeout(timer)
    await active
    store.close()
  } }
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
