import { monitorRules } from '../../shared/monitor.ts'
import { modelVersion } from '../../shared/models.ts'
import type { StrategyVersions } from '../../shared/strategy.ts'
import type {
  MonitorCandidate, MonitorCoverage, MonitorEvaluation, MonitorFinancialUpdate, MonitorBulletinScore, MonitorIssuerActivity, MonitorMarketContext, MonitorOutcome, MonitorRemoval, SessionTimes,
} from '../../shared/monitor.ts'
import { financialReason } from './fundamental.ts'
import { memoryEvidence, memoryRanking } from './memory-v2.ts'
import { decisionV2 } from './decision-v2.ts'
import type { DecisionV2Input } from './decision-v2.ts'
import { technicalV2 } from './technical-v2.ts'
import { comparisonExecution, knownTradingStatus } from './execution-v2.ts'
import { comparisonEvidence } from './evidence-v2.ts'
import { comparisonStatisticalObservations } from './statistics-v2.ts'
import type { EvidenceMarket } from './evidence-v2.ts'
import type { TechnicalV2Evidence } from './technical-v2.ts'
import type { FundamentalScore } from './fundamental.ts'
import { combinedScore, combinedThreshold, comparisonPricePlan, freshQuote, issuerAdjustedScore, opportunity, passesFundamentals, technicalScore, valuation,
  valuationAdjustedScore, verifiedBulletinOpinion } from './scoring.ts'
import type { MarketRegime } from '../../shared/monitor.ts'
import type { TechnicalBaseline } from './scoring.ts'
import type { BrokerDisclosure } from '../../shared/disclosure.ts'
import type { DecisionBulletins } from '../../shared/bulletins.ts'
import type { ScanQuote, ScanSymbol } from './source.ts'

export interface TrackedOpportunity {
  candidate: MonitorCandidate
  entryObservedAt?: string
  observedAt: string | null
  modelEntry: number | null
  activatedAt: string | null
  exit: 'TARGET_SEEN' | 'STOP_SEEN' | null
  observedHigh?: number
  observedLow?: number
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

function observe(item: TrackedOpportunity, quote: ScanQuote, active: boolean, entering: boolean, receivedAt: string) {
  if (quote.priceAt <= item.candidate.publishedAt || (item.observedAt && quote.priceAt <= item.observedAt)) return
  item.observedAt = quote.priceAt
  const { entry, stop, target } = item.candidate
  if (item.modelEntry === null) {
    if (active && entering && quote.price >= entry && quote.price < target) {
      item.modelEntry = quote.price
      item.activatedAt = quote.priceAt
      item.entryObservedAt = receivedAt
      item.observedHigh = item.observedLow = quote.price
    }
    return
  }
  if (item.exit === null) {
    item.observedHigh = Math.max(item.observedHigh ?? item.modelEntry, quote.price)
    item.observedLow = Math.min(item.observedLow ?? item.modelEntry, quote.price)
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
  priorPlans?: ReadonlyMap<string, MonitorCandidate>
  originalOpenPlans?: ReadonlyMap<string, MonitorCandidate>
  marketContext?: MonitorMarketContext
  issuerTrades?: ReadonlyMap<string, Omit<MonitorIssuerActivity, 'points'>>
  bulletinSnapshot?: (symbol: string, cutoff: string) => DecisionBulletins
  disclosures?: ReadonlyMap<string, BrokerDisclosure[]>
  previousCloseAt: string
  selectedVersions?: StrategyVersions
  supertrendEnabled?: boolean
  quotes: ScanQuote[] | null
  /** XU100 piyasa rejimi (yeni girişlerde eşik ayarı için). */
  regime?: MarketRegime
  delay: number
  now: string
  sample: number
  comparisonMargins?: Readonly<Record<string, { lower: number; upper: number; reference: number }>>
  comparisonTrades?: readonly import('../../shared/monitor.ts').TradeRecord[]
  comparisonMarket?: (symbol: string) => EvidenceMarket | undefined
  // Used by comparison/replay callers. Publication still follows the active policy.
  comparison?: ReadonlyMap<string, {
    evidence: readonly TechnicalV2Evidence[]
    signals: Pick<DecisionV2Input, 'freshSetup' | 'previousEpisode' | 'terminalOrderUnknown' | 'invalidated' | 'riskVeto' | 'confirmedSell'>
    thresholds: { technical: number; combined: number } | null
  }>
}

const decimal = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 })

function rejection(t: ReturnType<typeof technicalScore>, combined: number | null, existing: boolean, regime?: MarketRegime) {
  if (!t) return 'Strateji veya teknik puan koşulu karşılanmadı'
  if (!t.trigger) return 'Kapanmış mumda alım koşulu veren strateji yok'
  if (t.value < monitorRules.technicalMin) return 'Teknik puan ' + decimal.format(t.value) + ' (eşik ' + monitorRules.technicalMin + ')'
  const threshold = existing ? monitorRules.combinedMin : combinedThreshold(regime)
  if (combined !== null && combined < threshold) return 'Birleşik puan ' + decimal.format(combined) + ' (eşik ' + threshold +
    (threshold > monitorRules.combinedMin ? ', zayıf piyasa' : '') + ')'
  if (!existing && t.context && t.context.gapAtr > monitorRules.maxGapAtr) {
    return 'Fiyat önceki kapanışın ' + decimal.format(t.context.gapAtr) + ' ATR üstünde. Kovalanmıyor, geri çekilme bekleniyor.'
  }
  if (t.context?.vetoes.length) return 'Veto: ' + t.context.vetoes.join(' ')
  return 'Strateji veya teknik puan koşulu karşılanmadı'
}

export function applyScreen(book: SessionBook, input: ScreenInput) {
  const { session, symbols, baselines, fundamentalScores, previousCloseAt, quotes, delay, now, sample } = input
  const current = new Map<string, ScanQuote>()
  const received = new Set<string>()
  const conflicts = new Set<string>()
  const quoteTime = Date.parse(now)
  for (const quote of quotes ?? []) {
    received.add(quote.symbol)
    if (freshQuote(quote, session.date, quoteTime, delay, session.openAt) && quote.priceAt <= session.closeAt) {
      const prior = current.get(quote.symbol)
      if (prior?.priceAt === quote.priceAt && (quote.price !== prior.price || quote.previousClose !== prior.previousClose || quote.volume !== prior.volume))
        conflicts.add(quote.symbol)
      if (!prior || quote.priceAt >= prior.priceAt) current.set(quote.symbol, quote)
    }
  }
  for (const symbol of conflicts) current.delete(symbol)
  const active = { ...book.active }
  const tracked = structuredClone(book.tracked)
  const entries: MonitorCandidate[] = []
  const resumptions: MonitorCandidate[] = []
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
      exits.push({ symbol: previous.symbol, name: previous.name, reason: 'BIST Tüm kapsamından çıktı', at: now })
      delete active[previous.symbol]
    }
  }

  for (const instrument of symbols) {
    const { symbol, name, sector } = instrument
    const baseline = baselines.get(symbol)
    const quote = current.get(symbol)
    const tradeStatus = knownTradingStatus(input.disclosures?.get(symbol) ?? [], now)
    const base = fundamentalScores.get(symbol) ?? null
    const { score: issuerScore, activity } = issuerAdjustedScore(base, input.issuerTrades?.get(symbol))
    const value = issuerScore ? valuation(issuerScore, quote) : undefined
    const f = valuationAdjustedScore(issuerScore, value)
    const passed = passesFundamentals(f)
    const t = passed && baseline && (quotes === null || quote) ? technicalScore(baseline, quote ?? previousCloseAt, input.regime) : null
    const before = active[symbol]
    const trade = tracked[symbol]
    if (trade && quote && baseline && quote.previousClose !== null && Math.abs(quote.previousClose / baseline.bar.close - 1) <= 0.005) {
      const execution = comparisonExecution(quote, input.comparisonMargins?.[symbol], tradeStatus)
      const available = !execution.veto && (quote.volume == null || quote.volume > 0)
      observe(trade, quote, Boolean(before) && passed, quote.priceAt <= session.continuousEndAt && available, now)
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
    const openPlan = input.originalOpenPlans?.get(symbol)
    const proposed = !finished && passed && t && baseline ?
      opportunity(instrument, baseline, f, t, opinion, { existing: Boolean(before || openPlan) }) : null
    const prior = input.priorPlans?.get(symbol)
    const priorTrade = input.comparisonTrades?.find(row => row.symbol === symbol && row.sessionDate < session.date)
    const continuedTrade = !trade && priorTrade?.status === 'OPEN'
    const priorReference = prior && [prior.primaryStrategy, ...(prior.supportingStrategies ?? [])]
      .flatMap(item => item?.candleClosedAt ?? []).sort().at(-1)
    const previousTrigger = priorTrade && [priorTrade.primaryStrategy, ...(priorTrade.supportingStrategies ?? [])]
      .flatMap(item => item?.candleClosedAt ?? []).sort().at(-1)
    const afterPrevious = Math.max(
      Date.parse(priorReference ?? prior?.publishedAt ?? '') || 0,
      Date.parse(previousTrigger ?? priorTrade?.publishedAt ?? '') || 0,
      Date.parse(priorTrade?.exitObservedAt ?? '') || 0,
    )
    const fresh = baseline?.signals.some(signal => t?.signals.includes(signal.id) && signal.evidence?.candleClosedAt &&
      Date.parse(signal.evidence.candleClosedAt) > afterPrevious &&
      Date.parse(signal.evidence.candleClosedAt) <= Date.parse(previousCloseAt))
    const memoryBlocked = proposed && !trade && (
      continuedTrade ? !openPlan : Boolean(prior || priorTrade) && !fresh)
    const proposal = memoryBlocked ? null : proposed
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
    const decision = {
      scanId: session.date + '/' + sample,
      decidedAt: now,
      previousCloseAt,
      priceAt: t?.priceAt ?? null,
      financialObservedAt: base?.observedAt ?? null,
      policyVersion: 'monitor-legacy-1' as const,
      modelVersion,
      selectedVersions: input.selectedVersions,
      supertrendEnabled: input.supertrendEnabled,
    }
    const latestBuyCandle = baseline?.signals.filter(signal => t?.signals.includes(signal.id))
      .flatMap(signal => signal.evidence?.candleClosedAt ?? []).sort().at(-1) ?? null
    const memory = input.comparisonTrades && t ? memoryEvidence(input.comparisonTrades, symbol, t.signals,
      input.regime, now, latestBuyCandle, {
        sector, strategies: baseline?.signals.filter(signal => t.signals.includes(signal.id))
          .flatMap(signal => signal.evidence ?? []) ?? [],
      }) : undefined
    const execution = input.comparisonMargins || tradeStatus ? comparisonExecution(quote, input.comparisonMargins?.[symbol], tradeStatus) : undefined
    const supplied = input.comparison?.get(symbol)
    const market = input.comparisonMarket?.(symbol)
    const researchPlan = t?.trigger && baseline && input.comparisonMarket ? comparisonPricePlan(baseline, t) : null
    const reentryNeedsTrigger = Boolean(prior || priorTrade) && !fresh
    const comparison = supplied ?? (input.comparisonMarket ? {
      evidence: t && baseline ?
        comparisonEvidence(baseline, t, input.regime, now, previousCloseAt, researchPlan ?? proposal ?? undefined, market) : [],
      signals: {
        freshSetup: memory?.freshSetup ?? false,
        previousEpisode: trade?.modelEntry != null ? 'OPEN' as const : memory?.previousEpisode ?? 'NONE' as const,
        terminalOrderUnknown: false,
        invalidated: Boolean(continuedTrade && openPlan && quote && execution?.ready && quote.price <= openPlan.stop),
        riskVeto: Boolean(execution?.veto || researchPlan?.veto ||
          (t?.context && (t.context.vetoes.length || t.context.gapAtr > monitorRules.maxGapAtr))),
        confirmedSell: baseline?.decisions?.some(row => row.side === 'SAT/ÇIKIŞ') ?? false,
      }, thresholds: null,
    } : undefined)
    const comparedScore = comparison ? technicalV2(comparison.evidence, now) : undefined
    const v2Combined = f && comparedScore?.total != null ? combinedScore(f.value, comparedScore.total, opinion).value : null
    const comparedDecision = comparison && comparedScore ? decisionV2({
      ...comparison.signals,
      tracking: trade?.modelEntry != null || continuedTrade,
      fundamentalRejected: Boolean(f && !passed),
      policyPending: comparison.thresholds === null,
      terminal: finished === 'TARGET_SEEN' ? 'TARGET' : finished === 'STOP_SEEN' ? 'STOP' : null,
      criticalDataReady: !pending && comparedScore.total !== null &&
        (supplied !== undefined || (comparedScore.missingFamilies.length === 0 && execution?.ready === true)),
      confirmedBuy: t?.trigger ?? false,
      eligible: passed && comparedScore.total !== null && v2Combined !== null && comparison.thresholds !== null &&
        comparedScore.total >= comparison.thresholds.technical && v2Combined >= comparison.thresholds.combined,
    }) : undefined
    const ranking = memoryRanking(v2Combined, memory?.expectedR ?? null, comparedDecision?.action === 'BUY_CANDIDATE')
    const usd = market?.analysis.usdEquivalent
    const usdEquivalent = usd && Date.parse(usd.observedAt) <= Date.parse(now) ? usd : undefined
    const strategyScores = baseline?.signals.filter(row => t?.signals.includes(row.id)).flatMap(row =>
      row.evidence?.nativeScore === undefined ? [] : [{ strategyId: row.id, version: row.evidence.strategy_version,
        score: row.evidence.nativeScore }])
    const auditPlan = researchPlan && comparedDecision?.reason === 'POLICY_PENDING' && execution?.ready &&
      !execution.veto && !reentryNeedsTrigger && !continuedTrade && !trade && !researchPlan.veto ?
        { entry: researchPlan.entry, stop: researchPlan.stop, target: researchPlan.target,
          capturedAt: now, horizon: monitorRules.timeoutSessions } : undefined
    const modelObservations = auditPlan && baseline && t ?
      comparisonStatisticalObservations(baseline, t, previousCloseAt, now) : []
    const comparisonV2 = comparedScore && comparedDecision ?
      { score: comparedScore, combinedScore: v2Combined, strategyScores, auditPlan,
        regime: input.regime, ...(modelObservations.length > 0 ? { modelObservations } : {}),
        decision: comparedDecision, memory, execution, ranking, usdEquivalent } : undefined
    evaluations.push({
      symbol, name, ...(sector && { sector }), decision, fundamentalScore: f?.value ?? null, technicalScore: t?.value ?? null,
      combinedScore: score?.value ?? null,
      ...(comparisonV2 && { comparisonV2 }),
      ...(score?.bulletin && { bulletin: score.bulletin }),
      ...(activity && { issuerActivity: activity }),
      ...(t?.context && { context: t.context }),
      ...(quotes && !t && passed && { priceDataIssue: conflicts.has(symbol) || (baseline && quote?.previousClose != null &&
        Math.abs(quote.previousClose / baseline.bar.close - 1) > 0.005) ? 'CONFLICT' : !baseline || !received.has(symbol) ? 'MISSING' : 'STALE' }),
      ...(baseline?.bar.volume == null && baseline && { volumeDataIssue: 'MISSING' }),
      ...(value && { valuation: value }),
      ...(base ? { fundamentalBaseScore: base.value, financialPeriodEnd: base.periodEnd, financialObservedAt: base.observedAt ?? undefined,
        financialReason: explanation, financialRefreshed: refreshed } : {}),
      result: pending ? 'UNAVAILABLE' : proposal ? 'MATCH' : 'REJECTED',
      reason: !f ? 'Temel veri eksik' : !passed ? 'Temel filtreyi geçemedi' : !t ? 'Güncel teknik veri eksik' :
        proposal ? 'Temel filtre ve BIST stratejisi koşulları karşılandı' :
          memoryBlocked ? 'Öneri Hafızası: yeni kapanış teyidi bekleniyor veya açık takibin ilk planı doğrulanamadı' :
          finished ? 'Seviye takibi tamamlandı' : rejection(t, score?.value ?? null, Boolean(before), input.regime),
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
    const carried = trade?.candidate ?? (continuedTrade ? openPlan : undefined)
    const candidate = carried
      ? { ...proposal, comparisonV2: carried.comparisonV2, decision: carried.decision, decision_id: carried.decision_id, receivedAt: carried.receivedAt, decidedAt: carried.decidedAt,
        referenceClose: carried.referenceClose, previousSignalId: carried.previousSignalId, publishedAt: carried.publishedAt, entry: carried.entry, stop: carried.stop, target: carried.target,
        signal_id: carried.signal_id ?? session.date + '/' + symbol, signals: carried.signals,
        primaryStrategy: carried.primaryStrategy, supportingStrategies: carried.supportingStrategies,
        strategyModels: carried.strategyModels, technicalEvidence: carried.technicalEvidence, fundamentalEvidence: carried.fundamentalEvidence }
      : { ...proposal, comparisonV2, decision, receivedAt: now, decidedAt: now, referenceClose: baseline!.bar.close,
        previousSignalId: priorTrade?.signal_id ?? priorTrade?.id ?? prior?.signal_id,
        decision_id: session.date + '/' + symbol + '/' + sample, publishedAt: now, signal_id: session.date + '/' + symbol,
        technicalEvidence: { candle: baseline!.bar, delayMinutes: delay, evaluatedAt: now,
          relativeDailyVolume: baseline!.relativeDailyVolume ?? null,
          unavailable: baseline!.bar.volume == null ? ['VOLUME_MISSING'] : [],
          failedFilters: baseline!.decisions?.flatMap(item => (item.conditions ?? []).filter(condition => !condition.passed)
            .map(condition => ({ strategy: item.strategy_id, label: condition.label }))) } }
    if (explanation) candidate.reasons = [explanation, ...candidate.reasons]
    const news = input.disclosures?.get(symbol)
    if (news?.length) {
      candidate.disclosures = news.slice(-4)
      candidate.reasons.push(...candidate.disclosures.map(row => 'BorsaDirekt KAP · ' + row.impact + ' · ' + row.reason))
    }
    if (activity) candidate.issuerActivity = activity
    if (value) candidate.valuation = value
    active[symbol] = candidate
    if (!carried) entries.push(candidate)
    else if (!before) resumptions.push(candidate)
    if (!tracked[symbol] && !continuedTrade) tracked[symbol] = { candidate, modelEntry: null, activatedAt: null, observedAt: null, exit: null }
  }

  return { book: { ...book, active, tracked, coverage, evaluations, sample, scanMinutes: monitorRules.scanMinutes, lastScanAt: now, marketContext: input.marketContext },
    dataAt, entries, resumptions, exits, financialUpdates, bulletinUpdates, issuerUpdates }
}

export function closeOutcomes(book: SessionBook, closing: Map<string, number>, closeAt: string): MonitorOutcome[] {
  return Object.values(book.tracked).map(item => {
    const { symbol, publishedAt, entry } = item.candidate
    const close = closing.get(symbol) ?? null
    const entryPrice = item.modelEntry
    const status: MonitorOutcome['status'] = item.exit ?? (close === null || item.observedAt === null ? 'DATA_MISSING' :
      entryPrice === null ? (book.active[symbol] ? 'NO_TRIGGER' : 'CANCELLED') : 'AT_CLOSE')
    return { symbol, publishedAt, decision_id: item.candidate.decision_id, entryObservedAt: item.entryObservedAt ?? null, signal_id: item.candidate.signal_id ?? book.date + '/' + symbol,
      primaryStrategy: item.candidate.primaryStrategy, supportingStrategies: item.candidate.supportingStrategies,
      entryLevel: entry, modelEntry: entryPrice, activatedAt: item.activatedAt,
      close, returnPercent: close === null || entryPrice === null ? null : (close / entryPrice - 1) * 100,
      status, observedAt: close === null ? item.observedAt : closeAt, observedHigh: item.observedHigh, observedLow: item.observedLow }
  }).sort((a, b) => (b.returnPercent ?? -Infinity) - (a.returnPercent ?? -Infinity) || a.symbol.localeCompare(b.symbol))
}
