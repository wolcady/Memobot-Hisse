export const bistAgentPath = '/api/bist/data-agent'

export type BistUniverse = 'bist30' | 'bist100' | 'all' | 'watchlist'
export type Timeframe = '15m' | '1d' | '1w'
export type SourceMode = 'UNCONNECTED' | 'INTRADAY' | 'DELAYED_15M' | 'EOD_ONLY'
export type QualityStatus =
  | 'READY' | 'DELAYED_15M' | 'EOD_ONLY' | 'STALE' | 'PARTIAL'
  | 'INSUFFICIENT_HISTORY' | 'INSUFFICIENT_GRANULARITY' | 'RATE_LIMITED'
  | 'SOURCE_UNAVAILABLE' | 'SOURCE_NOT_CONFIGURED' | 'LICENSE_UNVERIFIED'
  | 'CORPORATE_ACTION_UNVERIFIED' | 'SCHEMA_ERROR' | 'CALENDAR_UNVERIFIED'
  | 'STORAGE_UNAVAILABLE' | 'REFRESHING'

export type ReasonCode = QualityStatus
  | 'INVALID_CANDLE' | 'DUPLICATE_CANDLE' | 'OUT_OF_ORDER' | 'FUTURE_TIMESTAMP'
  | 'CORPORATE_ACTION_UNADJUSTED' | 'DELAY_UNVERIFIED' | 'UNCOVERED_SYMBOL' | 'EMPTY_RESPONSE' | 'REQUEST_TIMEOUT'

export interface BistInstrument {
  symbol: string
  companyName: string
  isin?: string
  indices: ('BIST30' | 'BIST100')[]
}

export interface BistCandle {
  market: 'BIST'
  assetType: 'equity'
  currency: 'TRY'
  instrument: BistInstrument
  timeframe: Timeframe
  start: string
  end: string
  sourceAt: string
  publishedAt?: string
  receivedAt: string
  delaySeconds: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  tickSize?: number
  aggressor?: { source: 'TRADE_SIDE'; buyVolume: number; sellVolume: number }
  provider: string
  mode: Exclude<SourceMode, 'UNCONNECTED'>
  closed: boolean
  adjustment: 'RAW' | 'ADJUSTED' | 'UNKNOWN'
  corporateActionsVerified: boolean
  corporateActionAffectsSeries?: boolean
  origin: 'native' | 'aggregate'
  quality: QualityStatus
  reasons: ReasonCode[]
}

export interface BistAgentStatus {
  provider: string | null
  mode: SourceMode
  quality: QualityStatus
  reasons: ReasonCode[]
  universe: BistUniverse
  lastRunAt: string | null
  sourceAt: string | null
  receivedAt: string | null
  delaySeconds: number | null
  checkedSymbols: number
  symbolsWithData: number
  uncoveredSymbols: number
  missingCandles: number
  invalidCandles: number
  usingCache: boolean
  cacheAgeSeconds: number | null
  retryAt: string | null
}

export type DecisionFrame = '1d' | '1w'

export interface BistMarketSnapshot {
  id: string
  version: string
  symbol: string
  frame: DecisionFrame
  observedAt: string
  status: BistAgentStatus
  quality: QualityStatus
  reasons: ReasonCode[]
  candle: BistCandle | null
  expectedCloseAt: string | null
  nextDueAt: string | null
  calendarThrough: string | null
  missingCandles: number | null
  invalidCandles: number | null
}

export function initialBistStatus(quality: QualityStatus, universe: BistUniverse = 'bist100'): BistAgentStatus {
  return {
    provider: null, mode: 'UNCONNECTED', quality, reasons: [quality], universe,
    lastRunAt: null, sourceAt: null, receivedAt: null, delaySeconds: null,
    checkedSymbols: 0, symbolsWithData: 0, uncoveredSymbols: 0,
    missingCandles: 0, invalidCandles: 0, usingCache: false, cacheAgeSeconds: null, retryAt: null,
  }
}
