import type { MarketRegime, SignalStrategy, TradeRecord } from '../../shared/monitor.ts'
import { canonicalStrategyId } from '../../shared/models.ts'
import { closedNetR, uniqueClosedEvidence, v2ComparisonCostPerSide } from './evidence-outcomes.ts'

export function memoryRanking(score: number | null, expectedR: number | null, eligible: boolean) {
  if (!eligible || score === null || !Number.isFinite(score)) return undefined
  const memoryAdjustment = expectedR === null || !Number.isFinite(expectedR) ? 0 : 2 * Math.max(-1, Math.min(1, expectedR))
  return { base: score, memoryAdjustment, total: score + memoryAdjustment }
}

export const memoryModelVersion = 'strategy-regime-sector-shrink-2'
const minimumPool = 20
const minimumSector = 8
const priorWeight = 10

type EvidenceScope = { sector?: string; strategies: readonly SignalStrategy[] }
function cohortKey(strategy: SignalStrategy | undefined) {
  const id = strategy && canonicalStrategyId(strategy.strategy_id)
  return id && strategy?.strategy_version && strategy.timeframe ?
    [id, strategy.strategy_version, strategy.timeframe].join('/') : null
}

export function memoryEvidence(trades: readonly TradeRecord[], symbol: string, ids: readonly string[],
  regime: MarketRegime | undefined, cutoff: string, latestBuyCandle: string | null, scope?: EvidenceScope) {
  const time = Date.parse(cutoff)
  const relevant = trades.filter(trade => Date.parse(trade.publishedAt) < time)
  const matured = uniqueClosedEvidence(relevant, time)
  const priorRows = relevant.filter(trade => trade.symbol === symbol)
  const open = priorRows.some(trade => trade.status === 'OPEN' || (trade.exitObservedAt &&
    Date.parse(trade.exitObservedAt) > time && trade.entry != null))
  const previous = matured.filter(trade => trade.symbol === symbol)
    .sort((a, b) => b.exitObservedAt!.localeCompare(a.exitObservedAt!) || b.id.localeCompare(a.id))[0]
  const strategyKeys = new Set(scope ? scope.strategies.flatMap(strategy => cohortKey(strategy) ?? []) :
    ids.flatMap(id => canonicalStrategyId(id) ?? []))
  const matched = matured.flatMap(trade => {
    if (!regime || regime === 'UNKNOWN' || trade.context?.regime !== regime) return []
    const keys = scope ? [trade.primaryStrategy, ...(trade.supportingStrategies ?? [])].flatMap(strategy => cohortKey(strategy) ?? []) :
      trade.signals.flatMap(id => canonicalStrategyId(id) ?? [])
    const netR = closedNetR(trade)
    return netR !== null && keys.some(key => strategyKeys.has(key)) ? [{ ...trade, netR }] : []
  })
  const cohort = matched.filter(trade => trade.symbol !== symbol)
  const local = matched.filter(trade => trade.symbol === symbol)
  const sector = scope?.sector ? cohort.filter(trade => trade.sector === scope.sector) : []
  const sum = (rows: typeof matched) => rows.reduce((total, trade) => total + trade.netR, 0)
  const pool = cohort.length >= minimumPool ? sum(cohort) / cohort.length : null
  const sectorWeight = sector.length >= minimumSector && pool !== null
  const sectorPrior = sectorWeight ? (sum(sector) + priorWeight * pool!) / (sector.length + priorWeight) : pool
  const expectedR = sectorPrior === null ? null : (sum(local) + priorWeight * sectorPrior) / (local.length + priorWeight)
  const freshSetup = Boolean(previous && latestBuyCandle && Date.parse(latestBuyCandle) > Date.parse(previous.exitObservedAt!) &&
    Date.parse(latestBuyCandle) <= time)
  return {
    previousEpisode: open ? 'OPEN' as const : previous ? 'CLOSED' as const : 'NONE' as const,
    previousId: previous?.signal_id ?? previous?.id ?? null,
    freshSetup, expectedR, symbolSample: local.length, poolSample: cohort.length,
    sectorSample: sector.length, priorSource: pool === null ? null : sectorWeight ? 'SECTOR' as const : 'POOL' as const,
    version: memoryModelVersion, costPerSide: v2ComparisonCostPerSide,
  }
}
