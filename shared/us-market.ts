import type { ReplayObservedTrade } from './strategy-replay.ts'

export const usMarketPath = '/api/us/market'

export interface UsForwardRule {
  version: string
  commissionBps: number
  slippageBps: number
  maxHoldBars: number
}

export interface UsForwardRecord {
  id: string
  scanId: string
  symbol: string
  exchange: UsExchange
  feed: UsStockFeed
  session: string
  publishedAt: string
  decisionVersion: string
  policyVersion: string
  strategy: UsTechnicalStrategy
  strategyVersion: string
  score: number
  combinedPreview?: UsScanDecision['combinedPreview']
  marketContextPreview?: UsScanDecision['marketContextPreview']
  entry: number
  stop: number
  target: number
  rule: UsForwardRule
  firstBar: number
  regular: { open: number; close: number }
  status: 'OPEN' | ReplayObservedTrade['status']
  coverage: 'PENDING' | 'TIMELY' | 'LATE' | 'INSUFFICIENT'
  outcome: ReplayObservedTrade | null
  resolvedAt: string | null
}

export interface UsForwardView {
  rule: UsForwardRule
  error: string | null
  totals: { pending: number; timely: number; late: number; insufficient: number; noTrigger: number }
  cohorts: (UsForwardCohort & { id: string; sample: number; sessions: number; winPercent: number; meanNetR: number; conservativeStops: number })[]
  records: UsForwardRecord[]
  shadowComparison?: { cohort: UsForwardCohort; combinedVersion: string; sample: number; sessions: number;
    technicalHigh: UsShadowGroup; technicalLow: UsShadowGroup; combinedHigh: UsShadowGroup; combinedLow: UsShadowGroup;
    marketOn: UsShadowGroup; marketOff: UsShadowGroup; marketMixed: UsShadowGroup }[]
}

export interface UsShadowGroup { sample: number; winPercent: number | null; meanNetR: number | null }

export interface UsForwardCohort {
  strategy: UsTechnicalStrategy
  strategyVersion: string
  decisionVersion: string
  policyVersion: string
  ruleVersion: string
  feed: UsStockFeed
}

export interface UsFrozenForwardModel {
  id: string
  cohort: UsForwardCohort
  version: string
  frozenAt: string
  evaluateFrom: string
  evaluateThrough: string
  trainingFrom: string
  trainingFingerprint: string
  trainingSample: number
  trainingSessions: number
  baselineProbability: number
  buckets: { minimum: number; sample: number; probability: number; shadowPoints: number }[]
}

export interface UsForwardModelView {
  minimumSamples: number
  minimumSessions: number
  models: {
    model: UsFrozenForwardModel
    evaluation: {
      state: 'COLLECTING' | 'INSUFFICIENT' | 'IMPROVED' | 'NO_GAIN'
      sample: number; sessions: number; baselineBrier: number | null; modelBrier: number | null
      pairedSessionGain: number | null
    }
  }[]
}
export const usExchanges = ['NYSE', 'NASDAQ'] as const
export type UsExchange = typeof usExchanges[number]
export type UsStockFeed = 'iex' | 'sip'
export type UsOptionFeed = 'indicative' | 'opra'

export interface UsAsset {
  symbol: string
  name: string
  exchange: UsExchange
  paperTradable: boolean
}

export interface UsPaperStatus {
  accountRef?: string
  accountStatus: string
  blocked: boolean
  cashUsd: number | null
  buyingPowerUsd: number | null
  equityUsd: number | null
  priorEquityUsd: number | null
  session: { open: boolean; at: string; nextOpen: string; nextClose: string }
}

export interface UsPaperPortfolio {
  account: UsPaperStatus
  positions: { symbol: string; side: string; quantity: number | null; marketValueUsd: number | null; unrealizedUsd: number | null }[]
  orders: { id: string; symbol: string; side: string; status: string; quantity: number | null; filledQuantity: number | null }[]
  orderLimitReached: boolean
  hasOtherAssets: boolean
}

/**
 * Opsiyon tarafının broker anlık görüntüsü (V6-RSK-006 mutabakatı için). `UsPaperPortfolio`
 * bilerek yalnız hisseyi taşır; bu ayrı tip, opsiyon pozisyonlarının hisse listesine karışmasını
 * yapısal olarak engeller.
 */
export interface UsOptionBrokerSnapshot {
  observedAt: string
  positions: { symbol: string; side: string; quantity: number | null; marketValueUsd: number | null }[]
  orders: { id: string; symbol: string; side: string; status: string; quantity: number | null }[]
  orderLimitReached: boolean
}

export const usPaperLimits = {
  maxPositionUsd: 'İşlem başına azami tutar (USD)',
  maxTradeRiskUsd: 'İşlem başına azami planlı risk (USD)',
  maxExposureUsd: 'Toplam azami maruziyet (USD)',
  maxSectorUsd: 'Sektör başına azami maruziyet (USD)',
  maxDayLossUsd: 'Günlük azami kayıp (USD)',
  maxSpreadPercent: 'Azami alış-satış farkı (%)',
  minDollarVolumeUsd: 'Asgari 15 dakikalık ortalama işlem tutarı (USD)',
  minRewardRisk: 'Asgari kâr / risk oranı',
} as const

export type UsPaperLimits = Record<keyof typeof usPaperLimits, number>

export interface UsPaperPreflight {
  symbol: string
  at: string
  scanId: string
  status: 'READY' | 'BLOCKED'
  decisionEpisodeId?: string
  reasons: string[]
  plan: { qty: number; limit: number; stop: number; target: number; exposureUsd: number; plannedRiskUsd: number;
    strategy?: UsTechnicalStrategy; strategyVersion?: string } | null
}

/**
 * V6-RSK-006 guard gozlem kaydi. `enforced` guard yapilandirildiginda (true) artik gercek bir veto
 * uretir: mode ALLOW degilse veya hic hukum alinamadiysa (skipped doluysa) yeni pozisyon/emir
 * durur; mevcut pozisyonlar/cikislar etkilenmez (sahip karari 25.12.2026: once gozlem+host
 * dogrulamasi; 26.12.2026 "2 sonra 1 yapalim" onayiyla zorlamaya gecildi, V6-XPH-0041).
 */
export interface UsRiskGuardObservation {
  at: string
  enforced: boolean
  mode: 'ALLOW' | 'NO_NEW_RISK' | 'HALT' | null
  skipped: string | null
  reasons: string[]
  reconciliation: 'MATCHED' | 'MISMATCH' | 'UNKNOWN' | 'NOT_APPLICABLE' | null
  lossFraction: number | null
}

export interface UsPaperSettingsView {
  limits: UsPaperLimits | null
  scanId: string | null
  symbols: string[]
  last: UsPaperPreflight | null
  riskGuard: UsRiskGuardObservation | null
  automatic: boolean
  orderError: string | null
  canAutomate: boolean
  reconciling: boolean
  orders: UsPaperOrder[]
}

export type UsPaperOrderState = 'SUBMITTING' | 'ENTRY_PENDING' | 'ENTRY_PARTIAL' | 'ENTRY_FILLED' | 'CANCEL_PENDING' |
  'PROTECTED' | 'CLOSED' | 'VOID' | 'UNKNOWN' | 'ATTENTION'

export interface UsPaperOrder {
  id: string
  symbol: string
  createdAt: string
  updatedAt: string
  marketBarEnd: string
  scanId: string
  state: UsPaperOrderState
  plan: NonNullable<UsPaperPreflight['plan']>
  filledQty: number
  entryAvg: number | null
  exitQty: number
  exitAvg: number | null
  realizedGrossUsd: number | null
  fillObservedAt?: string
  exitObservedAt?: string
  brokerStatus: string | null
  detail: string
}

export interface UsMarketView {
  exchanges: UsExchange[]
  paperConfigured: boolean
  secConfigured: boolean
  exchangeCounts: Record<UsExchange, number> | null
  refreshedAt: string | null
  assets: UsAsset[]
  fundamentals: { stored: number; batch: UsFundamentalBatch | null; autoUpdates: boolean }
}

export const usFundamentalMetrics = {
  revenueGrowth: 'Yıllık gelir büyümesi',
  netMargin: 'Net kâr marjı',
  cashFlowMargin: 'Faaliyet nakit akışı marjı',
  liabilitiesRatio: 'Yükümlülük / varlık',
  grossMargin: 'Brüt kâr marjı',
  operatingMargin: 'Faaliyet kâr marjı',
  returnOnAssets: 'Ortalama varlık kârlılığı',
  returnOnEquity: 'Ortalama özkaynak kârlılığı',
  equityRatio: 'Özkaynak / varlık',
  currentRatio: 'Cari oran',
  cashRatio: 'Nakit / kısa vadeli yükümlülük',
  freeCashFlowMargin: 'Serbest nakit akışı marjı',
  cashToAssets: 'Nakit / varlık',
  assetTurnover: 'Varlık devir hızı',
  netIncomeGrowth: 'Net kâr büyümesi',
  operatingIncomeGrowth: 'Faaliyet kârı büyümesi',
  cashFlowGrowth: 'Faaliyet nakit akışı büyümesi',
  equityGrowth: 'Özkaynak büyümesi',
  cashConversion: 'Faaliyet nakit akışı / net kâr',
  interestCoverage: 'Faaliyet kârı / faiz gideri',
} as const

export type UsFundamentalMetric = keyof typeof usFundamentalMetrics

export interface UsFundamentalRule {
  metric: UsFundamentalMetric
  role: 'gate' | 'score'
  threshold: number
}

export interface UsFundamentalPolicyInput {
  maxReportDays: number
  profiles: { sicPrefix: string; rules: UsFundamentalRule[] }[]
}

export interface UsFundamentalPolicy extends UsFundamentalPolicyInput {
  version: string
  savedAt: string
}

export interface UsFundamentalDecision {
  symbol: string
  state: 'PASS' | 'FAIL' | 'REVIEW'
  sic: string | null
  score: number | null
  reasons: string[]
  metrics?: Record<UsFundamentalMetric, number | null>
  coverage?: number
  fiscalEnd?: string | null
  observedAt?: string
}

export interface UsFundamentalScreen {
  policy: UsFundamentalPolicy | null
  counts: Record<UsFundamentalDecision['state'], number>
  decisions: UsFundamentalDecision[]
  progress?: { eligible: number; excluded: number; stored: number; secConfigured: boolean; autoUpdates: boolean; batch: UsFundamentalBatch | null }
}

export interface UsFundamentalBatch {
  startedAt: string
  finishedAt: string | null
  total: number
  processed: number
  stored: number
  unavailable: number
  state: 'running' | 'stopping' | 'stopped' | 'completed'
  message: string | null
}

export interface UsFundamental {
  symbol: string
  cik: string
  fiscalEnd: string | null
  observedAt: string
  sic?: string
  sicDescription?: string
  annual: {
    revenue: number | null
    revenueGrowth: number | null
    netIncome: number | null
    operatingCashFlow: number | null
    cashAndEquivalents: number | null
    assets: number | null
    liabilities: number | null
    grossProfit?: number | null
    operatingIncome?: number | null
    equity?: number | null
    currentAssets?: number | null
    currentLiabilities?: number | null
    capitalExpenditure?: number | null
    interestExpense?: number | null
    priorAssets?: number | null
    priorEquity?: number | null
    priorNetIncome?: number | null
    priorOperatingIncome?: number | null
    priorOperatingCashFlow?: number | null
  }
  sources: { filed: string; accession: string; url: string }[]
}

export interface UsSecDisclosure {
  accession: string
  form: string
  filed: string
  acceptedSource: string | null
  items: string[]
  headline: string
  important: boolean
  url: string
}

export interface UsDisclosureView {
  observedAt: string | null
  status: 'CURRENT' | 'STALE' | 'NOT_CHECKED'
  error: string | null
  filings: (UsSecDisclosure & { seenAt: string })[]
}

export const usResearchMetrics = {
  revenue: 'Gelir', netIncome: 'Net kâr', operatingCashFlow: 'Faaliyet nakit akışı',
  cashAndEquivalents: 'Nakit ve nakit benzerleri', assets: 'Varlıklar', liabilities: 'Yükümlülükler',
} as const

export interface UsFundamentalResearch {
  pythonAvailable: boolean
  agentsConfigured: boolean
  eligible: boolean
  usedToday: number
  openbb?: {
    at: string; fiscalEnd: string; version: string; secObservedAt: string
    comparisons: { metric: keyof typeof usResearchMetrics; edgar: number | null; openbb: number | null }[]
  }
  agents?: {
    at: string; version: string; model: string; scanId: string; text: string; sources: UsFundamental['sources']
  }
}

export interface UsDailyBar {
  at: string
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface UsPriceHistory {
  symbol: string
  feed: UsStockFeed
  observedAt: string
  bars: UsDailyBar[]
  missingSessions: number
  high52: number | null
  low52: number | null
}

export interface UsOptionChainFetchEvidence {
  pages: number
  partitions: number
  rawCount: number
  uniqueCount: number
  excludedRoot: number
  invalidIdentity: number
  outOfScope: number
  duplicateCount: number
  conflicts: number
  complete: boolean
}
export interface UsOptionIvSeries {
  version: string
  symbol: string
  side: 'CALL' | 'PUT'
  feed: UsOptionFeed
  stockFeed: UsStockFeed
  day: string
  observedAt: string
  iv30: number
  expirations: string[]
}
export interface UsOptionVolatilityContext {
  version: string
  atm30: number | null
  historyDays: number
  historySpanDays: number
  historyStatus: 'READY' | 'INSUFFICIENT' | 'FLAT' | 'NO_CURRENT'
  ivRank: number | null
  ivPercentile: number | null
  hv20: number | null
  hv60: number | null
}
export interface UsOptionVolatilityEvidence {
  version: string
  contractIv: number
  context: UsOptionVolatilityContext
  ivHv20: number | null
  crushRisk: 'ELEVATED' | 'NOT_ELEVATED' | 'UNKNOWN'
  stress: { relativeDropPercent:number; shockedIv:number; dropVolPoints:number }[]
  selectionPenalty: number
}
export interface UsOptionScoreEvidence {
  version: string
  evaluatedAt: string
  total: number | null
  threshold: number
  status: 'QUALIFIED' | 'BELOW_THRESHOLD' | 'VETO'
  components: { technical:number; greeks:number; volatility:number; liquidity:number; market:number; rewardRisk:number } | null
  missing: string[]
  reasons: string[]
  premiumRewardRisk: number | null
  underlyingRewardRisk: number | null
}
export interface UsOptionChainAudit {
  riskSummary?: { evaluated:number; passed:number; rejected:Record<string,number>; bestQuantity:number|null }
  scoreSummary?: { version:string; threshold:number; evaluated:number; qualified:number; vetoed:number; belowThreshold:number; best: {symbol:string; score:UsOptionScoreEvidence}[] }

  liquidity?: { shortlisted:number; passed:number; rejected:Record<string,number>; volumeDay:string|null; sourceError:string|null }

  volatilityContext?: UsOptionVolatilityContext
  version: string
  observedAt: string
  underlying: string
  side: 'CALL' | 'PUT'
  feed: UsOptionFeed
  from: string
  through: string
  strikeLow: number
  strikeHigh: number
  received: number
  eligible: number
  greekCoverage?: { evaluated:number; passed:number; missing:number; invalid:number; stale:number }
  fetch: UsOptionChainFetchEvidence
  rejected: Record<string,number>
}
export interface UsOptionChain {
  fetchEvidence?: UsOptionChainFetchEvidence
  underlying: string
  feed: UsOptionFeed
  observedAt: string
  expiration: string
  truncated: boolean
  contracts: UsOptionContract[]
}

export interface UsOptionGreeksSnapshot {
  source: 'ALPACA'
  receivedAt: string
  calculatedAt: null
  delta: number | null
  gamma: number | null
  theta: number | null
  vega: number | null
  rho: number | null
}
export interface UsOptionGreeksEvidence {
  version: string
  source: 'ALPACA'
  receivedAt: string
  calculatedAt: null
  quoteAt: string
  delta: number
  gamma: number
  theta: number
  vega: number
  rho: number
  underlyingPrice: number
  shockPercent: number
  deltaChange: number
  favorablePremiumChange: number
  adversePremiumChange: number
  gammaRisk: 'NORMAL' | 'HIGH'
  thetaSign: 'NEGATIVE' | 'ZERO' | 'POSITIVE'
  selectionPenalty: number
}
export interface UsOptionLiquidityEvidence {
  version: string
  observedAt: string
  volumeDay: string
  previousSessionVolume: number
  openInterest: number
  openInterestDate: string
  bidSize: number
  askSize: number
  multiplier: number
  deliverableShares: number
  premiumCostUsd: number
  spreadCostUsd: number
  spreadPercent: number
  dte: number
  moneynessPercent: number
  liquidityScore: number
  selectionPenalty: number
  indicative: boolean
}
export interface UsOptionContract {
  bidSize?: number | null
  askSize?: number | null
  impliedVolatility?: number | null
  greeks?: UsOptionGreeksSnapshot
  symbol: string
  side: 'CALL' | 'PUT'
  expiration: string
  strike: number
  bid: number | null
  ask: number | null
  quoteAt: string | null
  delta: number | null
}

export interface UsOptionRiskSettings {
  referenceCapitalUsd: number
  maxPositionPremiumPercent: number
  maxTotalPremiumPercent: number
  maxDailyLossPercent: number
  maxCorrelatedPremiumPercent: number
  maxDirectionalPremiumPercent: number
  maxPositions: number
  maxContracts: number
}
export const defaultUsOptionRiskSettings: UsOptionRiskSettings = {
  referenceCapitalUsd:10000,maxPositionPremiumPercent:2,maxTotalPremiumPercent:10,maxDailyLossPercent:3,
  maxCorrelatedPremiumPercent:4,maxDirectionalPremiumPercent:6,maxPositions:8,maxContracts:10,
}
export interface UsOptionRiskReturn { day:string; previousDay:string; value:number }
export interface UsOptionRiskEvidence {
  version:string
  evaluatedAt:string
  quantity:number
  multiplier:number
  premiumUsd:number
  maximumLossUsd:number
  plannedStopLossUsd:number
  referenceCapitalUsd:number
  availableBudgetUsd:number
  correlatedPremiumUsd:number
  unknownCorrelationCount:number
  maxSignedCorrelation:number|null
  returns:UsOptionRiskReturn[]
  limits:UsOptionRiskSettings
}
export interface UsOptionRiskView {
  version:string
  day:string
  limits:UsOptionRiskSettings
  openCount:number
  openPremiumUsd:number
  callPremiumUsd:number
  putPremiumUsd:number
  realizedGrossLossUsd:number
  openEntryLossUsd:number
  unknownMarkPremiumUsd:number
  dailyLossUsd:number
  dailyLossLimitUsd:number
  dailyLocked:boolean
  legacyUnknownCount:number
  reasons:string[]
}
export interface UsOptionExitSettings {
  breakEvenEnabled:boolean
  breakEvenTriggerPercent:number
  trailingEnabled:boolean
  trailingTriggerPercent:number
  trailingDistancePercent:number
  maxHoldDays:number
  exitBeforeExpiryDays:number
}
export const defaultUsOptionExitSettings:UsOptionExitSettings={
  breakEvenEnabled:true,breakEvenTriggerPercent:20,trailingEnabled:true,trailingTriggerPercent:35,
  trailingDistancePercent:15,maxHoldDays:7,exitBeforeExpiryDays:2,
}
export type UsOptionExitReason='FIXED_STOP'|'BREAK_EVEN'|'TRAILING_STOP'|'TARGET'|'UNDERLYING_INVALIDATED'|'TIME_EXIT'|'EXPIRY_EXIT'|'EXPIRY_UNMEASURED'
export interface UsOptionExitPlan {
  version:string
  policy:UsOptionExitSettings
  initialStop:number
  activeStop:number
  peakBid:number|null
  timeDeadline:string
  mode:'FIXED'|'BREAK_EVEN'|'TRAILING'
  updatedAt:string
  lastQuoteAt:string|null
  changes:{at:string;quoteAt:string;from:number;to:number;mode:'BREAK_EVEN'|'TRAILING'}[]
  reason:UsOptionExitReason|null
}
export interface UsOptionSettings {
  exit?:UsOptionExitSettings
  risk?: UsOptionRiskSettings
  automatic: boolean
  feed: UsOptionFeed
  minDays: number
  maxDays: number
  maxSpreadPercent: number
  stopPercent: number
  targetPercent: number
}

export const defaultUsOptionSettings: UsOptionSettings = {
  automatic: false, risk: {...defaultUsOptionRiskSettings}, exit:{...defaultUsOptionExitSettings}, feed: 'indicative', minDays: 14, maxDays: 45, maxSpreadPercent: 15, stopPercent: 30, targetPercent: 60,
}

export interface UsOptionModel {
  version: string
  completed: number
  holdout: number
  baselineBrier: number | null
  modelBrier: number | null
  active: boolean
}

export const usOptionStrategyIds = ['OPT_TREND','OPT_MOMENTUM','OPT_BREAKOUT','OPT_VOLATILITY','OPT_MEAN_REVERSION'] as const
export type UsOptionStrategyId = typeof usOptionStrategyIds[number]
export const usOptionStrategyLabels: Record<UsOptionStrategyId,string> = {
  OPT_TREND:'Trend devamı',OPT_MOMENTUM:'Momentum',OPT_BREAKOUT:'Kanal kırılımı',
  OPT_VOLATILITY:'Volatilite sıkışması',OPT_MEAN_REVERSION:'Ortalamaya dönüş',
}
export interface UsOptionMarketContext {
  version: string
  asOf: string | null
  evaluatedAt: string
  state: 'RISK_ON' | 'RISK_OFF' | 'MIXED' | 'INSUFFICIENT'
  score: number | null
  spy: number | null
  qqq: number | null
  iwm: number | null
  sectorCoverage: number
  sectorBreadth: number | null
  vix: UsVixClose | null
  volatility: 'LOW' | 'NORMAL' | 'HIGH' | 'EXTREME' | 'UNKNOWN'
  reasons: string[]
}
export interface UsOptionMarketGate {
  contextVersion: string
  side: 'CALL' | 'PUT'
  status: 'PASS' | 'BLOCKED'
  sectorProxy: string | null
  sectorChange: number | null
  relativePoints: number | null
  reasons: string[]
}

export interface UsOptionEventGate {
  version: string
  symbol: string
  evaluatedAt: string
  status: 'PASS' | 'BLOCKED'
  sec: 'CURRENT' | 'UNKNOWN' | 'NOT_APPLICABLE'
  news: 'CURRENT' | 'UNKNOWN'
  calendar: 'CURRENT' | 'UNKNOWN'
  reasons: string[]
  events: { source: 'SEC' | 'ALPACA' | 'FMP'; title: string; at: string; url?: string }[]
}
export interface UsOptionCalendarView {
  configured: boolean
  observedAt: string | null
  status: 'CURRENT' | 'UNKNOWN'
  error: string | null
}
export interface UsOptionDirectionEvidence {
  eventGate?: UsOptionEventGate
  marketGate?: UsOptionMarketGate

  primaryStrategy?: UsOptionStrategyId
  targetSource?: 'OBSERVED_LEVEL' | 'RISK_PROJECTION' | 'MEAN'

  version: string
  side: 'CALL' | 'PUT'
  candleEnd: string
  regime: UsScanReport['results'][number]['regime']
  volumeRatio: number
  ema8: number
  ema21: number
  momentum3Percent: number
  confirmation: 'TREND' | 'BREAKOUT' | 'MOMENTUM' | 'VOLATILITY' | 'MEAN_REVERSION'
  strategies: (UsTechnicalStrategy | UsOptionStrategyId)[]
  invalidation: number
  underlyingTarget: number
  underlyingRewardRisk: number
}

export interface UsOptionPortfolioEntry {
  version:string
  quantity:number
  multiplier:number
  costUsd:number
  openedAt:string
}
export interface UsOptionPortfolioMovement {
  recordId:string
  at:string
  kind:'BUY'|'SELL'|'UNMEASURED'
  cashChangeUsd:number
  realizedPnlUsd:number|null
}
export interface UsOptionPortfolioView {
  version:string
  state:'NOT_STARTED'|'READY'|'INCOMPLETE_VALUATION'|'INTEGRITY_ERROR'
  initializedAt:string|null
  observedAt:string
  initialCapitalUsd:number
  cashUsd:number|null
  openCostUsd:number|null
  knownOpenValueUsd:number|null
  openValueUsd:number|null
  equityUsd:number|null
  conservativeEquityUsd:number|null
  realizedPnlUsd:number|null
  unrealizedPnlUsd:number|null
  totalPnlUsd:number|null
  returnPercent:number|null
  staleMarks:number
  unresolvedExpiries:number
  unresolvedCostUsd:number
  legacyRecords:number
  openCount:number
  closedMeasuredCount:number
  feesUsd:number
  movements:UsOptionPortfolioMovement[]
  reasons:string[]
}
export interface UsOptionMonitorPoint {
  at:string
  quoteAt:string
  bid:number
  ask:number
  underlying:number|null
  iv:number|null
  delta:number|null
  gamma:number|null
  theta:number|null
  vega:number|null
  rho:number|null
}
export interface UsOptionMonitoring {
  version:string
  observedAt:string
  state:'CURRENT'|'PARTIAL'|'UNAVAILABLE'|'SESSION_CLOSED'|'CLOSED'
  source:'SNAPSHOT'|'QUOTE_FALLBACK'|'NONE'
  quoteAt:string|null
  bid:number|null
  ask:number|null
  underlyingAt:string|null
  underlying:number|null
  underlyingChangePercent:number|null
  greeks:UsOptionGreeksSnapshot|null
  iv:number|null
  ivChangePoints:number|null
  premiumReturnPercent:number|null
  positionValueUsd:number|null
  unrealizedPnlUsd:number|null
  remainingPremiumRiskUsd:number|null
  stopDistancePercent:number|null
  targetDistancePercent:number|null
  spreadPercent:number|null
  daysToExpiry:number
  maxObservedReturnPercent:number|null
  minObservedReturnPercent:number|null
  alerts:string[]
  points:UsOptionMonitorPoint[]
}
export interface UsOptionLearningFeatures {
  baseKey:string
  cohortKey:string
  strategy:UsOptionRecommendation['strategy']
  feed:UsOptionFeed
  stockFeed:UsStockFeed
  side:'CALL'|'PUT'
  dteBand:'SHORT'|'LONG'
  deltaBand:'LOW'|'HIGH'
  volatility:'ELEVATED'|'NOT_ELEVATED'|'UNKNOWN'
  regime:string
}
export interface UsOptionLearningCohort {
  features:UsOptionLearningFeatures
  samples:number
  wins:number
  netWinRate:number
  meanNetReturnPercent:number
  netPnlUsd:number
  wilsonLowerPercent:number
  estimatedWinPercent:number
  baselineWinPercent:number
  holdout:number
  baselineBrier:number|null
  modelBrier:number|null
  status:'COLLECTING'|'NO_ADVANTAGE'|'REVIEW_POSITIVE'|'REVIEW_NEGATIVE'
}
export interface UsOptionLearningEvidence {
  version:string
  evaluatedAt:string
  features:UsOptionLearningFeatures
  cohort:UsOptionLearningCohort|null
  mode:'SHADOW'
}
export interface UsOptionLearningView {
  version:string
  mode:'SHADOW'
  observedAt:string
  verified:number
  rejected:number
  legacyUnverified:number
  sampleLimit:number
  feePerContractUsd:number
  slippageBps:number
  cohorts:UsOptionLearningCohort[]
}
export interface UsOptionRecommendation {
  learningEvidence?:UsOptionLearningEvidence
  exitPlan?:UsOptionExitPlan
  monitoring?:UsOptionMonitoring
  portfolioEntry?: UsOptionPortfolioEntry
  riskEvidence?: UsOptionRiskEvidence
  scoreEvidence?: UsOptionScoreEvidence
  liquidityEvidence?: UsOptionLiquidityEvidence
  volatilityEvidence?: UsOptionVolatilityEvidence
  greeksEvidence?: UsOptionGreeksEvidence
  chainAudit?: UsOptionChainAudit
  directionEvidence?: UsOptionDirectionEvidence
  id: string
  symbol: string
  exchange: UsExchange
  scanId: string
  strategy: UsTechnicalStrategy | UsOptionStrategyId
  strategyVersion: string
  at: string
  signalAt: string
  stockFeed: UsStockFeed
  optionFeed: UsOptionFeed
  contract: UsOptionContract
  days: number
  underlyingPrice: number
  invalidation: number
  support: number | null
  resistance: number | null
  high52: number | null
  low52: number | null
  entry: number
  stop: number
  target: number
  spreadPercent: number
  reason: string
  model: UsOptionModel
  cohortSample: number
  targetFrequency: number | null
  observedWinPercent: number | null
  observedMeanReturn: number | null
  settings: UsOptionSettings
  status: 'OPEN' | 'TARGET' | 'STOP' | 'INVALIDATED' | 'TIME_EXIT' | 'EXPIRY_EXIT' | 'EXPIRED_UNMEASURED'
  closedAt: string | null
  exitBid: number | null
  returnPercent: number | null
  underlyingExit: number | null
  directionCorrect: boolean | null
  history: { at: string; bid: number; ask: number }[]
  chart: UsDailyBar[]
}

export interface UsOptionDecision {
  chainAudit?: UsOptionChainAudit
  action: 'CALL' | 'PUT' | 'BEKLE'
  reason: string
  recommendation: UsOptionRecommendation | null
}

export type UsOptionScanOutcome = 'WAIT' | 'TRACKING' | 'SKIPPED' | 'ERROR'
export interface UsOptionScanProgress {
  scanId: string
  feed: UsStockFeed
  policyVersion: string
  barEnd: string | null
  publishedAt: string
  updatedAt: string
  state: 'RUNNING' | 'COMPLETE' | 'EXPIRED' | 'SUPERSEDED' | 'CANCELLED'
  total: number
  pending: string[]
  marketContext?: UsOptionMarketContext
  eventGates?: Record<string, UsOptionEventGate>
  chainAudits?: Record<string, UsOptionChainAudit>
  directions?: Record<string, UsOptionDirectionEvidence>
  outcomes: { symbol: string; status: UsOptionScanOutcome; reason: string }[]
}

export interface UsOptionUnderlying {
  symbol: string
  name: string
  listingExchange: string
  calendarExchange: UsExchange
  kind: 'STOCK' | 'ETF'
  eligibility: 'OPTIONABLE' | 'NOT_OPTIONABLE' | 'UNKNOWN'
}
export interface UsOptionUniverseView {
  observedAt: string | null
  state: 'READY' | 'STALE' | 'UNAVAILABLE'
  error: string | null
  stocks: UsOptionUnderlying[]
  etfs: { symbol: string; asset: UsOptionUnderlying | null }[]
}
export interface UsOptionBacktestSettings {
  lookbackDays:number
  feed:UsOptionFeed
  feePerContractUsd:number
  slippageBps:number
}
export interface UsOptionBacktestTrade {
  id:string
  symbol:string
  strategy:UsOptionRecommendation['strategy']
  side:'CALL'|'PUT'
  entryAt:string
  closedAt:string
  exitReason:string
  quantity:number
  entry:number
  exit:number
  grossPnlUsd:number
  costUsd:number
  netPnlUsd:number
  netReturnPercent:number
  observations:number
}
export interface UsOptionBacktestMetrics {
  trades:number
  wins:number
  losses:number
  breakEven:number
  winRate:number|null
  grossPnlUsd:number
  costsUsd:number
  netPnlUsd:number
  averageReturnPercent:number|null
  profitFactor:number|null
  realizedDrawdownUsd:number|null
}
export interface UsOptionBacktestReport {
  version:string
  mode:'OBSERVED_ADMISSION_REPLAY'
  generatedAt:string
  from:string
  through:string
  settings:UsOptionBacktestSettings
  state:'READY'|'NO_DATA'|'PARTIAL'
  coverage:{ admissions:number; legacy:number; open:number; unmeasured:number; overflow:number; mismatch:number; budgetExcluded:number; replayed:number; observations:number }
  metrics:UsOptionBacktestMetrics
  strategies:{strategy:UsOptionRecommendation['strategy'];metrics:UsOptionBacktestMetrics}[]
  trades:UsOptionBacktestTrade[]
  realizedCurve:{at:string;netPnlUsd:number}[]
  warnings:string[]
}
export interface UsOptionView {
  paper?: {mode:'DISABLED';orders:{id:string;symbol:string;side:'buy'|'sell';qty:number;limit:number;state:string;filled:number;average:number|null;status:string|null;updatedAt:string}[]}
  access?: {mode:'LOCAL'|'REMOTE_READ_ONLY'; canControl:boolean}
  generatedAt?:string
  learning?:UsOptionLearningView
  /** V6-RSK-006 gozlem kaydi; risk degerlendirmesi bu oturumda hic kosmadiysa null. */
  riskGuard?: UsRiskGuardObservation | null
  portfolio?: UsOptionPortfolioView
  risk?: UsOptionRiskView
  eventCalendar?: UsOptionCalendarView
  universe?: UsOptionUniverseView
  scan?: UsOptionScanProgress | null
  settings: UsOptionSettings
  records: UsOptionRecommendation[]
  model: UsOptionModel
  error: string | null
}

export interface UsNoticePreferences {
  signals: boolean
  paper: boolean
  options: boolean
}

export interface UsNoticeView {
  preferences: UsNoticePreferences
  configured: boolean
  records: { id: string; label: string; state: string; at: string; detail: string }[]
}

export const usTechnicalStrategies = ['ALPHA_V2', 'EMA_V2', 'SUPERTREND', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S16_SMART_MONEY_STRUCTURE_LIQUIDITY'] as const
export const usTechnicalStrategyLabels: Record<typeof usTechnicalStrategies[number], string> = {
  ALPHA_V2: 'AlphaTrend V2', EMA_V2: 'EMA V2', SUPERTREND: 'SuperTrend',
  S03: 'Swing Imbalance / FVG', S04: 'Donchian Kanal Kırılımı', S05: 'Yatay Piyasa Ortalamaya Dönüş',
  S06: 'Günlük VWAP Geri Kazanımı', S07: 'Volatilite Sıkışması ve Açılımı',
  S08: 'Funding ve Açık Pozisyon (kriptoya özgü)', S09: 'Önceki Gün Seviyesi Kırılım Başarısızlığı',
  S10: 'CVD Uyumsuzluğu', S11: 'Cross-Crypto Lead-Lag (kriptoya özgü)', S12: 'Fibonacci Trend Geri Çekilmesi',
  S13: 'Order Block BOS Retest', S14: 'Supply & Demand Retest', S15: 'Pivot Destek/Direnç Retest',
  S16_SMART_MONEY_STRUCTURE_LIQUIDITY: 'Smart Money Structure & Liquidity',
}
export const usUnsupportedStrategies = ['S08', 'S10', 'S11'] as const
export const usDefaultStrategies = usTechnicalStrategies.filter(id => !usUnsupportedStrategies.some(unsupported => unsupported === id))
export type UsTechnicalStrategy = typeof usTechnicalStrategies[number]

export interface UsScanSettings {
  feed: UsStockFeed
  maxSymbols: number
  strategies: UsTechnicalStrategy[]
  automatic: boolean
}

export interface UsTechnicalSignal {
  strategy: UsTechnicalStrategy
  version: string
  direction: 'AL' | 'SAT' | 'BEKLE'
  score: number | null
  reason: string
  entry: number | null
  stop: number | null
  target: number | null
  indicatorLevel?: number
  available?: boolean
  applicability?: 'APPLICABLE' | 'NOT_APPLICABLE' | 'SOURCE_UNAVAILABLE'
  frame?: import('./strategy.ts').AnalysisFrame
  candleClosedAt?: string | null
}

export interface UsScanDecision {
  version: string
  direction: UsTechnicalSignal['direction']
  reason: string
  score: number | null
  threshold: number | null
  breakdown: { setup: number; statistics: number; levels: number; market: number; liquidity: number }
  statisticsStatus: 'UNAPPROVED'
  fundamentalScore: number | null
  marketContextPreview?: { version: string; status: 'SHADOW'; state: 'RISK_ON' | 'RISK_OFF' | 'MIXED' | 'INSUFFICIENT'; score: number | null; breadth: number | null; smallCaps: number | null; sector: number | null; relative: number | null }
  combinedPreview?: { version: string; score: number; normalizedTechnical: number; fundamentalWeight: number; status: 'SHADOW' }
  volumeRatio: number | null
  plan: (UsTechnicalSignal & { rewardRisk: number; targetSource: 'STRATEGY' | 'LEVEL' | 'RISK_MULTIPLE' }) | null
  episode?: { since: string; state: 'FIRST' | 'CONTINUES' | 'REENTRY'; id: string }
  fundamentals?: { fiscalEnd: string | null; latestFiling: string | null; observedAt: string }
  disclosures?: UsDisclosureView
}

export interface UsMarketPulse {
  asOf: string | null
  total: number
  rising: number
  falling: number
  flat: number
  missing: number
  smallCapsPercent: number | null
  sectors: { symbol: string; changePercent: number | null; volume: number | null; dollarVolume: number | null }[]
}

export interface UsRangeArchive {
  session: string
  status: 'PENDING' | 'READY' | 'INSUFFICIENT' | 'UNAVAILABLE'
  high: number | null
  low: number | null
  observedAt: string | null
  missingSessions: number | null
}

export interface UsScanPerformance {
  previewCandidates: number
  deepCandidates: number
  previewMs: number
  deepMs: number
  totalMs: number
  previewFallback: boolean
  intradayBatches: number
  calendarCalls: number
  cacheHits: number
  cacheMisses: number
  returnedBars: number
}

export interface UsScanReport {
  optionMarket?: UsOptionMarketContext
  performance?: UsScanPerformance
  id: string
  at: string
  publishedAt?: string
  marketBarEnd: string | null
  benchmarks?: {
    symbol: string; fast: number | null; slow: number | null; slope: number | null
    volatilityPercent: number | null; averageDollarVolume: number | null
    price?: number | null; sessionChangePercent?: number | null; sessionVolume?: number | null; observedAt?: string | null
  }[]
  policyVersion: string
  decisionVersion?: string
  marketPulse?: UsMarketPulse
  sectorParticipation?: { coverage: number; netBreadthPercent: number | null; state: 'INSUFFICIENT' | 'POSITIVE' | 'NEGATIVE' | 'MIXED' }
  settings: UsScanSettings
  eligible: number
  results: {
    symbol: string
    exchange: UsExchange
    barEnd: string | null
    support: number | null
    resistance: number | null
    averageDollarVolume?: number | null
    range52?: { high: number; low: number; observedAt: string }
    rangeArchive?: UsRangeArchive
    sectorContext?: { proxy: string; changePercent: number | null; stockChangePercent: number | null; relativePoints: number | null }
    chart?: (UsDailyBar & { end: string })[]
    regime: 'ALIM_LEHİNE' | 'RİSKLİ' | 'NÖTR' | 'VERİ_EKSİK'
    signals: UsTechnicalSignal[]
    decision?: UsScanDecision
    reason?: string
  }[]
}

export function usDecisionSignals(row: UsScanReport['results'][number]) {
  return row.decision ? row.decision.plan ? [row.decision.plan] : [] : row.signals
}

export interface UsUniverseRankingView {
  version: string
  tradingDay: string
  session: string
  phase: 'open' | 'close'
  observedAt: string
  feed: UsStockFeed
  policyVersion: string
  eligible: number
  rankedCount: number
  unavailableCount: number
  top: {
    symbol: string
    score: number
    dailyScore?: number
    openingReturn?: number
    high52: number | null
    low52: number | null
    distanceFromHigh52: number | null
    distanceFromLow52: number | null
    range52Score: number
    range52State: string
    above50: boolean
    above200: boolean
  }[]
}

export interface UsScanView {
  ranking?: { latest: UsUniverseRankingView | null; running: boolean; progress: { processed: number; total: number } | null; error: string | null }
  settings: UsScanSettings
  report: UsScanReport | null
  running: boolean
  error: string | null
  archive: { id: string; at: string }[]
}

/** Read-only, bounded overview projection. No provider requests are triggered by polling. */
export interface UsVixClose { day: string; close: number; changePercent: number | null; observedAt: string }
export interface UsOverviewView {
  vix: UsVixClose | null
  observedAt: string
  configured: boolean
  scan: UsScanView
  fundamental: { eligible: number; stored: number; excluded: number; passed: number; failed: number; review: number; policyVersion: string | null; batch: UsFundamentalBatch | null } | null
  session: { day: string; open: string; close: string; halfDay: boolean } | null
  sessionState: 'KNOWN' | 'HOLIDAY' | 'UNKNOWN'
  candidates: UsScanReport['results']
  evaluatedRows: UsScanReport['results']
  technical: { evaluated: number; passed: number; total: number } | null
  recent: { id: string; at: string; barEnd: string | null; evaluated: number; buys: number; sells: number; missing: number; benchmarks?: UsScanReport['benchmarks']; pulse?: UsMarketPulse; vix?: UsVixClose | null }[]
  closing: { day: string; generatedAt: string; scans: number; buys: number; sells: number; missingRows: number; rankingCoverage: number; market: UsMarketPulse | null; benchmarks?: UsScanReport['benchmarks']; vix?: UsVixClose | null }[]
  rankingChanges: { added: string[]; removed: string[]; moved: { symbol: string; previous: number; current: number }[] } | null
  paper: { automatic: boolean; active: number; attention: number; realizedGrossUsd: number; closed: number }
  options: { open: number; closed: number }
  model: { value: number; cash: number; holdings: number; startingCash: number; mark: { day: string; value: number; benchmark: number; complete: boolean } | null; previousMark: { day: string; value: number; benchmark: number; complete: boolean } | null } | null
  disclosures: { symbol: string; headline: string; filed: string; seenAt: string; url: string; important: boolean }[]
}

export interface UsOverviewSearchRow { symbol: string; name: string; exchange: UsExchange }
