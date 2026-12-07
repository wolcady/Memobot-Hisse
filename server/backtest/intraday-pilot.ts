import { mkdirSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { BorsapyCatalog } from '../../shared/borsapy.ts'
import { isMarketCandleFrame } from '../../shared/market-candles.ts'
import type { MarketCandleFrame } from '../../shared/market-candles.ts'
import type { PortfolioIntradayPrices } from '../../shared/portfolio.ts'
import { intradayBatchSize, intradayBenchmark, intradayPilotPath, intradayReplayStrategies } from '../../shared/intraday-pilot.ts'
import type { IntradayBatch, IntradayReplayStrategy, IntradayRequestRow, PilotBacktestView } from '../../shared/intraday-pilot.ts'
import { iso, localDay } from '../bist/calendar.ts'
import { validCandlePrice } from '../bist/candles.ts'
import { validSymbol } from '../bist/provider.ts'
import { borsapyDelayMinutes } from '../monitor/borsapy.ts'
import { adjacentSession } from '../monitor/calendar.ts'
import { ema, mean } from '../strategy/indicators.ts'
import { legacyRuleSettings } from '../strategy/settings.ts'
import { alphaTrendCross, alphaTrendSeries } from '../strategy/simple.ts'
import { uiRequest } from '../ui-request.ts'
import { calendarDate } from './history.ts'
import { baseCandleMs as slot, mergeReplayBars, replayPeriods, sessionBounds as bounds } from './replay-bars.ts'
import type { ArchiveBar, ReplayPeriod } from './replay-bars.ts'

const minute = 60_000
const delay = borsapyDelayMinutes * minute
const exitBars = 4
const replayLimit: Record<MarketCandleFrame, number> = {
  '15m': 1_100, '30m': 2_200, '1h': 4_400, '4h': 17_600, '1d': 12_000, '1w': 32_000,
}

function latestBar(now: number) {
  const through = now - delay
  const day = localDay(through)
  const session = bounds(day)
  if (session && through >= session.open + slot) return Math.min(Math.floor(through / slot) * slot, session.end) - slot
  const previous = adjacentSession(day, -1)
  return previous ? Date.parse(previous.continuousEndAt) - slot : null
}

function contiguousReturns(entry: number, prices: (ArchiveBar | null)[]) {
  const holding = prices.slice(entry, entry + exitBars)
  if (holding.length !== exitBars || !holding.every(bar => bar !== null)) return null
  return holding[exitBars - 1].close / holding[0].open - 1
}

function longSignals(bars: ArchiveBar[], strategy: IntradayReplayStrategy) {
  if (strategy === 'S01') {
    const { line } = alphaTrendSeries(bars)
    return bars.map((_, i) => alphaTrendCross(bars, line, i, legacyRuleSettings.alphaPeriod)?.up ?? null)
  }
  const fast = ema(bars, 9)
  const slow = ema(bars, 21)
  return bars.map((_, i) => i < 21 ? null : fast[i - 1]! <= slow[i - 1]! && fast[i]! > slow[i]!)
}

function replay(bars: (ArchiveBar | null)[], benchmark: (ArchiveBar | null)[], periods: ReplayPeriod[],
  strategy: IntradayReplayStrategy, frame: MarketCandleFrame) {
  const gross: number[] = []
  const excess: number[] = []
  let signals = 0
  let evaluated = 0
  let block: ArchiveBar[] = []
  for (let end = 0; end <= bars.length; end++) {
    const bar = bars[end]
    if (bar) block.push(bar)
    const next = periods[end + 1]
    const continuous = next && (frame !== '15m' || next.session === periods[end].session)
    if (bar && bars[end + 1] && continuous) continue
    if (!block.length) continue
    const decisions = longSignals(block, strategy)
    const first = end - block.length + 1
    for (let i = 0; i < block.length; i++) {
      if (decisions[i] === null) continue
      const signal = periods[first + i]
      let entry = first + i + 1
      while (periods[entry] && periods[entry].start <= signal.end + delay) entry++
      const exit = periods[entry + exitBars - 1]
      if (!exit || (frame === '15m' && exit.session !== signal.session)) continue
      evaluated++
      if (!decisions[i]) continue
      signals++
      const result = contiguousReturns(entry, bars)
      if (result === null) continue
      gross.push(result * 100)
      const index = contiguousReturns(entry, benchmark)
      if (index !== null) excess.push((result - index) * 100)
    }
    block = []
  }
  return { evaluated, signals, measured: gross.length, benchmarkMatched: excess.length,
    meanReturn: gross.length ? mean(gross) : null, meanExcess: excess.length ? mean(excess) : null }
}

interface PilotOptions {
  history: (requests: IntradayRequestRow[]) => Promise<IntradayBatch>
  catalog: () => Promise<BorsapyCatalog>
  busy: () => boolean
  prioritySymbols?: () => string[]
  file?: string
  clock?: () => number
  auto?: boolean
}

export function startIntradayPilot({ history, catalog, busy, prioritySymbols, file = resolve('runtime', 'bist-intraday-pilot.sqlite'),
  clock = Date.now, auto = true }: PilotOptions) {
  let database: DatabaseSync | undefined
  let status: PilotBacktestView['status'] = 'WAITING'
  let active: Promise<void> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let nextAttempt = 0
  let nextCatalogAttempt = 0
  const retryAfter = new Map<string, number>()

  function db() {
    if (database) return database
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    const opened = new DatabaseSync(file)
    try {
      opened.exec(`
        PRAGMA busy_timeout = 3000;
        CREATE TABLE IF NOT EXISTS bars (
          symbol TEXT NOT NULL, start INTEGER NOT NULL, open REAL NOT NULL, high REAL NOT NULL,
          low REAL NOT NULL, close REAL NOT NULL, volume INTEGER, observed_at TEXT NOT NULL,
          PRIMARY KEY (symbol, start)
        ) STRICT, WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS archive_members (
          day TEXT NOT NULL, symbol TEXT NOT NULL, PRIMARY KEY (day, symbol)
        ) STRICT, WITHOUT ROWID;
      `)
      database = opened
      return opened
    } catch (error) {
      opened.close()
      throw error
    }
  }

  function universeDate() {
    const row = db().prepare('SELECT max(day) AS day FROM archive_members').get()
    return typeof row?.day === 'string' ? row.day : null
  }

  async function refreshUniverse(now: number) {
    const day = localDay(now)
    if (universeDate() === day || now < nextCatalogAttempt) return
    nextCatalogAttempt = now + 10 * minute
    const result = await catalog()
    if (stopped || result.status !== 'READY') return
    const all = new Set(result.all)
    if (!result.members.length || all.size < result.members.length || !result.members.every(symbol => all.has(symbol)) ||
      ![...all].every(validSymbol)) return
    all.add(intradayBenchmark)
    const database = db()
    const insert = database.prepare('INSERT OR IGNORE INTO archive_members VALUES (?, ?)')
    database.exec('BEGIN')
    try {
      for (const symbol of all) insert.run(day, symbol)
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
    for (const symbol of retryAfter.keys()) if (!all.has(symbol)) retryAfter.delete(symbol)
  }

  function append(batch: IntradayBatch, requests: IntradayRequestRow[], target: number) {
    const database = db()
    const put = database.prepare('INSERT INTO bars VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(symbol, start) DO NOTHING')
    const observedAt = iso(clock())
    const upToDate = new Set<string>()
    const sessions = new Map<string, ReturnType<typeof bounds>>()
    database.exec('BEGIN')
    try {
      for (const { symbol } of requests) for (const row of batch.series[symbol] ?? []) {
        const start = Date.parse(row.start)
        if (row.symbol !== symbol || !Number.isFinite(start) || start > target) continue
        const day = localDay(start)
        if (!sessions.has(day)) sessions.set(day, bounds(day))
        const session = sessions.get(day)
        if (!session || start < session.open || start + slot > session.end || (start - session.open) % slot !== 0 ||
          ![row.open, row.high, row.low, row.close].every(validCandlePrice) ||
          row.high < Math.max(row.open, row.close) || row.low > Math.min(row.open, row.close)) continue
        const volume = typeof row.volume === 'number' && Number.isSafeInteger(row.volume) && row.volume >= 0 ? row.volume : null
        put.run(symbol, start, row.open, row.high, row.low, row.close, volume, observedAt)
        if (start === target) upToDate.add(symbol)
      }
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
    return upToDate
  }

  async function collect() {
    const now = clock()
    const target = latestBar(now)
    if (target === null || now < nextAttempt || stopped) return
    const todayTarget = localDay(target) === localDay(now)
    if (busy()) {
      if (!todayTarget || !prioritySymbols) return
    } else await refreshUniverse(now)
    if (stopped) return
    const monitorBusy = busy()
    if (monitorBusy && (!todayTarget || !prioritySymbols)) return
    const day = universeDate()
    if (!day) {
      status = 'WAITING'
      return
    }
    const missing = db().prepare(`
      SELECT symbol, (SELECT max(start) FROM bars WHERE bars.symbol = archive_members.symbol) AS last
      FROM archive_members WHERE day = ? AND (last IS NULL OR last < ?)
      ORDER BY (symbol = ?) DESC, last, symbol
    `).all(day, target, intradayBenchmark) as unknown as { symbol: string; last: number | null }[]
    if (!missing.length) {
      status = 'READY'
      return
    }
    const priority = new Set(todayTarget ? prioritySymbols?.() ?? [] : [])
    const due = missing.filter(({ symbol }) => (!monitorBusy || priority.has(symbol)) && (retryAfter.get(symbol) ?? 0) <= now)
      .sort((a, b) => Number(priority.has(b.symbol)) - Number(priority.has(a.symbol)))
    if (!due.length) {
      if (!monitorBusy) status = 'PARTIAL'
      return
    }
    status = 'COLLECTING'
    const requests = due.slice(0, intradayBatchSize).map(({ symbol, last }) =>
      ({ symbol, since: last === null ? undefined : localDay(last) }))
    const batch = await history(requests)
    if (stopped || batch.status === 'BUSY') return
    const upToDate = append(batch, requests, target)
    if (batch.status === 'RATE_LIMITED' || batch.status === 'ACCESS_DENIED' || batch.status === 'RUNTIME_MISSING') {
      nextAttempt = clock() + (batch.status === 'RATE_LIMITED' ? slot : 30 * minute)
      status = 'PARTIAL'
      return
    }
    const session = bounds(localDay(now))
    const retryDelay = session && now >= session.open && now < session.end + delay ? slot : 60 * minute
    for (const { symbol } of requests) {
      if (upToDate.has(symbol)) retryAfter.delete(symbol)
      else retryAfter.set(symbol, clock() + (priority.has(symbol) ? minute : retryDelay))
    }
    if (!Object.keys(batch.series).length && batch.status === 'SOURCE_UNAVAILABLE') {
      nextAttempt = clock() + minute
      status = 'PARTIAL'
      return
    }
    if (due.length <= requests.length) status = missing.length === upToDate.size ? 'READY' : 'PARTIAL'
  }

  function tick() {
    if (!active && !stopped) active = collect().catch(() => {
      status = 'UNAVAILABLE'
      nextAttempt = clock() + slot
    }).finally(() => { active = undefined })
    return active ?? Promise.resolve()
  }

  function schedule() {
    void tick().finally(() => {
      if (stopped) return
      timer = setTimeout(schedule, status === 'COLLECTING' ? 2_000 : 20_000)
      timer.unref()
    })
  }
  if (auto) {
    timer = setTimeout(schedule, 0)
    timer.unref()
  }

  function portfolioPrices(symbols: string[], day: string): PortfolioIntradayPrices | null {
    const target = latestBar(clock())
    const session = bounds(day)
    if (!session || target === null || target < session.open || target >= session.end) return null
    const latest = db().prepare('SELECT start, close FROM bars WHERE symbol = ? AND start BETWEEN ? AND ? ORDER BY start DESC LIMIT 1')
    const marks: PortfolioIntradayPrices['marks'] = new Map()
    for (const symbol of symbols) {
      const row = latest.get(symbol, session.open, target)
      if (typeof row?.start === 'number' && typeof row.close === 'number') {
        marks.set(symbol, { close: row.close, at: iso(row.start + slot) })
      }
    }
    return { expectedAt: iso(target + slot), marks }
  }

  function reportCandles(symbols: string[], day: string) {
    const session = bounds(day)
    if (!session) return {}
    const read = db().prepare('SELECT start, open, high, low, close, volume, observed_at FROM bars WHERE symbol=? AND start>=? AND start<? AND start+?<=? ORDER BY start')
    return Object.fromEntries(symbols.map(symbol => [symbol,
      (read.all(symbol, session.open, session.end, slot, clock()) as unknown as (ArchiveBar & { observed_at: string })[])
        .map(row => ({ start: iso(row.start), closedAt: iso(row.start + slot), observedAt: row.observed_at,
          open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume }))]))
  }

  function view(selected = 'THYAO', strategy: IntradayReplayStrategy = 'EMA',
    from = 0, through = clock(), frame: MarketCandleFrame = '15m'): PilotBacktestView {
    const target = latestBar(clock())
    const day = universeDate()
    const session = target === null ? null : bounds(localDay(target))
    const expected = target !== null && session ? (target - session.open) / slot + 1 : 0
    const summary = db().prepare(`
      SELECT m.symbol, count(b.start) AS total, min(b.start) AS first, max(b.start) AS last,
        count(CASE WHEN b.start BETWEEN ? AND ? THEN 1 END) AS latestSession
      FROM archive_members AS m LEFT JOIN bars AS b ON b.symbol = m.symbol
      WHERE m.day = ? GROUP BY m.symbol ORDER BY (m.symbol = ?) DESC, m.symbol
    `).all(session?.open ?? null, target, day, intradayBenchmark) as unknown as
      { symbol: string; total: number; first: number | null; last: number | null; latestSession: number }[]
    const coverage = summary.map(row => ({ ...row, first: row.first === null ? null : iso(row.first),
      last: row.last === null ? null : iso(row.last) }))
    const stock = coverage.find(row => row.symbol === selected && selected !== intradayBenchmark) ??
      coverage.find(row => row.symbol !== intradayBenchmark)
    const recent = db().prepare(
      'SELECT start, open, high, low, close, volume FROM bars WHERE symbol = ? AND start BETWEEN ? AND ? ORDER BY start DESC LIMIT ?',
    )
    const read = (symbol: string) => (recent.all(symbol, from, through, replayLimit[frame]) as unknown as ArchiveBar[]).reverse()
    const raw = stock ? read(stock.symbol) : []
    const benchmark = raw.length ? read(intradayBenchmark) : []
    const periods = raw.length ? replayPeriods(raw[0].start, raw.at(-1)!.start, Math.min(through, clock() - delay), frame) : []
    const bars = mergeReplayBars(periods, raw)
    const index = mergeReplayBars(periods, benchmark)
    return { status, expected, universeDate: day, latestExpected: target === null ? null : iso(target), coverage,
      result: stock ? { symbol: stock.symbol, strategy, frame, bars: bars.filter(bar => bar !== null).length,
        ...replay(bars, index, periods, strategy, frame) } : null }
  }

  return { view, tick, portfolioPrices, reportCandles, async stop() {
    stopped = true
    clearTimeout(timer)
    await active
    database?.close()
  } }
}

export function serveIntradayPilot(request: IncomingMessage, response: ServerResponse, runtime: ReturnType<typeof startIntradayPilot>) {
  if (request.url?.split('?')[0] !== intradayPilotPath) return false
  response.setHeader('Cache-Control', 'no-store')
  if (!uiRequest(request)) response.writeHead(403).end()
  else if (request.method !== 'GET' && request.method !== 'HEAD') response.writeHead(405, { Allow: 'GET, HEAD' }).end()
  else if (request.method === 'HEAD') response.writeHead(200).end()
  else {
    try {
      const params = new URL(request.url ?? '/', 'http://localhost').searchParams
      const symbol = params.get('symbol')
      const strategy = params.get('strategy') ?? 'EMA'
      const frame = params.get('frame') ?? '15m'
      const from = params.get('from')
      const through = params.get('through')
      if ((symbol !== null && !validSymbol(symbol)) || !Object.hasOwn(intradayReplayStrategies, strategy) || !isMarketCandleFrame(frame) ||
        (from !== null && !calendarDate(from)) || (through !== null && !calendarDate(through)) ||
        (from !== null && through !== null && from > through)) {
        response.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
          .end(JSON.stringify({ error: 'Sembol, strateji, mum periyodu veya tarih aralığı geçersiz.' }))
        return true
      }
      const value = runtime.view(symbol ?? undefined, strategy as IntradayReplayStrategy,
        from ? Date.parse(from + 'T00:00:00+03:00') : undefined,
        through ? Date.parse(through + 'T23:59:59.999+03:00') : undefined, frame)
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(value))
    } catch {
      response.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' })
        .end(JSON.stringify({ error: 'Yerel mum arşivi okunamadı.' }))
    }
  }
  return true
}
