export const eodPricesPath = '/api/bist/eod-prices'
export const eodMarketPath = '/api/bist/eod-market'

export type EodPricesStatus = 'SOURCE_NOT_CONFIGURED' | 'READY' | 'STALE' | 'ACCESS_UNVERIFIED' | 'ACCESS_DENIED'
  | 'RATE_LIMITED' | 'SOURCE_UNAVAILABLE' | 'NO_DATA' | 'SCHEMA_ERROR'

export interface EodPrice {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  adjustedClose: number | null
}

export interface EodPrices {
  provider: 'EODHD'
  symbol: string
  status: EodPricesStatus
  rows: EodPrice[]
  checkedAt: string | null
  fetchedAt: string | null
  retryAt: string | null
}

export interface EodMarketRow {
  symbol: string
  open: number
  high: number
  low: number
  close: number
  shareVolume: number | null
}

export interface EodMarket {
  status: EodPricesStatus
  date?: string
  rows: EodMarketRow[]
  retryAt?: string
  coverage?: {
    referenceDate: string
    total: number
    prices: number
    shares: number
    missing: string[]
  }
}
