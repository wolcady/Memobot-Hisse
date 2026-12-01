export const fundamentalPath = '/api/bist/fundamentals'

export const fundamentalProfiles = {
  industrial: 'Finans dışı faaliyet şirketi',
  bank: 'Banka',
  insurance: 'Sigorta',
  reit: 'GYO',
  holding: 'Holding',
} as const

export const fundamentalCategories = {
  growth: 'Büyüme',
  profitability: 'Kârlılık',
  cash: 'Nakit kalitesi',
  resilience: 'Finansal dayanıklılık',
  valuation: 'Değerleme ve temettü',
} as const

export type FundamentalProfile = keyof typeof fundamentalProfiles
export type FundamentalCategory = keyof typeof fundamentalCategories
export type FundamentalSource = 'CONFIGURED' | 'SOURCE_NOT_CONFIGURED' | 'LICENSE_UNVERIFIED' | 'SOURCE_UNAVAILABLE' | 'SCHEMA_ERROR'
export type FundamentalStatus = 'READY' | 'INSUFFICIENT_DATA' | 'SECTOR_PROFILE_REQUIRED'

export type IndicatorState = 'SCORED' | 'N/A' | 'MISSING' | 'INSUFFICIENT_BENCHMARK'
export type IndicatorDirection = 'HIGH' | 'LOW' | 'TARGET'
export type IndicatorUnit = 'PERCENT' | 'RATIO'

export interface FundamentalIndicator {
  id: string
  name: string
  category: FundamentalCategory
  formula: string
  direction: IndicatorDirection
  unit: IndicatorUnit
  weight: number
  raw: number | null
  indicator_score: number | null
  state: IndicatorState
  reason: string | null
  peerPercentile: number | null
  historyPercentile: number | null
  comparison: { level: 'SUBSECTOR' | 'SECTOR' | 'BIST_GROUP'; name: string; count: number; cutoffs: [number, number] } | null
  historyCount: number
  targetBand: [number, number] | null
}

export interface FundamentalCategoryScore {
  id: FundamentalCategory
  weight: number
  score: number | null
  coveredWeight: number
}

export interface FinancialRisk {
  id: string
  message: string
  severity: 'WARNING' | 'CRITICAL'
  verifiedSerious: boolean
  effect: 'CONTEXT' | 'COVERAGE' | 'DIVIDEND_CAP' | 'LABEL'
}

export interface FundamentalReportRef {
  id: string
  disclosureId: string
  source: 'KAP'
  url: string
  fiscalYear: number
  quarter: 1 | 2 | 3 | 4
  periodEnd: string
  publishedAt: string
  updatedAt: string
  statementType: 'CONSOLIDATED' | 'STANDALONE'
  unit: 'TRY' | 'THOUSAND_TRY' | 'MILLION_TRY'
  basis: { standard: 'TMS29' | 'IAS29' | 'OTHER_RESTATED' | 'NOMINAL'; date: string | null }
}

export interface FundamentalResult {
  status: FundamentalStatus
  source: FundamentalSource
  profile: FundamentalProfile | null
  subsector: string | null
  report: FundamentalReportRef | null
  fundamental_score: number | null
  coverage: number
  indicators: FundamentalIndicator[]
  categories: FundamentalCategoryScore[]
  risks: FinancialRisk[]
  methodology: string[]
}

export type CombinedLabel = 'GÜÇLÜ AL' | 'AL' | 'NÖTR' | 'SAT/ÇIKIŞ' | 'GÜÇLÜ SAT/YÜKSEK RİSK'

export interface TechnicalEvidence {
  runId: string | null
  decidedAt: string | null
  technical_score: number | null
  reason: string | null
  exits: { id: string; name: string; explanation: string }[]
}

export interface CombinedFundamental {
  technical_score: number | null
  combined_score: number | null
  label: CombinedLabel | null
  explanation: string
  conditions: { label: string; passed: boolean; available: boolean }[]
  holding: boolean
}

export interface FundamentalModel {
  modelVersion: string
  weights: { fundamental: number; technical: number; peer: number; ownHistory: number; minCoverage: number }
}

export interface FundamentalRun extends FundamentalModel {
  id: string
  symbol: string
  asOf: string
  recordedAt: string
  fundamental: FundamentalResult
  technical: TechnicalEvidence
  combined: CombinedFundamental
}

export interface FundamentalPageData {
  symbol: string
  model: FundamentalModel
  source: FundamentalSource
  canRecord: boolean
  preview: FundamentalResult
  run: FundamentalRun | null
  history: { id: string; asOf: string; recordedAt: string }[]
}
