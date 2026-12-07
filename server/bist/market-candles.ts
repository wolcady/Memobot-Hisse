import type { IncomingMessage, ServerResponse } from 'node:http'
import { bist100PilotDate, bist100PilotSymbols } from '../../shared/bist100.ts'
import { marketCandlesPath } from '../../shared/market-candles.ts'
import type {
  MarketCandle, MarketCandleFrameResult, MarketCandleReport, MarketCandleStatus,
} from '../../shared/market-candles.ts'
import { uiRequest } from '../ui-request.ts'
import { validBurkutKey } from './burkut-eod.ts'
import { iso, localDay, monday, shiftDay } from './calendar.ts'
import { validCandlePrice } from './candles.ts'
import { DataFailure, object, readProviderJson, retryAfter } from './provider.ts'

const batchSize = 5
const cacheMs = 60 * 60_000
const timeout = 180_000
const maxPayload = 512 * 1024
const requestTimeout = 15_000
const weekUrl = 'https://api.burkutportfoy.com/api/public/v1/stocks/history'

function weeklyBarsUrl(symbols: string[]) {
  const url = new URL(weekUrl)
  url.search = new URLSearchParams({ symbols: symbols.join(','), days: '30', interval: '1wk' }).toString()
  return url
}

function readWeekly(input: unknown, symbol: string, through: number) {
  if (!Array.isArray(input)) return
  const today = localDay(through)
  const weeks = new Map<string, MarketCandle>()
  const seen = new Set<string>()
  for (const value of input) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const { date, open, high, low, close, shareVolume, finalized } = value
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      shiftDay(date, 0) !== date || date > today || finalized === false ||
      !validCandlePrice(open) || !validCandlePrice(high) || !validCandlePrice(low) || !validCandlePrice(close) ||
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
  return latest ? weeks.get(latest) : undefined
}

export function summarize(rows: MarketCandle[], members: string[] = bist100PilotSymbols): MarketCandleFrameResult {
  const start = rows.reduce<string | null>((latest, row) => !latest || row.start > latest ? row.start : latest, null)
  const comparable = rows.filter(row => row.start === start).sort((a, b) => a.symbol.localeCompare(b.symbol))
  const found = new Set(comparable.map(row => row.symbol))
  return { start, rows: comparable, missing: members.filter(symbol => !found.has(symbol)) }
}

function emptyReport(status: MarketCandleStatus): MarketCandleReport {
  return {
    source: 'Bürküt', status, checked: 0, total: bist100PilotSymbols.length,
    referenceDate: bist100PilotDate, fetchedAt: null, frames: {},
  }
}

interface MarketSource {
  key(): string | undefined
  request: typeof fetch
}

export function startMarketCandles(source: MarketSource, clock = Date.now) {
  let cache: { key: string; until: number; report: MarketCandleReport } | undefined
  let pending: { key: string; promise: Promise<MarketCandleReport> } | undefined

  async function scan(key: string, through: number): Promise<MarketCandleReport> {
    const report = emptyReport('READY')
    const rows: MarketCandle[] = []
    const signal = AbortSignal.timeout(timeout)
    const queue: string[][] = []
    for (let offset = 0; offset < bist100PilotSymbols.length; offset += batchSize) {
      queue.push(bist100PilotSymbols.slice(offset, offset + batchSize))
    }

    try {
      while (queue.length) {
        signal.throwIfAborted()
        const symbols = queue.shift()!
        const response = await source.request(weeklyBarsUrl(symbols), {
          headers: { 'X-API-Key': key, Accept: 'application/json' },
          redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(requestTimeout)]),
        })
        if (!response.ok) {
          await response.body?.cancel().catch(() => {})
          if (response.status === 429) {
            report.status = 'RATE_LIMITED'
            report.retryAt = retryAfter(response.headers.get('Retry-After'), clock())
          } else report.status = [401, 402, 403].includes(response.status) ? 'ACCESS_DENIED' : 'SOURCE_UNAVAILABLE'
          break
        }
        const data = object(object(await readProviderJson(response, maxPayload)).data)
        if (data.currency !== 'TRY' || data.interval !== '1wk') throw new DataFailure('SCHEMA_ERROR')
        const results = object(data.results)
        for (const symbol of symbols) {
          const row = readWeekly(results[symbol], symbol, through)
          if (row) rows.push(row)
        }
        report.checked += symbols.length
      }
    } catch (error) {
      report.status = error instanceof DataFailure ? 'SCHEMA_ERROR' : 'SOURCE_UNAVAILABLE'
    }

    const result = summarize(rows)
    report.frames['1w'] = result
    if (report.status === 'READY') {
      if (!result.rows.length) report.status = 'NO_DATA'
      else if (result.missing.length) report.status = 'PARTIAL'
    }
    report.fetchedAt = iso(clock())
    return report
  }

  function read(): MarketCandleReport | Promise<MarketCandleReport> {
    const key = source.key()?.trim()
    if (!key) return emptyReport('SOURCE_NOT_CONFIGURED')
    if (!validBurkutKey(key)) return emptyReport('ACCESS_UNVERIFIED')
    const now = clock()
    if (pending?.key === key) return pending.promise
    if (cache?.key === key && cache.until > now) return cache.report
    const promise = scan(key, now).then(report => {
      if (pending?.promise === promise) {
        const ttl = report.status === 'READY' || report.status === 'PARTIAL' ? cacheMs : 30_000
        cache = { key, report, until: report.retryAt ? Date.parse(report.retryAt) : clock() + ttl }
      }
      return report
    }).finally(() => {
      if (pending?.promise === promise) pending = undefined
    })
    pending = { key, promise }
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
    if (scope !== 'weekly') response.writeHead(400).end()
    else {
      const body = request.method === 'HEAD' ? undefined : JSON.stringify(await runtime.read())
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(body)
    }
  }
  return true
}
