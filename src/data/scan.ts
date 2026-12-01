import {
  confidenceLabels, dateText, decimal, effectLabels, integer, number, percent, trendLabels,
} from './format'
import type { Confidence, PriceZone, ScanCheck, ScanFilters, ScanResult, ScorePart, Stock } from './types'

export function defaultFilters(): ScanFilters {
  return {
    universe: 'bist100', period: 'daily', minScore: '70', minConfidence: 'medium',
    technical: {
      ema20: '', ema50: '', ema200: '', rsiMin: '', rsiMax: '', dailyTrend: '', weeklyTrend: '',
      minVolumeRatio: '', minLiquidity: '', nearZone: '', maxZoneDistance: '', maxAtr: '', timeframe: '',
    },
    fundamental: {
      model: 'sector', minRevenueGrowth: '', operatingProfit: '', minOperatingGrowth: '', netProfit: '',
      minNetGrowth: '', cashFlow: '', maxDebtEquity: '', minEquityGrowth: '', minRoe: '', maxPe: '', maxPb: '',
      minCapitalAdequacy: '', maxNonPerformingLoans: '', reportSince: '',
    },
    news: { kap: '', report: '', capital: '', disclosure: '', effect: '', since: '' },
  }
}

export function filterError(filters: ScanFilters) {
  const { minScore, technical } = filters
  if ([minScore, technical.rsiMin, technical.rsiMax].some((value) => value !== '' && (+value < 0 || +value > 100))) {
    return 'Puan ve RSI sınırları 0 ile 100 arasında olmalı.'
  }
  if (technical.rsiMin !== '' && technical.rsiMax !== '' && +technical.rsiMin > +technical.rsiMax) {
    return 'RSI alt sınırı, üst sınırdan büyük olamaz.'
  }
  const { fundamental } = filters
  const nonnegative = [
    technical.minVolumeRatio, technical.minLiquidity, technical.nearZone && technical.maxZoneDistance, technical.maxAtr,
    fundamental.maxPe, fundamental.maxPb,
    ...(fundamental.model !== 'financial' ? [fundamental.maxDebtEquity] : []),
    ...(fundamental.model !== 'company' ? [fundamental.minCapitalAdequacy, fundamental.maxNonPerformingLoans] : []),
  ]
  return nonnegative.some((value) => +value < 0) ? 'Oran ve hacim sınırları sıfırdan küçük olamaz.' : ''
}

const confidenceRank: Record<Confidence, number> = { low: 0, medium: 1, high: 2 }
const sum = (parts: ScorePart[]) => parts.reduce((total, part) => total + part.value, 0)
const indicators = [20, 50, 200] as const

function technicalParts(data: Stock['technical']['daily'], price: number): ScorePart[] {
  const above = indicators.filter((indicator) => price > data.ema[indicator])
  return [
    { label: 'Trend yönü', value: data.trend === 'up' ? 18 : data.trend === 'flat' ? 12 : 5, max: 20, observed: trendLabels[data.trend] },
    { label: 'EMA konumu', value: above.length * 8, max: 24, observed: above.length ? `Fiyat ${above.map((item) => `EMA${item}`).join(', ')} üzerinde` : 'Fiyat hiçbir EMA üzerinde değil' },
    { label: 'RSI dengesi', value: data.rsi >= 45 && data.rsi <= 67 ? 16 : data.rsi >= 35 && data.rsi <= 74 ? 10 : 5, max: 18, observed: decimal(data.rsi) },
    { label: 'Göreli hacim', value: data.volumeRatio >= 1.5 ? 17 : data.volumeRatio >= 1.1 ? 14 : data.volumeRatio >= 0.9 ? 10 : 6, max: 18, observed: `${decimal(data.volumeRatio)}× · 20 gün` },
    { label: 'Oynaklık (ATR)', value: data.atrPercent <= 3 ? 18 : data.atrPercent <= 4.5 ? 15 : 8, max: 20, observed: percent(data.atrPercent) },
  ]
}

function fundamentalParts(data: Stock['fundamentals']): ScorePart[] {
  const common = [
    { label: 'Net kâr değişimi', value: data.netProfit <= 0 ? 4 : data.netGrowth >= 15 ? 22 : data.netGrowth >= 0 ? 17 : 9, max: 25, observed: `${integer(data.netProfit)} mn ₺ · ${percent(data.netGrowth)}` },
    { label: 'Öz kaynak kârlılığı', value: data.roe >= 18 ? 23 : data.roe >= 10 ? 17 : 9, max: 25, observed: percent(data.roe) },
    { label: 'Değerleme (F/K · PD/DD)', value: data.pe > 0 && data.pe <= 15 ? 18 : data.pe > 0 && data.pe <= 24 ? 13 : 6, max: 20, observed: `${data.pe > 0 ? decimal(data.pe) : '—'} · ${decimal(data.pb)}` },
  ]
  if (data.kind === 'financial') {
    return [
      ...common,
      { label: 'Sermaye yeterliliği', value: data.capitalAdequacy >= 16 ? 14 : 10, max: 15, observed: percent(data.capitalAdequacy) },
      { label: 'Takipteki kredi oranı', value: data.nonPerformingLoans <= 3 ? 13 : 8, max: 15, observed: percent(data.nonPerformingLoans) },
    ]
  }
  return [
    ...common,
    { label: 'Ciro büyümesi', value: data.revenueGrowth >= 18 ? 14 : data.revenueGrowth >= 0 ? 11 : 5, max: 15, observed: percent(data.revenueGrowth) },
    { label: 'İşletme nakit akışı', value: data.cashFlow > 0 ? 13 : 5, max: 15, observed: `${integer(data.cashFlow)} mn ₺` },
  ]
}

export function isRecentNews(stock: Stock, asOf?: string) {
  if (!stock.news || !asOf) return false
  const age = Date.parse(asOf) - Date.parse(stock.news.at)
  return age >= 0 && age <= 2 * 86400000
}

export const zoneDistance = (price: number, zone: PriceZone) =>
  Math.max(zone.low - price, price - zone.high, 0) / price * 100

export function evaluateStock(stock: Stock, filters: ScanFilters, asOf?: string): ScanResult {
  const technicalPeriod = filters.technical.timeframe || filters.period
  const technical = stock.technical[technicalPeriod]
  const financial = stock.fundamentals
  const techParts = technicalParts(technical, stock.price)
  const fundParts = fundamentalParts(financial)
  const technicalScore = sum(techParts)
  const fundamentalScore = sum(fundParts)
  const score = Math.round(technicalScore * 0.65 + fundamentalScore * 0.35)
  const checks: ScanCheck[] = []

  function check(label: string, expected: string, actual: string, passed: boolean, applies = true) {
    checks.push({ label, expected, actual: applies ? actual : 'Bu sektör için uygulanmaz', state: !applies ? 'outside-sector' : passed ? 'passed' : 'failed' })
  }

  function bound(label: string, limit: string, actual: number | undefined, direction: 'min' | 'max', unit = '', applies = true) {
    if (limit === '') return
    const passes = actual !== undefined && (direction === 'min' ? actual >= +limit : actual <= +limit)
    const suffix = unit ? ` ${unit}` : ''
    check(label, `${direction === 'min' ? '≥' : '≤'} ${decimal(+limit)}${suffix}`, actual === undefined ? '—' : `${decimal(actual)}${suffix}`, passes, applies)
  }

  function flag(label: string, expected: '' | 'yes' | 'no', actual: boolean) {
    if (expected) check(label, expected === 'yes' ? 'Var' : 'Yok', actual ? 'Var' : 'Yok', actual === (expected === 'yes'))
  }

  bound('Genel puan', filters.minScore, score, 'min')
  if (filters.minConfidence) {
    check('Veri güveni', `En az ${confidenceLabels[filters.minConfidence]}`, confidenceLabels[stock.confidence], confidenceRank[stock.confidence] >= confidenceRank[filters.minConfidence])
  }

  const t = filters.technical
  for (const indicator of indicators) {
    const position = t[`ema${indicator}`]
    if (position) {
      const ema = technical.ema[indicator]
      check(`EMA${indicator} konumu`, position === 'above' ? 'Fiyat EMA üzerinde' : 'Fiyat EMA altında', `${number(stock.price)} ₺ · EMA ${number(ema)} ₺`, position === 'above' ? stock.price > ema : stock.price < ema)
    }
  }
  bound('RSI alt sınırı', t.rsiMin, technical.rsi, 'min')
  bound('RSI üst sınırı', t.rsiMax, technical.rsi, 'max')
  if (t.dailyTrend) check('Günlük trend', trendLabels[t.dailyTrend], trendLabels[stock.technical.daily.trend], t.dailyTrend === stock.technical.daily.trend)
  if (t.weeklyTrend) check('Haftalık trend', trendLabels[t.weeklyTrend], trendLabels[stock.technical.weekly.trend], t.weeklyTrend === stock.technical.weekly.trend)
  bound('Göreli hacim', t.minVolumeRatio, technical.volumeRatio, 'min', '×')
  bound('İşlem hacmi', t.minLiquidity, technical.liquidity, 'min', 'mn ₺')
  if (t.nearZone && t.maxZoneDistance !== '') {
    bound(t.nearZone === 'support' ? 'Desteğe uzaklık' : 'Dirence uzaklık', t.maxZoneDistance, zoneDistance(stock.price, technical[t.nearZone]), 'max', '%')
  }
  bound('Oynaklık (ATR)', t.maxAtr, technical.atrPercent, 'max', '%')

  const f = filters.fundamental
  const company = financial.kind === 'company' ? financial : undefined
  const bank = financial.kind === 'financial' ? financial : undefined
  if (f.model !== 'sector') {
    check(
      'Finansal ölçüt modeli', f.model === 'company' ? 'Finans dışı şirket' : 'Finans sektörü',
      company ? 'Finans dışı şirket' : 'Finans sektörü', f.model === financial.kind,
    )
  }
  if (f.model !== 'financial') {
    bound('Ciro büyümesi', f.minRevenueGrowth, company?.revenueGrowth, 'min', '%', Boolean(company))
    bound('Faaliyet kârı değişimi', f.minOperatingGrowth, company?.operatingGrowth, 'min', '%', Boolean(company))
    bound('Borç / öz kaynak', f.maxDebtEquity, company?.debtEquity, 'max', '×', Boolean(company))
    if (f.operatingProfit) {
      const profit = company?.operatingProfit ?? 0
      check(
        'Faaliyet sonucu', f.operatingProfit === 'profit' ? 'Kâr' : 'Zarar',
        `${integer(profit)} mn ₺`, f.operatingProfit === 'profit' ? profit > 0 : profit < 0, Boolean(company),
      )
    }
    if (f.cashFlow) {
      const cash = company?.cashFlow ?? 0
      check('Nakit akışı', f.cashFlow === 'positive' ? 'Pozitif' : 'Negatif', `${integer(cash)} mn ₺`, f.cashFlow === 'positive' ? cash > 0 : cash < 0, Boolean(company))
    }
  }
  if (f.model !== 'company') {
    bound('Sermaye yeterliliği', f.minCapitalAdequacy, bank?.capitalAdequacy, 'min', '%', Boolean(bank))
    bound('Takipteki kredi oranı', f.maxNonPerformingLoans, bank?.nonPerformingLoans, 'max', '%', Boolean(bank))
  }
  if (f.netProfit) check('Net dönem sonucu', f.netProfit === 'profit' ? 'Kâr' : 'Zarar', `${integer(financial.netProfit)} mn ₺`, f.netProfit === 'profit' ? financial.netProfit > 0 : financial.netProfit < 0)
  bound('Net kâr değişimi', f.minNetGrowth, financial.netGrowth, 'min', '%')
  bound('Öz kaynak büyümesi', f.minEquityGrowth, financial.equityGrowth, 'min', '%')
  bound('Öz kaynak kârlılığı', f.minRoe, financial.roe, 'min', '%')
  bound('F/K', f.maxPe, financial.pe > 0 ? financial.pe : undefined, 'max')
  bound('PD/DD', f.maxPb, financial.pb, 'max')
  if (f.reportSince) check('Finansal rapor tarihi', `≥ ${dateText(f.reportSince)}`, dateText(financial.reportDate), financial.reportDate >= f.reportSince)

  const n = filters.news
  const news = stock.news
  flag('Yeni KAP bildirimi (48 sa.)', n.kap, news?.source === 'Demo KAP' && isRecentNews(stock, asOf))
  flag('Finansal rapor bildirimi', n.report, news?.type === 'report')
  flag('Temettü / sermaye işlemi', n.capital, news?.type === 'capital')
  flag('Önemli şirket açıklaması', n.disclosure, news?.type === 'disclosure')
  if (n.effect) check('Haber etkisi', effectLabels[n.effect], news ? effectLabels[news.effect] : 'Haber yok', n.effect === news?.effect)
  if (n.since) check('Haber tarihi', `≥ ${dateText(n.since)}`, news ? dateText(news.at) : 'Haber yok', Boolean(news && news.at.slice(0, 10) >= n.since))

  return {
    stock, period: filters.period, technicalPeriod, technicalScore, fundamentalScore, technicalParts: techParts, fundamentalParts: fundParts, score, checks,
    status: checks.some((item) => item.state === 'failed') ? 'excluded' : score >= 80 && stock.confidence === 'high' ? 'buy' : 'watch',
  }
}

export function evaluateScan(market: { stocks: Stock[]; asOf?: string }, filters: ScanFilters, watchSymbols: string[]): ScanResult[] {
  return market.stocks
    .filter((stock) => {
      switch (filters.universe) {
        case 'bist30': return stock.membership === 'bist30'
        case 'bist100': return stock.membership !== 'other'
        case 'watchlist': return watchSymbols.includes(stock.symbol)
        case 'all': return true
      }
    })
    .map((stock) => evaluateStock(stock, filters, market.asOf))
}

export function activeFilterCount(filters: ScanFilters["technical" | "fundamental" | "news"], ignored: string[] = []) {
  return Object.entries(filters).filter(([key, value]) => Boolean(value) && !ignored.includes(key)).length
}
