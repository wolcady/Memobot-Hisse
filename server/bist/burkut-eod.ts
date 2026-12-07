import type { IncomingMessage, ServerResponse } from 'node:http'
import { eodMarketPath } from '../../shared/eod-prices.ts'
import type { EodMarket, EodMarketRow, EodPricesStatus } from '../../shared/eod-prices.ts'
import { uiRequest } from '../ui-request.ts'
import { bist100PilotDate, bist100PilotSymbols } from '../../shared/bist100.ts'
import { localDay, shiftDay } from './calendar.ts'
import { validCandlePrice } from './candles.ts'
import { object, readProviderJson, retryAfter, validSymbol } from './provider.ts'

const snapshotUrl = 'https://api.burkutportfoy.com/api/public/v1/stocks/eod?assetClass=STOCK'
const maxPayload = 2 * 1024 * 1024
const cacheMs = 60 * 60_000
const failureCacheMs = 5 * 60_000
const empty = (status: EodPricesStatus): EodMarket => ({ status, rows: [] })

export const validBurkutKey = (key?: string): key is string =>
  typeof key === 'string' && /^bk_(?:live|test)_[A-Za-z0-9_-]{1,200}$/.test(key)

function readSnapshot(payload: unknown, today: string): EodMarket {
  const envelope = object(payload)
  const snapshot = Object.hasOwn(envelope, 'data') ? object(envelope.data) : envelope
  const { tradeDate, date: legacyDate, stocks, finalized } = snapshot
  if (tradeDate !== undefined && legacyDate !== undefined && tradeDate !== legacyDate) return empty('SCHEMA_ERROR')
  const date = tradeDate ?? legacyDate
  if (finalized === false) return empty('NO_DATA')
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    date > today || shiftDay(date, 0) !== date || !Array.isArray(stocks) || stocks.length > 5_000) {
    return empty('SCHEMA_ERROR')
  }
  const prices = new Map<string, EodMarketRow>()
  const seen = new Set<string>()
  for (const raw of stocks) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const { symbol, open, high, low, close, shareVolume } = raw
    if (!validSymbol(symbol)) continue
    if (seen.has(symbol)) {
      prices.delete(symbol)
      continue
    }
    seen.add(symbol)
    if (raw.finalized === false || (raw.date !== undefined && raw.date !== date) ||
      (raw.tradeDate !== undefined && raw.tradeDate !== date) ||
      !validCandlePrice(open) || !validCandlePrice(high) || !validCandlePrice(low) || !validCandlePrice(close) ||
      high < Math.max(open, close) || low > Math.min(open, close)) continue
    prices.set(symbol, {
      symbol, open, high, low, close,
      shareVolume: Number.isSafeInteger(shareVolume) && shareVolume >= 0 ? shareVolume : null,
    })
  }
  if (!prices.size) return empty(stocks.length ? 'SCHEMA_ERROR' : 'NO_DATA')
  const missing = bist100PilotSymbols.filter(symbol => !prices.has(symbol))
  const shares = bist100PilotSymbols.filter(symbol => prices.get(symbol)?.shareVolume != null).length
  return {
    status: date < shiftDay(today, -7) ? 'STALE' : 'READY',
    date,
    rows: [...prices.values()].sort((a, b) => a.symbol.localeCompare(b.symbol)),
    coverage: {
      referenceDate: bist100PilotDate, total: bist100PilotSymbols.length,
      prices: bist100PilotSymbols.length - missing.length, shares, missing,
    },
  }
}

export function startBurkutEod(getKey: () => string | undefined, fetcher = fetch, clock = Date.now) {
  let cached: { key: string; until: number; data: EodMarket } | undefined
  let pending: { key: string; request: Promise<EodMarket> } | undefined

  async function request(key: string, now: number): Promise<EodMarket> {
    let response: Response
    try {
      response = await fetcher(snapshotUrl, {
        headers: { Accept: 'application/json', 'X-API-Key': key },
        redirect: 'error', signal: AbortSignal.timeout(9_000),
      })
    } catch { return empty('SOURCE_UNAVAILABLE') }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      if (response.status === 429) return { ...empty('RATE_LIMITED'), retryAt: retryAfter(response.headers.get('Retry-After'), now) }
      if ([401, 402, 403].includes(response.status)) return empty('ACCESS_DENIED')
      return empty(response.status === 404 ? 'NO_DATA' : 'SOURCE_UNAVAILABLE')
    }
    try {
      return readSnapshot(await readProviderJson(response, maxPayload), localDay(now))
    } catch { return empty('SCHEMA_ERROR') }
  }

  function read(): EodMarket | Promise<EodMarket> {
    const key = getKey()?.trim()
    if (!key) return empty('SOURCE_NOT_CONFIGURED')
    if (!validBurkutKey(key)) return empty('ACCESS_UNVERIFIED')
    const now = clock()
    if (pending?.key === key) return pending.request
    if (cached?.key === key && cached.until > now) return cached.data
    const current = request(key, now).then(data => {
      if (pending?.request === current) {
        const duration = data.status === 'READY' || data.status === 'STALE' ? cacheMs : failureCacheMs
        cached = { key, data, until: data.retryAt ? Date.parse(data.retryAt) : now + duration }
      }
      return data
    }).finally(() => {
      if (pending?.request === current) pending = undefined
    })
    pending = { key, request: current }
    return current
  }
  return { read }
}

export async function serveBurkutEod(request: IncomingMessage, response: ServerResponse, runtime: ReturnType<typeof startBurkutEod>) {
  if (request.url?.split('?')[0] !== eodMarketPath) return false
  response.setHeader('Cache-Control', 'no-store')
  if (!uiRequest(request)) {
    response.writeHead(403).end()
  } else if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end()
  } else {
    response.setHeader('Content-Type', 'application/json; charset=utf-8')
    response.end(request.method === 'HEAD' ? undefined : JSON.stringify(await runtime.read()))
  }
  return true
}
