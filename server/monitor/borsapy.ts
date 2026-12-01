import { pythonWorker } from '../bist/borsapy.ts'
import type { BorsapyWorker } from '../bist/borsapy.ts'
import { iso } from '../bist/calendar.ts'
import { validSymbol } from '../bist/provider.ts'
import { FeedFailure } from './source.ts'
import type { DailyBar, FundamentalSnapshot, MonitorSource } from './source.ts'

export const borsapyDelayMinutes = 15

export function borsapyMonitorSource(
  env: Record<string, string | undefined>, worker: BorsapyWorker = pythonWorker(env), clock = Date.now,
): MonitorSource {
  const pauses = new Map<string, number>()
  async function read(request: Parameters<BorsapyWorker>[0], signal: AbortSignal) {
    const source = ['monitor-daily', 'monitor-quotes'].includes(request.view) ? 'price' : request.view
    const pausedUntil = pauses.get(source) ?? 0
    signal.throwIfAborted()
    if (pausedUntil > clock()) throw new FeedFailure('RATE_LIMITED', iso(pausedUntil))
    const result = await worker(request, signal)
    signal.throwIfAborted()
    if (result.status === 'READY' || result.status === 'NO_DATA') return result
    if (result.status === 'RUNTIME_MISSING') throw new FeedFailure('SOURCE_REQUIRED')
    if (result.status === 'RATE_LIMITED') {
      const until = clock() + 5 * 60_000
      pauses.set(source, until)
      throw new FeedFailure('RATE_LIMITED', iso(until))
    }
    if (result.status === 'ACCESS_DENIED') throw new FeedFailure('ACCESS_DENIED', iso(clock() + 30 * 60_000))
    throw new FeedFailure('SOURCE_UNAVAILABLE')
  }

  return {
    async connect(signal) {
      signal.throwIfAborted()
      return {
        delayMinutes: borsapyDelayMinutes,
        async symbols(signal) {
          const { members, names, banks, insurers } = await read({ view: 'monitor-catalog' }, signal)
          if (!Array.isArray(members) || members.length !== 100 || new Set(members).size !== 100 ||
            !members.every(symbol => validSymbol(symbol) && typeof names?.[symbol] === 'string' && names[symbol].trim())) {
            throw new FeedFailure('SOURCE_UNAVAILABLE')
          }
          return members.map(symbol => ({ symbol, name: names![symbol], indexes: [
            'XU100', ...(banks?.includes(symbol) ? ['XBANK'] : []), ...(insurers?.includes(symbol) ? ['XSGRT'] : []),
          ] }))
        },
        async daily(symbols, through, limit, signal) {
          if (!symbols.length) return new Map()
          const { series } = await read({ view: 'monitor-daily', symbols, through, limit }, signal)
          const daily = new Map<string, DailyBar[]>()
          for (const symbol of symbols) {
            const bars = series?.[symbol]
            if (!Array.isArray(bars) || !bars.length) continue
            const rows = bars.filter(row => row.symbol === symbol && /^\d{4}-\d{2}-\d{2}$/.test(row.start) && row.start <= through)
            if (rows.length) daily.set(symbol, rows.map(({ start, open, high, low, close, volume }) =>
              ({ date: start, open, high, low, close, volume })))
          }
          return daily
        },
        async fundamentals(instruments, signal) {
          if (!instruments.length) return new Map()
          const symbols = instruments.map(row => row.symbol)
          const regulated = instruments.filter(row => row.indexes.some(index => index === 'XBANK' || index === 'XSGRT'))
            .map(row => row.symbol)
          const { snapshots } = await read({ view: 'monitor-financials', symbols, regulated }, signal)
          const financials = new Map<string, FundamentalSnapshot>()
          for (const symbol of symbols) {
            const snapshot = snapshots?.[symbol]
            if (snapshot && typeof snapshot.finance === 'boolean') financials.set(symbol, snapshot)
          }
          return financials
        },
        async quotes(symbols, signal) {
          if (!symbols.length) return []
          const { quotes } = await read({ view: 'monitor-quotes', symbols }, signal)
          const requested = new Set(symbols)
          return (quotes ?? []).filter(row => requested.has(row.symbol) && Number.isFinite(row.price) && row.price > 0 &&
            Number.isFinite(Date.parse(row.priceAt)))
        },
      }
    },
  }
}
