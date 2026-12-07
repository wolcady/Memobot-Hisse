export const fundamentalStrategiesPath = '/api/bist/fundamental-strategies'

/**
 * Kademeli temel ölçütler. Değer `floor` seviyesinde 0, eşikte (`threshold`) %70, `full` seviyesinde tam puan alır.
 * `floor`/`full` tanımlı olmayan ölçütler ikili kalır (geçti/kaldı).
 * Büyüme ölçütleri aynı birikimli dönemin bir yıl öncesiyle karşılaştırır. Enflasyon muhasebesi dönemlerinde
 * karşılaştırma dönemi kaynağın yayımladığı haliyle alınır, bu yüzden eşikler bilinçli olarak düşük tutuldu.
 */
export const fundamentalStrategyRules = [
  { id: 'profit', indicator: 'Dönem net kârı', strategy: 'Kârlı şirket filtresi', weight: 15, unit: 'TRY', comparison: 'GT', threshold: 0 },
  { id: 'equity', indicator: 'Öz kaynak', strategy: 'Pozitif öz kaynak filtresi', weight: 10, unit: 'TRY', comparison: 'GT', threshold: 0 },
  { id: 'roe', indicator: 'Öz kaynak kârlılığı', strategy: 'Öz kaynak verimliliği', weight: 15, unit: 'PERCENT', comparison: 'GTE', threshold: 10,
    floor: 0, full: 20 },
  { id: 'roa', indicator: 'Aktif kârlılığı', strategy: 'Varlık verimliliği', weight: 10, unit: 'PERCENT', comparison: 'GTE', threshold: 2, financeThreshold: 1,
    floor: 0, full: 6, financeFull: 2 },
  { id: 'equityRatio', indicator: 'Öz kaynak / varlık', strategy: 'Sermaye tamponu', weight: 10, unit: 'PERCENT', comparison: 'GTE', threshold: 20, financeThreshold: 5,
    floor: 5, full: 40, financeFloor: 2, financeFull: 10 },
  { id: 'operatingCash', indicator: 'Faaliyet nakit akışı', strategy: 'İşletmenin nakit üretimi', weight: 10, unit: 'TRY', comparison: 'GT', threshold: 0, nonfinancial: true },
  { id: 'cashConversion', indicator: 'Faaliyet nakdi / net kâr', strategy: 'Kârın nakde dönüşümü', weight: 10, unit: 'MULTIPLE', comparison: 'GTE', threshold: 1, nonfinancial: true,
    floor: 0, full: 1.3 },
  { id: 'currentRatio', indicator: 'Cari oran', strategy: 'Kısa vadeli likidite', weight: 5, unit: 'MULTIPLE', comparison: 'GTE', threshold: 1.2, nonfinancial: true,
    floor: 0.8, full: 1.8 },
  { id: 'netDebtToEquity', indicator: 'Net finansal borç / öz kaynak', strategy: 'Finansal kaldıraç filtresi', weight: 10, unit: 'PERCENT', comparison: 'LTE', threshold: 100, nonfinancial: true,
    floor: 200, full: 0 },
  { id: 'netProfitMargin', indicator: 'Net kâr marjı', strategy: 'Gelirden kâr üretimi', weight: 5, unit: 'PERCENT', comparison: 'GTE', threshold: 5, nonfinancial: true,
    floor: 0, full: 15 },
  { id: 'profitGrowth', optional: true, indicator: 'Net kâr değişimi (yıllık, aynı dönem)', strategy: 'Kâr büyümesi', weight: 5, unit: 'PERCENT', comparison: 'GTE', threshold: 0,
    floor: -30, full: 30 },
  { id: 'revenueGrowth', optional: true, indicator: 'Hasılat değişimi (yıllık, aynı dönem)', strategy: 'Satış büyümesi', weight: 5, unit: 'PERCENT', comparison: 'GTE', threshold: 0, nonfinancial: true,
    floor: -10, full: 25 },
  { id: 'priorProfit', optional: true, indicator: 'Geçen yıl aynı dönem net kârı', strategy: 'Kâr istikrarı', weight: 5, unit: 'TRY', comparison: 'GT', threshold: 0 },
] as const

type Definition = typeof fundamentalStrategyRules[number]
export type FundamentalRuleStatus = 'PASS' | 'FAIL' | 'MISSING' | 'INVALID' | 'NOT_APPLICABLE'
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
  /** Ölçütün aldığı pay (0–1). İkili ölçütlerde geçti 1, kaldı 0. */
  credit?: number
  note?: string
}

export interface FundamentalStrategyReport {
  periodEnd: string | null
  observedAt: string | null
  publishedAt?: string | null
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
