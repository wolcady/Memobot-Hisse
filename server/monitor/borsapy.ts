import { pythonWorker } from '../bist/borsapy.ts'
import type { BorsapyWorker } from '../bist/borsapy.ts'
import { iso } from '../bist/calendar.ts'
import { validSymbol } from '../bist/provider.ts'
import { FeedFailure } from './source.ts'
import type { DailyBar, FundamentalSnapshot, MonitorSource } from './source.ts'

type BatchRequest = Extract<Parameters<BorsapyWorker>[0], { symbols: string[] }>
type WorkerOutput = Awaited<ReturnType<BorsapyWorker>>
// Reserve time in the 14-minute tick for each stage and the report.
export const financialBatches = { size: 50, parallel: 4, budget: 390_000 }
// Tüm evren (25.12.2026 ölçümünde 575 sembol) 6 grup eder. İki işçiyle 3 tur gerekir ve 240 sn
// bütçeye sığmaz, her döngü PARTIAL kalırdı. Dört işçiyle 2 tur olur. Bütçe ve 14 dakikalık tick
// payı değişmez; eşzamanlı işçi tavanı da aşılmaz, çünkü aşamalar sırayla koşar ve finansal
// aşaması zaten parallel: 4 kullanır.
export const dailyBatches = { size: 100, parallel: 4, budget: 240_000 }
export const quoteBatches = { size: 100, parallel: 2, budget: 120_000 }

export const borsapyDelayMinutes = 15

export function borsapyMonitorSource(
  env: Record<string, string | undefined>, worker: BorsapyWorker = pythonWorker(env), clock = Date.now,
): MonitorSource {
  const pauses = new Map<string, number>()
  async function read(request: Parameters<BorsapyWorker>[0], signal: AbortSignal) {
    const source = ['monitor-daily', 'monitor-quotes', 'monitor-index'].includes(request.view) ? 'price' : request.view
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

  async function readBatches<T>(items: T[], request: (batch: T[]) => BatchRequest, signal: AbortSignal,
    { size, parallel, budget }: typeof dailyBatches) {
    signal.throwIfAborted()
    if (!items.length) return []
    const deadline = AbortSignal.timeout(budget)
    const batchSignal = AbortSignal.any([signal, deadline])
    const responses: WorkerOutput[] = []
    let offset = 0
    let failure: FeedFailure | undefined
    let stopped = false
    async function load() {
      while (!stopped && !batchSignal.aborted && offset < items.length) {
        const batch = items.slice(offset, offset + size)
        offset += size
        try {
          responses.push(await read(request(batch), batchSignal))
        } catch (error) {
          signal.throwIfAborted()
          if (deadline.aborted) return
          if (!(error instanceof FeedFailure)) throw error
          failure = error
          stopped = error.code !== 'SOURCE_UNAVAILABLE'
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(parallel, Math.ceil(items.length / size)) }, load))
    signal.throwIfAborted()
    if (!responses.length) throw failure ?? new FeedFailure('SOURCE_UNAVAILABLE')
    return responses
  }

  return {
    async connect(signal) {
      signal.throwIfAborted()
      return {
        delayMinutes: borsapyDelayMinutes,
        async symbols(signal) {
          const { members, names, bist100, sectorIndexes, sectors, indexMembers } = await read({ view: 'monitor-catalog' }, signal)
          if (!Array.isArray(members) || !Array.isArray(bist100) || bist100.length !== 100 || new Set(bist100).size !== 100 ||
            members.length <= bist100.length || new Set(members).size !== members.length ||
            !bist100.every(symbol => members.includes(symbol)) ||
            !members.every(symbol => validSymbol(symbol) && typeof names?.[symbol] === 'string' && names[symbol].trim())) {
            throw new FeedFailure('SOURCE_UNAVAILABLE')
          }
          const hundred = new Set(bist100)
          return members.map(symbol => ({
            symbol, name: names![symbol], sector: sectors?.[symbol] ?? 'Sektör bilgisi yok',
            indexes: ['XUTUM', ...(hundred.has(symbol) ? ['XU100'] : []), ...['XU030','XU050'].filter(i=>indexMembers?.[i]?.includes(symbol)), ...(sectorIndexes?.[symbol] ?? [])],
          }))
        },
        async daily(symbols, through, limit, signal) {
          const responses = await readBatches(symbols,
            batch => ({ view: 'monitor-daily', symbols: batch, through, limit }), signal, dailyBatches)
          const series: Partial<NonNullable<WorkerOutput['series']>> = Object.assign({}, ...responses.map(response => response.series))
          const daily = new Map<string, DailyBar[]>()
          for (const symbol of symbols) {
            const bars = series[symbol]
            if (!Array.isArray(bars) || !bars.length) continue
            const rows = bars.filter(row => row.symbol === symbol && /^\d{4}-\d{2}-\d{2}$/.test(row.start) && row.start <= through)
            if (rows.length) daily.set(symbol, rows.map(({ start, open, high, low, close, volume }) =>
              ({ date: start, open, high, low, close, volume })))
          }
          return daily
        },
        async fundamentals(instruments, signal) {
          const responses = await readBatches(instruments, batch => ({
            view: 'monitor-financials', symbols: batch.map(row => row.symbol),
            regulated: batch.filter(row => row.indexes.some(index => index === 'XBANK' || index === 'XSGRT')).map(row => row.symbol),
          }), signal, financialBatches)
          const snapshots: Partial<Record<string, FundamentalSnapshot>> = Object.assign({}, ...responses.map(response => response.snapshots))
          const financials = new Map<string, FundamentalSnapshot>()
          for (const { symbol } of instruments) {
            const snapshot = snapshots[symbol]
            if (snapshot && typeof snapshot.finance === 'boolean') financials.set(symbol, snapshot)
          }
          return financials
        },
        async index(through, limit, signal) {
          const { rows } = await read({ view: 'monitor-index', through, limit }, signal)
          return (Array.isArray(rows) ? rows : []).filter(row => /^\d{4}-\d{2}-\d{2}$/.test(row.start) && row.start <= through)
            .map(({ start, open, high, low, close, volume }) => ({ date: start, open, high, low, close, volume }))
            .sort((a, b) => a.date.localeCompare(b.date))
        },
        async usdTry(through, limit, signal) {
          const { fxCloses } = await read({ view: 'monitor-fx', through, limit }, signal)
          return (fxCloses ?? []).filter(row => /^\d{4}-\d{2}-\d{2}$/.test(row.date) && row.date <= through &&
            Number.isFinite(row.close) && row.close > 0)
        },
        async quotes(symbols, signal) {
          const responses = await readBatches(symbols, batch => ({ view: 'monitor-quotes', symbols: batch }), signal, quoteBatches)
          const requested = new Set(symbols)
          return responses.flatMap(response => response.quotes ?? []).filter(row => requested.has(row.symbol) && Number.isFinite(row.price) && row.price > 0 &&
            Number.isFinite(Date.parse(row.priceAt)))
        },
      }
    },
  }
}
