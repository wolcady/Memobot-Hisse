import type { EodPricesStatus } from './eod-prices.ts'

export const marketCandlesPath = '/api/bist/market-candles'

export const marketCandleFrames = {
  '15m': { label: '15 dakika', resolution: '15' },
  '30m': { label: '30 dakika', resolution: '30' },
  '1h': { label: '1 saat', resolution: '60' },
  '4h': { label: '4 saat', resolution: '240' },
  '1d': { label: 'Günlük', resolution: 'D' },
  '1w': { label: 'Haftalık', resolution: 'W' },
} as const

export type MarketCandleFrame = keyof typeof marketCandleFrames
export type MarketCandleScope = 'intraday' | 'weekly'
export type MarketCandleStatus = EodPricesStatus | 'PARTIAL' | 'RUNTIME_MISSING' | 'BUSY'

export function isMarketCandleFrame(value: unknown): value is MarketCandleFrame {
  return typeof value === 'string' && Object.hasOwn(marketCandleFrames, value)
}

export interface MarketCandle {
  symbol: string
  start: string
  open: number
  high: number
  low: number
  close: number
  volume: number | null
}

export interface MarketCandleFrameResult {
  start: string | null
  rows: MarketCandle[]
  missing: string[]
}

export interface MarketCandleReport {
  source: 'DataCedar' | 'Bürküt' | 'borsapy'
  status: MarketCandleStatus
  checked: number
  total: number
  referenceDate: string
  listSource?: 'borsapy' | 'snapshot'
  fetchedAt: string | null
  frames: Partial<Record<MarketCandleFrame, MarketCandleFrameResult>>
  retryAt?: string
}
