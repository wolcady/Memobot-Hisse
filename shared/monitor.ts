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

export const monitorPath = '/api/bist/monitor'

export const monitorRules = {
  fundamentalMin: 65, technicalMin: 65, combinedMin: 70,
  fundamentalWeight: 0.6, technicalWeight: 0.4,
  atrStop: 1.5, targetR: 2,
  scanMinutes: 15,
} as const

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
export interface MonitorCandidate {
  symbol: string
  name: string
  fundamentalScore: number
  fundamentalQuarter: string
  issuerActivity?: MonitorIssuerActivity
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
export interface MonitorEvaluation {
  symbol: string
  name: string
  fundamentalScore: number | null
  technicalScore: number | null
  combinedScore: number | null
  result: 'MATCH' | 'REJECTED' | 'UNAVAILABLE'
  reason: string
  bulletin?: MonitorBulletinScore
  fundamentalBaseScore?: number
  issuerActivity?: MonitorIssuerActivity
  financialPeriodEnd?: string
  financialObservedAt?: string
  financialReason?: string
  financialRefreshed?: boolean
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
  symbol: string
  publishedAt: string
  entryLevel: number
  modelEntry: number | null
  activatedAt: string | null
  close: number | null
  returnPercent: number | null
  status: 'PENDING' | 'NO_TRIGGER' | 'DATA_MISSING' | 'TARGET_SEEN' | 'STOP_SEEN' | 'AT_CLOSE'
  observedAt: string | null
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
  exits: MonitorRemoval[]
  activeCount: number
  candidates: MonitorCandidate[]
  outcomes: MonitorOutcome[]
  marketContext?: MonitorMarketContext
  issuerUpdates?: (MonitorIssuerActivity & { symbol: string })[]
  financialUpdates?: MonitorFinancialUpdate[]
  bulletinUpdates?: (MonitorBulletinScore & { symbol: string })[]
  financialRefreshed?: number
}
export interface MonitorView {
  status: MonitorStatus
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
  candidates: MonitorCandidate[]
  evaluations: MonitorEvaluation[]
  reports: MonitorReport[]
}
