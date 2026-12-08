import { randomUUID } from 'node:crypto'
import { evaluateSharedUsRule, sharedUsSpec, usSharedRuleVersion } from './strategy-adapter.ts'
import { usTechnicalStrategies, usDefaultStrategies } from '../../shared/us-market.ts'
import type { UsAsset, UsScanReport, UsScanSettings, UsTechnicalSignal, UsTechnicalStrategy, UsScanPerformance } from '../../shared/us-market.ts'
import type { BorsapyWorker } from '../bist/borsapy.ts'
import { alphaV2EvidenceVersion, evaluateAlphaV2Batch } from '../strategy/alpha-trend-v2.ts'
import { emaV2EvidenceVersion, evaluateEmaV2Batch } from '../strategy/ema-v2.ts'
import type { Bar, Frames } from '../strategy/data.ts'
import { atr, ema } from '../strategy/indicators.ts'
import type { RuleEvaluation } from '../strategy/rules.ts'
import { evaluateSupertrendBatch, supertrendEvidenceVersion } from '../strategy/supertrend.ts'
import type { alpacaPaperClient, AlpacaBar, UsSession } from './alpaca.ts'
import { validStockBar } from './alpaca.ts'
import { decideUsScan, usDecisionVersion } from './decision-v2.ts'
import { pulseSymbols, sessionPulse, usMarketPulse, usSectorProxy, sectorParticipation, usMarketContextPreview } from './market-pulse.ts'

const dayMs = 86_400_000
const slotMs = 15 * 60_000
const marketDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short' })
const versions: Partial<Record<UsTechnicalStrategy, string>> = {
  ALPHA_V2: alphaV2EvidenceVersion, EMA_V2: emaV2EvidenceVersion, SUPERTREND: supertrendEvidenceVersion,
}

export const initialUsScanSettings: UsScanSettings = { feed: 'iex', maxSymbols: 12, strategies: [...usDefaultStrategies], automatic: false }
export class UsScanInputError extends Error {}

export function parseUsScanSettings(value: unknown): UsScanSettings {
  const data = value as Partial<UsScanSettings> | null | undefined
  if (!data || (data.feed !== 'iex' && data.feed !== 'sip') ||
    typeof data.maxSymbols !== 'number' || !Number.isInteger(data.maxSymbols) || data.maxSymbols < 1 || data.maxSymbols > 24 ||
    !Array.isArray(data.strategies) || !data.strategies.length || new Set(data.strategies).size !== data.strategies.length ||
    data.strategies.some(rule => !usTechnicalStrategies.includes(rule)) || typeof data.automatic !== 'boolean') {
    throw new UsScanInputError('Bir veri akışı, 1–24 aday ve en az bir geçerli strateji seç.')
  }
  return { feed: data.feed, maxSymbols: data.maxSymbols, strategies: [...data.strategies], automatic: data.automatic }
}

interface Slot {
  at: number
  date: string
  index: number
  size: number
}

function slots(sessions: readonly UsSession[], cutoff: number): Slot[] {
  const result: Slot[] = []
  for (const session of [...sessions].sort((left, right) => left.core_start.localeCompare(right.core_start))) {
    const start = Date.parse(session.core_start)
    const close = Date.parse(session.core_end)
    const size = Math.floor((close - start) / slotMs)
    if (!Number.isFinite(start) || start % slotMs !== 0 || !(size > 0 && size <= 26)) continue
    for (let index = 0; index < size; index++) {
      const at = start + index * slotMs
      if (at + slotMs <= cutoff) result.push({ at, date: session.date, index, size })
    }
  }
  return result
}

function toBar(row: AlpacaBar, slot: Slot, observedAt: string): Bar {
  const start = new Date(slot.at).toISOString()
  const end = new Date(slot.at + slotMs).toISOString()
  return {
    start, end, sourceAt: end, receivedAt: observedAt, delaySeconds: Math.floor((Date.parse(observedAt) - Date.parse(end)) / 1000),
    open: row.o, high: row.h, low: row.l, close: row.c, volume: row.v,
    session: slot.date, sessionSize: slot.size, sessionIndex: slot.index,
  }
}

function aggregate(bars: readonly Bar[], size: number) {
  const result: Bar[] = []
  for (let index = 0; index < bars.length; index++) {
    const first = bars[index]
    if (first.sessionIndex % size !== 0) continue
    const count = Math.min(size, first.sessionSize - first.sessionIndex)
    const group = bars.slice(index, index + count)
    if (group.length !== count || group.some((bar, i) => bar.session !== first.session || bar.sessionIndex !== first.sessionIndex + i)) continue
    const last = group.at(-1)!
    result.push({ ...first, end: last.end, sourceAt: last.end, receivedAt: last.receivedAt,
      delaySeconds: last.delaySeconds, close: last.close, high: Math.max(...group.map(bar => bar.high)),
      low: Math.min(...group.map(bar => bar.low)), volume: group.reduce((sum, bar) => sum + (bar.volume ?? 0), 0),
      sessionIndex: Math.floor(first.sessionIndex / size), sessionSize: Math.ceil(first.sessionSize / size) })
  }
  return result
}

export function regularUsFrames(rows: readonly AlpacaBar[], sessions: readonly UsSession[], cutoff: number, observedAt: string): Frames {
  const observation = Date.parse(observedAt)
  const expected = slots(sessions, Number.isFinite(observation) ? Math.min(cutoff, observation) : NaN)
  const byStart = new Map<number, AlpacaBar>()
  const unavailable = new Set<number>()
  const expectedTimes = new Set(expected.map(slot => slot.at))
  for (const row of rows) {
    const at = row ? Date.parse(row.t) : NaN
    if (!expectedTimes.has(at) || unavailable.has(at)) continue
    if (byStart.has(at) || !validStockBar(row)) {
      unavailable.add(at)
      byStart.delete(at)
    } else byStart.set(at, row)
  }
  const tail: Bar[] = []
  for (let index = expected.length - 1; index >= 0 && tail.length < 3200; index--) {
    const slot = expected[index]
    const row = byStart.get(slot.at)
    if (!row) break
    tail.push(toBar(row, slot, observedAt))
  }
  tail.reverse()
  const empty = { bars: [], failure: 'Bu zaman dilimi ABD pilotunda kullanılmıyor.' }
  const reason = !tail.length ? 'Son tamamlanmış normal seans mumu eksik ya da yineleniyor.' : undefined
  return { '15m': { bars: tail, failure: reason }, '1h': { bars: aggregate(tail, 4), failure: reason }, '30m': { bars: aggregate(tail, 2), failure: reason }, '4h': { bars: aggregate(tail, 16), failure: reason }, '1d': empty, '1w': empty }
}

type Regime = UsScanReport['results'][number]['regime']
function marketRegime(benchmarks: NonNullable<UsScanReport['benchmarks']>): Regime {
  const trends = benchmarks.map(({ fast, slow, slope }) => {
    if (fast === null || slow === null || slope === null) return null
    return fast > slow && slope > 0 ? 1 : fast < slow && slope < 0 ? -1 : 0
  })
  if (trends.some(item => item === null)) return 'VERİ_EKSİK'
  if (trends.every(item => item === 1)) return 'ALIM_LEHİNE'
  if (trends.every(item => item === -1)) return 'RİSKLİ'
  return 'NÖTR'
}

function benchmarkEvidence(symbol: string, frames: Frames) {
  const bars = frames['15m'].bars
  const last = bars.at(-1)
  const average = ema(bars, 50)
  const fast = average.at(-1) ?? null
  const earlier = average.at(-5) ?? null
  const range = atr(bars, 14).at(-1) ?? null
  const recent = bars.slice(-20)
  return {
    symbol, fast, slow: ema(bars, 200).at(-1) ?? null,
    price: last?.close ?? null, observedAt: last?.end ?? null,
    sessionChangePercent: sessionPulse(bars, last?.end ?? null).changePercent,
    sessionVolume: sessionPulse(bars, last?.end ?? null).volume,
    slope: fast !== null && earlier !== null ? fast - earlier : null,
    volatilityPercent: range !== null && last && last.close > 0 ? range * 100 / last.close : null,
    averageDollarVolume: recent.length === 20 ? recent.reduce((sum, bar) => sum + (bar.volume ?? 0) * bar.close, 0) / 20 : null,
  }
}

function technicalSignal(strategy: UsTechnicalStrategy, report: RuleEvaluation | undefined, resistance: number | null): UsTechnicalSignal {
  const entry = report?.side === 'up' ? report.levels?.entry ?? null : null
  const stop = report?.side ? report.levels?.stop ?? null : null
  const score = report?.indicators['Nihai puan']
  const indicatorLevel = report?.indicators[strategy === 'ALPHA_V2' ? 'AlphaTrend' : strategy === 'EMA_V2' ? 'Yavaş EMA' : 'SuperTrend çizgisi']
  const target = report?.levels?.target ?? (entry !== null && resistance !== null && resistance > entry ? resistance : null)
  return {
    strategy, version: versions[strategy] ?? usSharedRuleVersion, applicability: strategy === 'S08' || strategy === 'S11' ? 'NOT_APPLICABLE' : strategy === 'S10' ? 'SOURCE_UNAVAILABLE' : 'APPLICABLE', frame: sharedUsSpec(strategy)?.frame ?? '15m', direction: report?.side === 'up' ? 'AL' : report?.side === 'down' ? 'SAT' : 'BEKLE',
    score: typeof score === 'number' && Number.isFinite(score) ? score : null,
    reason: report?.failure ?? report?.explanation ?? 'Strateji motorundan kullanılabilir çıktı alınamadı.',
    available: Boolean(report && !report.failure),
    entry, stop, target, indicatorLevel: typeof indicatorLevel === 'number' && Number.isFinite(indicatorLevel) ? indicatorLevel : undefined,
  }
}

// Cache only completed historical sessions; current-session bars are always fetched again.
// A short TTL forces periodic split-adjusted history refresh and bounds stale corrections.
export function createUsTechnicalHistoryCache() {
  const entries = new Map<string, { day: string; expires: number; rows: AlpacaBar[] }>()
  return {
    async load(client: Pick<ReturnType<typeof alpacaPaperClient>, 'intraday'>, symbols: readonly string[],
      feed: UsScanSettings['feed'], start: string, day: string, cutoff: number, signal: AbortSignal, metrics?: UsScanPerformance) {
      const result = new Map<string, AlpacaBar[]>()
      const missing: string[] = []
      const now = Date.now()
      for (const [key, value] of entries) if (value.day !== day || value.expires <= now) entries.delete(key)
      for (const symbol of symbols) {
        const entry = entries.get(feed + '/' + symbol)
        if (entry) result.set(symbol, entry.rows)
        else missing.push(symbol)
      }
      if (metrics) { metrics.cacheMisses += missing.length; metrics.cacheHits += symbols.length - missing.length }
      const through = new Date(cutoff).toISOString()
      for (let offset = 0; offset < missing.length; offset += 12) {
        signal.throwIfAborted()
        const group = missing.slice(offset, offset + 12)
        if (metrics) metrics.intradayBatches++
        const loaded = await client.intraday(group, feed, start, through)
        if (metrics) for (const rows of loaded.values()) metrics.returnedBars += rows.length
        signal.throwIfAborted()
        for (const symbol of group) {
          const rows = loaded.get(symbol) ?? []
          result.set(symbol, rows)
          const historical = rows.filter(row => Number.isFinite(Date.parse(row.t)) && marketDate.format(Date.parse(row.t)) < day)
          if (historical.length >= 200) {
            entries.set(feed + '/' + symbol, { day, expires: now + 60 * 60_000, rows: historical })
            if (entries.size > 256) entries.delete(entries.keys().next().value!)
          }
        }
      }
      const cached = symbols.filter(symbol => !missing.includes(symbol))
      for (let offset = 0; offset < cached.length; offset += 24) {
        signal.throwIfAborted()
        const group = cached.slice(offset, offset + 24)
        if (metrics) metrics.intradayBatches++
        const fresh = await client.intraday(group, feed, day, through)
        if (metrics) for (const rows of fresh.values()) metrics.returnedBars += rows.length
        signal.throwIfAborted()
        for (const symbol of group) result.set(symbol, [...(result.get(symbol) ?? []),
          ...(fresh.get(symbol) ?? []).filter(row => Number.isFinite(Date.parse(row.t)) && marketDate.format(Date.parse(row.t)) === day)])
      }
      return result
    },
    clear() { entries.clear() },
  }
}

// Lightweight liquidity/momentum ranking is advisory: missing observations never become trade signals.
export function rankUsPreview(rows: readonly AlpacaBar[], cutoff: number) {
  const valid = rows.filter(row => row && validStockBar(row) && Number.isFinite(Date.parse(row.t)) &&
    Date.parse(row.t) + slotMs <= cutoff).sort((a, b) => Date.parse(a.t) - Date.parse(b.t))
  const last = valid.at(-1)
  if (!last || cutoff - Date.parse(last.t) - slotMs > 2 * slotMs || valid.length < 2) return null
  const prior = valid.at(-2)!
  if (Date.parse(last.t) - Date.parse(prior.t) !== slotMs) return null
  const turnover = last.c * last.v
  if (!Number.isFinite(turnover) || turnover <= 0) return null
  const momentum = Math.abs(last.c / prior.c - 1)
  return Math.log10(1 + turnover) + Math.min(momentum * 100, 5)
}

export async function prioritizeUsCandidates(input: {
  client: Pick<ReturnType<typeof alpacaPaperClient>, 'intraday'>
  candidates: UsAsset[]; feed: UsScanSettings['feed']; now: number; limit: number; signal: AbortSignal; priority?: ReadonlySet<string>; metrics?: UsScanPerformance
}) {
  const { client, candidates, feed, now, limit, signal } = input
  if (candidates.length <= limit) return candidates
  const cutoff = now - (feed === 'sip' ? slotMs + 30_000 : 30_000)
  const day = marketDate.format(cutoff)
  const scores = new Map<string, number>()
  for (let offset = 0; offset < candidates.length; offset += 48) {
    signal.throwIfAborted()
    const group = candidates.slice(offset, offset + 48)
    if (input.metrics) input.metrics.intradayBatches++
    const bars = await client.intraday(group.map(asset => asset.symbol), feed, day, new Date(cutoff).toISOString())
    if (input.metrics) for (const rows of bars.values()) input.metrics.returnedBars += rows.length
    for (const asset of group) {
      const score = rankUsPreview(bars.get(asset.symbol) ?? [], cutoff)
      if (score !== null) scores.set(asset.symbol, score)
    }
  }
  // Reserve half the slots for the existing oldest-first rotation to prevent starvation.
  const priority = candidates.filter(asset => input.priority?.has(asset.symbol)).slice(0, Math.max(1, Math.floor(limit / 4)))
  const priorityKeys = new Set(priority.map(asset => asset.symbol))
  const reserved = [...priority, ...candidates.filter(asset => !priorityKeys.has(asset.symbol)).slice(0, Math.ceil((limit - priority.length) / 2))]
  const seen = new Set(reserved.map(asset => asset.symbol))
  const ranked = candidates.filter(asset => !seen.has(asset.symbol)).sort((a, b) =>
    (scores.get(b.symbol) ?? -Infinity) - (scores.get(a.symbol) ?? -Infinity))
  return [...reserved, ...ranked].slice(0, limit)
}

export async function runUsTechnicalScan(input: {
  client: ReturnType<typeof alpacaPaperClient>
  worker: BorsapyWorker
  settings: UsScanSettings
  candidates: UsAsset[]
  policyVersion: string
  fundamentalScores?: ReadonlyMap<string, number | null>
  fundamentalsSic?: ReadonlyMap<string, string | undefined>
  eligible: number
  now: number
  signal: AbortSignal
  historyCache?: ReturnType<typeof createUsTechnicalHistoryCache>
  metrics?: UsScanPerformance
  optionSymbols?: ReadonlySet<string>
}) {
  const { candidates, client, worker, settings, policyVersion, fundamentalScores, fundamentalsSic, eligible, now, signal } = input
  const at = new Date(now).toISOString()
  const cutoff = now - (settings.feed === 'sip' ? slotMs + 30_000 : 30_000)
  const start = marketDate.format(now - (settings.strategies.some(strategy => sharedUsSpec(strategy)?.frame === '4h' || sharedUsSpec(strategy)?.higher === '4h') ? 180 : 25) * dayMs)
  const end = marketDate.format(now)
  const exchanges = [...new Set(candidates.map(asset => asset.exchange))]
  if (input.metrics) input.metrics.calendarCalls += exchanges.length
  const schedules = new Map(await Promise.all(exchanges.map(async exchange => [exchange, await client.calendar(exchange, start, end)] as const)))
  const symbols = [...new Set([...candidates.map(asset => asset.symbol), 'SPY', 'QQQ'])]
  const bars = input.historyCache ? await input.historyCache.load(client, symbols, settings.feed, start, end, cutoff, signal, input.metrics) :
    await client.intraday(symbols, settings.feed, start, new Date(cutoff).toISOString())
  signal.throwIfAborted()
  const receivedAt = new Date(Math.max(now, Date.now())).toISOString()
  const frames = new Map<string, Frames>()
  for (const asset of candidates) frames.set(asset.symbol, regularUsFrames(bars.get(asset.symbol) ?? [], schedules.get(asset.exchange)!, cutoff, receivedAt))
  const benchmarkSchedule = schedules.get('NASDAQ') ?? schedules.get('NYSE') ?? []
  const marketBar = slots(benchmarkSchedule, cutoff).at(-1)?.at
  const marketBarEnd = marketBar === undefined ? null : new Date(marketBar + slotMs).toISOString()
  const todaySchedule = benchmarkSchedule.filter(session => session.date === end)
  const pulseTask = todaySchedule.length && marketBarEnd && marketBar !== undefined &&
    todaySchedule.some(session => marketBar >= Date.parse(session.core_start))
    ? (async () => {
      if (input.metrics) input.metrics.intradayBatches++
      const rows = await client.intraday(pulseSymbols, settings.feed, end, new Date(cutoff).toISOString())
      if (input.metrics) for (const values of rows.values()) input.metrics.returnedBars += values.length
      const pulseReceivedAt = new Date(Math.max(now, Date.now())).toISOString()
      return new Map(pulseSymbols.map(symbol => [symbol, regularUsFrames(rows.get(symbol) ?? [], todaySchedule, cutoff, pulseReceivedAt)['15m'].bars] as const))
    })().catch(() => new Map<string, Bar[]>()) : Promise.resolve(new Map<string, Bar[]>())
  const benchmarks = ['SPY', 'QQQ'].map(symbol => regularUsFrames(bars.get(symbol) ?? [], benchmarkSchedule, cutoff, receivedAt))
  const benchmarkData = benchmarks.map((frames, index) => benchmarkEvidence(index === 0 ? 'SPY' : 'QQQ', frames))
  const regime = marketRegime(benchmarkData)
  const evaluated = new Map<UsTechnicalStrategy, Map<string, RuleEvaluation>>()
  for (const strategy of settings.strategies) {
    signal.throwIfAborted()
    const results = new Map<string, RuleEvaluation>()
    const entries = [...frames]
    for (let offset = 0; offset < entries.length; offset += settings.maxSymbols) {
      signal.throwIfAborted()
      const group = new Map(entries.slice(offset, offset + settings.maxSymbols))
      const batch = strategy === 'ALPHA_V2' ? await evaluateAlphaV2Batch(worker, group, receivedAt, '15m', signal) :
        strategy === 'EMA_V2' ? await evaluateEmaV2Batch(worker, group, receivedAt, '15m', false, signal) :
          strategy === 'SUPERTREND' ? await evaluateSupertrendBatch(worker, group, receivedAt, '15m', '1h', signal) :
          new Map([...group].map(([symbol, frame]) => [symbol, evaluateSharedUsRule(strategy, frame)]))
      for (const [symbol, result] of batch) results.set(symbol, result)
    }
    evaluated.set(strategy, results)
  }
  const marketPulse = usMarketPulse(await pulseTask, marketBarEnd)
  signal.throwIfAborted()
  const publishedAt = new Date(Math.max(now, Date.now())).toISOString()
  const report: UsScanReport = {
    id: randomUUID(), at, publishedAt, policyVersion, decisionVersion: usDecisionVersion, settings, eligible, marketBarEnd,
    benchmarks: benchmarkData, marketPulse, sectorParticipation: sectorParticipation(marketPulse),
    results: candidates.map(asset => {
      const series = frames.get(asset.symbol)!['15m']
      const prior = series.bars.slice(-21, -1)
      const support = prior.length === 20 ? Math.min(...prior.map(bar => bar.low)) : null
      const resistance = prior.length === 20 ? Math.max(...prior.map(bar => bar.high)) : null
      const averageDollarVolume = prior.length === 20 ? prior.reduce((sum, bar) => sum + (bar.volume ?? 0) * bar.close, 0) / 20 : null
      const signals = settings.strategies.map(strategy => ({ ...technicalSignal(strategy, evaluated.get(strategy)?.get(asset.symbol), resistance), candleClosedAt: frames.get(asset.symbol)![sharedUsSpec(strategy)?.frame ?? '15m'].bars.at(-1)?.end ?? null }))
      const last = series.bars.at(-1)
      const sector = usSectorProxy(fundamentalsSic?.get(asset.symbol))
      const sectorChange = marketPulse.sectors.find(item => item.symbol === sector)?.changePercent ?? null
      const stockChange = sessionPulse(series.bars, marketBarEnd).changePercent
      const sectorContext = sector ? {
        proxy: sector, changePercent: sectorChange, stockChangePercent: stockChange,
        relativePoints: stockChange !== null && sectorChange !== null ? stockChange - sectorChange : null,
      } : undefined
      const decision = decideUsScan({ bar: last, signals, prior, support, resistance, regime, marketBarEnd, decisionAt: publishedAt,
        fundamentalScore: fundamentalScores?.get(asset.symbol) ?? null })
      decision.marketContextPreview = usMarketContextPreview({ regime, pulse: marketPulse, marketBarEnd,
        sectorChange, relativePoints: sectorContext?.relativePoints ?? null })
      const chart = (input.optionSymbols?.has(asset.symbol) || signals.some(item => item.direction !== 'BEKLE')) ? series.bars.slice(-60).map(bar => ({
        at: bar.start, end: bar.end, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume ?? 0,
      })) : undefined
      return {
        symbol: asset.symbol, exchange: asset.exchange, barEnd: series.bars.at(-1)?.end ?? null,
        support, resistance, averageDollarVolume, regime, signals, decision, sectorContext, chart, reason: series.failure,
      }
    }),
  }
  return {
    report,
    tape: [...frames, ['SPY', benchmarks[0]] as const, ['QQQ', benchmarks[1]] as const]
      .map(([symbol, series]) => ({ symbol, bars: series['15m'].bars.filter(bar => bar.session === end) })),
    sessions: [...schedules].flatMap(([exchange, days]) => days.filter(day => day.date === end).map(day => ({
      exchange, day: end, open: Date.parse(day.core_start), close: Date.parse(day.core_end),
    }))),
  }
}
