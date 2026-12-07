import type { IncomingMessage, ServerResponse } from 'node:http'
import { dailyAnalysisPath } from '../../shared/daily-analysis.ts'
import type { AnalysisCandidateChart, DailyAnalysisView } from '../../shared/daily-analysis.ts'
import type { BorsapyHistory } from '../../shared/borsapy.ts'
import type { BrokerDisclosure, BrokerMailStatus } from '../../shared/disclosure.ts'
import type { NewsDecisionSnapshot } from '../../shared/news.ts'
import { iso, localDay, shiftDay } from '../bist/calendar.ts'
import { validSymbol } from '../bist/provider.ts'
import { borsapyDelayMinutes } from '../monitor/borsapy.ts'
import { adjacentSession, calendarKnown, sessionFor } from '../monitor/calendar.ts'
import type { startMonitor } from '../monitor/runtime.ts'
import type { DailyBar, MonitorFeed, MonitorSource } from '../monitor/source.ts'
import { uiRequest } from '../ui-request.ts'
import { analyzeMarket, priceFeatures, sessionDates } from './market.ts'

const minute = 60_000
const batchSize = 200
const historyLength = 65
const validDate = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
  shiftDay(day, 0) === day && calendarKnown(day)

interface AnalysisOptions {
  source: MonitorSource
  monitor: Pick<ReturnType<typeof startMonitor>, 'journal' | 'busy'>
  history: (symbol: string) => Promise<BorsapyHistory>
  news: (symbol: string, from: string, cutoff: string) => Promise<NewsDecisionSnapshot>
  broker?: { events(day: string, cutoff?: string): BrokerDisclosure[]; status(): { state: BrokerMailStatus; checkedAt: string | null } }
  cacheDaily?: (series: Map<string,DailyBar[]>, observed: string) => void
  clock?: () => number
  auto?: boolean
}

export function startDailyAnalysis({ source, monitor, history, news, broker, cacheDaily, clock = Date.now, auto = true }: AnalysisOptions) {
  const { journal } = monitor
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let task: Promise<void> | undefined
  let collecting: string | null = null
  let retryAt = 0
  let failedDay: string | null = null
  const fxRetryAt = new Map<string, number>()
  let connection: { day: string; feed: MonitorFeed } | undefined

  function latestClose() {
    const now = clock()
    const day = localDay(now)
    if (!calendarKnown(day)) return null
    const session = sessionFor(day)
    return session && now >= Date.parse(session.closeAt) + borsapyDelayMinutes * minute ? session :
      adjacentSession(day, -1)
  }

  async function captureFx(snapshot: NonNullable<ReturnType<typeof journal.snapshot>>, feed: MonitorFeed, signal: AbortSignal) {
    if (snapshot.usdTry?.some(row => row.date === snapshot.date)) return false
    if (!feed.usdTry) {
      fxRetryAt.set(snapshot.date, clock() + 30 * minute)
      return false
    }
    if ((fxRetryAt.get(snapshot.date) ?? 0) > clock()) return false
    fxRetryAt.clear()
    fxRetryAt.set(snapshot.date, clock() + 30 * minute)
    const fx = await feed.usdTry(snapshot.date, historyLength, AbortSignal.any([signal, AbortSignal.timeout(9000)])).catch(() => [])
    signal.throwIfAborted()
    if (!fx.length || (snapshot.usdTry && !fx.some(row => row.date === snapshot.date))) return false
    snapshot.usdTry = fx
    snapshot.usdObservedAt = iso(clock())
    return true
  }

  async function collect() {
    const session = latestClose()
    if (!session || monitor.busy() || clock() < retryAt) return
    const { date } = session
    const currentSession = sessionFor(localDay(clock()))
    if (currentSession && clock() >= Date.parse(currentSession.preOpenAt) &&
      clock() < Date.parse(currentSession.closeAt) + borsapyDelayMinutes * minute) return
    let snapshot = journal.snapshot(date)
    if (snapshot && snapshot.checked >= snapshot.universe.length &&
      (snapshot.usdTry?.some(row => row.date === date) || (fxRetryAt.get(date) ?? 0) > clock())) return
    collecting = date
    const signal = controller.signal
    if (!connection || connection.day !== date) connection = { day: date, feed: await source.connect(signal) }
    const { feed } = connection
    if (snapshot && snapshot.checked >= snapshot.universe.length) {
      if (await captureFx(snapshot, feed, signal)) journal.saveSnapshot(snapshot)
      return
    }
    if (!snapshot) {
      const universe = await feed.symbols(signal)
      const bars = await feed.index?.(date, 220, signal) ?? []
      if (!universe.length || !bars.some(row => row.date === date)) throw new Error('Missing closing benchmark')
      snapshot = { date, universe, index: bars.map(({ date, close }) => ({ date, close })), observedAt: iso(clock()),
        checked: 0, features: {} }
    }
    const instruments = snapshot.universe.slice(snapshot.checked, snapshot.checked + batchSize)
    const series = await feed.daily(instruments.map(row => row.symbol), date, historyLength, signal)
    signal.throwIfAborted()
    cacheDaily?.(series,iso(clock()))
    const sessions = sessionDates(date, historyLength)
    const benchmark = new Map(snapshot.index.map(row => [row.date, row.close]))
    for (const { symbol } of instruments) {
      const feature = priceFeatures(series.get(symbol) ?? [], sessions, benchmark)
      if (feature) snapshot.features[symbol] = feature
    }
    snapshot.observedAt = iso(clock())
    snapshot.checked += instruments.length
    if (snapshot.checked >= snapshot.universe.length) await captureFx(snapshot, feed, signal)
    journal.saveSnapshot(snapshot)
    failedDay = null
  }

  function tick() {
    if (controller.signal.aborted) return Promise.resolve()
    if (!task) task = collect().catch(() => {
      if (controller.signal.aborted) return
      failedDay = collecting
      retryAt = clock() + 5 * minute
    }).finally(() => { task = undefined; collecting = null })
    return task
  }

  function run() {
    void tick().finally(() => {
      if (controller.signal.aborted) return
      timer = setTimeout(run, 20_000)
      timer.unref()
    })
  }
  if (auto) run()

  function view(requested?: string): DailyAnalysisView {
    const close = latestClose()?.date
    const dates = [...new Set([...journal.dates(), ...(close ? [close] : [])])].sort().reverse().slice(0, 30)
    const date = requested ?? dates[0] ?? null
    const reports = date ? journal.reports(date) : []
    const snapshot = date ? journal.snapshot(date) : undefined
    const market = snapshot ? analyzeMarket(snapshot, reports.filter(row => row.kind !== 'CLOSE').at(-1)?.candidates ?? []) : null
    const preopen = reports.find(report => report.kind === 'PREOPEN')
    const before = date ? adjacentSession(date, -1) : null
    const previous = preopen && before ? journal.snapshot(before.date) : undefined
    const preopenComparison = previous && previous.checked === previous.universe.length && preopen &&
      previous.observedAt <= preopen.publishedAt ? { dataDate: previous.date,
        rows: analyzeMarket(previous, preopen.candidates).ranking.rows.filter(row => row.baselineRank !== null) } : null
    const measured = market ? market.rising + market.falling + market.flat : 0
    const status = date && (date === collecting || (date === close && snapshot && snapshot.checked < snapshot.universe.length && date !== failedDay)) ?
      'COLLECTING' : market ? measured === market.total ? 'READY' : 'PARTIAL' :
        date && date === failedDay ? 'UNAVAILABLE' : 'WAITING'
    return { date, dates, reports, market, preopenComparison, status, brokerMail: broker?.status(),
      disclosures: date ? broker?.events(date) : undefined }
  }

  async function candidateChart(day: string, symbol: string): Promise<AnalysisCandidateChart | null> {
    const reports = journal.reports(day)
    if (!reports.some(report => [...report.entries, ...report.candidates].some(row => row.symbol === symbol))) return null
    const first = reports.flatMap(report => report.entries).find(row => row.symbol === symbol) ??
      reports.flatMap(report => report.candidates).find(row => row.symbol === symbol)
    const cutoff = first?.publishedAt
    const kapPromise = cutoff ? news(symbol, day + 'T00:00:00+03:00', cutoff) : Promise.resolve(null)
    const [prices, evidence] = await Promise.allSettled([history(symbol), kapPromise])
    const bars = prices.status === 'fulfilled' ? prices.value.rows.filter(row => row.symbol === symbol && row.start <= day)
      .sort((a, b) => a.start.localeCompare(b.start)).slice(-40)
      .map(({ start, open, high, low, close, volume }) => ({ date: start, open, high, low, close, volume })) : []
    const confirmed = evidence.status === 'fulfilled' ? evidence.value : null
    const kap = confirmed?.events
      .filter(event => event.source.kind === 'kap' && event.publishedAt && event.availableAt &&
        event.revision !== 'cancellation' && cutoff && event.publishedAt <= cutoff && event.availableAt <= cutoff &&
        event.firstSeenAt <= cutoff && /^https:\/\//i.test(event.url))
      .slice(0, 5).map(event => ({ title: event.title, at: event.publishedAt!, url: event.url })) ?? []
    const mail = cutoff ? broker?.events(day, cutoff).filter(item => item.symbol === symbol) ?? [] : []
    for (const event of mail) if (!kap.some(row => row.url === event.url)) {
      kap.push({ title: event.category + ' · ' + event.impact, at: event.receivedAt, url: event.url })
    }
    return { bars, kap, kapAvailable: Boolean(kap.length || confirmed?.sources.some(item => item.kind === 'kap' && item.quality === 'READY')) }
  }

  return { tick, view, candidateChart, async stop() {
    controller.abort()
    clearTimeout(timer)
    await task
  } }
}

export async function serveDailyAnalysis(request: IncomingMessage, response: ServerResponse, runtime: ReturnType<typeof startDailyAnalysis>) {
  const url = new URL(request.url ?? '/', 'http://localhost')
  if (url.pathname !== dailyAnalysisPath) return false
  response.setHeader('Cache-Control', 'no-store')
  if (!uiRequest(request)) response.writeHead(403).end()
  else if (request.method !== 'GET' && request.method !== 'HEAD') response.writeHead(405, { Allow: 'GET, HEAD' }).end()
  else {
    const day = url.searchParams.get('date')
    const symbol = url.searchParams.get('symbol')
    if ((day !== null && (!validDate(day) || !sessionFor(day))) || (symbol !== null && (!day || !validSymbol(symbol)))) {
      response.writeHead(400).end()
      return true
    }
    try {
      const value = request.method === 'HEAD' ? undefined :
        symbol && day ? await runtime.candidateChart(day, symbol) : runtime.view(day ?? undefined)
      if (value === null) response.writeHead(404).end()
      else response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(value))
    } catch {
      response.writeHead(503).end()
    }
  }
  return true
}
