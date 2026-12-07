import type { BrokerDisclosure, BrokerMailStatus } from './disclosure.ts'
import type { MonitorInstrument, MonitorReport } from './monitor.ts'

export const dailyAnalysisPath = '/api/bist/daily-analysis'
export const shadowVersion = 'bist-s19-shadow-1'
export const shadowHorizons = [5, 20, 60] as const
export const shadowMinimumTurnover = 5_000_000

export interface AnalysisBar {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number | null
}

export interface MarketFeature {
  day: number | null
  week: number | null
  momentum: number | null
  volatility: number | null
  volumeZ: number | null
}

export interface MarketSnapshot {
  date: string
  observedAt: string
  universe: MonitorInstrument[]
  index: { date: string; close: number }[]
  features: Record<string, MarketFeature>
  usdTry?: {date: string; close: number}[]
  usdObservedAt?: string
  checked: number
}

export interface MarketSector {
  sector: string
  total: number
  covered: number
  day: number | null
  week: number | null
  relativeWeek: number | null
}

export interface ShadowRank extends MonitorInstrument {
  rank: number
  sectorRank: number
  sectorSize: number
  score: number
  excessWeek: number
  sectorExcessWeek: number | null
  volatility: number
  volumeZ: number | null
  baselineRank: number | null
  shadowCandidateRank: number | null
}

export interface MarketAnalysis {
  observedAt: string
  total: number
  checked: number
  rising: number
  falling: number
  flat: number
  index: MarketSnapshot['index']
  indexDay: number | null
  indexWeek: number | null
  usdEquivalent?: { day: number | null; week: number | null; observedAt: string; source: 'XU100_USDTRY_PROXY' }
  sectors: MarketSector[]
  ranking: { version: typeof shadowVersion; eligible: number; rows: ShadowRank[] }
}

export interface DailyAnalysisView {
  date: string | null
  dates: string[]
  reports: MonitorReport[]
  disclosures?: BrokerDisclosure[]
  brokerMail?: { state: BrokerMailStatus; checkedAt: string | null }
  market: MarketAnalysis | null
  preopenComparison: { dataDate: string; rows: ShadowRank[] } | null
  status: 'COLLECTING' | 'READY' | 'PARTIAL' | 'UNAVAILABLE' | 'WAITING'
}

export interface AnalysisCandidateChart {
  bars: AnalysisBar[]
  kap: { title: string; at: string; url: string }[]
  kapAvailable: boolean
}
