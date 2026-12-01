import { setTimeout as wait } from 'node:timers/promises'
import type { ConnectionTest } from '../../shared/connections.ts'
import { bist100PilotDate, bist100PilotSymbols } from '../../shared/bist100.ts'
import { iso, localDay } from './calendar.ts'
import { DataFailure, object, readProviderJson, retryAfter } from './provider.ts'

const barsUrl = 'https://api.datacedar.com/v3/stocks/bars'
export const dataCedarBatchSize = 3
export const intradayCandleMs = 15 * 60_000
const recentDaysMs = 6 * 86_400_000
const maxResponseBytes = 128 * 1024
const istanbulTime = new Intl.DateTimeFormat('tr-TR', {
  timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const turkishDate = (date: string) => date.split('-').reverse().join('.')

export const validDataCedarKey = (value?: string): value is string =>
  Boolean(value && /^[\x21-\x7e]{1,512}$/.test(value))

export function dataCedarBarsUrl(symbols: string[], from: number, through: number, limit: number) {
  const url = new URL(barsUrl)
  url.search = new URLSearchParams({
    symbols: symbols.map(symbol => 'bist:' + symbol).join(','),
    timeframe: '15m', from: iso(from), to: iso(through - intradayCandleMs), limit: String(limit), order: 'desc',
  }).toString()
  return url
}

export function readDataCedarBar(candle: unknown, sid: string, from: number, through: number) {
  if (!candle || typeof candle !== 'object' || Array.isArray(candle)) return undefined
  const { sid: id, ts_ms, open, high, low, close, volume } = candle as Record<string, unknown>
  if (id !== sid || typeof ts_ms !== 'string' || !/^\d{13}$/.test(ts_ms)) return undefined
  const start = Number(ts_ms)
  const shares = typeof volume === 'string' && /^\d+$/.test(volume) ? Number(volume) : volume
  if (start < from || start + intradayCandleMs > through || start % intradayCandleMs !== 0 ||
    typeof open !== 'number' || typeof high !== 'number' || typeof low !== 'number' || typeof close !== 'number' ||
    ![open, high, low, close].every(price => Number.isFinite(price) && price > 0) ||
    low > Math.min(open, close) || high < Math.max(open, close) ||
    typeof shares !== 'number' || !Number.isSafeInteger(shares) || shares < 0) return undefined
  return { start, open, high, low, close, volume: shares }
}

function latestCandleEnd(series: unknown, sid: string, from: number, through: number) {
  if (!Array.isArray(series)) return undefined
  let latest: number | undefined
  for (const input of series) {
    const bar = readDataCedarBar(input, sid, from, through)
    if (!bar || bar.volume === 0) continue
    const end = bar.start + intradayCandleMs
    if (latest === undefined || end > latest) latest = end
  }
  return latest
}

interface CoverageOptions {
  request?: typeof fetch
  clock?: () => number
  pause?: (signal: AbortSignal) => Promise<void>
  signal?: AbortSignal
}

export async function testDataCedarConnection(apiKey: string, options: CoverageOptions = {}): Promise<ConnectionTest> {
  const { request = fetch, clock = Date.now, pause = signal => wait(1_100, undefined, { signal }) } = options
  const testDeadline = AbortSignal.timeout(85_000)
  const signal = options.signal ? AbortSignal.any([testDeadline, options.signal]) : testDeadline
  const through = clock()
  const from = through - recentDaysMs
  const queue: string[][] = []
  for (let index = 0; index < bist100PilotSymbols.length; index += dataCedarBatchSize) {
    queue.push(bist100PilotSymbols.slice(index, index + dataCedarBatchSize))
  }

  const checked = new Set<string>()
  const latest = new Map<string, number>()
  let interruption: string | undefined
  let retryAt: string | undefined
  let requests = 0

  try {
    while (queue.length) {
      const symbols = queue.shift()!
      if (requests) await pause(signal)
      signal.throwIfAborted()
      const url = dataCedarBarsUrl(symbols, from, through, 4)
      requests++
      const response = await request(url, {
        headers: { 'X-API-Key': apiKey, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
      })
      if (response.status === 404) {
        const error = object(object(await readProviderJson(response, maxResponseBytes)).error)
        if (error.code === 'SYMBOL_NOT_FOUND') {
          if (symbols.length === 1) checked.add(symbols[0])
          else queue.unshift(...symbols.map(symbol => [symbol]))
          continue
        }
        interruption = 'DataCedar BIST mumlarına erişim sağlamadı (HTTP 404).'
        break
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        if (response.status === 429) {
          retryAt = retryAfter(response.headers.get('Retry-After'), clock())
          interruption = 'DataCedar istek sınırına ulaşıldı. En erken ' + istanbulTime.format(Date.parse(retryAt)) + ' TSİ’de yeniden dene.'
        } else if (response.status === 401) {
          interruption = 'DataCedar anahtarı kabul edilmedi. Hesabındaki API anahtarını kontrol et.'
        } else {
          interruption = 'DataCedar isteği reddetti (HTTP ' + response.status + ').'
        }
        break
      }
      const data = object(object(await readProviderJson(response, maxResponseBytes)).data)
      for (const symbol of symbols) {
        const sid = 'bist:' + symbol
        const end = latestCandleEnd(data[sid], sid, from, through)
        checked.add(symbol)
        if (end !== undefined) latest.set(symbol, end)
      }
    }
  } catch (error) {
    interruption = error instanceof DataFailure
      ? 'DataCedar geçersiz yanıt döndürdü.'
      : 'DataCedar sorgusu kesildi veya zaman aşımına uğradı.'
  }

  const newest = Math.max(...latest.values())
  const day = latest.size ? localDay(newest) : undefined
  const sameDay = [...latest.values()].filter(time => localDay(time) === day)
  const total = bist100PilotSymbols.length
  const missing = [...checked].filter(symbol => !latest.has(symbol))
  const older = [...latest].filter(([, time]) => localDay(time) !== day).map(([symbol]) => symbol)
  const report = [
    'BIST 100 · ' + turkishDate(bist100PilotDate) + ' bileşen listesi.',
    checked.size + '/' + total + ' hisse kontrol edildi.',
  ]
  if (day) {
    const first = istanbulTime.format(Math.min(...sameDay))
    const last = istanbulTime.format(newest)
    report.push(turkishDate(day) + ' oturumunda ' + sameDay.length + '/' + total +
      ' hissede süresi dolmuş 15 dakikalık OHLCV örneği var. Son mum kapanış saatleri ' +
      (first === last ? last : first + '–' + last) + ' TSİ.')
  } else {
    report.push('Geçerli 15 dakikalık OHLCV örneği bulunamadı.')
  }
  if (missing.length) report.push('Geçerli mum bulunamayan hisseler. ' + missing.join(', ') + '.')
  if (older.length) report.push('Son mumu daha eski oturumdan olan hisseler. ' + older.join(', ') + '.')
  if (interruption) report.push(interruption)
  return { ok: sameDay.length === total && !interruption, checkedAt: iso(clock()), message: report.join(' '), retryAt }
}
