import type { IncomingMessage, ServerResponse } from 'node:http'
import { bist100PilotDate, bist100PilotSymbols } from '../../shared/bist100.ts'
import { marketCandlesPath } from '../../shared/market-candles.ts'
import type {
  MarketCandle, MarketCandleFrame, MarketCandleFrameResult, MarketCandleReport, MarketCandleScope, MarketCandleStatus,
} from '../../shared/market-candles.ts'
import { uiRequest } from '../ui-request.ts'
import { validBurkutKey } from './burkut-eod.ts'
import { iso, localDay, monday, shiftDay } from './calendar.ts'
import { combineOhlcv } from './candles.ts'
import { dataCedarBarsUrl, dataCedarBatchSize, intradayCandleMs, readDataCedarBar, validDataCedarKey } from './datacedar.ts'
import { validEodPrice } from './eod-prices.ts'
import { DataFailure, object, readProviderJson, retryAfter } from './provider.ts'

const intradayFrames = [
  { frame: '15m', parts: 1 }, { frame: '30m', parts: 2 },
  { frame: '1h', parts: 4 }, { frame: '4h', parts: 16 },
] as const
const scopes = {
  intraday: { source: 'DataCedar', batchSize: dataCedarBatchSize, cacheMs: 60_000, timeout: 125_000 },
  weekly: { source: 'Bürküt', batchSize: 5, cacheMs: 60 * 60_000, timeout: 180_000 },
} as const
const recentWindow = 6 * 86_400_000
const maxPayload = 512 * 1024
const requestTimeout = 15_000
const weekUrl = 'https://api.burkutportfoy.com/api/public/v1/stocks/history'
type Series = Partial<Record<MarketCandleFrame, MarketCandle[]>>

function weeklyBarsUrl(symbols: string[]) {
  const url = new URL(weekUrl)
  url.search = new URLSearchParams({ symbols: symbols.join(','), days: '30', interval: '1wk' }).toString()
  return url
}

function readIntraday(input: unknown, symbol: string, from: number, through: number, series: Series) {
  if (!Array.isArray(input)) return
  const bars = new Map<number, NonNullable<ReturnType<typeof readDataCedarBar>>>()
  const seen = new Set<number>()
  for (const value of input) {
    const row = readDataCedarBar(value, 'bist:' + symbol, from, through)
    if (!row) continue
    if (seen.has(row.start)) bars.delete(row.start)
    else bars.set(row.start, row)
    seen.add(row.start)
  }
  const sessionStart = new Map<string, number>()
  const starts = [...bars.keys()].sort((a, b) => b - a).flatMap(start => {
    const day = localDay(start)
    let open = sessionStart.get(day)
    if (open === undefined) {
      // BIST continuous trading starts at 10:00 Istanbul time.
      open = Date.parse(day + 'T10:00:00+03:00')
      sessionStart.set(day, open)
    }
    const index = (start - open) / intradayCandleMs
    return index >= 0 && index < 32 ? [{ start, index }] : []
  })

  for (const { frame, parts } of intradayFrames) {
    for (const { start, index } of starts) {
      if (index % parts !== 0 || index + parts > 32) continue
      const bucket = Array.from({ length: parts }, (_, part) => bars.get(start + part * intradayCandleMs))
      if (bucket.some(bar => !bar)) continue
      const merged = combineOhlcv(bucket.filter(bar => bar !== undefined))
      if (!merged) continue
      const rows = series[frame] ??= []
      rows.push({ symbol, start: iso(start), ...merged })
      break
    }
  }
}

function readWeekly(input: unknown, symbol: string, through: number, series: Series) {
  if (!Array.isArray(input)) return
  const today = localDay(through)
  const weeks = new Map<string, MarketCandle>()
  const seen = new Set<string>()
  for (const value of input) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const { date, open, high, low, close, shareVolume, finalized } = value
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      shiftDay(date, 0) !== date || date > today || finalized === false ||
      !validEodPrice(open) || !validEodPrice(high) || !validEodPrice(low) || !validEodPrice(close) ||
      high < Math.max(open, close) || low > Math.min(open, close)) continue
    const start = monday(date)
    if (Date.parse(shiftDay(start, 4) + 'T18:15:00+03:00') > through) continue
    if (seen.has(start)) weeks.delete(start)
    else weeks.set(start, {
      symbol, start, open, high, low, close,
      volume: Number.isSafeInteger(shareVolume) && shareVolume >= 0 ? shareVolume : null,
    })
    seen.add(start)
  }
  const latest = [...weeks.keys()].sort().at(-1)
  if (latest) (series['1w'] ??= []).push(weeks.get(latest)!)
}

export function summarize(rows: MarketCandle[], members: string[] = bist100PilotSymbols): MarketCandleFrameResult {
  const start = rows.reduce<string | null>((latest, row) => !latest || row.start > latest ? row.start : latest, null)
  const comparable = rows.filter(row => row.start === start).sort((a, b) => a.symbol.localeCompare(b.symbol))
  const found = new Set(comparable.map(row => row.symbol))
  return { start, rows: comparable, missing: members.filter(symbol => !found.has(symbol)) }
}

function emptyReport(scope: MarketCandleScope, status: MarketCandleStatus): MarketCandleReport {
  return {
    source: scopes[scope].source, status, checked: 0, total: bist100PilotSymbols.length,
    referenceDate: bist100PilotDate, fetchedAt: null, frames: {},
  }
}

interface MarketSource {
  key(): string | undefined
  request: typeof fetch
}

export function startMarketCandles(sources: Record<MarketCandleScope, MarketSource>, clock = Date.now) {
  const cache = new Map<MarketCandleScope, { key: string; until: number; report: MarketCandleReport }>()
  const pending = new Map<MarketCandleScope, { key: string; promise: Promise<MarketCandleReport> }>()

  async function scan(scope: MarketCandleScope, key: string, through: number): Promise<MarketCandleReport> {
    const { batchSize, timeout } = scopes[scope]
    const report = emptyReport(scope, 'READY')
    const series: Series = {}
    const from = through - recentWindow
    const signal = AbortSignal.timeout(timeout)
    const queue: string[][] = []
    for (let offset = 0; offset < bist100PilotSymbols.length; offset += batchSize) {
      queue.push(bist100PilotSymbols.slice(offset, offset + batchSize))
    }

    try {
      while (queue.length) {
        signal.throwIfAborted()
        const symbols = queue.shift()!
        const url = scope === 'weekly' ? weeklyBarsUrl(symbols) : dataCedarBarsUrl(symbols, from, through, 500)
        const response = await sources[scope].request(url, {
          headers: { 'X-API-Key': key, Accept: 'application/json' },
          redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(requestTimeout)]),
        })
        if (scope === 'intraday' && response.status === 404) {
          const { error } = object(await readProviderJson(response, maxPayload))
          if (error && typeof error === 'object' && 'code' in error && error.code === 'SYMBOL_NOT_FOUND') {
            if (symbols.length === 1) report.checked++
            else queue.unshift(...symbols.map(symbol => [symbol]))
            continue
          }
          report.status = 'SOURCE_UNAVAILABLE'
          break
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => {})
          if (response.status === 429) {
            report.status = 'RATE_LIMITED'
            report.retryAt = retryAfter(response.headers.get('Retry-After'), clock())
          } else report.status = [401, 402, 403].includes(response.status) ? 'ACCESS_DENIED' : 'SOURCE_UNAVAILABLE'
          break
        }
        const data = object(object(await readProviderJson(response, maxPayload)).data)
        if (scope === 'weekly') {
          if (data.currency !== 'TRY' || data.interval !== '1wk') throw new DataFailure('SCHEMA_ERROR')
          const results = object(data.results)
          for (const symbol of symbols) readWeekly(results[symbol], symbol, through, series)
        } else {
          for (const symbol of symbols) readIntraday(data['bist:' + symbol], symbol, from, through, series)
        }
        report.checked += symbols.length
      }
    } catch (error) {
      report.status = error instanceof DataFailure ? 'SCHEMA_ERROR' : 'SOURCE_UNAVAILABLE'
    }

    const frames = scope === 'weekly' ? ['1w'] as const : intradayFrames.map(item => item.frame)
    for (const frame of frames) report.frames[frame] = summarize(series[frame] ?? [])
    if (report.status === 'READY') {
      if (!frames.some(frame => report.frames[frame]!.rows.length)) report.status = 'NO_DATA'
      else if (frames.some(frame => report.frames[frame]!.missing.length)) report.status = 'PARTIAL'
    }
    report.fetchedAt = iso(clock())
    return report
  }

  function read(scope: MarketCandleScope): MarketCandleReport | Promise<MarketCandleReport> {
    const key = sources[scope].key()?.trim()
    if (!key) return emptyReport(scope, 'SOURCE_NOT_CONFIGURED')
    const validKey = scope === 'intraday' ? validDataCedarKey(key) : validBurkutKey(key)
    if (!validKey) return emptyReport(scope, 'ACCESS_UNVERIFIED')
    const now = clock()
    const current = pending.get(scope)
    if (current?.key === key) return current.promise
    const cached = cache.get(scope)
    if (cached?.key === key && cached.until > now) return cached.report
    const promise = scan(scope, key, now).then(report => {
      if (pending.get(scope)?.promise === promise) {
        const cacheMs = report.status === 'READY' || report.status === 'PARTIAL' ? scopes[scope].cacheMs : 30_000
        cache.set(scope, { key, report, until: report.retryAt ? Date.parse(report.retryAt) : clock() + cacheMs })
      }
      return report
    }).finally(() => {
      if (pending.get(scope)?.promise === promise) pending.delete(scope)
    })
    pending.set(scope, { key, promise })
    return promise
  }
  return { read }
}

export async function serveMarketCandles(request: IncomingMessage, response: ServerResponse, runtime: ReturnType<typeof startMarketCandles>) {
  if (request.url?.split('?')[0] !== marketCandlesPath) return false
  response.setHeader('Cache-Control', 'no-store')
  if (!uiRequest(request)) {
    response.writeHead(403).end()
  } else if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end()
  } else {
    const scope = new URL(request.url, 'http://localhost').searchParams.get('scope')
    if (scope !== 'intraday' && scope !== 'weekly') response.writeHead(400).end()
    else {
      const body = request.method === 'HEAD' ? undefined : JSON.stringify(await runtime.read(scope))
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(body)
    }
  }
  return true
}
