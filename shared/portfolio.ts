export const portfolioPath = '/api/bist/portfolio'
export const portfolioRefreshMs = 15 * 60_000

export interface PortfolioIntradayPrices {
  expectedAt: string
  marks: Map<string, { close: number; at: string }>
}

export type BotAdvice = 'YES' | 'NO' | 'UNKNOWN'
export type Attribution = 'OWN' | 'UNKNOWN' | 'MEMOBOT_UNLINKED' | 'MEMOBOT_MATCHED'
export const portfolioOperationLabels = { OPEN: 'Açılış', ADD: 'Ek alım', PARTIAL: 'Kısmi satış', CLOSE: 'Tam satış' }
export const attributionLabels: Record<Attribution, string> = {
  OWN: 'Kendi kararı', UNKNOWN: 'Bilinmiyor', MEMOBOT_UNLINKED: 'MemoBot önerisi · sinyal bulunamadı',
  MEMOBOT_MATCHED: 'MemoBot önerisi · doğrulanmış',
}
export interface SignalChoice {
  id: string
  symbol: string
  publishedAt: string
  activatedAt: string | null
  strategy: string
  entry: number | null
  stop: number | null
}
export interface PortfolioInput {
  id: string
  date: string
  symbol: string
  side: 'BUY' | 'SELL'
  quantity: number
  price: number
  fee: number
  origin: 'MANUAL' | 'MEMOBOT'
  actor?: string
  recordedBy?: string
  executedAt?: string
  botAdvice?: BotAdvice
  signalId?: string
}
export interface PortfolioTrade extends PortfolioInput {
  recordedAt: string
  realized: number | null
  disposedCost?: number
  portfolioId?: string
  positionId?: string
  operation?: keyof typeof portfolioOperationLabels
  attribution?: Attribution
  match?: SignalChoice
  positionMatch?: SignalChoice
  positionAttribution?: Attribution
}
export interface CashMovement { id: string; date: string; kind: 'DEPOSIT' | 'WITHDRAWAL'; amount: number }
export interface PortfolioAnalytics {
  costMethod: string
  cash: number | null
  movements: CashMovement[]
  portfolioReturn: number | null
  equity: { day: string; equity: number | null; returnPercent: number | null; benchmarkPercent: number | null; drawdownPercent: number | null }[]
  contribution: { symbol: string; sector: string | null; realized: number; unrealized: number | null }[]
  coverage: { holdings: number; priced: number; missing: string[]; knownCost: number; totalCost: number }
  decisionSummary?: { source: string; positions: number; sells: number; fees: number; realized: number; unrealized: number | null; avgCalendarDays: number | null }[]
  own: PortfolioTrade[]
  botSupported: PortfolioTrade[]
  unknown: PortfolioTrade[]
  modelOnly: { id: string; day: string; symbol: string; strategy: string | null; status: string; returnPercent: number | null; openCloseReturnPercent: number | null }[]
  matches: { tradeId: string; positionId: string | null; signalId: string; symbol: string; modelEntry: number | null;
    executedPrice: number; delaySeconds: number | null; priceDifferencePercent: number | null;
    actualNetPercent: number | null; realizedQuantity: number | null; actualR: number | null;
    actualLastSaleAt?: string | null; modelExitDate?: string | null; actualExitedBeforeModel?: boolean | null;
    modelGrossPercent: number | null; modelNetPercent: number | null; modelR: number | null; rDifference: number | null }[]
}
export interface Holding {
  symbol: string
  sector?: string
  quantity: number
  cost: number
  averageCost: number
  price: number | null
  date: string | null
  priceAt?: string
  value: number | null
  unrealized: number | null
  weight: number | null
  beta: number | null
  riskContribution: number | null
}
export interface PortfolioView {
  day: string
  pricingDay: string | null
  intradayExpectedAt: string | null
  trades: PortfolioTrade[]
  holdings: Holding[]
  knownValue: number
  knownCost: number
  totalCost: number
  realized: number
  realizedToday: number
  unrealized: number | null
  groups?: { group: string; symbols: string[]; weight: number | null }[]
  sectors: { sector: string; weight: number }[]
  signalChoices?: SignalChoice[]
  analytics?: PortfolioAnalytics
  risk: { sample: number; volatility: number | null; beta: number | null; drawdown: number | null;
    pairs: { a: string; b: string; correlation: number }[] }
  warnings: { kind: 'CONCENTRATION' | 'PRICE' | 'RISK' | 'KAP'; text: string }[]
}
