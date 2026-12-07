import type { IncomingMessage, ServerResponse } from 'node:http'
import { fundamentalStrategiesPath, fundamentalStrategyRules } from '../../shared/fundamental-strategies.ts'
import type {
  FundamentalStrategiesView, FundamentalStrategyReport, FundamentalStrategyRule,
} from '../../shared/fundamental-strategies.ts'
import { iso } from '../bist/calendar.ts'
import { validSymbol } from '../bist/provider.ts'
import { uiRequest } from '../ui-request.ts'
import { FeedFailure } from './source.ts'
import type { FundamentalSnapshot, MonitorSource, ScanSymbol } from './source.ts'

export type FundamentalScore = FundamentalStrategyReport & { value: number; periodEnd: string }

const minCoverage = 0.8
const optional = new Set<string>(fundamentalStrategyRules.filter(rule => 'optional' in rule).map(rule => rule.id))
const maxAge = 190 * 86_400_000
const finite = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value)
const periodDate = (value: string) => {
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) && /^\d{4}-\d{2}-\d{2}$/.test(value) && iso(parsed).slice(0, 10) === value ? parsed : NaN
}

export function fundamentalReport(
  instrument: ScanSymbol, snapshot: FundamentalSnapshot, cutoff: string,
): FundamentalStrategyReport {
  const { profit, equity, operatingCash } = snapshot
  const cutoffAt = Date.parse(cutoff)
  const periodEnd = periodDate(snapshot.periodEnd)
  const observedAt = Date.parse(snapshot.observedAt)
  const finance = snapshot.finance
  const profileMismatch = !finance && instrument.indexes.some(index => ['XBANK', 'XSGRT'].includes(index))
  const age = cutoffAt - periodEnd
  const eligible = finite(profit) && profit > 0 && finite(equity) && equity > 0
  const nonpositiveProfit = finite(profit) && profit <= 0
  const nonpositiveEquity = finite(equity) && equity <= 0
  const cashConversion = finite(profit) && profit > 0 && finite(operatingCash) ? operatingCash / profit : null
  const rules = fundamentalStrategyRules.map((rule): FundamentalStrategyRule => {
    const { id, comparison } = rule
    const threshold = finance && 'financeThreshold' in rule ? rule.financeThreshold : rule.threshold
    const data = id === 'cashConversion' ? cashConversion : snapshot[id]
    const value = finite(data) ? data : null
    const common = { id, indicator: rule.indicator, strategy: rule.strategy, weight: rule.weight,
      unit: rule.unit, comparison, threshold, value }
    if (finance && 'nonfinancial' in rule) return { ...common, value: null, status: 'NOT_APPLICABLE' }
    if (id === 'cashConversion' && nonpositiveProfit) {
      return { ...common, status: 'FAIL', note: 'Nakit dönüşümü için dönem net kârı pozitif olmalı.' }
    }
    if ((id === 'roe' || id === 'netDebtToEquity') && nonpositiveEquity) {
      return { ...common, value: null, status: 'FAIL', note: 'Oranın puanlanması için öz kaynak pozitif olmalı.' }
    }
    if (value === null) return { ...common, status: data != null || snapshot.invalidMetrics?.includes(id) ? 'INVALID' : 'MISSING' }
    const pass = comparison === 'GT' ? value > threshold : comparison === 'LTE' ? value <= threshold : value >= threshold
    return { ...common, status: pass ? 'PASS' : 'FAIL', credit: ruleCredit(rule, finance, value, pass) }
  })
  // Büyüme ve istikrar ölçütleri isteğe bağlıdır: verisi yoksa puanı düşürmez, paydadan çıkarılır.
  const applicableWeight = rules.reduce((sum, rule) => sum + (rule.status === 'NOT_APPLICABLE' ||
    ((rule.status === 'MISSING' || rule.status === 'INVALID') && optional.has(rule.id)) ? 0 : rule.weight), 0)
  const availableWeight = rules.reduce((sum, rule) => sum + (rule.status === 'PASS' || rule.status === 'FAIL' ? rule.weight : 0), 0)
  const passed = rules.filter(rule => rule.status === 'PASS')
  const earned = rules.reduce((sum, rule) => sum + (rule.status === 'PASS' || rule.status === 'FAIL' ? rule.weight * (rule.credit ?? 0) : 0), 0)
  let issue: string | null = null
  if (!Number.isFinite(observedAt) || observedAt > cutoffAt || !Number.isFinite(age) || age < 0 || age > maxAge) {
    issue = 'Puanlama için güncel ve kapanmış bir mali dönem gerekli.'
  } else if (profileMismatch) {
    issue = 'Şirketin banka veya sigorta şablonu teyit edilemedi.'
  } else if (!finite(profit) || !finite(equity) || availableWeight < applicableWeight * minCoverage) {
    issue = 'Puanlama için dönem kârı, öz kaynak ve uygulanabilir puan ağırlığının en az %80’i gerekli.'
  }
  // Eksik ölçütler puan almaz; puan uygulanabilir ağırlığa bölünür (eski davranışla aynı).
  const value = issue ? null : Math.round(10_000 * earned / applicableWeight) / 100
  return {
    periodEnd: Number.isFinite(periodEnd) ? snapshot.periodEnd : null,
    observedAt: Number.isFinite(observedAt) ? snapshot.observedAt : null,
    publishedAt: snapshot.publishedAt && Number.isFinite(Date.parse(snapshot.publishedAt)) && Date.parse(snapshot.publishedAt) <= Math.min(cutoffAt, observedAt)
      ? iso(Date.parse(snapshot.publishedAt)) : null,
    finance, value, eligible: eligible && !issue, availableWeight, applicableWeight, issue, rules,
    reasons: passed.map(rule => rule.strategy),
  }
}

type RuleDefinition = typeof fundamentalStrategyRules[number]

/** Kademeli pay: floor → 0, eşik → 0,7, full → 1. Tanımsızsa ikili. */
export function ruleCredit(rule: RuleDefinition, finance: boolean, value: number, pass: boolean) {
  if (!('floor' in rule) || !('full' in rule)) return pass ? 1 : 0
  const threshold = finance && 'financeThreshold' in rule ? rule.financeThreshold : rule.threshold
  const floor = finance && 'financeFloor' in rule ? rule.financeFloor : rule.floor
  const full = finance && 'financeFull' in rule ? rule.financeFull : rule.full
  const lower = rule.comparison === 'LTE'
  const along = (from: number, to: number) => to === from ? 1 : (value - from) / (to - from)
  const credit = (lower ? value <= threshold : value >= threshold)
    ? 0.7 + 0.3 * along(threshold, full)
    : 0.7 * along(floor, threshold)
  return Math.round(Math.max(0, Math.min(1, credit)) * 1000) / 1000
}

export function fundamentalScore(instrument: ScanSymbol, snapshot: FundamentalSnapshot | null, cutoff: string): FundamentalScore | null {
  if (!snapshot) return null
  const report = fundamentalReport(instrument, snapshot, cutoff)
  const { value, periodEnd } = report
  return value === null || !periodEnd ? null : { ...report, value, periodEnd }
}

export function financialReason(score: FundamentalScore) {
  const format = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 })
  const counts = score.rules.filter(rule => rule.status === 'PASS').length
  const details = score.rules.filter(rule => rule.status === 'FAIL' || rule.status === 'INVALID' || (rule.status === 'MISSING' && !optional.has(rule.id)))
    .map(rule => {
      if (rule.value === null) return rule.note ?? rule.indicator + (rule.status === 'INVALID' ? ' verisi geçersiz' : ' verisi eksik')
      const threshold = rule.comparison === 'GT' ? '>' : rule.comparison === 'LTE' ? '≤' : '≥'
      const unit = rule.unit === 'PERCENT' ? ' %' : rule.unit === 'TRY' ? ' TL' : '×'
      return rule.indicator + ' ' + format.format(rule.value) + unit + ' (eşik ' + threshold + ' ' + format.format(rule.threshold) + unit + ')'
    })
  return score.periodEnd + ' dönemi · Temel ' + format.format(score.value) + '/100 · ' + counts + ' ölçüt karşılandı' +
    (details.length ? '. Puanı sınırlayanlar → ' + details.join(', ') : '. Uygulanabilir ölçütlerin tamamı karşılandı.')
}

const minute = 60_000

export function startFundamentalStrategies(source: MonitorSource, clock = Date.now) {
  let catalog: { symbols: ScanSymbol[]; expires: number } | undefined
  let loadingCatalog: Promise<ScanSymbol[]> | undefined
  const snapshots = new Map<string, { value: FundamentalSnapshot | null; expires: number }>()
  const pending = new Map<string, Promise<FundamentalSnapshot | null>>()

  async function loadCatalog() {
    if (catalog && catalog.expires > clock()) return catalog.symbols
    if (loadingCatalog) return loadingCatalog
    loadingCatalog = (async () => {
      const signal = AbortSignal.timeout(42_000)
      const feed = await source.connect(signal)
      const symbols = await feed.symbols(signal)
      catalog = { symbols, expires: clock() + 30 * minute }
      return symbols
    })().finally(() => { loadingCatalog = undefined })
    return loadingCatalog
  }

  async function loadSnapshot(instrument: ScanSymbol) {
    const { symbol } = instrument
    const saved = snapshots.get(symbol)
    if (saved && saved.expires > clock()) return saved.value
    const existing = pending.get(symbol)
    if (existing) return existing
    const task = (async () => {
      const signal = AbortSignal.timeout(30_000)
      const feed = await source.connect(signal)
      const values = await feed.fundamentals([instrument], signal)
      const value = values.get(symbol) ?? null
      snapshots.set(symbol, { value, expires: clock() + (value ? 10 : 1) * minute })
      return value
    })().finally(() => pending.delete(symbol))
    pending.set(symbol, task)
    return task
  }

  return {
    async get(requested?: string): Promise<FundamentalStrategiesView> {
      const view: FundamentalStrategiesView = { source: 'İş Yatırım', status: 'NO_DATA', symbols: [], selected: null, report: null }
      try {
        const symbols = await loadCatalog()
        view.symbols = symbols.map(({ symbol, name }) => ({ symbol, name }))
        const selected = requested ? symbols.find(({ symbol }) => symbol === requested) : symbols[0]
        if (!selected) return { ...view, status: requested ? 'INVALID_SYMBOL' : 'NO_DATA' }
        view.selected = selected.symbol
        const snapshot = await loadSnapshot(selected)
        if (!snapshot) return view
        view.report = fundamentalReport(selected, snapshot, iso(clock()))
        return { ...view, status: view.report.value === null ? 'PARTIAL' : 'READY' }
      } catch (error) {
        return { ...view, status: error instanceof FeedFailure ? error.code : 'SOURCE_UNAVAILABLE' }
      }
    },
  }
}

export async function serveFundamentalStrategies(
  request: IncomingMessage, response: ServerResponse, runtime: ReturnType<typeof startFundamentalStrategies>,
) {
  if (request.url?.split('?')[0] !== fundamentalStrategiesPath) return false
  response.setHeader('Cache-Control', 'no-store')
  if (!uiRequest(request)) response.writeHead(403).end()
  else if (request.method !== 'GET' && request.method !== 'HEAD') response.writeHead(405, { Allow: 'GET, HEAD' }).end()
  else {
    const symbol = new URL(request.url, 'http://localhost').searchParams.get('symbol')
    if (symbol !== null && !validSymbol(symbol)) response.writeHead(400).end()
    else {
      const view = request.method === 'GET' ? await runtime.get(symbol ?? undefined) : undefined
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(view ? JSON.stringify(view) : undefined)
    }
  }
  return true
}
