import { sectorEtfs } from '../us/market-pulse.ts'

export type UsRegimeState = 'RISK_ON' | 'MIXED' | 'RISK_OFF' | 'UNKNOWN'
export type UsReading = {
  value: number
  at: string
  availableAt: string
  feed: string
}
export type UsConstituentReading = UsReading & { instrumentId: string }
export type UsQuantContextInput = {
  asOf: string
  feed: string
  universe: { coverage: 'COMPLETE' | 'PARTIAL' | 'UNKNOWN'; survivorshipRisk: boolean; listed: readonly { instrumentId: string; kind: 'STOCK' | 'ETF' | 'UNKNOWN' }[] }
  benchmarks: Readonly<Record<'SPY' | 'QQQ' | 'IWM', UsReading | null>>
  constituents: readonly UsConstituentReading[]
  sectors: Readonly<Partial<Record<(typeof sectorEtfs)[number], UsReading>>>
  vix: UsReading | null
  macro: readonly { id: string; state: 'SUPPORTIVE' | 'NEUTRAL' | 'ADVERSE'; at: string; availableAt: string; feed: string }[]
}

export type UsQuantContext = {
  version: 'uqt001.us-context.v1'
  asOf: string
  feed: string
  status: 'OK' | 'UNKNOWN'
  reason: string | null
  regime: UsRegimeState
  survivorshipRisk: boolean
  benchmarks: Readonly<Record<'SPY' | 'QQQ' | 'IWM', number | null>>
  breadth: { advancing: number; declining: number; unchanged: number; coverage: number; netPercent: number | null }
  sectorRotation: { leaders: readonly string[]; laggards: readonly string[]; coverage: number }
  vix: number | null
  macroState: 'SUPPORTIVE' | 'NEUTRAL' | 'ADVERSE' | 'UNKNOWN'
}

const validTime = (value: string) => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
const finite = (value: number) => Number.isFinite(value)

function visible(row: UsReading | null | undefined, asOf: string, feed: string): row is UsReading {
  return !!row && row.feed === feed && finite(row.value) && validTime(row.at) && validTime(row.availableAt) &&
    row.at === asOf && row.availableAt <= asOf
}

/** Offline decision context. It consumes point-in-time inputs and never calls a provider or activates a strategy. */
export function evaluateUsQuantContext(input: UsQuantContextInput): UsQuantContext {
  const unknown = (reason: string, survivorshipRisk = true): UsQuantContext => ({
    version: 'uqt001.us-context.v1', asOf: input.asOf, feed: input.feed, status: 'UNKNOWN', reason,
    regime: 'UNKNOWN', survivorshipRisk, benchmarks: { SPY: null, QQQ: null, IWM: null },
    breadth: { advancing: 0, declining: 0, unchanged: 0, coverage: 0, netPercent: null },
    sectorRotation: { leaders: [], laggards: [], coverage: 0 }, vix: null, macroState: 'UNKNOWN',
  })
  if (!validTime(input.asOf) || !input.feed) return unknown('INVALID_SNAPSHOT')
  if (input.universe.coverage !== 'COMPLETE' || input.universe.survivorshipRisk) return unknown('UNIVERSE_INCOMPLETE', input.universe.survivorshipRisk)
  const benchmarkKeys = ['SPY', 'QQQ', 'IWM'] as const
  if (benchmarkKeys.some(key => !visible(input.benchmarks[key], input.asOf, input.feed))) return unknown('BENCHMARK_MISSING_OR_MISALIGNED', false)
  const benchmark = Object.fromEntries(benchmarkKeys.map(key => [key, input.benchmarks[key]!.value])) as Record<typeof benchmarkKeys[number], number>

  const stocks = input.universe.listed.filter(asset => asset.kind === 'STOCK')
  if (stocks.length === 0) return unknown('EMPTY_STOCK_UNIVERSE', false)
  const byId = new Map<string, UsConstituentReading>()
  for (const row of input.constituents) {
    if (byId.has(row.instrumentId)) return unknown('DUPLICATE_CONSTITUENT', false)
    byId.set(row.instrumentId, row)
  }
  const known = stocks.flatMap(asset => {
    const row = byId.get(asset.instrumentId)
    return visible(row, input.asOf, input.feed) ? [row.value] : []
  })
  const breadthCoverage = known.length / stocks.length
  if (breadthCoverage < 0.7) return unknown('BREADTH_COVERAGE_LOW', false)
  const advancing = known.filter(value => value > 0).length
  const declining = known.filter(value => value < 0).length
  const unchanged = known.length - advancing - declining
  const netPercent = 100 * (advancing - declining) / known.length

  const sectorRows = sectorEtfs.flatMap(symbol => {
    const row = input.sectors[symbol]
    return visible(row, input.asOf, input.feed) ? [{ symbol, value: row.value }] : []
  })
  const sectorCoverage = sectorRows.length / sectorEtfs.length
  if (sectorRows.length < 8) return unknown('SECTOR_COVERAGE_LOW', false)
  const ordered = [...sectorRows].sort((a, b) => b.value - a.value || a.symbol.localeCompare(b.symbol))
  if (!visible(input.vix, input.asOf, input.feed) || input.vix.value < 0) return unknown('VIX_MISSING_OR_MISALIGNED', false)
  if (!input.macro.length || input.macro.some(row => !row.id || row.feed !== input.feed || !validTime(row.at) ||
      !validTime(row.availableAt) || row.at !== input.asOf || row.availableAt > input.asOf)) {
    return unknown('MACRO_MISSING_OR_MISALIGNED', false)
  }
  const macroState = input.macro.some(row => row.state === 'ADVERSE') ? 'ADVERSE'
    : input.macro.some(row => row.state === 'SUPPORTIVE') ? 'SUPPORTIVE' : 'NEUTRAL'
  const vix = input.vix.value
  const regime: UsRegimeState = benchmark.SPY < 0 || vix >= 30 || macroState === 'ADVERSE' ? 'RISK_OFF'
    : benchmark.SPY > 0 && netPercent > 0 && vix < 20 && macroState === 'SUPPORTIVE' ? 'RISK_ON' : 'MIXED'
  return {
    version: 'uqt001.us-context.v1', asOf: input.asOf, feed: input.feed, status: 'OK', reason: null,
    regime, survivorshipRisk: false, benchmarks: benchmark,
    breadth: { advancing, declining, unchanged, coverage: breadthCoverage, netPercent },
    sectorRotation: {
      leaders: ordered.filter(row => row.value > 0).map(row => row.symbol),
      laggards: ordered.filter(row => row.value < 0).map(row => row.symbol), coverage: sectorCoverage,
    },
    vix, macroState,
  }
}
