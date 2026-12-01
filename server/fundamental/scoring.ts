import type {
  FinancialRisk, FundamentalCategory, FundamentalCategoryScore, FundamentalIndicator,
  FundamentalResult, FundamentalSource,
} from '../../shared/fundamental.ts'
import type { FinancialSnapshot, MetricValue } from './calculations.ts'
import { acceptsProfile, financialSnapshot, ownSnapshots } from './calculations.ts'
import { fundamentalConfig as config, profiles } from './config.ts'
import type { MetricDefinition } from './config.ts'
import { latestFiling, reportRef } from './reports.ts'
import type { CompanyData, FundamentalDataset } from './reports.ts'

const categories = Object.keys(config.categoryWeights) as FundamentalCategory[]
const roundScore = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

const method = [
  `%${config.peerWeight * 100} sektör yüzdeliği ve %${config.historyWeight * 100} son beş yıldaki şirket yüzdeliği. Her gösterge için en az ${config.minimumPeers} emsal ve ${config.minimumHistoricalPeriods} geçmiş dönem.`,
  `Uç değerler emsal grubunun %${config.winsorLower * 100} ve %${config.winsorUpper * 100} sınırlarında tutulur. N/A değerleri kategori ortalamasına katılmaz.`,
  `Temel puan için beş kategorinin her birinde puan ve toplam nominal ağırlığın en az %${config.minimumCoverage}’inde geçerli gösterge gerekir.`,
  'Eşikler ve ağırlıklar başlangıç varsayımlarıdır. Puanlar getiri veya kazanma olasılığı göstermez.',
]

const sourceReasons: Record<Exclude<FundamentalSource, 'CONFIGURED'>, string> = {
  SOURCE_NOT_CONFIGURED: 'KAP finansal rapor kaynağı henüz yapılandırılmadı.',
  LICENSE_UNVERIFIED: 'Uzak finansal rapor akışının kullanım referansı yapılandırılmadı.',
  SOURCE_UNAVAILABLE: 'Finansal rapor kaynağından bu sembol için veri alınamadı.',
  SCHEMA_ERROR: 'Finansal rapor, piyasa verisi veya yayın zamanı sözleşmeye uymuyor.',
}

function baseIndicator(definition: MetricDefinition, all: MetricDefinition[]): FundamentalIndicator {
  const categoryTotal = all.filter((item) => item.category === definition.category).reduce((sum, item) => sum + item.weight, 0)
  return {
    id: definition.id, name: definition.name, category: definition.category, formula: definition.formula,
    direction: definition.direction, unit: definition.unit,
    weight: config.categoryWeights[definition.category] * definition.weight / categoryTotal,
    raw: null, indicator_score: null, state: 'MISSING', reason: null,
    peerPercentile: null, historyPercentile: null, comparison: null, historyCount: 0, targetBand: null,
  }
}

function categoryScores(indicators: FundamentalIndicator[]): FundamentalCategoryScore[] {
  return categories.map((id) => {
    const scored = indicators.filter((item) => item.category === id && item.indicator_score !== null)
    const coveredWeight = scored.reduce((sum, item) => sum + item.weight, 0)
    const total = scored.reduce((sum, item) => sum + item.indicator_score! * item.weight, 0)
    return { id, weight: config.categoryWeights[id], score: coveredWeight > 0 ? roundScore(total / coveredWeight) : null, coveredWeight }
  })
}

function coverageRisk(message: string): FinancialRisk {
  return { id: 'REPORT_COVERAGE', message, severity: 'WARNING', verifiedSerious: false, effect: 'COVERAGE' }
}

export function pendingFundamentals(source: FundamentalSource): FundamentalResult {
  const reason = source === 'CONFIGURED' ? 'Bu sembol için henüz finansal değerlendirme kaydı yok.' : sourceReasons[source]
  return {
    status: 'INSUFFICIENT_DATA', source,
    profile: null, subsector: null, report: null, coverage: 0, fundamental_score: null,
    indicators: profiles.industrial.map((metric) => ({ ...baseIndicator(metric, profiles.industrial), reason })),
    categories: categoryScores([]), risks: [coverageRisk(reason)], methodology: method,
  }
}

function quantile(sorted: number[], fraction: number) {
  const index = (sorted.length - 1) * fraction
  const left = Math.floor(index)
  return sorted[left] + (sorted[Math.ceil(index)] - sorted[left]) * (index - left)
}

const clip = (value: number, [lower, upper]: [number, number]) => Math.max(lower, Math.min(upper, value))
function percentile(observed: number, reference: number[]) {
  return 100 * reference.reduce((points, value) => points + (value < observed ? 1 : value === observed ? 0.5 : 0), 0) / reference.length
}

const targetBounds = {
  current: [1, 3],
  loans: [0.6, 1.3],
  payout: [0.2, 1],
  yield: [0, 0.2],
} satisfies Record<NonNullable<MetricDefinition['target']>, [number, number]>

type Peer = { company: CompanyData; snapshot: FinancialSnapshot }
type Comparison = NonNullable<FundamentalIndicator['comparison']>
const levels = [
  ['SUBSECTOR', 'subsector'], ['SECTOR', 'sector'], ['BIST_GROUP', 'bistGroup'],
] as const

function usable(metric: MetricValue | undefined): metric is MetricValue & { raw: number } {
  return metric?.raw != null && Number.isFinite(metric.raw) && metric.dividendCovered !== null
}

function matchingGrowth(definition: MetricDefinition, current: FinancialSnapshot, other: FinancialSnapshot) {
  return definition.category !== 'growth' || Boolean(current.report.basis.date) === Boolean(other.report.basis.date)
}

function benchmark(definition: MetricDefinition, subject: CompanyData, snapshot: FinancialSnapshot, peers: Peer[]) {
  for (const [level, key] of levels) {
    const values = peers.flatMap((peer) => {
      const metric = peer.snapshot.values[definition.id]
      return peer.company[key] === subject[key] && matchingGrowth(definition, snapshot, peer.snapshot) && usable(metric)
        ? [metric.raw] : []
    })
    if (values.length >= config.minimumPeers) {
      values.sort((a, b) => a - b)
      const cutoffs: [number, number] = [quantile(values, config.winsorLower), quantile(values, config.winsorUpper)]
      const comparison: Comparison = { level, name: subject[key], count: values.length, cutoffs }
      return { comparison, values }
    }
  }
  return undefined
}

function scoreIndicator(definition: MetricDefinition, all: MetricDefinition[], subject: CompanyData, snapshot: FinancialSnapshot,
  history: FinancialSnapshot[], peers: Peer[]): FundamentalIndicator {
  const base = baseIndicator(definition, all)
  const metric = snapshot.values[definition.id]
  if (!metric || metric.raw === null) {
    return { ...base, state: metric?.state === 'N/A' ? 'N/A' : 'MISSING', reason: metric?.reason ?? 'Rapor alanı eksik.' }
  }
  const current = { ...base, raw: metric.raw }
  if (metric.dividendCovered === null) {
    return { ...current, reason: 'Ham değer mevcut. Temettünün kâr ve nakit akışıyla karşılanması doğrulanamadı.' }
  }
  const historical = history.flatMap((past) => {
    const value = past.values[definition.id]
    return matchingGrowth(definition, snapshot, past) && usable(value) ? [value.raw] : []
  })
  const group = benchmark(definition, subject, snapshot, peers)
  const reasons = metric.reason ? [metric.reason] : []
  if (!group) reasons.push(`Aynı rapor döneminde bu gösterge için en az ${config.minimumPeers} uygun emsal gerekir.`)
  else if (group.comparison.level !== 'SUBSECTOR') reasons.push(`Karşılaştırma ${group.comparison.name} grubuna genişletildi.`)
  if (historical.length < config.minimumHistoricalPeriods) {
    reasons.push(`Son beş yılda ${historical.length} geçerli dönem var. En az ${config.minimumHistoricalPeriods} gerekli.`)
  }
  if (!group) {
    return { ...current, state: 'INSUFFICIENT_BENCHMARK', historyCount: historical.length, reason: reasons.join(' ') }
  }
  const { comparison, values } = group
  const bounds = definition.target ? targetBounds[definition.target] : null
  const targetBand: [number, number] | null = bounds
    ? [clip(quantile(values, 0.25), bounds), clip(quantile(values, 0.75), bounds)] : null
  function preference(raw: number) {
    const clipped = clip(raw, comparison.cutoffs)
    if (targetBand) return -Math.abs(clipped - clip(clipped, targetBand))
    return definition.direction === 'LOW' ? -clipped : clipped
  }
  const observed = preference(metric.raw)
  const peer = percentile(observed, values.map(preference))
  const own = historical.length >= config.minimumHistoricalPeriods ? percentile(observed, historical.map(preference)) : null
  const detail = {
    ...current, comparison, targetBand, historyCount: historical.length,
    peerPercentile: roundScore(peer), historyPercentile: own === null ? null : roundScore(own),
  }
  if (own === null) return { ...detail, state: 'INSUFFICIENT_BENCHMARK', reason: reasons.join(' ') }
  let score = config.peerWeight * peer + config.historyWeight * own
  if (metric.dividendCovered === false) {
    score = Math.min(score, config.unsustainableDividendCap)
    reasons.push(`Kâr veya nakit akışı temettüyü karşılamıyor. Gösterge puanı ${config.unsustainableDividendCap} ile sınırlı.`)
  }
  return { ...detail, state: 'SCORED', indicator_score: roundScore(score), reason: reasons.join(' ') || null }
}

export function evaluateFundamentals(dataset: FundamentalDataset, asOf: string): FundamentalResult {
  const { subject } = dataset
  if (!acceptsProfile(subject.profile)) {
    const report = latestFiling(subject, asOf)
    return {
      status: 'SECTOR_PROFILE_REQUIRED', source: 'CONFIGURED', profile: null,
      subsector: subject.classifiedAt <= asOf ? subject.subsector : null,
      report: report ? reportRef(report) : null,
      fundamental_score: null, coverage: 0, indicators: [], categories: categoryScores([]),
      risks: [coverageRisk('Şirketin sektör profili doğrulanmadı veya model henüz tanımlı değil.')], methodology: method,
    }
  }
  const definitions = profiles[subject.profile]
  const snapshot = financialSnapshot(subject, asOf)
  if (!snapshot) {
    const reason = 'Analiz zamanında yayımlanmış ve doğrulanmış finansal rapor bulunamadı.'
    return {
      ...pendingFundamentals('CONFIGURED'), profile: subject.profile, subsector: subject.subsector,
      indicators: definitions.map((item) => ({ ...baseIndicator(item, definitions), reason })), risks: [coverageRisk(reason)],
    }
  }
  const peers = dataset.peers.flatMap((company): Peer[] => {
    if (company.symbol === subject.symbol || company.profile !== subject.profile ||
      !levels.some(([, key]) => company[key] === subject[key])) return []
    const samePeriod = financialSnapshot(company, asOf, snapshot.report.periodEnd)
    return samePeriod ? [{ company, snapshot: samePeriod }] : []
  })
  const history = ownSnapshots(subject, snapshot)
  const indicators = definitions.map((item) => scoreIndicator(item, definitions, subject, snapshot, history, peers))
  const scores = categoryScores(indicators)
  const coveredWeight = scores.reduce((sum, item) => sum + item.coveredWeight, 0)
  const coverage = roundScore(coveredWeight)
  const ready = coveredWeight + 1e-9 >= config.minimumCoverage && scores.every(({ score }) => score !== null)
  const total = ready ? roundScore(scores.reduce((sum, item) => sum + item.score! * item.weight / 100, 0)) : null
  const risks = [...snapshot.risks]
  if (coverage < 100 || !ready) {
    risks.push(coverageRisk(`Nominal gösterge ağırlığının %${coverage.toLocaleString('tr-TR')}’i puanlandı. Eksik veya uygulanamaz girdiler gösterge tablosunda işaretli.`))
  }
  return {
    status: ready ? 'READY' : 'INSUFFICIENT_DATA', source: 'CONFIGURED', profile: subject.profile, subsector: subject.subsector,
    report: reportRef(snapshot.report), fundamental_score: total, coverage, indicators, categories: scores, risks, methodology: method,
  }
}
