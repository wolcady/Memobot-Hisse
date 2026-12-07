import type { BorsapyStatus } from './borsapy.ts'
import type { MarketCandle, MarketCandleFrame } from './market-candles.ts'

export const intradayPilotPath = '/api/bist/intraday-pilot'
export const intradayBenchmark = 'XU100'
export const intradayBatchSize = 12
export const intradayReplayStrategies = { EMA: 'EMA 9/21', S01: 'AlphaTrend' } as const
export type IntradayReplayStrategy = keyof typeof intradayReplayStrategies

export interface IntradayRequestRow {
  symbol: string
  since?: string
}

export interface IntradayBatch {
  status: BorsapyStatus
  series: Record<string, MarketCandle[]>
}

export interface PilotBacktestView {
  status: 'WAITING' | 'COLLECTING' | 'READY' | 'PARTIAL' | 'UNAVAILABLE'
  latestExpected: string | null
  universeDate: string | null
  expected: number
  coverage: { symbol: string; total: number; first: string | null; last: string | null; latestSession: number }[]
  result: {
    symbol: string
    strategy: IntradayReplayStrategy
    frame: MarketCandleFrame
    bars: number
    evaluated: number
    signals: number
    measured: number
    benchmarkMatched: number
    meanReturn: number | null
    meanExcess: number | null
  } | null
}
