import type { BrokerDisclosure } from './disclosure.ts'
import type { BulletinAnalysis, BulletinOpinion } from './bulletins.ts'

export const monitorBulletinPoints: Record<BulletinOpinion, number> = {
  'GÜÇLÜ AL': 5, AL: 3, BEKLE: 0, 'SAT/ÇIKIŞ': -3, 'GÜÇLÜ SAT': -5,
}

export interface MonitorBulletinScore {
  opinion: BulletinOpinion
  points: number
}

export interface MonitorIssuerActivity {
  netShares: number
  averagePrice: number
  points: number
}
export type MonitorMarketContext = Pick<BulletinAnalysis, 'market' | 'quotes'>

export interface ScanDecisionContext {
  scanId: string
  decidedAt: string
  previousCloseAt: string
  priceAt: string | null
  financialObservedAt: string | null
  policyVersion: 'monitor-legacy-1'
  modelVersion: string
  selectedVersions?: import('./strategy.ts').StrategyVersions
  supertrendEnabled?: boolean
}

export const monitorPath = '/api/bist/monitor'

export const monitorRules = {
  fundamentalMin: 65, technicalMin: 65, combinedMin: 70,
  fundamentalWeight: 0.6, technicalWeight: 0.4,
  atrStop: 1.5, targetR: 2,
  scanMinutes: 15,
  /** Gün içi fiyat önceki kapanışın bu kadar ATR üstündeyse aday kovalanmaz. */
  maxGapAtr: 1,
  /** Zayıf piyasa rejiminde (XU100 EMA50 ve EMA200 altında) birleşik eşiğe eklenen puan. */
  weakRegimePenalty: 5,
  /** Performans defterinde bir öneri en fazla bu kadar seans takip edilir. */
  timeoutSessions: 10,
  /** 52 hafta, uzama, mum ve Elder vetoları: SHADOW yalnızca etiketler, ENFORCE adayı engeller. */
  vetoMode: 'SHADOW' as 'SHADOW' | 'ENFORCE',
  /** ATR: giriş − 1,5 ATR. DEVSTOP: Kase sapma stopu (iki mumluk gerçek aralık ortalaması + 2,2 standart sapma). */
  stopMode: 'ATR' as 'ATR' | 'DEVSTOP',
  /** R: giriş + 2R. FIB: son 20 seans salınımının 1,272 uzatması (en az 1R ise). */
  targetMode: 'R' as 'R' | 'FIB',
} as const

/** 52 haftalık konum sınıfı. */
export type PriceZone = 'BREAKOUT' | 'EXTENDED' | 'AT_HIGH' | 'BELOW_HIGH' | 'MID' | 'LOW_RANGE' | 'FALLING_KNIFE'
export type MarketRegime = 'STRONG' | 'NEUTRAL' | 'WEAK' | 'UNKNOWN'
export type ElderImpulse = 'GREEN' | 'BLUE' | 'RED'

export const priceZoneLabels: Record<PriceZone, string> = {
  BREAKOUT: '52H zirve kırılımı (hacimli)', EXTENDED: '52H zirvede, uzamış', AT_HIGH: '52H zirvede',
  BELOW_HIGH: '52H zirvenin hemen altı', MID: 'Orta bölge', LOW_RANGE: '52H dibe yakın', FALLING_KNIFE: '52H dipte, düşen trend',
}
export const regimeLabels: Record<MarketRegime, string> = {
  STRONG: 'Güçlü (XU100 EMA50 ve EMA200 üstünde)', NEUTRAL: 'Nötr', WEAK: 'Zayıf (XU100 EMA50 ve EMA200 altında)', UNKNOWN: 'Bilinmiyor',
}

/** Bir adayın fiyat bağlamı: 52 hafta konumu, uzama ve kitap tabanlı uyarılar. */
export interface PriceContext {
  high52: number
  low52: number
  /** Fiyat / 52H en yüksek. */
  pth: number
  /** Fiyat / 52H en düşük. */
  ptl: number
  /** (Fiyat − EMA20) / ATR14. */
  extensionAtr: number
  /** Son 5 seans fiyat değişimi / ATR14. */
  run5Atr: number
  /** Fiyatın önceki kapanışa göre değişimi / ATR14. */
  gapAtr: number
  rsi14: number
  volumeRatio: number | null
  zone: PriceZone
  regime: MarketRegime
  impulse: ElderImpulse
  bearishCandle: string | null
  rsiDivergence: boolean
  /** Minervini trend şablonu: fiyat 52H zirvenin %25 içinde ve dibin en az %30 üstünde. */
  trendTemplate: boolean
  /** Vetolar (gölge modda yalnızca uyarı). */
  vetoes: string[]
  /** 52H zirve hedefin altındaysa zirveye çekilmiş hedef. */
  cappedTarget: number | null
  devStop: number | null
  fibTarget: number | null
}

export interface MonitorValuation {
  marketCap: number
  pe: number | null
  pb: number | null
  points: number
}

export type MonitorStatus = 'SOURCE_REQUIRED' | 'CLOSED' | 'CALENDAR_UNKNOWN' | 'WAITING' | 'SCANNING' |
  'READY' | 'PARTIAL' | 'ACCESS_DENIED' | 'RATE_LIMITED' | 'SOURCE_UNAVAILABLE' | 'STORAGE_ERROR'

export interface SessionTimes {
  date: string
  preOpenAt: string
  openAt: string
  continuousEndAt: string
  closeAt: string
  halfDay: boolean
}
export interface MonitorInstrument {
  symbol: string
  name: string
  sector?: string
}

export interface SignalStrategy {
  strategy_id: string
  strategyKey?: string | null
  side?: 'AL' | 'SAT/ÇIKIŞ' | 'BEKLE'
  strategy_version: string | null
  nativeScore?: number
  timeframe: import('./strategy.ts').AnalysisFrame | '1m' | null
  candleClosedAt?: string | null
  delaySeconds?: number | null
  conditions?: import('./strategy.ts').StrategyCondition[]
  indicators?: import('./strategy.ts').StrategyDecision['indicators']
}

export interface MonitorCandidate extends MonitorInstrument {
  decision?: ScanDecisionContext
  comparisonV2?: MonitorEvaluation['comparisonV2']
  decision_id?: string
  receivedAt?: string
  decidedAt?: string
  referenceClose?: number
  signal_id?: string
  previousSignalId?: string
  primaryStrategy?: SignalStrategy
  supportingStrategies?: SignalStrategy[]
  technicalEvidence?: { candle: import('./daily-analysis.ts').AnalysisBar; delayMinutes: number; evaluatedAt: string; relativeDailyVolume?: number | null; unavailable?: string[]; failedFilters?: { strategy: string; label: string }[] }
  fundamentalEvidence?: import('./fundamental-strategies.ts').FundamentalStrategyReport
  fundamentalScore: number
  fundamentalQuarter: string
  issuerActivity?: MonitorIssuerActivity
  disclosures?: BrokerDisclosure[]
  bulletin?: MonitorBulletinScore
  technicalScore: number
  combinedScore: number
  reasons: string[]
  price: number
  priceAt: string
  entry: number
  stop: number
  target: number
  publishedAt: string
  /** Alım koşulu veren stratejilerin kodları (S01, S04 ...). */
  signals?: string[]
  strategyModels?: {
    strategy: string
    observations: import('./models.ts').ModelObservation[]
    modelVersion?: string
    timeframe?: import('./strategy.ts').AnalysisFrame | '1m' | null
    sourceAt?: string | null
    receivedAt?: string | null
    quality?: 'TIMESTAMPED' | 'LEGACY'
  }[]
  context?: PriceContext
  valuation?: MonitorValuation
  /** Eski (25/20/15/40) teknik puan, karşılaştırma için. */
  legacyTechnicalScore?: number
}
export interface MonitorRemoval {
  symbol: string
  name: string
  reason: string
  at: string
}
export interface MonitorCoverage {
  total: number
  technical: number
  fundamentals: number
  fundamentalPassed?: number
  evaluated: number
  missing: string[]
}
export interface MonitorEvaluation extends MonitorInstrument {
  decision?: ScanDecisionContext
  comparisonV2?: {
    score: ReturnType<typeof import('../server/monitor/technical-v2.ts').technicalV2>
    combinedScore?: number | null
    auditPlan?: { entry: number; stop: number; target: number; capturedAt: string; horizon: number }
    modelObservations?: import('../server/monitor/statistics-v2.ts').DecisionModelObservation[]
    regime?: MarketRegime
    strategyScores?: {strategyId: string; version: string | null; score: number}[]
    decision: ReturnType<typeof import('../server/monitor/decision-v2.ts').decisionV2>
    memory?: ReturnType<typeof import('../server/monitor/memory-v2.ts').memoryEvidence>
    ranking?: { base: number; memoryAdjustment: number; total: number }
    usdEquivalent?: import('./daily-analysis.ts').MarketAnalysis['usdEquivalent']
    execution?: ReturnType<typeof import('../server/monitor/execution-v2.ts').comparisonExecution>
  }
  fundamentalScore: number | null
  technicalScore: number | null
  combinedScore: number | null
  result: 'MATCH' | 'REJECTED' | 'UNAVAILABLE'
  reason: string
  bulletin?: MonitorBulletinScore
  fundamentalBaseScore?: number
  context?: PriceContext
  valuation?: MonitorValuation
  issuerActivity?: MonitorIssuerActivity
  financialPeriodEnd?: string
  financialObservedAt?: string
  financialReason?: string
  financialRefreshed?: boolean
  priceDataIssue?: 'CONFLICT' | 'STALE' | 'MISSING'
  volumeDataIssue?: 'MISSING'
}
export interface MonitorFinancialUpdate {
  symbol: string
  periodEnd: string
  previousPeriodEnd: string
  previousScore: number
  score: number
  reason: string
}
export interface MonitorOutcome {
  decision_id?: string
  entryObservedAt?: string | null
  signal_id?: string
  primaryStrategy?: SignalStrategy
  supportingStrategies?: SignalStrategy[]
  symbol: string
  publishedAt: string
  entryLevel: number
  modelEntry: number | null
  activatedAt: string | null
  close: number | null
  returnPercent: number | null
  status: 'PENDING' | 'NO_TRIGGER' | 'DATA_MISSING' | 'TARGET_SEEN' | 'STOP_SEEN' | 'AT_CLOSE' | 'CANCELLED'
  observedAt: string | null
  resolutionReason?: string
  observedHigh?: number
  observedLow?: number
}
export type MonitorReportKind = 'PREOPEN' | 'OPEN_SESSION' | 'HOURLY' | 'SCAN' | 'OPPORTUNITY' | 'CLOSE' | 'WEEKLY'
export interface MonitorReport {
  id: string
  kind: MonitorReportKind
  sessionDate: string
  publishedAt: string
  dataAt: string | null
  coverage: MonitorCoverage
  entries: MonitorCandidate[]
  resumptions?: MonitorCandidate[]
  exits: MonitorRemoval[]
  activeCount: number
  candidates: MonitorCandidate[]
  outcomes: MonitorOutcome[]
  marketContext?: MonitorMarketContext
  issuerUpdates?: (MonitorIssuerActivity & { symbol: string })[]
  financialUpdates?: MonitorFinancialUpdate[]
  bulletinUpdates?: (MonitorBulletinScore & { symbol: string })[]
  financialRefreshed?: number
  disclosureUpdates?: BrokerDisclosure[]
  performance?: PerformanceStats
}
export interface MonitorView {
  status: MonitorStatus
  supertrend?: { enabled: boolean; evaluated: number; total: number }
  strategyVersions?: import('./strategy.ts').StrategyVersions
  source: 'borsapy'
  marketContext?: MonitorMarketContext
  fundamentalSource: 'İş Yatırım'
  preparedAt: string | null
  preparedThrough: string | null
  preparedCoverage: {
    total: number; technical: number; fundamentals: number; fundamentalPassed: number; evaluated: number
  } | null
  delayMinutes: number | null
  session: SessionTimes | null
  lastScanAt: string | null
  nextScanAt: string | null
  retryAt: string | null
  coverage: MonitorCoverage | null
  universe?: MonitorInstrument[]
  candidates: MonitorCandidate[]
  evaluations: MonitorEvaluation[]
  reports: MonitorReport[]
  performance?: PerformanceView
}

export type TradeStatus = 'OPEN' | 'TARGET' | 'STOP' | 'TIMEOUT' | 'NO_TRIGGER' | 'CANCELLED' | 'AMBIGUOUS'
export const tradeStatusLabels: Record<TradeStatus, string> = {
  OPEN: 'Açık', TARGET: 'Hedef', STOP: 'Zarar kes', TIMEOUT: 'Süre doldu', NO_TRIGGER: 'Tetiklenmedi',
  CANCELLED: 'İptal', AMBIGUOUS: 'Sıra belirsiz',
}

/** Performans defterindeki bir öneri. */
export interface TradeRecord {
  decision_id?: string
  entryObservedAt?: string | null
  id: string
  symbol: string
  name: string
  sessionDate: string
  sector?: string
  publishedAt: string
  entry: number | null
  plannedEntry: number
  stop: number
  target: number
  risk: number
  status: TradeStatus
  signal_id?: string
  primaryStrategy?: SignalStrategy
  supportingStrategies?: SignalStrategy[]
  activatedAt?: string | null
  openCloseReturnPercent?: number | null
  sessions: number
  lastDate: string
  exitPrice: number | null
  exitDate: string | null
  exitObservedAt?: string
  rMultiple: number | null
  returnPercent: number | null
  mfeR: number | null
  maeR: number | null
  indexEntry: number | null
  indexExit: number | null
  signals: string[]
  fundamentalScore: number
  technicalScore: number
  legacyTechnicalScore: number | null
  combinedScore: number
  bulletin: string | null
  context: PriceContext | null
}

export interface PerformanceStats {
  trades: number
  wins: number
  winRate: number | null
  /** %95 Wilson güven aralığı. */
  winRateLow: number | null
  winRateHigh: number | null
  averageWinR: number | null
  averageLossR: number | null
  expectancyR: number | null
  profitFactor: number | null
  averageReturn: number | null
  /** Aynı dönemde XU100'e göre ortalama fazla getiri (puan). */
  averageExcess: number | null
  averageSessions: number | null
  averageMfeR: number | null
  averageMaeR: number | null
  maxLosingStreak: number
  /** 30 işlemden az örneklem. */
  insufficient: boolean
}

export interface PerformanceBreakdown {
  id: string
  label: string
  rows: ({ key: string; label: string } & PerformanceStats)[]
}

export interface PerformanceView {
  since: string | null
  open: number
  noTrigger: number
  noTriggerRate: number | null
  overall: PerformanceStats
  breakdowns: PerformanceBreakdown[]
  recent: TradeRecord[]
}
