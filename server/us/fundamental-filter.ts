import { usFundamentalMetrics } from '../../shared/us-market.ts'
import type {
  UsFundamental, UsFundamentalDecision, UsFundamentalMetric, UsFundamentalPolicy, UsFundamentalPolicyInput, UsFundamentalRule,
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

export function evaluateUsFundamental(symbol: string, row: UsFundamental | undefined, policy: UsFundamentalPolicy | null,
  now: number): UsFundamentalDecision {
  const sic = row?.sic ?? null
  const review = (reason: string): UsFundamentalDecision => ({ symbol, state: 'REVIEW', sic, score: null, reasons: [reason] })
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
  if (!sic || !/^\\d{4}$/.test(sic) || /^(?:672|673|677|6799)/.test(sic)) return review('Faaliyet şirketi SIC kapsamı doğrulanamadı.')
  const profile = policy.profiles.find(item => sic?.startsWith(item.sicPrefix))
  if (!profile) return review(sic ? 'Bu SIC grubu için filtre profili yok.' : 'SIC grubu doğrulanamadı.')
  const annual = row.annual
  const ratio = (part: number | null, total: number | null) => part !== null && total !== null && total > 0 ? part / total : null
  const metrics: Record<UsFundamentalMetric, number | null> = {
    revenueGrowth: annual.revenueGrowth,
    netMargin: ratio(annual.netIncome, annual.revenue),
    cashFlowMargin: ratio(annual.operatingCashFlow, annual.revenue),
    liabilitiesRatio: ratio(annual.liabilities, annual.assets),
  }
  const scoreRules = profile.rules.filter(rule => rule.role === 'score')
  let points = 0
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
    if (role === 'score' && pass) points++
    if (!pass) reasons.push(label + (role === 'gate' ? ' eleme eşiğini karşılamadı.' : ' puan eşiğini karşılamadı.'))
  }
  return {
    symbol, sic, state: failed ? 'FAIL' : missing ? 'REVIEW' : 'PASS',
    score: scoreRules.length ? Math.round(points / scoreRules.length * 100) : null,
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
    const rules: UsFundamentalRule[] = financial || realEstate ? [
      { metric: 'netMargin', role: 'gate', threshold: 0 },
      { metric: 'revenueGrowth', role: 'score', threshold: 0 },
      { metric: 'cashFlowMargin', role: 'score', threshold: 0 },
    ] : [
      { metric: 'netMargin', role: 'gate', threshold: 0 },
      { metric: 'liabilitiesRatio', role: 'gate', threshold: 1 },
      { metric: 'revenueGrowth', role: 'score', threshold: 0 },
      { metric: 'cashFlowMargin', role: 'score', threshold: 0 },
    ]
    profiles.push({ sicPrefix: String(code).padStart(2, '0'), rules })
  }
  return parseUsFundamentalPolicy({ maxReportDays: 550, profiles })
}
