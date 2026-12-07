import type { MonitorInstrument } from '../../shared/monitor.ts'

export interface ScanSymbol extends MonitorInstrument {
  indexes: string[]
}

export interface DailyBar {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number | null
}

export interface FundamentalSnapshot {
  publishedAt?: string | null
  invalidMetrics?: string[]
  periodEnd: string
  observedAt: string
  finance: boolean
  profit: number | null
  equity: number | null
  roe: number | null
  roa: number | null
  equityRatio: number | null
  operatingCash: number | null
  currentRatio?: number | null
  netDebtToEquity?: number | null
  netProfitMargin?: number | null
  /** Aynı dönemin bir yıl önceki birikimli net kârı. */
  priorProfit?: number | null
  /** Yıllık (aynı dönem) net kâr değişimi, %. */
  profitGrowth?: number | null
  /** Yıllık (aynı dönem) hasılat değişimi, %. */
  revenueGrowth?: number | null
}

export interface ScanQuote {
  symbol: string
  price: number
  priceAt: string
  previousClose: number | null
  volume: number | null
  marketCap?: number
  pe?: number
  dayHigh?: number
  high52?: number
  low52?: number
}

export type FeedFailureCode = 'ACCESS_DENIED' | 'RATE_LIMITED' | 'SOURCE_UNAVAILABLE' | 'SOURCE_REQUIRED'

export class FeedFailure extends Error {
  readonly code: FeedFailureCode
  readonly retryAt?: string
  constructor(code: FeedFailureCode, retryAt?: string) {
    super(code)
    this.code = code
    this.retryAt = retryAt
  }
}

export interface MonitorFeed {
  delayMinutes: number
  symbols(signal: AbortSignal): Promise<ScanSymbol[]>
  daily(symbols: string[], through: string, limit: number, signal: AbortSignal): Promise<Map<string, DailyBar[]>>
  fundamentals(symbols: ScanSymbol[], signal: AbortSignal): Promise<Map<string, FundamentalSnapshot>>
  quotes(symbols: string[], signal: AbortSignal): Promise<ScanQuote[]>
  /** XU100 günlük mumları (piyasa rejimi ve karşılaştırma için). İsteğe bağlı. */
  index?(through: string, limit: number, signal: AbortSignal): Promise<DailyBar[]>
  usdTry?(through: string, limit: number, signal: AbortSignal): Promise<{date: string; close: number}[]>
}

export interface MonitorSource {
  connect(signal: AbortSignal): Promise<MonitorFeed>
}
