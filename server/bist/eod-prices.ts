import type { IncomingMessage, ServerResponse } from 'node:http'
import { eodPricesPath } from '../../shared/eod-prices.ts'
import type { EodPrice, EodPrices, EodPricesStatus } from '../../shared/eod-prices.ts'
import { iso, localDay, shiftDay } from './calendar.ts'
import { object, retryAfter, validSymbol } from './provider.ts'

const cacheMs = 60 * 60_000
const dailyRequestLimit = 8
const maxBodyBytes = 512_000
const keyPattern = /^[A-Za-z0-9._-]{4,150}$/
const urlBase = 'https://eodhd.com/api/eod/'

export function validEodPrice(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1e9
}

function readRows(data: unknown, start: string, end: string): EodPrice[] {
  if (!Array.isArray(data) || data.length > 400) throw new Error()
  const seen = new Set<string>()
  const rows = data.map((entry) => {
    const { date, open, high, low, close, volume, adjusted_close: adjustedClose } = object(entry)
    if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date) || date < start || date > end ||
      shiftDay(date, 0) !== date || seen.has(date) || !validEodPrice(open) || !validEodPrice(high) || !validEodPrice(low) || !validEodPrice(close) ||
      low > Math.min(open, close) || high < Math.max(open, close) || typeof volume !== 'number' ||
      !Number.isSafeInteger(volume) || volume < 0 || (adjustedClose != null && !validEodPrice(adjustedClose))) throw new Error()
    seen.add(date)
    return { date, open, high, low, close, volume, adjustedClose: adjustedClose ?? null } satisfies EodPrice
  })
  return rows.sort((a, b) => b.date.localeCompare(a.date))
}

async function readLimited(response: Response): Promise<unknown> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error()
  try {
    const chunks: Uint8Array[] = []
    let bytes = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxBodyBytes) throw new Error()
      chunks.push(value)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

const initial = (symbol: string, status: EodPricesStatus = 'SOURCE_NOT_CONFIGURED'): EodPrices =>
  ({ provider: 'EODHD', symbol, status, rows: [], checkedAt: null, fetchedAt: null, retryAt: null })

export function validEodToken(token: unknown): token is string {
  return typeof token === 'string' && keyPattern.test(token)
}

export function startEodPrices(env: Record<string, string | undefined>, fetcher = fetch, clock = Date.now) {
  const key = env.BIST_EODHD_API_KEY?.trim()
  const cache = new Map<string, { accessAt: number; value: EodPrices }>()
  const running = new Map<string, Promise<EodPrices>>()
  let day = ''
  let spent = 0
  let pauseUntil = 0
  let pauseCause: EodPricesStatus = 'RATE_LIMITED'

  function blocked(symbol: string, status: EodPricesStatus, previous: EodPrices | undefined, now: number, retry?: number) {
    return { ...(previous ?? initial(symbol)), status, checkedAt: iso(now), retryAt: retry ? iso(retry) : null } satisfies EodPrices
  }

  async function request(symbol: string, apiKey: string, previous: EodPrices | undefined, now: number, today: string) {
    const end = shiftDay(today, -1)
    const start = shiftDay(today, -365)
    const url = new URL(symbol + '.IS', urlBase)
    url.searchParams.set('api_token', apiKey)
    url.searchParams.set('period', 'd')
    url.searchParams.set('from', start)
    url.searchParams.set('to', end)
    url.searchParams.set('fmt', 'json')
    let reply: Response
    try {
      reply = await fetcher(url, { signal: AbortSignal.timeout(9_000), redirect: 'error', headers: { Accept: 'application/json' } })
    } catch {
      return blocked(symbol, 'SOURCE_UNAVAILABLE', previous, now)
    }
    if (!reply.ok) {
      await reply.body?.cancel().catch(() => {})
      if (reply.status === 401 || reply.status === 402 || reply.status === 403 || reply.status === 429) {
        const limited = reply.status === 429
        pauseUntil = limited ? Date.parse(retryAfter(reply.headers.get('Retry-After'), now)) : now + 5 * 60_000
        pauseCause = limited ? 'RATE_LIMITED' : 'ACCESS_DENIED'
        return blocked(symbol, pauseCause, previous, now, pauseUntil)
      }
      return blocked(symbol, reply.status === 404 ? 'NO_DATA' : 'SOURCE_UNAVAILABLE', previous, now)
    }
    try {
      const rows = readRows(await readLimited(reply), start, end)
      if (!rows.length) return blocked(symbol, 'NO_DATA', previous, now)
      const status = rows[0].date < shiftDay(today, -7) ? 'STALE' : 'READY'
      return { ...initial(symbol, status), rows, checkedAt: iso(now), fetchedAt: iso(clock()) }
    } catch {
      return blocked(symbol, 'SCHEMA_ERROR', previous, now)
    }
  }

  async function read(symbol: string): Promise<EodPrices> {
    if (!validSymbol(symbol)) throw new Error('Invalid symbol')
    if (!key) return initial(symbol)
    if (!validEodToken(key)) return initial(symbol, 'ACCESS_UNVERIFIED')
    const active = running.get(symbol)
    if (active) return active
    const now = clock()
    const today = localDay(now)
    if (today !== day) { day = today; spent = 0 }
    const current = cache.get(symbol)
    if (current && now < current.accessAt) return current.value
    if (pauseUntil > now) return blocked(symbol, pauseCause, current?.value, now, pauseUntil)
    if (spent >= dailyRequestLimit) return blocked(symbol, 'RATE_LIMITED', current?.value, now)
    spent++
    const pending = request(symbol, key, current?.value, now, today).then((value) => {
      const duration = value.status === 'READY' || value.status === 'STALE' ? cacheMs : 5 * 60_000
      if (cache.size >= 40 && !cache.has(symbol)) cache.delete(cache.keys().next().value!)
      cache.set(symbol, { value, accessAt: now + duration })
      return value
    }).finally(() => running.delete(symbol))
    running.set(symbol, pending)
    return pending
  }

  return { read }
}

export async function serveEodPrices(request: IncomingMessage, response: ServerResponse, runtime: ReturnType<typeof startEodPrices>) {
  if (request.url?.split('?')[0] !== eodPricesPath) return false
  response.setHeader('Cache-Control', 'no-store')
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return true
  }
  const symbol = new URL(request.url, 'http://localhost').searchParams.get('symbol')
  if (!validSymbol(symbol)) {
    response.writeHead(400).end()
    return true
  }
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  if (request.method === 'HEAD') { response.end(); return true }
  try {
    response.end(JSON.stringify(await runtime.read(symbol)))
  } catch {
    response.writeHead(503).end(JSON.stringify(initial(symbol, 'SOURCE_UNAVAILABLE')))
  }
  return true
}
