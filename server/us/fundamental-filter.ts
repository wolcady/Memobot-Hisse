import { usFundamentalMetrics } from '../../shared/us-market.ts'
import type {
  UsAsset, UsFundamental, UsFundamentalDecision, UsFundamentalMetric, UsFundamentalPolicy, UsFundamentalPolicyInput, UsFundamentalRule,
} from '../../shared/us-market.ts'

const dayMs = 86_400_000
const marketDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short' })

export class UsPolicyError extends Error {}

function fields(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new UsPolicyError('Temel filtre ayarları geçersiz.')
  return value as Record<string, unknown>
}

export function parseUsFundamentalPolicy(value: unknown): UsFundamentalPolicyInput {
  const { maxReportDays, profiles } = fields(value)
  if (typeof maxReportDays !== 'number' || !Number.isInteger(maxReportDays) || maxReportDays < 90 || maxReportDays > 730) {
    throw new UsPolicyError('Finansal dönem yaşı 90 ile 730 gün arasında olmalı.')
  }
  if (!Array.isArray(profiles) || !profiles.length || profiles.length > 100) {
    throw new UsPolicyError('Bir ila yüz sektör profili tanımla.')
  }
  const parsed = profiles.map((value: unknown) => {
    const { sicPrefix, rules } = fields(value)
    if (typeof sicPrefix !== 'string' || !/^\d{2}$/.test(sicPrefix) || !Array.isArray(rules) ||
      !rules.length || rules.length > Object.keys(usFundamentalMetrics).length) {
      throw new UsPolicyError('İki haneli SIC grubu ve en az bir ölçüt seç.')
    }
    const checks: UsFundamentalRule[] = rules.map((rule: unknown) => {
      const { metric, role, threshold } = fields(rule)
      if (typeof metric !== 'string' || !Object.hasOwn(usFundamentalMetrics, metric) ||
        (role !== 'gate' && role !== 'score') || typeof threshold !== 'number' ||
        !Number.isFinite(threshold) || threshold < -10 || threshold > 10 ||
        (metric === 'liabilitiesRatio' && threshold < 0)) {
        throw new UsPolicyError('Geçerli bir ölçüt, rol ve yüzde eşiği gir.')
      }
      return { metric: metric as UsFundamentalMetric, role, threshold }
    })
    if (new Set(checks.map(rule => rule.metric)).size !== checks.length || !checks.some(rule => rule.role === 'gate')) {
      throw new UsPolicyError('Her ölçütü bir kez kullan ve en az bir eleme şartı seç.')
    }
    return { sicPrefix, rules: checks.sort((left, right) => left.metric.localeCompare(right.metric)) }
  })
  if (new Set(parsed.map(profile => profile.sicPrefix)).size !== parsed.length) throw new UsPolicyError('Her SIC grubunu bir kez tanımla.')
  return { maxReportDays, profiles: parsed.sort((left, right) => left.sicPrefix.localeCompare(right.sicPrefix)) }
}

export function usAnnualMetrics(annual: UsFundamental['annual']): Record<UsFundamentalMetric, number | null> {
  const valid = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
  const ratio = (a: number | null | undefined, b: number | null | undefined) => valid(a) && valid(b) && b > 0 && Number.isFinite(a / b) ? a / b : null
  const average = (a: number | null | undefined, b: number | null | undefined) => valid(a) && valid(b) && a > 0 && b > 0 ? a / 2 + b / 2 : null
  const growth = (a: number | null | undefined, b: number | null | undefined) => { const r = ratio(a,b); return r === null ? null : r - 1 }
  const fcf = valid(annual.operatingCashFlow) && valid(annual.capitalExpenditure) && annual.capitalExpenditure >= 0 ? annual.operatingCashFlow - annual.capitalExpenditure : null
  const avgAssets = average(annual.assets, annual.priorAssets)
  return {
    revenueGrowth: valid(annual.revenueGrowth) ? annual.revenueGrowth : null,
    netMargin: ratio(annual.netIncome, annual.revenue),
    cashFlowMargin: ratio(annual.operatingCashFlow, annual.revenue),
    liabilitiesRatio: ratio(annual.liabilities, annual.assets),
    grossMargin: ratio(annual.grossProfit, annual.revenue),
    operatingMargin: ratio(annual.operatingIncome, annual.revenue),
    returnOnAssets: ratio(annual.netIncome, avgAssets),
    returnOnEquity: ratio(annual.netIncome, average(annual.equity, annual.priorEquity)),
    equityRatio: ratio(annual.equity, annual.assets),
    currentRatio: ratio(annual.currentAssets, annual.currentLiabilities),
    cashRatio: ratio(annual.cashAndEquivalents, annual.currentLiabilities),
    freeCashFlowMargin: ratio(fcf, annual.revenue),
    cashToAssets: ratio(annual.cashAndEquivalents, annual.assets),
    assetTurnover: ratio(annual.revenue, avgAssets),
    netIncomeGrowth: growth(annual.netIncome, annual.priorNetIncome),
    operatingIncomeGrowth: growth(annual.operatingIncome, annual.priorOperatingIncome),
    cashFlowGrowth: growth(annual.operatingCashFlow, annual.priorOperatingCashFlow),
    equityGrowth: growth(annual.equity, annual.priorEquity),
    cashConversion: ratio(annual.operatingCashFlow, annual.netIncome),
    interestCoverage: ratio(annual.operatingIncome, annual.interestExpense),
  }
}

export function evaluateUsFundamental(symbol: string, row: UsFundamental | undefined, policy: UsFundamentalPolicy | null,
  now: number): UsFundamentalDecision {
  const sic = row?.sic ?? null
  const review = (reason: string): UsFundamentalDecision => ({ symbol, state: 'REVIEW', sic, score: null, reasons: [reason], fiscalEnd: row?.fiscalEnd, observedAt: row?.observedAt })
  if (!policy) return review('Temel filtre profili kaydedilmedi.')
  if (!row?.fiscalEnd || !row.sources.length) return review('Yayımlanmış finansal tablo bulunamadı.')
  const cutoff = marketDate.format(now)
  const observed = Date.parse(row.observedAt)
  const age = (Date.parse(cutoff) - Date.parse(row.fiscalEnd)) / dayMs
  if (!Number.isFinite(observed) || observed > now || !Number.isFinite(age) || age < 0 ||
    row.sources.some(source => !/^\d{4}-\d{2}-\d{2}$/.test(source.filed) || source.filed >= cutoff)) {
    return review('Finansal verinin karar anında erişilebilirliği doğrulanamadı.')
  }
  if (age > policy.maxReportDays) return review('Finansal dönem, profildeki yaş sınırını aştı.')
  if (!sic || !/^\d{4}$/.test(sic) || /^(?:672|673|677|6799)/.test(sic)) return review('Faaliyet şirketi SIC kapsamı doğrulanamadı.')
  const profile = policy.profiles.find(item => sic?.startsWith(item.sicPrefix))
  if (!profile) return review(sic ? 'Bu SIC grubu için filtre profili yok.' : 'SIC grubu doğrulanamadı.')
  const metrics = usAnnualMetrics(row.annual)
  const scoreRules = profile.rules.filter(rule => rule.role === 'score')
  let points = 0
  let observedScores = 0
  let missing = false
  let failed = false
  const reasons: string[] = []
  for (const { metric, role, threshold } of profile.rules) {
    const value = metrics[metric]
    const label = usFundamentalMetrics[metric]
    if (value === null || !Number.isFinite(value)) {
      if (role === 'gate') missing = true
      reasons.push(label + ' ölçülemedi.')
      continue
    }
    const pass = metric === 'liabilitiesRatio' ? value <= threshold : value >= threshold
    if (role === 'gate' && !pass) failed = true
    if (role === 'score') { observedScores++; if (pass) points++ }
    if (!pass) reasons.push(label + (role === 'gate' ? ' eleme eşiğini karşılamadı.' : ' puan eşiğini karşılamadı.'))
  }
  if (scoreRules.length && observedScores / scoreRules.length < 0.6) {
    missing = true
    reasons.push('Puanlama veri kapsamı %60 altında.')
  }
  return {
    symbol, sic, state: failed ? 'FAIL' : missing ? 'REVIEW' : 'PASS',
    metrics, fiscalEnd: row.fiscalEnd, observedAt: row.observedAt,
    coverage: scoreRules.length ? observedScores / scoreRules.length : 1,
    score: scoreRules.length && observedScores / scoreRules.length >= 0.6 ? Math.round(points / scoreRules.length * 100) : null,
    reasons: reasons.length ? reasons : ['Sektör profili koşulları karşılandı.'],
  }
}

/** Conservative pilot defaults, not calibrated sector investment recommendations. */
export function defaultUsFundamentalPolicy(): UsFundamentalPolicyInput {
  const profiles: UsFundamentalPolicyInput['profiles'] = []
  for (let code = 1; code <= 89; code++) {
    // Exclude public administration, non-operating/unknown groups and investment funds.
    if (code >= 67 && code <= 69 && code !== 67) continue
    const financial = code >= 60 && code <= 64
    const realEstate = code === 65 || code === 67
    const score = (metric: UsFundamentalMetric, threshold: number): UsFundamentalRule => ({ metric, threshold, role: 'score' })
    const gate = (metric: UsFundamentalMetric, threshold: number): UsFundamentalRule => ({ metric, threshold, role: 'gate' })
    const common = [score('revenueGrowth', 0), score('netIncomeGrowth', 0), score('returnOnAssets', 0.01),
      score('returnOnEquity', 0.05), score('equityGrowth', 0)]
    const rules: UsFundamentalRule[] = financial ? [
      gate('netMargin', 0), gate('equityRatio', 0.02), ...common,
    ] : realEstate ? [
      gate('equityRatio', 0.05), gate('cashFlowMargin', 0), ...common, score('cashFlowGrowth', 0),
      score('cashToAssets', 0.01),
    ] : [
      gate('netMargin', 0), gate('liabilitiesRatio', 1), ...common,
      score('cashFlowMargin', 0.03), score('grossMargin', code === 73 || code === 35 ? 0.25 : 0.15),
      score('operatingMargin', 0.05), score('currentRatio', 1), score('cashRatio', 0.2),
      score('freeCashFlowMargin', 0), score('cashToAssets', 0.03), score('assetTurnover', 0.3),
      score('operatingIncomeGrowth', 0), score('cashFlowGrowth', 0), score('cashConversion', 0.8), score('interestCoverage', 2),
    ]
    profiles.push({ sicPrefix: String(code).padStart(2, '0'), rules })
  }
  return parseUsFundamentalPolicy({ maxReportDays: 550, profiles })
}

/** Explicit provider-name evidence only; unknown instruments still require SEC issuer verification. */
export function excludedUsFundamentalAsset(asset: UsAsset): string | null {
  const name = asset.name.trim()
  if (/\b(?:ETF|ETN|exchange.traded (?:fund|note)|warrants?|rights|preferred (?:stock|shares)|depositary shares representing preferred)\b/i.test(name)) {
    return 'Şirket adi hissesi dışındaki araç, temel analiz kapsamına alınmadı.'
  }
  if (/\bunits?\b/i.test(name) && /\b(?:acquisition|SPAC|warrant|right|ordinary share|common stock)\b/i.test(name)) {
    return 'Birleşik menkul kıymet, temel analiz kapsamına alınmadı.'
  }
  return null
}
export function needsExpandedUsFundamental(row: UsFundamental | undefined): boolean {
  return !row || row.sic === undefined || !Object.hasOwn(row.annual, 'grossProfit')
}
