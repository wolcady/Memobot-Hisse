import type { DecisionModel } from './decision.ts'
import type { StrategyId, AnalysisFrame } from './strategy.ts'

export const backtestPath = '/api/bist/backtests'
export const backtestHorizons = [1, 5, 20] as const
export const backtestScopes = {
  combined: 'Birleşik karar', technical: 'Teknik sinyal', fundamental: 'Temel puan', news: 'Haber/KAP olayı',
} as const

export type BacktestScope = keyof typeof backtestScopes
export type BacktestHorizon = typeof backtestHorizons[number]
export type BenchMode = 'bist100' | 'sector' | 'both'
export type BacktestStatus = 'READY' | 'PARTIAL' | 'INSUFFICIENT_DATA'
export type BacktestLabel = 'GÜÇLÜ AL' | 'AL' | 'NÖTR' | 'SAT/ÇIKIŞ' | 'GÜÇLÜ SAT/YÜKSEK RİSK'
  | 'TEMEL PUAN' | 'OLUMLU' | 'OLUMSUZ' | 'NÖTR OLAY' | 'KARMA' | 'BELİRSİZ'

export const backtestLabels: Record<BacktestScope, BacktestLabel[]> = {
  combined: ['GÜÇLÜ AL', 'AL', 'NÖTR', 'SAT/ÇIKIŞ', 'GÜÇLÜ SAT/YÜKSEK RİSK'],
  technical: ['AL', 'NÖTR', 'SAT/ÇIKIŞ'],
  fundamental: ['TEMEL PUAN'],
  news: ['OLUMLU', 'OLUMSUZ', 'NÖTR OLAY', 'KARMA', 'BELİRSİZ'],
}

export interface BacktestConfig {
  from: string
  through: string
  universe: 'selected' | 'historical'
  symbols: string[]
  scope: BacktestScope
  frame: AnalysisFrame
  horizons: BacktestHorizon[]
  benchmark: BenchMode
  commissionBps: number
  slippageBps: number
  strategy: StrategyId | null
  sector: string | null
  label: BacktestLabel | null
  minScore: number | null
  maxScore: number | null
}

export interface BacktestPriceSource {
  name: string
  version: string | null
  updatedAt: string | null
  reference: string | null
}

export interface BacktestCoverageRow {
  symbol: string
  firstPrice: string | null
  lastPrice: string | null
  expected: number | null
  prices: number
  gaps: number | null
  adjustment: string | null
  financialSnapshots: number
  firstFinancialSnapshot: string | null
  newsEvents: number
  firstNewsEvent: string | null
  completeCombined: number
  matchingObservations: number
}

export interface BacktestReadiness {
  canRun: boolean
  checkedAt: string
  scope: BacktestScope
  source: BacktestPriceSource | null
  calendar: { reference: string; from: string; through: string } | null
  historicalUniverse: { reference: string; from: string; through: string; includesDelisted: boolean } | null
  symbols: BacktestCoverageRow[]
  sectors: string[]
  benchmarks: { symbol: string; name: string; kind: 'price' | 'total_return'; prices: number; expected: number }[]
  matched: number
  measurable: number
  unavailableStrategies: { id: StrategyId; count: number; reason: string }[]
  warnings: string[]
}

export interface BacktestRef {
  scope: BacktestScope
  id: string
  version: string
  observedAt: string
  sourceId?: string
  strategy?: StrategyId
}

export interface BacktestPricePoint {
  date: string
  at: string
  price: number
  availableAt: string
}

export interface BacktestBenchmark {
  symbol: string
  kind: 'price' | 'total_return'
  entry: BacktestPricePoint
  exit: BacktestPricePoint
  gross: number
  excess: number
}

export interface BacktestOutcome {
  horizon: BacktestHorizon
  entry: BacktestPricePoint | null
  exit: BacktestPricePoint | null
  gross: number | null
  net: number | null
  bist100: BacktestBenchmark | null
  sector: BacktestBenchmark | null
  issue: string | null
  overlaps: boolean
  overlapsUnique: boolean
}

export interface BacktestObservation {
  key: string
  symbol: string
  sector: string | null
  label: BacktestLabel
  decidedAt: string
  analysisAsOf: string
  score: number | null
  ref: BacktestRef
  strategies: StrategyId[]
  uniqueDay: boolean
  outcomes: BacktestOutcome[]
}

export interface BacktestMetric {
  group: string
  horizon: BacktestHorizon
  total: number
  measured: number
  unavailable: number
  overlapping: number
  mean: number | null
  median: number | null
  positive: number | null
  negative: number | null
  netMean: number | null
  bist100Excess: number | null
  bist100Count: number
  sectorExcess: number | null
  sectorCount: number
}

export interface BacktestResults {
  overall: BacktestMetric[]
  labels: BacktestMetric[]
  symbols: BacktestMetric[]
  sectors: BacktestMetric[]
  strategies: BacktestMetric[]
}

export interface BacktestRun {
  id: string
  recordedAt: string
  version: string
  config: BacktestConfig
  status: BacktestStatus
  readiness: BacktestReadiness
  rules: DecisionModel[]
  fundamentalModels: { modelVersion: string; profile: string | null; categories: { id: string; weight: number }[] }[]
  versions: string[]
  results: { all: BacktestResults; unique: BacktestResults }
  observations: BacktestObservation[]
}

export type BacktestRunSummary = Pick<BacktestRun, 'id' | 'recordedAt' | 'status'> & { scope: BacktestScope; from: string; through: string }
export interface BacktestPageData {
  canRecord: boolean
  history: BacktestRunSummary[]
  run: BacktestRun | null
  totalObservations: number
}

export interface BacktestEvidence {
  observation: BacktestObservation
  snapshot: unknown
}
