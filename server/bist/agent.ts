import { createHash } from 'node:crypto'
import { initialBistStatus } from '../../shared/bist.ts'
import type {
  BistAgentStatus, BistCandle, BistInstrument, BistUniverse, QualityStatus, ReasonCode, SourceMode, Timeframe,
} from '../../shared/bist.ts'
import { iso, localDay, monday, readCalendar, shiftDay } from './calendar.ts'
import type { PeriodSlot, Schedule } from './calendar.ts'
import { aggregate, normalizeCandles } from './candles.ts'
import { DataFailure, timeframes } from './provider.ts'
import type { BistProvider, Catalog } from './provider.ts'
import { seriesKey } from './store.ts'
import type { BistStore, SeriesSummary } from './store.ts'

const dayMs = 86_400_000
const reviewDays: Record<Timeframe, number> = { '15m': 2, '1d': 4, '1w': 14 }
const nominalHistory = 200
const priority: QualityStatus[] = [
  'SOURCE_NOT_CONFIGURED', 'LICENSE_UNVERIFIED', 'STORAGE_UNAVAILABLE', 'RATE_LIMITED',
  'SOURCE_UNAVAILABLE', 'CALENDAR_UNVERIFIED', 'SCHEMA_ERROR', 'STALE', 'PARTIAL',
  'INSUFFICIENT_GRANULARITY', 'INSUFFICIENT_HISTORY', 'CORPORATE_ACTION_UNVERIFIED',
]

export interface AgentOptions {
  universe: BistUniverse
  watchlist: string[]
  calendarReference: string
  intradayDays: number
  historyDays: number
  batchSize: number
}

export function resolveUniverse(catalog: Catalog, universe: BistUniverse, watchlist: string[]) {
  const requested = new Set(watchlist)
  const instruments = catalog.instruments.filter((item) => {
    switch (universe) {
      case 'bist100': return item.indices.includes('BIST100')
      case 'bist30': return item.indices.includes('BIST30')
      case 'all': return true
      case 'watchlist': return requested.has(item.symbol)
    }
  })
  return { instruments, uncovered: universe === 'watchlist' ? requested.size - instruments.length : 0 }
}

function eligiblePeriods(schedule: Schedule, now: number, options: AgentOptions, catalog: Catalog) {
  const intraday = catalog.intervals.includes('15m')
  const dataAge = (frame: Timeframe) => (frame === '15m' || !catalog.intervals.includes(frame)) && intraday
    ? catalog.documentedDelaySeconds * 1000 : 0
  const start = (frame: Timeframe) => iso(now - (frame === '15m' ? options.intradayDays : options.historyDays) * dayMs)
  return {
    '15m': intraday ? schedule['15m'].filter((slot) => slot.start >= start('15m') && Date.parse(slot.end) <= now - dataAge('15m')) : [],
    '1d': schedule['1d'].filter((slot) => slot.start >= start('1d') && Date.parse(slot.end) <= now - dataAge('1d')),
    '1w': schedule['1w'].filter((slot) => slot.start >= start('1w') && Date.parse(slot.end) <= now - dataAge('1w')),
  }
}

function windowFor(periods: PeriodSlot[], latest: string | undefined, timeframe: Timeframe) {
  const from = latest ? iso(Date.parse(latest) - reviewDays[timeframe] * dayMs) : ''
  return periods.filter((slot) => slot.start >= from)
}

function seriesMap(candles: BistCandle[]) {
  const bySymbol = new Map<string, Map<string, BistCandle>>()
  for (const candle of candles) {
    const symbol = candle.instrument.symbol
    let series = bySymbol.get(symbol)
    if (!series) {
      series = new Map()
      bySymbol.set(symbol, series)
    }
    series.set(candle.start, candle)
  }
  return bySymbol
}

function qualityFor(reasons: Set<ReasonCode>, mode: SourceMode): QualityStatus {
  return priority.find((quality) => reasons.has(quality)) ??
    (mode === 'EOD_ONLY' || mode === 'DELAYED_15M' ? mode : 'READY')
}

function compareLatest(current: BistCandle | undefined, next: BistCandle) {
  if (!current || current.sourceAt < next.sourceAt ||
    (current.sourceAt === next.sourceAt && current.receivedAt < next.receivedAt)) return next
  return current
}

export function createBistAgent(provider: BistProvider, store: BistStore, options: AgentOptions, clock = Date.now) {
  const watchScope = options.universe === 'watchlist'
    ? createHash('sha256').update([...new Set(options.watchlist)].sort().join(',')).digest('hex') : ''
  const statusKey = `${provider.id}::${options.universe}::${watchScope}`
  let status: BistAgentStatus = { ...initialBistStatus('REFRESHING', options.universe), provider: provider.id }
  let catalogCache: { expires: number; value: Catalog } | undefined
  let calendarCache: { expires: number; from: string; through: string; value: Schedule } | undefined
  let pending: Promise<BistAgentStatus> | undefined

  function cache(state: BistAgentStatus): BistAgentStatus {
    return {
      ...state, usingCache: Boolean(state.receivedAt),
      cacheAgeSeconds: state.receivedAt ? Math.max(0, Math.floor((clock() - Date.parse(state.receivedAt)) / 1000)) : null,
    }
  }

  async function work(runAt: number): Promise<BistAgentStatus> {
    const reasons = new Set<ReasonCode>()
    const previous = await store.status(statusKey)
    if (previous) status = cache(previous)
    const current = {
      ...initialBistStatus('REFRESHING', options.universe), provider: provider.id, lastRunAt: iso(runAt),
    }
    let scope: string[] = []
    let written = 0
    try {
      const quota = await store.quota(provider.id)
      if (quota?.retryAt && Date.parse(quota.retryAt) > runAt) throw new DataFailure('RATE_LIMITED', quota.retryAt)
      if (!catalogCache || catalogCache.expires <= runAt) {
        const value = await provider.catalog()
        if (!value.instruments.length) throw new DataFailure('EMPTY_RESPONSE')
        catalogCache = { value, expires: runAt + 3_600_000 }
      }
      const catalog = catalogCache.value
      const { instruments, uncovered } = resolveUniverse(catalog, options.universe, options.watchlist)
      scope = instruments.map(({ symbol }) => symbol)
      current.uncoveredSymbols = uncovered
      if (uncovered) reasons.add('UNCOVERED_SYMBOL')
      if (!instruments.length || !catalog.intervals.length) {
        reasons.add('INSUFFICIENT_GRANULARITY')
        if (!instruments.length) reasons.add('PARTIAL')
        return publish({ ...current, quality: qualityFor(reasons, 'UNCONNECTED'), reasons: [...reasons] })
      }

      const today = localDay(runAt)
      const from = monday(shiftDay(today, -Math.max(options.historyDays, options.intradayDays) - 1))
      const through = shiftDay(monday(today), 6)
      if (!calendarCache || calendarCache.expires <= runAt || calendarCache.through !== through || calendarCache.from !== from) {
        const value = readCalendar(await provider.calendar(from, through), from, through, options.calendarReference)
        calendarCache = { value, from, through, expires: runAt + 6 * 3_600_000 }
      }
      const periods = eligiblePeriods(calendarCache.value, runAt, options, catalog)
      const intraday = catalog.intervals.includes('15m')
      const primary = intraday ? '15m' : catalog.intervals.includes('1d') ? '1d' : '1w'
      const supported = timeframes.filter((frame) => catalog.intervals.includes(frame) || (frame !== '15m' && intraday))
      if (!supported.includes('1d') || !supported.includes('1w')) reasons.add('INSUFFICIENT_GRANULARITY')
      const firstIntraday = periods['15m'][0]?.start ?? '\uffff'
      const expected = new Map(supported.map((frame) => [
        frame, catalog.intervals.includes(frame) ? periods[frame] : periods[frame].filter((slot) => slot.start >= firstIntraday),
      ]))

      let primaryMissing = 0
      let lastSource: BistCandle | undefined
      let lastIntraday: BistCandle | undefined
      let lastReceived = ''
      const batchSize = Math.min(options.batchSize, catalog.maxBatchSize)

      for (let offset = 0; offset < instruments.length; offset += batchSize) {
        const batch = instruments.slice(offset, offset + batchSize)
        const symbols = batch.map(({ symbol }) => symbol)
        const before = await store.summary(provider.id, symbols)
        const previousWrites = written
        let intradayChanged = false
        current.checkedSymbols += symbols.length
        for (const frame of catalog.intervals) {
          const requests = new Map<string, { instrument: BistInstrument; slots: Map<string, PeriodSlot> }>()
          const due = periods[frame].at(-1)
          if (!due) continue
          for (const instrument of batch) {
            const latest = before.get(seriesKey(instrument.symbol, frame))?.latest
            const slots = windowFor(periods[frame], latest?.start, frame)
            if (slots.length && (!latest || latest.start < due.start ||
              (latest.start === due.start && (latest.end !== due.end || latest.origin === 'aggregate')))) {
              requests.set(instrument.symbol, { instrument, slots: new Map(slots.map((slot) => [slot.start, slot])) })
            }
          }
          if (!requests.size) continue
          const ranges = Array.from(requests, ([symbol, request]) => {
            const slots = Array.from(request.slots.values())
            return { symbol, from: slots[0].start, through: slots[slots.length - 1].end }
          })
          const input = await provider.candles(frame, ranges)
          const report = normalizeCandles(input, requests, frame, provider.id, iso(clock()), catalog.documentedDelaySeconds)
          if (!input.length) reasons.add('EMPTY_RESPONSE')
          current.invalidCandles += report.invalid
          for (const reason of report.reasons) reasons.add(reason)
          const changed = await store.write(report.data)
          written += changed
          if (frame === '15m' && changed > 0) intradayChanged = true
        }

        if (intraday) {
          const missing: { frame: '1d' | '1w'; symbol: string; slot: PeriodSlot }[] = []
          for (const frame of ['1d', '1w'] as const) {
            const candidates = periods[frame].filter((slot) =>
              slot.start >= firstIntraday && Date.parse(slot.end) <= runAt - catalog.documentedDelaySeconds * 1000)
            if (!candidates.length) continue
            const targets = seriesMap(await store.read(provider.id, frame, symbols, candidates[0].start))
            for (const symbol of symbols) {
              const stored = targets.get(symbol)
              for (const slot of candidates) {
                const existing = stored?.get(slot.start)
                if (existing?.end !== slot.end || (intradayChanged && existing.origin === 'aggregate')) {
                  missing.push({ frame, symbol, slot })
                }
              }
            }
          }
          if (missing.length) {
            const earliest = missing.map(({ slot }) => slot.start).sort()[0]
            const raw = seriesMap(await store.read(provider.id, '15m', [...new Set(missing.map(({ symbol }) => symbol))], earliest))
            const additions = missing.flatMap(({ frame, symbol, slot }) => {
              const bars = raw.get(symbol)
              const candle = bars && aggregate(bars, slot, frame)
              return candle ? [candle] : []
            })
            written += await store.write(additions)
          }
        }

        const after = written > previousWrites ? await store.summary(provider.id, symbols) : before
        const coverage = new Map(await Promise.all(supported.map(async (frame) => [
          frame, await store.coverage(provider.id, frame, symbols, expected.get(frame) ?? []),
        ] as const)))
        for (const { symbol } of batch) {
          const summary = supported.map((frame) => after.get(seriesKey(symbol, frame))).filter((item): item is SeriesSummary => Boolean(item))
          if (summary.length) current.symbolsWithData++
          for (const item of summary) {
            lastSource = compareLatest(lastSource, item.latest)
            if (item.latest.timeframe === '15m') lastIntraday = compareLatest(lastIntraday, item.latest)
            if (item.lastReceivedAt > lastReceived) lastReceived = item.lastReceivedAt
            if (item.corporateUnverified) reasons.add('CORPORATE_ACTION_UNVERIFIED')
            if (item.corporateUnadjusted) reasons.add('CORPORATE_ACTION_UNADJUSTED')
          }
          for (const frame of supported) {
            const health = coverage.get(frame)?.get(symbol)
            current.missingCandles += health?.missing ?? 0
            if (frame === primary && health?.latestMissing) primaryMissing++
          }
          const historyFrames: Timeframe[] = intraday ? ['15m', '1d', '1w'] : ['1d', '1w']
          if (historyFrames.some((frame) => (after.get(seriesKey(symbol, frame))?.count ?? 0) < nominalHistory)) {
            reasons.add('INSUFFICIENT_HISTORY')
          }
        }
      }

      if (lastSource && primaryMissing === current.checkedSymbols) reasons.add('STALE')
      if (current.missingCandles || current.invalidCandles || uncovered || reasons.has('CORPORATE_ACTION_UNADJUSTED')) reasons.add('PARTIAL')
      if (!lastSource && periods[primary].length) reasons.add('SOURCE_UNAVAILABLE')
      const mode: SourceMode = !lastSource ? 'UNCONNECTED'
        : !lastIntraday ? 'EOD_ONLY' : lastIntraday.mode === 'DELAYED_15M' ? 'DELAYED_15M' : 'INTRADAY'
      if (lastIntraday && mode === 'INTRADAY') reasons.add('DELAY_UNVERIFIED')
      return publish({
        ...current, quality: qualityFor(reasons, mode), reasons: [...reasons], mode,
        sourceAt: lastSource?.sourceAt ?? null, receivedAt: lastReceived || null,
        delaySeconds: lastSource?.delaySeconds ?? null, usingCache: written === 0 && Boolean(lastReceived),
        cacheAgeSeconds: written === 0 && lastReceived ? Math.max(0, Math.floor((clock() - Date.parse(lastReceived)) / 1000)) : null,
      })
    } catch (error) {
      if (!(error instanceof DataFailure)) throw error
      if (error.retryAt) {
        const quota = await store.quota(provider.id)
        await store.saveQuota(provider.id, {
          day: iso(runAt).slice(0, 10), calls: 0, lastAt: 0, ...quota, retryAt: error.retryAt,
        })
      }
      for (const reason of status.reasons) {
        if (!['REFRESHING', 'RATE_LIMITED', 'SOURCE_UNAVAILABLE', 'REQUEST_TIMEOUT', 'CALENDAR_UNVERIFIED', 'STORAGE_UNAVAILABLE'].includes(reason)) {
          reasons.add(reason)
        }
      }
      reasons.add(error.code)
      if (error.code === 'REQUEST_TIMEOUT' || error.code === 'EMPTY_RESPONSE') reasons.add('SOURCE_UNAVAILABLE')
      const fallback = cache(status)
      if (written > 0) {
        const saved = [...(await store.summary(provider.id, scope)).values()]
        const newest = saved.reduce<BistCandle | undefined>((latest, item) => compareLatest(latest, item.latest), undefined)
        const intraday = saved.filter(({ latest }) => latest.timeframe === '15m')
          .reduce<BistCandle | undefined>((latest, item) => compareLatest(latest, item.latest), undefined)
        fallback.symbolsWithData = new Set(saved.map(({ latest }) => latest.instrument.symbol)).size
        fallback.sourceAt = newest?.sourceAt ?? null
        fallback.delaySeconds = newest?.delaySeconds ?? null
        fallback.receivedAt = saved.map(({ lastReceivedAt }) => lastReceivedAt).sort().at(-1) ?? null
        fallback.mode = intraday ? intraday.mode : newest ? 'EOD_ONLY' : 'UNCONNECTED'
        fallback.checkedSymbols = current.checkedSymbols
        fallback.uncoveredSymbols = current.uncoveredSymbols
        fallback.missingCandles = current.missingCandles
        fallback.invalidCandles = current.invalidCandles
        fallback.usingCache = false
        fallback.cacheAgeSeconds = null
      }
      return publish({
        ...fallback, lastRunAt: current.lastRunAt, quality: qualityFor(reasons, fallback.mode),
        reasons: [...reasons], retryAt: error.retryAt ?? null,
      })
    }
  }

  async function publish(next: BistAgentStatus) {
    await store.saveStatus(statusKey, next)
    return next
  }

  async function tick() {
    try {
      status = await store.withLock(provider.id, () => work(clock())) ?? cache(await store.status(statusKey) ?? status)
    } catch {
      status = { ...cache(status), quality: 'STORAGE_UNAVAILABLE', reasons: [...new Set([...status.reasons, 'STORAGE_UNAVAILABLE' as const])] }
    }
    return status
  }

  return {
    status: () => status.usingCache ? cache(status) : status,
    analysisContext: () => ({
      catalog: catalogCache?.value,
      schedule: calendarCache && calendarCache.expires > clock() ? calendarCache.value : undefined,
    }),
    tick: () => pending ??= tick().finally(() => { pending = undefined }),
  }
}
