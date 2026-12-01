import type { FundamentalCategory, FundamentalProfile, IndicatorDirection, IndicatorUnit } from '../../shared/fundamental.ts'

export const fundamentalConfig = {
  version: 'bist-fundamental-1',
  categoryWeights: { growth: 15, profitability: 25, cash: 20, resilience: 20, valuation: 20 },
  fundamentalWeight: 0.60,
  technicalWeight: 0.40,
  peerWeight: 0.70,
  historyWeight: 0.30,
  minimumCoverage: 75,
  minimumPeers: 5,
  minimumHistoricalPeriods: 5,
  winsorLower: 0.05,
  winsorUpper: 0.95,
  maximumQuoteAgeDays: 7,
  moneyFloor: 1,
  epsFloor: 0.0001,
  highNetDebtEbitda: 4,
  unsustainableDividendCap: 35,
  thresholds: {
    strong: { combined: 80, fundamental: 70, technical: 60 },
    buy: { combined: 65, fundamental: 55, technical: 50 },
    exit: 45,
    highRisk: { combined: 30, component: 35 },
    divergence: 25,
  },
} as const

export interface MetricDefinition {
  id: string
  name: string
  category: FundamentalCategory
  formula: string
  direction: IndicatorDirection
  unit: IndicatorUnit
  weight: number
  target?: 'current' | 'loans' | 'payout' | 'yield'
}

const metric = (id: string, name: string, category: FundamentalCategory, formula: string,
  direction: IndicatorDirection = 'HIGH', unit: IndicatorUnit = 'PERCENT', target?: MetricDefinition['target']): MetricDefinition =>
  ({ id, name, category, formula, direction, unit, weight: 1, target })

const roe = metric('M07', 'Özkaynak kârlılığı (ROE)', 'profitability', 'TTM ana ortaklık net kârı / ortalama ana ortaklık özkaynağı')
const payout = metric('M16', 'Temettü ödeme oranı', 'valuation', 'Son 12 ay nakit temettü toplamı / TTM ana ortaklık net kârı', 'TARGET', 'PERCENT', 'payout')
const yieldMetric = metric('M17', 'Temettü verimi', 'valuation', 'Son 12 ay düzeltilmiş hisse başı nakit temettü / analiz tarihindeki fiyat', 'TARGET', 'PERCENT', 'yield')
const pe = metric('M18', 'Fiyat / kâr (F/K)', 'valuation', 'Analiz tarihindeki piyasa değeri / pozitif TTM ana ortaklık net kârı', 'LOW', 'RATIO')
const pb = metric('M20', 'Piyasa değeri / defter değeri (PD/DD)', 'valuation', 'Analiz tarihindeki piyasa değeri / pozitif ana ortaklık özkaynağı', 'LOW', 'RATIO')
const nav = metric('NAV', 'Net aktif değer iskontosu/premi', 'valuation', '1 − (analiz tarihindeki piyasa değeri / raporlanan net aktif değer)')

export const profiles: Record<FundamentalProfile, MetricDefinition[]> = {
  industrial: [
    metric('M01', 'Reel hasılat büyümesi', 'growth', 'Aynı satın alma gücünde (TTM hasılat / önceki TTM hasılat) − 1'),
    metric('M02', 'Esas faaliyet kârı büyümesi', 'growth', '(TTM EBIT / önceki TTM EBIT) − 1'),
    metric('M03', 'Hisse başı kâr büyümesi', 'growth', '(TTM EPS / önceki TTM EPS) − 1 · aynı hisse bazı, önce seyreltilmiş'),
    metric('M04', 'Brüt kâr marjı', 'profitability', 'TTM brüt kâr / TTM hasılat'),
    metric('M05', 'Esas faaliyet kâr marjı', 'profitability', 'TTM EBIT / TTM hasılat'),
    metric('M06', 'Net kâr marjı', 'profitability', 'TTM ana ortaklık net kârı / TTM hasılat'),
    roe,
    metric('M08', 'Yatırılan sermaye getirisi (ROIC)', 'profitability', 'EBIT × (1 − efektif vergi oranı) / ortalama (faizli borç + toplam özkaynak − nakit)'),
    metric('M09', 'Kârın nakde dönüşümü', 'cash', 'TTM işletme nakit akışı / pozitif TTM ana ortaklık net kârı', 'HIGH', 'RATIO'),
    metric('M10', 'Serbest nakit akışı marjı', 'cash', '(TTM işletme nakit akışı − TTM yatırım harcaması) / TTM hasılat'),
    metric('M11', 'Serbest nakit akışı getirisi', 'cash', 'TTM serbest nakit akışı / analiz tarihindeki piyasa değeri'),
    metric('M12', 'Cari oran', 'resilience', 'Dönen varlıklar / kısa vadeli yükümlülükler', 'TARGET', 'RATIO', 'current'),
    metric('M13', 'Net borç / EBITDA', 'resilience', '(Kısa ve uzun faizli borç − nakit) / pozitif TTM EBITDA', 'LOW', 'RATIO'),
    metric('M14', 'Faiz karşılama oranı', 'resilience', 'TTM EBIT / TTM faiz gideri', 'HIGH', 'RATIO'),
    metric('M15', 'Borç / özkaynak', 'resilience', 'Toplam faizli borç / pozitif ana ortaklık özkaynağı', 'LOW', 'RATIO'),
    payout, yieldMetric, pe,
    metric('M19', 'Firma değeri / EBITDA (FD/FAVÖK)', 'valuation', '(Piyasa değeri + faizli borç + azınlık payı − nakit) / pozitif TTM EBITDA', 'LOW', 'RATIO'),
    pb,
  ],
  bank: [
    metric('B01', 'Net ücret ve komisyon geliri büyümesi', 'growth', '(TTM net ücret ve komisyon geliri / önceki TTM) − 1'),
    metric('B02', 'Net faiz marjı', 'profitability', 'TTM net faiz geliri / ortalama faiz getirili varlık'),
    metric('B03', 'Maliyet / gelir', 'profitability', 'TTM banka faaliyet gideri / pozitif TTM net faaliyet geliri', 'LOW'),
    metric('B04', 'Aktif kârlılığı (ROA)', 'profitability', 'TTM net kâr / ortalama toplam varlık'),
    roe,
    metric('B06', 'Takipteki kredi oranı', 'cash', 'Takipteki kredi / brüt kredi', 'LOW'),
    metric('B07', 'Takipteki kredi karşılık kapsamı', 'cash', 'Takipteki kredi karşılığı / takipteki kredi'),
    metric('B08', 'Risk maliyeti', 'cash', 'TTM kredi değer düşüklüğü gideri / ortalama brüt kredi', 'LOW'),
    metric('B09', 'Sermaye yeterlilik oranı', 'resilience', 'Raporlanan düzenleyici sermaye / risk ağırlıklı varlıklar'),
    metric('B10', 'Kredi / mevduat', 'resilience', 'Brüt kredi / mevduat', 'TARGET', 'RATIO', 'loans'),
    pe, pb, payout, yieldMetric,
  ],
  insurance: [
    metric('I01', 'Brüt yazılan prim büyümesi', 'growth', '(TTM brüt yazılan prim / önceki TTM) − 1'),
    metric('I02', 'Hasar oranı', 'profitability', 'TTM gerçekleşen hasar / TTM kazanılmış prim', 'LOW'),
    metric('I03', 'Gider oranı', 'profitability', 'TTM sigortacılık gideri / TTM kazanılmış prim', 'LOW'),
    metric('I04', 'Birleşik oran', 'profitability', '(TTM gerçekleşen hasar + sigortacılık gideri) / TTM kazanılmış prim', 'LOW'),
    roe,
    metric('I06', 'Yatırım geliri getirisi', 'cash', 'TTM yatırım geliri / ortalama yatırım varlıkları'),
    metric('I07', 'Sermaye yeterliliği', 'resilience', 'Solvency mevcut sermaye / gerekli sermaye'),
    pe, pb, payout, yieldMetric,
  ],
  reit: [
    metric('R01', 'Kira geliri büyümesi', 'growth', '(TTM kira geliri / önceki TTM kira geliri) − 1'),
    metric('R02', 'Doluluk', 'profitability', 'Dolu alan / kiralanabilir alan'),
    metric('R03', 'Net kira faaliyet marjı', 'profitability', 'TTM net gayrimenkul işletme geliri / TTM kira geliri'),
    metric('R04', 'FFO getirisi', 'cash', 'TTM raporlanan FFO / analiz tarihindeki piyasa değeri'),
    metric('R05', 'AFFO getirisi', 'cash', 'TTM raporlanan AFFO / analiz tarihindeki piyasa değeri'),
    metric('R06', 'Borç / gayrimenkul değeri', 'resilience', 'Faizli borç / raporlanan gayrimenkul gerçeğe uygun değeri', 'LOW'),
    nav, payout, yieldMetric,
  ],
  holding: [
    metric('H01', 'İştirak portföyü değeri büyümesi', 'growth', '(Dönem sonu iştirak portföyü / önceki yıl eş dönem portföyü) − 1'),
    roe,
    metric('H03', 'İştirak portföyü geliri', 'profitability', 'TTM iştirak portföyü geliri / ortalama iştirak portföyü'),
    metric('H04', 'Holding nakit akışı getirisi', 'cash', 'TTM solo holding işletme nakit akışı / ortalama iştirak portföyü'),
    metric('H05', 'Holding net borcu / portföy değeri', 'resilience', '(Solo faizli borç − solo nakit) / iştirak portföyü değeri', 'LOW'),
    nav, payout, yieldMetric,
  ],
}
