export const strategyReplayPath = '/api/backtest/strategy-replay'

export interface StrategyReplayConfig {
  market: 'BIST' | 'US'
  from: string
  through: string
  holdoutFrom: string | null
  symbol: string | null
  strategy: string | null
  version: string | null
  usFeed: 'iex' | 'sip'
  maxHoldBars: number
  commissionBps: number
  slippageBps: number
  compareParameters: boolean
  checkPyBroker: boolean
  frozenModelId?: string | null
}

export interface ReplayObservedTrade {
  id: string
  symbol: string
  session: string
  at: string
  strategy: string
  version: string
  status: 'TARGET' | 'STOP' | 'SESSION_END' | 'TIMEOUT' | 'NO_TRIGGER' | 'DATA_MISSING'
  entryAt: string | null
  exitAt: string | null
  outcomeObservedAt: string | null
  fillEntry: number | null
  fillExit: number | null
  netPercent: number | null
  netR: number | null
  benchmarkPercent: number | null
  ambiguous: boolean
  detail: string
}

export interface ReplaySummary {
  signals: number
  resolved: number
  noTrigger: number
  dataMissing: number
  conservativeStops: number
  winPercent: number | null
  meanNetPercent: number | null
  meanNetR: number | null
  maxCumulativeDrawdownR: number | null
  meanExcessPercentagePoints: number | null
  benchmarkPairs: number
}

export interface StrategyReplayResult {
  id: string
  at: string
  config: StrategyReplayConfig
  currency: 'TRY' | 'USD'
  benchmark: 'XU100' | 'SPY'
  skippedUnversioned: number
  omittedByLimit: number
  overall: ReplaySummary
  holdout: ReplaySummary | null
  variants: { stopFactor: number; targetFactor: number; training: ReplaySummary; holdout: ReplaySummary | null }[]
  selectedVariant: { stopFactor: number; targetFactor: number } | null
  modelComparison: { usable: number; withStatistics: number; pairedSessions: number;
    baselineR: number | null; withoutStatisticsR: number | null; baselineClosed: number; withoutStatisticsClosed: number } | null
  frozenModelComparison?: { id: string; status: string; blockers: string[]; modelObservations: number;
    knownOutcomes: number; meanNetRGain: number | null }
  rows: ReplayObservedTrade[]
  python: { status: 'READY' | 'MISSING' | 'FAILED' | 'NOT_REQUESTED' | 'NO_SAMPLE'; message: string; compared: number; maxDifference: number | null }
}

export interface StrategyReplayView {
  reports: { id: string; market: StrategyReplayConfig['market']; at: string; resolved: number }[]
  frozenModels: { id: string; title: string; from: string; through: string }[]
  report: StrategyReplayResult | null
}

export interface ReplayModelChoice {
  id: string
  title: string
  samples: number
  center: number
  scale: number
}
