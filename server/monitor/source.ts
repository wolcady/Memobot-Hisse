export interface ScanSymbol {
  symbol: string
  name: string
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
}

export interface ScanQuote {
  symbol: string
  price: number
  priceAt: string
  previousClose: number | null
  volume: number | null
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
}

export interface MonitorSource {
  connect(signal: AbortSignal): Promise<MonitorFeed>
}
