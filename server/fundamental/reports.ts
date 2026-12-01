import { fundamentalProfiles } from '../../shared/fundamental.ts'
import type { FundamentalProfile, FundamentalReportRef } from '../../shared/fundamental.ts'
import { iso, localDay, utcTime } from '../bist/calendar.ts'
import { validSymbol } from '../bist/provider.ts'

export const flowFields = [
  'revenue', 'grossProfit', 'ebit', 'parentNetProfit', 'ebitda', 'taxExpense', 'pretaxProfit', 'interestExpense',
  'netFeeIncome', 'netInterestIncome', 'bankOperatingExpenses', 'bankOperatingIncome', 'loanImpairment',
  'grossWrittenPremium', 'earnedPremium', 'claimsIncurred', 'insuranceExpense', 'insuranceInvestmentIncome',
  'rentalIncome', 'netPropertyOperatingIncome', 'ffo', 'affo', 'portfolioIncome',
] as const
export const cashFields = ['operatingCashFlow', 'capex', 'holdingOperatingCashFlow'] as const
export const balanceFields = [
  'parentEquity', 'totalEquity', 'shortInterestDebt', 'longInterestDebt', 'cash', 'currentAssets', 'currentLiabilities', 'minorityInterest',
  'interestEarningAssets', 'totalAssets', 'grossLoans', 'nonPerformingLoans', 'nplProvisions', 'regulatoryCapital',
  'riskWeightedAssets', 'deposits', 'insuranceInvestedAssets', 'solvencyCapital', 'solvencyRequiredCapital',
  'netAssetValue', 'propertyFairValue', 'portfolioValue', 'holdingInterestDebt', 'holdingCash',
] as const

export type FlowField = typeof flowFields[number] | typeof cashFields[number]
export type BalanceField = typeof balanceFields[number]
export interface FiscalPeriod {
  fiscalYear: number
  quarter: FundamentalReportRef['quarter']
  periodEnd: string
}

type Earnings = { value: number; basis: string; weightedShares?: number }
const epsKeys = ['dilutedQuarter', 'dilutedYtd', 'basicQuarter', 'basicYtd'] as const
type EpsKind = typeof epsKeys[number]

export interface ReportRow {
  period: FiscalPeriod
  kind: 'CURRENT' | 'COMPARATIVE'
  basisDate: string | null
  incomeYtd: Partial<Record<typeof flowFields[number], number>>
  cashYtd: Partial<Record<typeof cashFields[number], number>>
  balance: Partial<Record<BalanceField, number>>
  propertyArea: { occupied?: number; leasable?: number }
  eps: Partial<Record<EpsKind, Earnings>>
}

interface Audit {
  opinion?: 'CLEAN' | 'QUALIFIED' | 'ADVERSE' | 'DISCLAIMER'
  materialGoingConcern?: boolean
  materialRestatement?: boolean
}

export interface IssuerReport extends FundamentalReportRef {
  rows: ReportRow[]
  audit: Audit
}

export interface ValuationQuote {
  priceAt: string
  availableAt: string
  price: number
  marketCap: number
  shareBasis: string
  source: string
  url: string
}

export interface DividendWindow {
  from: string
  through: string
  availableAt: string
  cashTotal: number | null
  cashPerShare: number | null
  basis: FundamentalReportRef['basis']
  shareBasis: string
  url: string
}

export interface CompanyData {
  symbol: string
  profile: FundamentalProfile | 'unsupported'
  classifiedAt: string
  subsector: string
  sector: string
  bistGroup: string
  reports: IssuerReport[]
  quotes: ValuationQuote[]
  dividends: DividendWindow[]
}

export interface FundamentalDataset {
  subject: CompanyData
  peers: CompanyData[]
}

const unitFactors = { TRY: 1, THOUSAND_TRY: 1000, MILLION_TRY: 1_000_000 } as const
const positiveFields = new Set<string>([
  'shortInterestDebt', 'longInterestDebt', 'cash', 'currentAssets', 'currentLiabilities', 'interestEarningAssets', 'totalAssets',
  'grossLoans', 'nonPerformingLoans', 'nplProvisions', 'riskWeightedAssets', 'deposits', 'insuranceInvestedAssets',
  'solvencyRequiredCapital', 'propertyFairValue', 'portfolioValue', 'holdingInterestDebt', 'holdingCash',
  'revenue', 'grossWrittenPremium', 'earnedPremium', 'interestExpense', 'capex', 'occupied', 'leasable',
])

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Nesne bekleniyor.')
  return value as Record<string, unknown>
}

function text(value: unknown, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw new Error('Geçersiz metin.')
  return value.trim()
}

function date(value: unknown) {
  const date = text(value, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Rapor tarihi doğrulanamadı.')
  const ms = Date.parse(date)
  if (!Number.isFinite(ms) || iso(ms).slice(0, 10) !== date) throw new Error('Rapor tarihi doğrulanamadı.')
  return date
}

export const ordinal = (period: FiscalPeriod) => period.fiscalYear * 4 + period.quarter - 1

function periodOf(value: unknown): FiscalPeriod {
  const { fiscalYear, quarter, periodEnd } = object(value)
  const end = date(periodEnd)
  if (typeof fiscalYear !== 'number' || !Number.isInteger(fiscalYear) || fiscalYear < 1900 || fiscalYear > 9999 ||
    Math.abs(fiscalYear - Number(end.slice(0, 4))) > 1 ||
    (quarter !== 1 && quarter !== 2 && quarter !== 3 && quarter !== 4)) throw new Error('Mali dönem doğrulanamadı.')
  return { fiscalYear, quarter, periodEnd: end }
}

function financialNumber(value: unknown, factor = 1, positive = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value * factor) > Number.MAX_SAFE_INTEGER ||
    (positive && value < 0)) throw new Error('Finansal tutar doğrulanamadı.')
  return value * factor
}

function numbers<const K extends string>(value: unknown, keys: readonly K[], factor = 1): Partial<Record<K, number>> {
  if (value == null) return {}
  const raw = object(value)
  const result: Partial<Record<K, number>> = {}
  for (const key of keys) {
    if (raw[key] != null) result[key] = financialNumber(raw[key], factor, positiveFields.has(key))
  }
  return result
}

function basisOf(value: unknown): FundamentalReportRef['basis'] {
  const raw = object(value)
  if (raw.standard === 'NOMINAL' && raw.date === null) return { standard: raw.standard, date: null }
  if (raw.standard !== 'TMS29' && raw.standard !== 'IAS29' && raw.standard !== 'OTHER_RESTATED') {
    throw new Error('Satın alma gücü bazı doğrulanamadı.')
  }
  return { standard: raw.standard, date: date(raw.date) }
}

export const sameBasis = (a: FundamentalReportRef['basis'], b: FundamentalReportRef['basis']) =>
  a.standard === b.standard && a.date === b.date

function sourceUrl(value: unknown, kap: boolean) {
  const url = new URL(text(value, 2048))
  if (url.protocol !== 'https:' || url.username || url.password ||
    (kap && !['kap.org.tr', 'www.kap.org.tr'].includes(url.host)) ||
    [...url.searchParams.keys()].some((key) => /auth|token|api[_-]?key|secret|password|signature/i.test(key))) {
    throw new Error('Kaynak bağlantısı doğrulanamadı.')
  }
  return url.toString()
}

function epsOf(value: unknown): ReportRow['eps'] {
  if (value == null) return {}
  const raw = object(value)
  return Object.fromEntries(epsKeys.flatMap((key) => {
    if (raw[key] == null) return []
    const eps = object(raw[key])
    const weightedShares = eps.weightedShares == null ? undefined : financialNumber(eps.weightedShares, 1, true)
    if (weightedShares === 0) throw new Error('EPS hisse adedi geçersiz.')
    return [[key, { value: financialNumber(eps.value), basis: text(eps.basis, 100), weightedShares }]]
  }))
}

function auditOf(value: unknown): Audit {
  if (value == null) return {}
  const { opinion, materialGoingConcern, materialRestatement } = object(value)
  if (opinion !== undefined && opinion !== 'CLEAN' && opinion !== 'QUALIFIED' && opinion !== 'ADVERSE' && opinion !== 'DISCLAIMER') {
    throw new Error('Denetim görüşü doğrulanamadı.')
  }
  if ((materialGoingConcern !== undefined && typeof materialGoingConcern !== 'boolean') ||
    (materialRestatement !== undefined && typeof materialRestatement !== 'boolean')) throw new Error('Denetim alanı geçersiz.')
  return { opinion, materialGoingConcern, materialRestatement }
}

function filing(value: unknown, symbol: string): IssuerReport {
  const raw = object(value)
  if (raw.symbol !== symbol || raw.source !== 'KAP' || raw.comparisonBasis !== 'COMPANY_FILING' ||
    (raw.statementType !== 'CONSOLIDATED' && raw.statementType !== 'STANDALONE') || raw.currency !== 'TRY' ||
    typeof raw.unit !== 'string' || !Object.hasOwn(unitFactors, raw.unit) || !Array.isArray(raw.rows) ||
    !raw.rows.length || raw.rows.length > 32) throw new Error('Finansal rapor kimliği veya türü doğrulanamadı.')
  const period = periodOf(raw.period)
  const unit = raw.unit as FundamentalReportRef['unit']
  const factor = unitFactors[unit]
  const basis = basisOf(raw.basis)
  const publishedAt = utcTime(raw.publishedAt)
  const updatedAt = utcTime(raw.updatedAt)
  if (publishedAt > updatedAt || period.periodEnd > localDay(Date.parse(publishedAt)) ||
    (basis.date !== null && basis.date !== period.periodEnd)) throw new Error('Raporun zaman veya satın alma gücü alanı geçersiz.')
  const seen = new Set<number>()
  const key = ordinal(period)
  const rows = raw.rows.map((value): ReportRow => {
    const row = object(value)
    const observed = periodOf(row.period)
    const item = ordinal(observed)
    const kind = item === key ? 'CURRENT' : 'COMPARATIVE'
    if (row.kind !== kind || item > key || seen.has(item) || row.basisDate !== basis.date ||
      (item === key ? observed.periodEnd !== period.periodEnd : observed.periodEnd >= period.periodEnd)) {
      throw new Error('Rapor karşılaştırması ortak döneme veya birime uymuyor.')
    }
    seen.add(item)
    const propertyArea = numbers(row.propertyArea, ['occupied', 'leasable'])
    if (propertyArea.occupied !== undefined && propertyArea.leasable !== undefined &&
      propertyArea.occupied > propertyArea.leasable) throw new Error('Gayrimenkul alan verisi tutarsız.')
    return {
      period: observed, kind, basisDate: basis.date,
      incomeYtd: numbers(row.incomeYtd, flowFields, factor), cashYtd: numbers(row.cashYtd, cashFields, factor),
      balance: numbers(row.balance, balanceFields, factor), eps: epsOf(row.eps), propertyArea,
    }
  })
  if (!seen.has(key)) throw new Error('Raporun kendi dönemi eksik.')
  return {
    ...period, id: text(raw.id, 120), disclosureId: text(raw.disclosureId, 80), source: 'KAP', url: sourceUrl(raw.url, true),
    publishedAt, updatedAt, statementType: raw.statementType, unit, basis, rows, audit: auditOf(raw.audit),
  }
}

function quote(value: unknown): ValuationQuote {
  const raw = object(value)
  const priceAt = utcTime(raw.priceAt)
  const availableAt = utcTime(raw.availableAt)
  const price = financialNumber(raw.price, 1, true)
  const marketCap = financialNumber(raw.marketCap, 1, true)
  if (raw.currency !== 'TRY' || raw.verified !== true || price <= 0 || marketCap <= 0 || priceAt > availableAt) {
    throw new Error('Tarihli piyasa değeri veya fiyat doğrulanamadı.')
  }
  return {
    priceAt, availableAt, price, marketCap, shareBasis: text(raw.shareBasis, 100),
    source: text(raw.source, 100), url: sourceUrl(raw.url, false),
  }
}

function dividend(value: unknown): DividendWindow {
  const raw = object(value)
  const from = date(raw.from)
  const through = date(raw.through)
  const availableAt = utcTime(raw.availableAt)
  const cashTotal = raw.cashTotal == null ? null : financialNumber(raw.cashTotal, 1, true)
  const cashPerShare = raw.cashPerShare == null ? null : financialNumber(raw.cashPerShare, 1, true)
  if (raw.complete !== true || raw.currency !== 'TRY' || from >= through || through > localDay(Date.parse(availableAt)) ||
    (cashTotal === 0 && cashPerShare !== null && cashPerShare > 0) ||
    (cashPerShare === 0 && cashTotal !== null && cashTotal > 0)) throw new Error('Temettü kapsamı doğrulanamadı.')
  return { from, through, availableAt, cashTotal, cashPerShare, basis: basisOf(raw.basis),
    shareBasis: text(raw.shareBasis, 100), url: sourceUrl(raw.url, true) }
}

function company(value: unknown, asOf: string): CompanyData {
  const raw = object(value)
  if (raw.market !== 'BIST' || raw.assetType !== 'equity' || !validSymbol(raw.symbol) ||
    !Array.isArray(raw.reports) || raw.reports.length > 80 ||
    (raw.quotes !== undefined && (!Array.isArray(raw.quotes) || raw.quotes.length > 400)) ||
    (raw.dividends !== undefined && (!Array.isArray(raw.dividends) || raw.dividends.length > 50))) {
    throw new Error('Şirket verisi doğrulanamadı.')
  }
  const symbol = raw.symbol
  const classifiedAt = utcTime(raw.classifiedAt)
  const profile = classifiedAt <= asOf && typeof raw.profile === 'string' && Object.hasOwn(fundamentalProfiles, raw.profile)
    ? raw.profile as FundamentalProfile : 'unsupported'
  const reports = raw.reports.filter((item) => utcTime(object(item).updatedAt) <= asOf).map((item) => filing(item, symbol))
  const versions = new Set(reports.map((item) => JSON.stringify([item.id, item.updatedAt])))
  if (versions.size !== reports.length) throw new Error('Yinelenen rapor sürümü.')
  const quotes = (raw.quotes as unknown[] | undefined ?? []).filter((item) => utcTime(object(item).availableAt) <= asOf).map(quote)
  const dividends = (raw.dividends as unknown[] | undefined ?? []).filter((item) => utcTime(object(item).availableAt) <= asOf).map(dividend)
  if (new Set(quotes.map(({ priceAt, availableAt }) => `${priceAt}/${availableAt}`)).size !== quotes.length ||
    new Set(dividends.map(({ from, through, availableAt, basis }) => `${from}/${through}/${availableAt}/${basis.standard}/${basis.date}`)).size !== dividends.length) {
    throw new Error('Yinelenen fiyat veya temettü sürümü.')
  }
  return {
    symbol, profile, classifiedAt,
    subsector: text(raw.subsector, 100), sector: text(raw.sector, 100), bistGroup: text(raw.bistGroup, 100),
    reports, quotes, dividends,
  }
}

export function readDataset(value: unknown, symbol: string, asOf: string): FundamentalDataset {
  const raw = object(value)
  const subject = company(raw.subject, asOf)
  if (subject.symbol !== symbol || !Array.isArray(raw.peers) || raw.peers.length > 160) throw new Error('Geçersiz analiz evreni.')
  const peers = raw.peers.map((item) => company(item, asOf))
  if (new Set([subject.symbol, ...peers.map(({ symbol }) => symbol)]).size !== peers.length + 1) {
    throw new Error('Tekrarlanan şirket kaydı.')
  }
  return { subject, peers }
}

export function latestFiling(company: CompanyData, asOf: string, end?: string): IssuerReport | undefined {
  return company.reports.filter((item) => item.publishedAt <= asOf && item.updatedAt <= asOf &&
    (!end || item.periodEnd === end)).sort((a, b) =>
    ordinal(b) - ordinal(a) ||
    Number(b.statementType === 'CONSOLIDATED') - Number(a.statementType === 'CONSOLIDATED') ||
    b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))[0]
}

export function reportRef(report: IssuerReport): FundamentalReportRef {
  const { id, disclosureId, source, url, fiscalYear, quarter, periodEnd, publishedAt, updatedAt, statementType, unit, basis } = report
  return { id, disclosureId, source, url, fiscalYear, quarter, periodEnd, publishedAt, updatedAt, statementType, unit, basis }
}
