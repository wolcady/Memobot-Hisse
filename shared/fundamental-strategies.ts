export const fundamentalStrategiesPath = '/api/bist/fundamental-strategies'

export const fundamentalStrategyRules = [
  { id: 'profit', indicator: 'Dönem net kârı', strategy: 'Kârlı şirket filtresi', weight: 15, unit: 'TRY', comparison: 'GT', threshold: 0 },
  { id: 'equity', indicator: 'Öz kaynak', strategy: 'Pozitif öz kaynak filtresi', weight: 10, unit: 'TRY', comparison: 'GT', threshold: 0 },
  { id: 'roe', indicator: 'Öz kaynak kârlılığı', strategy: 'Öz kaynak verimliliği', weight: 15, unit: 'PERCENT', comparison: 'GTE', threshold: 10 },
  { id: 'roa', indicator: 'Aktif kârlılığı', strategy: 'Varlık verimliliği', weight: 10, unit: 'PERCENT', comparison: 'GTE', threshold: 2, financeThreshold: 1 },
  { id: 'equityRatio', indicator: 'Öz kaynak / varlık', strategy: 'Sermaye tamponu', weight: 10, unit: 'PERCENT', comparison: 'GTE', threshold: 20, financeThreshold: 5 },
  { id: 'operatingCash', indicator: 'Faaliyet nakit akışı', strategy: 'İşletmenin nakit üretimi', weight: 10, unit: 'TRY', comparison: 'GT', threshold: 0, nonfinancial: true },
  { id: 'cashConversion', indicator: 'Faaliyet nakdi / net kâr', strategy: 'Kârın nakde dönüşümü', weight: 10, unit: 'MULTIPLE', comparison: 'GTE', threshold: 1, nonfinancial: true },
  { id: 'currentRatio', indicator: 'Cari oran', strategy: 'Kısa vadeli likidite', weight: 5, unit: 'MULTIPLE', comparison: 'GTE', threshold: 1.2, nonfinancial: true },
  { id: 'netDebtToEquity', indicator: 'Net finansal borç / öz kaynak', strategy: 'Finansal kaldıraç filtresi', weight: 10, unit: 'PERCENT', comparison: 'LTE', threshold: 100, nonfinancial: true },
  { id: 'netProfitMargin', indicator: 'Net kâr marjı', strategy: 'Gelirden kâr üretimi', weight: 5, unit: 'PERCENT', comparison: 'GTE', threshold: 5, nonfinancial: true },
] as const

type Definition = typeof fundamentalStrategyRules[number]
export type FundamentalRuleStatus = 'PASS' | 'FAIL' | 'MISSING' | 'NOT_APPLICABLE'
export type FundamentalUnit = Definition['unit']

export interface FundamentalStrategyRule {
  id: Definition['id']
  indicator: string
  strategy: string
  weight: number
  unit: FundamentalUnit
  comparison: Definition['comparison']
  threshold: number
  value: number | null
  status: FundamentalRuleStatus
  note?: string
}

export interface FundamentalStrategyReport {
  periodEnd: string | null
  observedAt: string | null
  finance: boolean
  value: number | null
  eligible: boolean
  availableWeight: number
  applicableWeight: number
  reasons: string[]
  issue: string | null
  rules: FundamentalStrategyRule[]
}

export interface FundamentalStrategiesView {
  source: 'İş Yatırım'
  status: 'READY' | 'PARTIAL' | 'NO_DATA' | 'INVALID_SYMBOL' | 'SOURCE_UNAVAILABLE' | 'RATE_LIMITED' |
    'SOURCE_REQUIRED' | 'ACCESS_DENIED'
  symbols: { symbol: string; name: string }[]
  selected: string | null
  report: FundamentalStrategyReport | null
}
