export type Period = 'daily' | 'weekly'
export type Universe = 'bist30' | 'bist100' | 'all' | 'watchlist'
export type Confidence = 'high' | 'medium' | 'low'
export type CandidateStatus = 'buy' | 'watch' | 'excluded'
export type Trend = 'up' | 'flat' | 'down'
export type Tone = 'orange' | 'teal' | 'green' | 'red' | 'purple' | 'blue' | 'muted'
export type Indicator = 20 | 50 | 200

export interface PriceZone {
  low: number
  high: number
}

export interface TechnicalData {
  ema: Record<Indicator, number>
  rsi: number
  trend: Trend
  volumeRatio: number
  liquidity: number
  atrPercent: number
  support: PriceZone
  resistance: PriceZone
}

interface FundamentalsBase {
  netProfit: number
  netGrowth: number
  equityGrowth: number
  roe: number
  pe: number
  pb: number
  reportDate: string
}

export type FundamentalData = FundamentalsBase & (
  | {
      kind: 'company'
      revenueGrowth: number
      operatingProfit: number
      operatingGrowth: number
      cashFlow: number
      debtEquity: number
    }
  | {
      kind: 'financial'
      capitalAdequacy: number
      nonPerformingLoans: number
    }
)

export type NewsEffect = 'positive' | 'neutral' | 'negative' | 'unclear'

export interface NewsItem {
  title: string
  source: 'Demo KAP' | 'Demo haber'
  at: string
  type: 'report' | 'capital' | 'disclosure' | 'news'
  effect: NewsEffect
}

export interface Stock {
  symbol: string
  name: string
  sector: string
  price: number
  changes: Record<Period, number>
  technical: Record<Period, TechnicalData>
  fundamentals: FundamentalData
  confidence: Confidence
  membership: Exclude<Universe, 'watchlist' | 'all'> | 'other'
  tone: Tone
  news?: NewsItem
  firstQualifiedOn?: string
}

export interface Candle {
  at: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  ema: Record<Indicator, number>
}

export interface IndexSnapshot {
  id: string
  label: string
  value: number
  changes: Record<Period, number>
  series: Record<Period, number[]>
}

type Position = '' | 'above' | 'below'
type Flag = '' | 'yes' | 'no'
type Profit = '' | 'profit' | 'loss'
type CashFlow = '' | 'positive' | 'negative'

export interface TechnicalFilters {
  ema20: Position
  ema50: Position
  ema200: Position
  rsiMin: string
  rsiMax: string
  dailyTrend: '' | Trend
  weeklyTrend: '' | Trend
  minVolumeRatio: string
  minLiquidity: string
  nearZone: '' | 'support' | 'resistance'
  maxZoneDistance: string
  maxAtr: string
  timeframe: '' | Period
}

export interface FundamentalFilters {
  model: 'sector' | 'company' | 'financial'
  minRevenueGrowth: string
  operatingProfit: Profit
  minOperatingGrowth: string
  netProfit: Profit
  minNetGrowth: string
  cashFlow: CashFlow
  maxDebtEquity: string
  minEquityGrowth: string
  minRoe: string
  maxPe: string
  maxPb: string
  minCapitalAdequacy: string
  maxNonPerformingLoans: string
  reportSince: string
}

export interface NewsFilters {
  kap: Flag
  report: Flag
  capital: Flag
  disclosure: Flag
  effect: '' | NewsEffect
  since: string
}

export interface ScanFilters {
  universe: Universe
  period: Period
  minScore: string
  minConfidence: '' | Confidence
  technical: TechnicalFilters
  fundamental: FundamentalFilters
  news: NewsFilters
}

export interface ScanCheck {
  label: string
  expected: string
  actual: string
  state: 'passed' | 'failed' | 'outside-sector'
}

export interface ScorePart {
  label: string
  value: number
  max: number
  observed: string
}

export interface ScanResult {
  stock: Stock
  status: CandidateStatus
  period: Period
  technicalPeriod: Period
  technicalScore: number
  fundamentalScore: number
  score: number
  technicalParts: ScorePart[]
  fundamentalParts: ScorePart[]
  checks: ScanCheck[]
}

export type AgentStatus = 'ready' | 'delayed' | 'missing' | 'error' | 'unconfigured'
export type AgentId = 'data' | 'news' | 'fundamental' | 'strategy' | 'risk'

export interface Agent {
  id: AgentId
  name: string
  status: AgentStatus
  lastRun?: string
  lastSuccess?: string
  description: string
  issue?: string
}

export interface AgentEvent {
  id: string
  agent: AgentId
  title: string
  description: string
  at: string
}

export type NotificationType = 'daily' | 'weekly' | 'zone' | 'candidate' | 'news'

export interface Notification {
  id: string
  type: NotificationType
  title: string
  description: string
  at: string
  read: boolean
  symbol?: string
}

export type DataScenario = 'delayed' | 'fresh' | 'stale' | 'empty' | 'offline' | 'error'
export type DataState = DataScenario | 'delay-blocked'

export interface MarketData {
  state: DataState
  source: string
  session: 'open' | 'closed' | 'unknown'
  asOf?: string
  delayMinutes?: number
  stocks: Stock[]
  indices: IndexSnapshot[]
}
