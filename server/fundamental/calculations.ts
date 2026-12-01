import type { FinancialRisk, FundamentalProfile } from '../../shared/fundamental.ts'
import { iso, localDay } from '../bist/calendar.ts'
import { fundamentalConfig as config } from './config.ts'
import type { BalanceField, CompanyData, FlowField, IssuerReport, ReportRow } from './reports.ts'
import { latestFiling, ordinal, sameBasis } from './reports.ts'

type Numeric = number | null | undefined
export interface MetricValue {
  raw: number | null
  state: 'VALUE' | 'MISSING' | 'N/A'
  reason: string | null
  dividendCovered?: boolean | null
}

export interface FinancialSnapshot {
  cutoff: string
  report: IssuerReport
  values: Record<string, MetricValue>
  risks: FinancialRisk[]
}

const missing = (reason = 'Eş dönemli ve doğrulanmış hesap girdileri eksik.'): MetricValue =>
  ({ raw: null, state: 'MISSING', reason })
const na = (reason: string): MetricValue => ({ raw: null, state: 'N/A', reason })
const value = (raw: number, reason: string | null = null): MetricValue =>
  Number.isFinite(raw) ? { raw, state: 'VALUE', reason } : missing('Hesap güvenilir sayısal aralık dışında.')

const known = (value: Numeric): value is number => value != null && Number.isFinite(value)

function add(...items: Numeric[]): number | undefined {
  return items.every(known) ? items.reduce((sum, x) => sum + x, 0) : undefined
}
const subtract = (a: Numeric, b: Numeric) => known(a) && known(b) ? a - b : undefined
const scale = (a: Numeric, factor: number) => known(a) ? a * factor : undefined

function ratio(numerator: Numeric, denominator: Numeric, invalid: string, floor: number = config.moneyFloor): MetricValue {
  if (known(denominator) && denominator <= floor) return na(invalid)
  return known(numerator) && known(denominator) ? value(numerator / denominator) : missing()
}

function growth(current: Numeric, previous: Numeric, floor: number = config.moneyFloor): MetricValue {
  if (!known(current) || !known(previous)) return missing()
  if (previous < -floor && current > floor) return na('Zarardan kâra geçiş. Standart büyüme yüzdesi uygulanmaz.')
  if (previous > floor && current < -floor) return na('Kârdan zarara geçiş. Standart büyüme yüzdesi uygulanmaz.')
  if (previous <= floor) return na('Önceki dönem sıfıra yakın veya negatif.')
  return value(current / previous - 1)
}

function consecutive(earlier: ReportRow | undefined, later: ReportRow | undefined) {
  if (!earlier || !later || ordinal(later.period) !== ordinal(earlier.period) + 1) return false
  const days = (Date.parse(later.period.periodEnd) - Date.parse(earlier.period.periodEnd)) / 86_400_000
  return days >= 70 && days <= 110
}

function pickRows(company: CompanyData, anchor: IssuerReport, cutoff: string) {
  const rows = new Map<number, ReportRow>()
  const comparable = company.reports.filter((report) => report.updatedAt <= cutoff && ordinal(report) <= ordinal(anchor) &&
    report.statementType === anchor.statementType && sameBasis(report.basis, anchor.basis))
  comparable.sort((a, b) => Number(b === anchor) - Number(a === anchor) ||
    b.updatedAt.localeCompare(a.updatedAt) || ordinal(b) - ordinal(a) || a.id.localeCompare(b.id))
  for (const report of comparable) for (const row of report.rows) {
    if (!rows.has(ordinal(row.period))) rows.set(ordinal(row.period), row)
  }
  return rows
}

function yearsBefore(day: string, years: number) {
  const point = new Date(day)
  const month = point.getUTCMonth()
  point.setUTCFullYear(point.getUTCFullYear() - years)
  if (point.getUTCMonth() !== month) point.setUTCDate(0)
  return iso(point.getTime()).slice(0, 10)
}

function epsTtm(rows: Map<number, ReportRow>, quarter: number, method: 'diluted' | 'basic') {
  const values: { value: number; basis: string }[] = []
  for (let i = quarter - 3; i <= quarter; i++) {
    const row = rows.get(i)
    const previous = rows.get(i - 1)
    if (!row || (i !== quarter - 3 && !consecutive(previous, row))) return undefined
    const direct = row.eps[`${method}Quarter`]
    const ytd = row.eps[`${method}Ytd`]
    if (direct) values.push(direct)
    else if (!ytd) return undefined
    else if (row.period.quarter === 1) values.push(ytd)
    else {
      const before = previous?.eps[`${method}Ytd`]
      if (!before || !consecutive(previous, row) || ytd.basis !== before.basis ||
        !ytd.weightedShares || ytd.weightedShares !== before.weightedShares) return undefined
      values.push({ value: ytd.value - before.value, basis: ytd.basis })
    }
  }
  const basis = values[0].basis
  if (values.some((item) => item.basis !== basis)) return undefined
  return { basis, value: values.reduce((sum, item) => sum + item.value, 0) }
}

function epsGrowth(rows: Map<number, ReportRow>, quarter: number): MetricValue {
  const now = epsTtm(rows, quarter, 'diluted')
  const older = epsTtm(rows, quarter - 4, 'diluted')
  const same = (current: typeof now, prior: typeof older) => current && prior && current.basis === prior.basis
  if (now || older) {
    if (!same(now, older)) return missing('Seyreltilmiş EPS dönemleri aynı düzeltilmiş hisse bazında eşleşmiyor.')
    const result = growth(now!.value, older!.value, config.epsFloor)
    return result.state === 'VALUE' ? { ...result, reason: 'Seyreltilmiş, aynı hisse bazındaki EPS kullanıldı.' } : result
  }
  const basic = epsTtm(rows, quarter, 'basic')
  const oldBasic = epsTtm(rows, quarter - 4, 'basic')
  if (!same(basic, oldBasic) || [...rows.values()].some(({ period, eps }) =>
    ordinal(period) >= quarter - 7 && (eps.dilutedQuarter || eps.dilutedYtd))) {
    return missing('Bağımsız EPS veya aynı paydalı birikimli EPS serisi eksik.')
  }
  const result = growth(basic!.value, oldBasic!.value, config.epsFloor)
  return result.state === 'VALUE' ? { ...result, reason: 'Seyreltilmiş dört çeyrek seri yok. İki dönemde de aynı bazda temel EPS kullanıldı.' } : result
}

const invalidDenominator = 'Payda sıfır, negatif veya anlamlı hesap sınırının altında.'

export function financialSnapshot(company: CompanyData, cutoff: string, end?: string): FinancialSnapshot | undefined {
  const report = latestFiling(company, cutoff, end)
  if (!report) return undefined
  const last = ordinal(report)
  const rows = pickRows(company, report, cutoff)
  const flows = (row: ReportRow, field: FlowField): Numeric =>
    (row.incomeYtd as Partial<Record<FlowField, number>>)[field] ?? (row.cashYtd as Partial<Record<FlowField, number>>)[field]
  function quarter(field: FlowField, period: number): number | undefined {
    const row = rows.get(period)
    if (!row) return undefined
    const cumulative = flows(row, field)
    if (!known(cumulative)) return undefined
    if (row.period.quarter === 1) return cumulative
    const earlier = rows.get(period - 1)
    if (!earlier || !consecutive(earlier, row)) return undefined
    const delta = subtract(cumulative, flows(earlier, field))
    // Cash capex is a positive outflow under this adapter contract.
    return field === 'capex' && known(delta) && delta < 0 ? undefined : delta
  }
  function flow(field: FlowField, offset = 0) {
    const latest = last - offset
    for (let i = latest - 2; i <= latest; i++) if (!consecutive(rows.get(i - 1), rows.get(i))) return undefined
    return add(...Array.from({ length: 4 }, (_, index) => quarter(field, latest - index)))
  }
  const balance = (field: BalanceField, offset = 0) => rows.get(last - offset)?.balance[field]
  function opened() {
    for (let i = last - 3; i <= last; i++) if (!consecutive(rows.get(i - 1), rows.get(i))) return false
    return true
  }
  const average = (field: BalanceField) => opened() ? scale(add(balance(field), balance(field, 4)), 0.5) : undefined
  const quote = company.quotes.filter((row) => row.availableAt <= cutoff && row.priceAt <= cutoff &&
    Date.parse(cutoff) - Date.parse(row.priceAt) <= config.maximumQuoteAgeDays * 86_400_000)
    .sort((a, b) => b.priceAt.localeCompare(a.priceAt) || b.availableAt.localeCompare(a.availableAt))[0]
  const day = localDay(Date.parse(cutoff))
  const dividend = company.dividends.filter((row) => row.through === day && row.from === yearsBefore(day, 1) &&
    row.availableAt <= cutoff && sameBasis(row.basis, report.basis))
    .sort((a, b) => b.availableAt.localeCompare(a.availableAt))[0]

  const risks: FinancialRisk[] = []
  function risk(id: string, message: string, severity: FinancialRisk['severity'] = 'WARNING',
    effect: FinancialRisk['effect'] = 'CONTEXT', verifiedSerious = false) {
    risks.push({ id, message, severity, effect, verifiedSerious })
  }
  const profit = flow('parentNetProfit')
  const equity = balance('parentEquity')
  const fcf = subtract(flow('operatingCashFlow'), flow('capex'))
  const payout = dividend?.cashTotal
  const covered = known(payout) && payout > 0
    ? known(profit) && known(fcf) ? payout <= profit && payout <= fcf
      : (known(profit) && payout > profit) || (known(fcf) && payout > fcf) ? false : null
    : null
  const payoutDetail = !dividend || !known(payout) ? missing('Doğrulanmış son 12 ay temettü toplamı eksik.') :
    payout === 0 ? na('Son 12 ayda nakit temettü ödenmediği doğrulandı.') :
      ratio(payout, profit, 'Kâr pozitif veya anlamlı değil. Temettü ödeme oranı hesaplanamaz.')
  const yieldDetail = !dividend || !known(dividend.cashPerShare) ? missing('Doğrulanmış hisse başı temettü eksik.') :
    dividend.cashPerShare === 0 ? na('Son 12 ayda nakit temettü ödenmediği doğrulandı.') :
      !quote || quote.shareBasis !== dividend.shareBasis ? missing('Fiyat ile temettü aynı düzeltilmiş hisse bazında doğrulanamadı.') :
        ratio(dividend.cashPerShare, quote.price, 'Fiyat geçersiz.', config.epsFloor)
  const totalEquity = balance('totalEquity')
  if (known(equity) && equity < 0) risk('NEGATIVE_EQUITY', 'KAP raporunda ana ortaklığa ait özkaynak negatif.', 'CRITICAL', 'LABEL', true)
  else if (known(totalEquity) && totalEquity < 0) risk('NEGATIVE_EQUITY', 'KAP raporunda toplam özkaynak negatif.', 'CRITICAL', 'LABEL', true)
  if (known(payout) && payout > 0) {
    if (known(profit) && payout > profit) risk('DIVIDEND_PROFIT', 'Nakit temettü ana ortaklık net kârını aşıyor.', 'WARNING', 'DIVIDEND_CAP')
    if (known(fcf) && payout > fcf) risk('DIVIDEND_FCF', 'Nakit temettü serbest nakit akışıyla karşılanmıyor.', 'WARNING', 'DIVIDEND_CAP')
  }
  if (report.audit.opinion === 'ADVERSE' || report.audit.opinion === 'DISCLAIMER') {
    risk('AUDIT_OPINION', report.audit.opinion === 'ADVERSE' ? 'KAP raporunda olumsuz bağımsız denetim görüşü var.' :
      'Bağımsız denetçi görüş vermekten kaçınmış.', 'CRITICAL', 'LABEL', true)
  } else if (report.audit.opinion === 'QUALIFIED') risk('AUDIT_QUALIFICATION', 'KAP raporunda sınırlı olumlu denetim görüşü var.', 'CRITICAL', 'LABEL')
  if (report.audit.materialGoingConcern) risk('GOING_CONCERN', 'KAP raporunda işletmenin sürekliliğine ilişkin önemli belirsizlik var.', 'CRITICAL', 'LABEL', true)
  if (report.audit.materialRestatement) risk('MATERIAL_RESTATEMENT', 'KAP raporu önemli finansal tablo düzeltmesi içeriyor.')

  const values: Record<string, MetricValue> = {
    M07: ratio(profit, average('parentEquity'), 'Ortalama ana ortaklık özkaynağı pozitif değil.'),
    M16: { ...payoutDetail, dividendCovered: covered },
    M17: { ...yieldDetail, dividendCovered: covered },
    M18: ratio(quote?.marketCap, profit, 'TTM ana ortaklık net kârı pozitif ve anlamlı değil.'),
    M20: ratio(quote?.marketCap, equity, 'Ana ortaklık özkaynağı pozitif değil.'),
  }
  if (company.profile === 'reit' || company.profile === 'holding') {
    const nav = ratio(quote?.marketCap, balance('netAssetValue'), 'Net aktif değer pozitif ve anlamlı değil.')
    values.NAV = nav.raw === null ? nav : value(1 - nav.raw)
  }

  switch (company.profile) {
    case 'industrial': {
      const revenue = flow('revenue')
      const ebit = flow('ebit')
      const ebitda = flow('ebitda')
      const opCash = flow('operatingCashFlow')
      const debt = (offset = 0) => add(balance('shortInterestDebt', offset), balance('longInterestDebt', offset))
      const netDebt = subtract(debt(), balance('cash'))
      const capital = (offset: number) => subtract(add(debt(offset),
        balance('totalEquity', offset) ?? (report.statementType === 'STANDALONE' ? balance('parentEquity', offset) :
          add(balance('parentEquity', offset), balance('minorityInterest', offset)))), balance('cash', offset))
      const rate = ratio(flow('taxExpense'), flow('pretaxProfit'), 'Vergi öncesi kâr pozitif ve anlamlı değil.')
      const roic = rate.raw === null ? rate : rate.raw < 0 || rate.raw > 1 ?
        na('Raporlanan efektif vergi oranı %0–100 aralığında değil.') :
        ratio(scale(ebit, 1 - rate.raw), opened() ? scale(add(capital(0), capital(4)), 0.5) : undefined, invalidDenominator)
      const industry = {
        M01: report.basis.date ? growth(revenue, flow('revenue', 4)) :
          missing('Ortak satın alma gücü bazında reel hasılat karşılaştırması doğrulanamadı.'),
        M02: growth(ebit, flow('ebit', 4)), M03: epsGrowth(rows, last),
        M04: ratio(flow('grossProfit'), revenue, invalidDenominator), M05: ratio(ebit, revenue, invalidDenominator),
        M06: ratio(profit, revenue, invalidDenominator), M08: roic,
        M09: ratio(opCash, profit, 'Kârın nakde dönüşümü için pozitif TTM kâr gerekir.'),
        M10: ratio(fcf, revenue, invalidDenominator), M11: ratio(fcf, quote?.marketCap, invalidDenominator),
        M12: ratio(balance('currentAssets'), balance('currentLiabilities'), invalidDenominator),
        M13: ratio(netDebt, ebitda, 'TTM EBITDA pozitif ve anlamlı değil.'),
        M14: ratio(ebit, flow('interestExpense'), 'Pozitif ve anlamlı faiz gideri yok.'),
        M15: ratio(debt(), equity, 'Ana ortaklık özkaynağı pozitif değil.'),
        M19: ratio(subtract(add(quote?.marketCap, debt(),
          balance('minorityInterest') ?? (report.statementType === 'STANDALONE' ? 0 : undefined)), balance('cash')),
        ebitda, 'TTM EBITDA pozitif ve anlamlı değil.'),
      }
      Object.assign(values, industry)
      if (known(ebit) && ebit <= 0) risk('OPERATING_LOSS', 'TTM esas faaliyet kârı sıfır veya negatif.')
      if (known(ebitda) && ebitda <= 0) risk('NONPOSITIVE_EBITDA', 'TTM EBITDA sıfır veya negatif.', 'WARNING', 'COVERAGE')
      const repeated = (field: FlowField) => [quarter(field, last), quarter(field, last - 1)].every((observed) => known(observed) && observed < 0)
      if (repeated('ebit')) risk('REPEATED_OPERATING_LOSS', 'Son iki bağımsız çeyrekte esas faaliyet zararı var.')
      if (repeated('operatingCashFlow')) risk('REPEATED_NEGATIVE_CASH', 'Son iki bağımsız çeyrekte işletme nakit akışı negatif.')
      if (known(industry.M14.raw) && industry.M14.raw < 1) risk('INTEREST_COVERAGE_LOW', 'Faiz karşılama oranı 1’in altında.', 'CRITICAL', 'LABEL')
      if (known(industry.M13.raw) && industry.M13.raw > config.highNetDebtEbitda) {
        risk('HIGH_NET_DEBT', `Net borç / EBITDA başlangıç uyarı eşiği olan ${config.highNetDebtEbitda} katı aşıyor.`)
      }
      break
    }
    case 'bank': Object.assign(values, {
      B01: growth(flow('netFeeIncome'), flow('netFeeIncome', 4)),
      B02: ratio(flow('netInterestIncome'), average('interestEarningAssets'), invalidDenominator),
      B03: ratio(flow('bankOperatingExpenses'), flow('bankOperatingIncome'), invalidDenominator),
      B04: ratio(profit, average('totalAssets'), invalidDenominator),
      B06: ratio(balance('nonPerformingLoans'), balance('grossLoans'), invalidDenominator),
      B07: ratio(balance('nplProvisions'), balance('nonPerformingLoans'), 'Takipteki kredi bakiyesi pozitif değil.'),
      B08: ratio(flow('loanImpairment'), average('grossLoans'), invalidDenominator),
      B09: ratio(balance('regulatoryCapital'), balance('riskWeightedAssets'), invalidDenominator),
      B10: ratio(balance('grossLoans'), balance('deposits'), invalidDenominator),
    }); break
    case 'insurance': Object.assign(values, {
      I01: growth(flow('grossWrittenPremium'), flow('grossWrittenPremium', 4)),
      I02: ratio(flow('claimsIncurred'), flow('earnedPremium'), invalidDenominator),
      I03: ratio(flow('insuranceExpense'), flow('earnedPremium'), invalidDenominator),
      I04: ratio(add(flow('claimsIncurred'), flow('insuranceExpense')), flow('earnedPremium'), invalidDenominator),
      I06: ratio(flow('insuranceInvestmentIncome'), average('insuranceInvestedAssets'), invalidDenominator),
      I07: ratio(balance('solvencyCapital'), balance('solvencyRequiredCapital'), invalidDenominator),
    }); break
    case 'reit': Object.assign(values, {
      R01: growth(flow('rentalIncome'), flow('rentalIncome', 4)),
      R02: ratio(rows.get(last)?.propertyArea.occupied, rows.get(last)?.propertyArea.leasable, invalidDenominator, 0),
      R03: ratio(flow('netPropertyOperatingIncome'), flow('rentalIncome'), invalidDenominator),
      R04: ratio(flow('ffo'), quote?.marketCap, invalidDenominator),
      R05: ratio(flow('affo'), quote?.marketCap, invalidDenominator),
      R06: ratio(add(balance('shortInterestDebt'), balance('longInterestDebt')), balance('propertyFairValue'), invalidDenominator),
    }); break
    case 'holding': Object.assign(values, {
      H01: growth(balance('portfolioValue'), opened() ? balance('portfolioValue', 4) : undefined),
      H03: ratio(flow('portfolioIncome'), average('portfolioValue'), invalidDenominator),
      H04: ratio(flow('holdingOperatingCashFlow'), average('portfolioValue'), invalidDenominator),
      H05: ratio(subtract(balance('holdingInterestDebt'), balance('holdingCash')), balance('portfolioValue'), invalidDenominator),
    }); break
  }
  return { cutoff, report, values, risks }
}

export function ownSnapshots(company: CompanyData, current: FinancialSnapshot) {
  const earliest = yearsBefore(localDay(Date.parse(current.cutoff)), 5)
  const byQuarter = new Map<number, IssuerReport>()
  const end = ordinal(current.report)
  for (const report of company.reports) {
    const period = ordinal(report)
    if (period >= end || period < end - 20 || report.statementType !== current.report.statementType ||
      report.updatedAt < company.classifiedAt || report.updatedAt >= current.cutoff ||
      localDay(Date.parse(report.updatedAt)) < earliest) continue
    const old = byQuarter.get(period)
    if (!old || report.updatedAt < old.updatedAt) byQuarter.set(period, report)
  }
  return [...byQuarter.values()].sort((a, b) => ordinal(a) - ordinal(b)).flatMap((filing) => {
    const snapshot = financialSnapshot(company, filing.updatedAt, filing.periodEnd)
    return snapshot ? [snapshot] : []
  })
}

export const acceptsProfile = (value: CompanyData['profile']): value is FundamentalProfile => value !== 'unsupported'
