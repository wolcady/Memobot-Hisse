import { monitorRules } from '../../shared/monitor.ts'
import type {
  MonitorCandidate, MonitorCoverage, MonitorEvaluation, MonitorFinancialUpdate, MonitorBulletinScore, MonitorIssuerActivity, MonitorMarketContext, MonitorOutcome, MonitorRemoval, SessionTimes,
} from '../../shared/monitor.ts'
import { financialReason } from './fundamental.ts'
import type { FundamentalScore } from './fundamental.ts'
import { combinedScore, freshQuote, issuerAdjustedScore, opportunity, passesFundamentals, technicalScore, verifiedBulletinOpinion } from './scoring.ts'
import type { TechnicalBaseline } from './scoring.ts'
import type { DecisionBulletins } from '../../shared/bulletins.ts'
import type { ScanQuote, ScanSymbol } from './source.ts'

export interface TrackedOpportunity {
  candidate: MonitorCandidate
  observedAt: string | null
  modelEntry: number | null
  activatedAt: string | null
  exit: 'TARGET_SEEN' | 'STOP_SEEN' | null
}

export interface SessionBook {
  date: string
  lastScanAt: string | null
  sample: number
  scanMinutes?: number
  marketContext?: MonitorMarketContext
  coverage: MonitorCoverage | null
  evaluations: MonitorEvaluation[]
  active: Record<string, MonitorCandidate>
  tracked: Record<string, TrackedOpportunity>
}

export function newBook(date: string, previous?: SessionBook): SessionBook {
  return { date, sample: -1, lastScanAt: null, coverage: null, evaluations: [],
    active: { ...previous?.active }, tracked: {} }
}

export function activeCandidates(book?: SessionBook) {
  return Object.values(book?.active ?? {}).sort((a, b) =>
    b.combinedScore - a.combinedScore || b.technicalScore - a.technicalScore || a.symbol.localeCompare(b.symbol))
}

function observe(item: TrackedOpportunity, quote: ScanQuote, active: boolean, entering: boolean) {
  if (quote.priceAt <= item.candidate.publishedAt || (item.observedAt && quote.priceAt <= item.observedAt)) return
  item.observedAt = quote.priceAt
  const { entry, stop, target } = item.candidate
  if (item.modelEntry === null) {
    if (active && entering && quote.price >= entry && quote.price < target) {
      item.modelEntry = quote.price
      item.activatedAt = quote.priceAt
    }
    return
  }
  if (item.exit === null) {
    if (quote.price >= target) item.exit = 'TARGET_SEEN'
    if (quote.price <= stop) item.exit = 'STOP_SEEN'
  }
}

export interface ScreenInput {
  session: SessionTimes
  symbols: ScanSymbol[]
  baselines: Map<string, TechnicalBaseline>
  fundamentalScores: ReadonlyMap<string, FundamentalScore>
  financialRefreshed?: ReadonlySet<string>
  previousEvaluations?: MonitorEvaluation[]
  marketContext?: MonitorMarketContext
  issuerTrades?: ReadonlyMap<string, Omit<MonitorIssuerActivity, 'points'>>
  bulletinSnapshot?: (symbol: string, cutoff: string) => DecisionBulletins
  previousCloseAt: string
  quotes: ScanQuote[] | null
  delay: number
  now: string
  sample: number
}

export function applyScreen(book: SessionBook, input: ScreenInput) {
  const { session, symbols, baselines, fundamentalScores, previousCloseAt, quotes, delay, now, sample } = input
  const current = new Map<string, ScanQuote>()
  const quoteTime = Date.parse(now)
  for (const quote of quotes ?? []) {
    if (freshQuote(quote, session.date, quoteTime, delay, session.openAt) && quote.priceAt <= session.closeAt) {
      current.set(quote.symbol, quote)
    }
  }
  const active = { ...book.active }
  const tracked = structuredClone(book.tracked)
  const entries: MonitorCandidate[] = []
  const exits: MonitorRemoval[] = []
  const evaluations: MonitorEvaluation[] = []
  const financialUpdates: MonitorFinancialUpdate[] = []
  const issuerUpdates: (MonitorIssuerActivity & { symbol: string })[] = []
  const bulletinUpdates: (MonitorBulletinScore & { symbol: string })[] = []
  const previous = new Map((input.previousEvaluations ?? book.evaluations).map(row => [row.symbol, row]))
  const coverage = { total: symbols.length, evaluated: 0, fundamentals: 0, fundamentalPassed: 0, technical: 0, missing: [] as string[] }
  let dataAt: string | null = null
  const membership = new Set(symbols.map(({ symbol }) => symbol))
  for (const previous of Object.values(active)) {
    if (!membership.has(previous.symbol)) {
      exits.push({ symbol: previous.symbol, name: previous.name, reason: 'BIST 100 kapsamından çıktı', at: now })
      delete active[previous.symbol]
    }
  }

  for (const instrument of symbols) {
    const { symbol, name } = instrument
    const baseline = baselines.get(symbol)
    const quote = current.get(symbol)
    const base = fundamentalScores.get(symbol) ?? null
    const { score: f, activity } = issuerAdjustedScore(base, input.issuerTrades?.get(symbol))
    const passed = passesFundamentals(f)
    const t = passed && baseline && (quotes === null || quote) ? technicalScore(baseline, quote ?? previousCloseAt) : null
    const before = active[symbol]
    const trade = tracked[symbol]
    if (trade && quote && baseline && quote.previousClose !== null && Math.abs(quote.previousClose / baseline.bar.close - 1) <= 0.005) {
      observe(trade, quote, Boolean(before) && passed, quote.priceAt <= session.continuousEndAt)
    }
    if (f) coverage.fundamentals++
    if (passed) coverage.fundamentalPassed++
    if (t) {
      coverage.technical++
      if (dataAt === null || t.priceAt > dataAt) dataAt = t.priceAt
    }
    const finished = trade?.exit
    const opinion = t ? verifiedBulletinOpinion(input.bulletinSnapshot?.(symbol, now)) : undefined
    const score = f && t ? combinedScore(f.value, t.value, opinion) : undefined
    const proposal = !finished && passed && t && baseline ? opportunity(instrument, baseline, f, t, opinion) : null
    const pending = !f || (passed && !t)
    if (pending) coverage.missing.push(symbol)
    else coverage.evaluated++
    const explanation = base ? financialReason(base) : undefined
    const refreshed = input.financialRefreshed?.has(symbol) ?? false
    const old = previous.get(symbol)
    if (activity && (old?.issuerActivity?.netShares !== activity.netShares || old?.issuerActivity?.points !== activity.points ||
      old?.issuerActivity?.averagePrice !== activity.averagePrice)) issuerUpdates.push({ symbol, ...activity })
    if (score?.bulletin && (old?.bulletin?.opinion !== score.bulletin.opinion ||
      (old.bulletin.points === 0 && score.bulletin.points !== 0))) {
      bulletinUpdates.push({ symbol, ...score.bulletin })
    }
    if (refreshed && base && explanation && old?.financialPeriodEnd && old.fundamentalScore != null &&
      (old.financialPeriodEnd !== base.periodEnd || (old.fundamentalBaseScore ?? old.fundamentalScore) !== base.value)) {
      financialUpdates.push({ symbol, periodEnd: base.periodEnd, previousPeriodEnd: old.financialPeriodEnd,
        previousScore: old.fundamentalBaseScore ?? old.fundamentalScore, score: base.value, reason: explanation })
    }
    evaluations.push({
      symbol, name, fundamentalScore: f?.value ?? null, technicalScore: t?.value ?? null,
      combinedScore: score?.value ?? null,
      ...(score?.bulletin && { bulletin: score.bulletin }),
      ...(activity && { issuerActivity: activity }),
      ...(base ? { fundamentalBaseScore: base.value, financialPeriodEnd: base.periodEnd, financialObservedAt: base.observedAt ?? undefined,
        financialReason: explanation, financialRefreshed: refreshed } : {}),
      result: pending ? 'UNAVAILABLE' : proposal ? 'MATCH' : 'REJECTED',
      reason: !f ? 'Temel veri eksik' : !passed ? 'Temel filtreyi geçemedi' : !t ? 'Güncel teknik veri eksik' :
        proposal ? 'Temel filtre ve BIST stratejisi koşulları karşılandı' :
          finished ? 'Seviye takibi tamamlandı' : 'Strateji veya teknik puan koşulu karşılanmadı',
    })
    if (pending && !finished) continue
    if (!proposal) {
      if (!before) continue
      const reason = finished === 'TARGET_SEEN' ? 'Hedef seviyesi gözlendi' : finished === 'STOP_SEEN' ? 'Zarar kes seviyesi gözlendi' :
        !passed ? 'Temel koşullar eşik altında. ' + explanation :
          score?.bulletin && score.bulletin.points < 0 && score.value < monitorRules.combinedMin &&
            score.value - score.bulletin.points >= monitorRules.combinedMin ?
            'Osmanlı bülteni katkısıyla birleşik puan eşik altına indi.' : 'BIST stratejisi veya puan koşulu kayboldu'
      delete active[symbol]
      exits.push({ symbol, name, reason, at: now })
      continue
    }
    const sameDay = trade?.candidate
    const candidate = sameDay
      ? { ...proposal, publishedAt: sameDay.publishedAt, entry: sameDay.entry, stop: sameDay.stop, target: sameDay.target }
      : { ...proposal, publishedAt: now }
    if (explanation) candidate.reasons = [explanation, ...candidate.reasons]
    if (activity) candidate.issuerActivity = activity
    active[symbol] = candidate
    if (!before) entries.push(candidate)
    if (!tracked[symbol]) tracked[symbol] = { candidate, modelEntry: null, activatedAt: null, observedAt: null, exit: null }
  }

  return { book: { ...book, active, tracked, coverage, evaluations, sample, scanMinutes: monitorRules.scanMinutes, lastScanAt: now, marketContext: input.marketContext },
    dataAt, entries, exits, financialUpdates, bulletinUpdates, issuerUpdates }
}

export function closeOutcomes(book: SessionBook, closing: Map<string, number>, closeAt: string): MonitorOutcome[] {
  return Object.values(book.tracked).map(item => {
    const { symbol, publishedAt, entry } = item.candidate
    const close = closing.get(symbol) ?? null
    const entryPrice = item.modelEntry
    const status: MonitorOutcome['status'] = close === null || item.observedAt === null ? 'DATA_MISSING' :
      entryPrice === null ? 'NO_TRIGGER' : item.exit ?? 'AT_CLOSE'
    return { symbol, publishedAt, entryLevel: entry, modelEntry: entryPrice, activatedAt: item.activatedAt,
      close, returnPercent: close === null || entryPrice === null ? null : (close / entryPrice - 1) * 100,
      status, observedAt: close === null ? item.observedAt : closeAt }
  }).sort((a, b) => (b.returnPercent ?? -Infinity) - (a.returnPercent ?? -Infinity) || a.symbol.localeCompare(b.symbol))
}
