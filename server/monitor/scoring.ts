import { monitorBulletinPoints, monitorRules as rules } from '../../shared/monitor.ts'
import type { MarketRegime, MonitorCandidate, MonitorIssuerActivity, MonitorValuation, PriceContext, SignalStrategy } from '../../shared/monitor.ts'
import type { BulletinIssuerTransaction, BulletinOpinion, DecisionBulletins } from '../../shared/bulletins.ts'
import { initialBistStatus } from '../../shared/bist.ts'
import { canonicalStrategyId, modelVersion } from '../../shared/models.ts'
import { bistSwingStrategies, frameLabels, initialBistSwingSelection, isVersionedStrategy, supertrendId } from '../../shared/strategy.ts'
import { localDay } from '../bist/calendar.ts'
import { closeFrames } from '../strategy/borsapy.ts'
import { bistSwingRuleVersion, evaluateStrategies } from '../strategy/engine.ts'
import type { VersionedStrategyId } from '../../shared/strategy.ts'
import { alphaV2EvidenceVersion } from '../strategy/alpha-trend-v2.ts'
import { emaV2EvidenceVersion } from '../strategy/ema-v2.ts'
import { modelObservations } from '../statistics/observations.ts'
import { supertrendEvidenceVersion } from '../strategy/supertrend.ts'
import type { RuleEvaluation } from '../strategy/rules.ts'
import { atr, ema, rsi } from '../strategy/indicators.ts'
import type { FundamentalScore } from './fundamental.ts'
import { enforceVetoes, positionPoints, priceContext, priceFeatures } from './context.ts'
import type { PriceFeatures } from './context.ts'
import type { DailyBar, ScanQuote, ScanSymbol } from './source.ts'

type Candidate = Omit<MonitorCandidate, 'publishedAt'>
type Score = { value: number; reasons: string[] }
type Rule = [value: number, satisfied: boolean, reason: string]

function applyRules(conditions: Rule[]): Score {
  const passed = conditions.filter(([, okay]) => okay)
  return { value: passed.reduce((sum, [weight]) => sum + weight, 0), reasons: passed.map(([, , reason]) => reason) }
}

export function issuerActivities(rows: BulletinIssuerTransaction[] = []) {
  const totals = new Map<string, { buys: number; sell: number; buyValue: number; sellValue: number }>()
  for (const row of rows) {
    const total = totals.get(row.symbol) ?? { buys: 0, sell: 0, buyValue: 0, sellValue: 0 }
    if (row.kind === 'BUYBACK') { total.buys += row.shares; total.buyValue += row.shares * row.price }
    else { total.sell += row.shares; total.sellValue += row.shares * row.price }
    totals.set(row.symbol, total)
  }
  const result = new Map<string, Omit<MonitorIssuerActivity, 'points'>>()
  for (const [symbol, total] of totals) {
    const netShares = total.buys - total.sell
    if (netShares) result.set(symbol, { netShares, averagePrice: netShares > 0 ? total.buyValue / total.buys : total.sellValue / total.sell })
  }
  return result
}

export function issuerAdjustedScore(base: FundamentalScore | null, trade?: Omit<MonitorIssuerActivity, 'points'>) {
  if (!base || !trade) return { score: base, activity: undefined }
  const adjustment = Math.sign(trade.netShares) * 2
  const value = Math.max(0, Math.min(100, base.value + adjustment))
  return { score: { ...base, value }, activity: { ...trade, points: Math.round((value - base.value) * 100) / 100 } }
}

export function passesFundamentals(score: FundamentalScore | null): score is FundamentalScore {
  return score !== null && score.eligible && score.value >= rules.fundamentalMin
}

export interface BaselineSignal {
  id: string
  label: string
  invalidation?: number
  /** Aynı fiyat yapısını kullanan stratejiler (S03, S13, S14, S15, S16) tek teyit sayılır. */
  structure: boolean
  observations?: import('../../shared/models.ts').ModelObservation[]
  evidence?: SignalStrategy
}

export interface TechnicalBaseline {
  bar: DailyBar
  receivedAt?: string
  ema20: number
  ema50: number
  rsi14: number
  atr14: number
  signals: BaselineSignal[]
  decisions?: SignalStrategy[]
  strategyObservations?: Partial<Record<string, import('../../shared/models.ts').ModelObservation[]>>
  relativeDailyVolume?: number | null
  features?: PriceFeatures
}

const structureIds: ReadonlySet<string> = new Set(bistSwingStrategies.filter(item => item.structure).map(item => item.id))

export function technicalBaseline(history: DailyBar[], lastDate: string, symbol: string, receivedAt: string): TechnicalBaseline | null {
  const frames = closeFrames(history, lastDate, receivedAt)
  const rows = frames['1d'].bars
  const latest = rows.at(-1)
  if (!latest || rows.length < 50) return null
  const { open, high, low, close, volume } = latest
  const bar = { date: lastDate, open, high, low, close, volume }
  const e20 = ema(rows, 20).at(-1)
  const e50 = ema(rows, 50).at(-1)
  const momentum = rsi(rows, 14).at(-1)
  const risk = atr(rows, 14).at(-1)
  if (e20 == null || e50 == null || momentum == null || risk == null || risk <= 0) return null
  const profile = 'BIST_SWING'
  const selection = initialBistSwingSelection()
  const source = { ...initialBistStatus('DELAYED_15M'), provider: 'borsapy', mode: 'DELAYED_15M' as const }
  const { decisions } = evaluateStrategies({ symbol, decisionAt: receivedAt, source, frames, selection, profile })
  const ready = decisions.filter(item => item.status === 'READY' && (item.frame === '1d' || item.frame === '1w'))
  if (!ready.length) return null
  const signals = ready.filter(item => item.recommendation === 'AL').map(item => ({
    id: item.id, label: item.name + ' · ' + frameLabels[item.frame], invalidation: item.levels.invalidation ?? item.levels.stop,
    structure: structureIds.has(item.id), observations: item.observations,
    evidence: { strategy_id: item.id, strategyKey: canonicalStrategyId(item.id), side: 'AL' as const, strategy_version: bistSwingRuleVersion, timeframe: item.frame,
      candleClosedAt: item.candleClosedAt, delaySeconds: item.delaySeconds, conditions: item.conditions, indicators: item.indicators },
  }))
  const features = priceFeatures(rows.map(({ start, open, high, low, close, volume }) =>
    ({ date: start.slice(0, 10), open, high, low, close, volume })), e20) ?? undefined
  const evidence = ready.map(item => ({ strategy_id: item.id, strategyKey: canonicalStrategyId(item.id),
    side: item.recommendation === 'AL' || item.recommendation === 'SAT/ÇIKIŞ' ? item.recommendation : 'BEKLE' as const, strategy_version: bistSwingRuleVersion, timeframe: item.frame,
    candleClosedAt: item.candleClosedAt, delaySeconds: item.delaySeconds, conditions: item.conditions, indicators: item.indicators }))
  const precedingVolumes = rows.slice(-21, -1).flatMap(row => row.volume != null && row.volume > 0 ? [row.volume] : [])
  const relativeDailyVolume = precedingVolumes.length === 20 && volume != null
    ? volume / (precedingVolumes.reduce((sum, value) => sum + value, 0) / 20) : null
  const strategyObservations = Object.fromEntries(ready.filter(item => item.observations?.length)
    .map(item => [item.id, item.observations!]))
  strategyObservations[supertrendId] = modelObservations(rows, supertrendId)
  return { bar, receivedAt, decisions: evidence, strategyObservations, relativeDailyVolume,
    ema20: e20, ema50: e50, rsi14: momentum, atr14: risk, signals, features }
}

export function freshQuote(quote: ScanQuote, date: string, now: number, delay: number, openAt: string) {
  const time = Date.parse(quote.priceAt)
  return time >= Date.parse(openAt) && localDay(time) === date && time <= now &&
    now - time <= (delay + rules.scanMinutes + 5) * 60_000
}

const version2Evidence = {
  S01: { version: alphaV2EvidenceVersion, label: 'AlphaTrend · Günlük' },
  S02: { version: emaV2EvidenceVersion, label: 'EMA Trend Kırılımı · Günlük' },
}

export function applyStrategyV2(base: TechnicalBaseline, id: VersionedStrategyId, result: RuleEvaluation | undefined,
  candleClosedAt: string, delaySeconds: number) {
  const signals = base.signals.filter(signal => signal.id !== id)
  const decisions = (base.decisions ?? []).filter(decision => decision.strategy_id !== id)
  const { version, label } = version2Evidence[id]
  if (result && !result.failure) {
    const evidence: SignalStrategy = {
      strategy_id: id, strategyKey: canonicalStrategyId(id),
      side: result.side === 'up' ? 'AL' : result.side === 'down' ? 'SAT/ÇIKIŞ' : 'BEKLE', strategy_version: version, timeframe: '1d',
      candleClosedAt, delaySeconds, conditions: result.conditions, indicators: result.indicators,
    }
    const nativeScore = result.indicators['Nihai puan']
    if (typeof nativeScore === 'number' && Number.isFinite(nativeScore) && nativeScore >= 0 && nativeScore <= 100) evidence.nativeScore = nativeScore
    decisions.push(evidence)
    if (result.side === 'up') signals.push({
      id, label, invalidation: result.levels?.stop,
      structure: false, evidence, observations: base.strategyObservations?.[id],
    })
  }
  return { ...base, signals, decisions }
}

export function applySupertrend(base: TechnicalBaseline, result: RuleEvaluation | undefined, candleClosedAt: string, delaySeconds: number) {
  if (!result || result.failure) return base
  const evidence: SignalStrategy = {
    strategy_id: supertrendId, strategyKey: canonicalStrategyId(supertrendId),
    side: result.side === 'up' ? 'AL' : result.side === 'down' ? 'SAT/ÇIKIŞ' : 'BEKLE', strategy_version: supertrendEvidenceVersion, timeframe: '1d',
    candleClosedAt, delaySeconds, conditions: result.conditions, indicators: result.indicators,
  }
  const nativeScore = result.indicators['Nihai puan']
  if (typeof nativeScore === 'number' && Number.isFinite(nativeScore) && nativeScore >= 0 && nativeScore <= 100) evidence.nativeScore = nativeScore
  return {
    ...base,
    decisions: [...(base.decisions ?? []), evidence],
    signals: result.side === 'up' ? [...base.signals, {
      id: supertrendId, label: 'SuperTrend · Günlük', invalidation: result.levels?.stop,
      structure: false, evidence, observations: base.strategyObservations?.[supertrendId],
    }] : base.signals,
  }
}

export interface TechnicalScore extends Score {
  price: number
  priceAt: string
  trigger: boolean
  /** Eski 25/20/15/40 puanı (karşılaştırma için). */
  legacy: number
  signals: string[]
  context?: PriceContext
}

/** RSI14 kademeli puanı (0–15): 50–65 ideal, 70 üstü kovalama riski. */
export function rsiPoints(value: number) {
  if (value >= 50 && value <= 65) return 15
  if (value > 65 && value <= 70) return 10
  if ((value >= 45 && value < 50) || (value > 70 && value <= 75)) return 5
  return 0
}

/** Bağımsız teyit sayısı: yapı grubundaki stratejiler tek teyit sayılır. */
export function independentSignals(signals: Pick<BaselineSignal, 'id' | 'structure'>[]) {
  return signals.filter(signal => !signal.structure).length + (signals.some(signal => signal.structure) ? 1 : 0)
}

export function technicalScore(base: TechnicalBaseline, dateOrQuote: string | ScanQuote, regime: MarketRegime = 'UNKNOWN'): TechnicalScore | null {
  const pre = typeof dateOrQuote === 'string'
  const price = pre ? base.bar.close : dateOrQuote.price
  const priceAt = pre ? dateOrQuote : dateOrQuote.priceAt
  if (!pre && (dateOrQuote.previousClose === null ||
    Math.abs(dateOrQuote.previousClose / base.bar.close - 1) > 0.005)) return null
  const signals = base.signals.filter(signal => signal.invalidation === undefined || price > signal.invalidation)
  const trigger = signals.length > 0
  const legacy = applyRules([
    [25, price > base.ema20, ''], [20, base.ema20 > base.ema50, ''],
    [15, base.rsi14 >= 50 && base.rsi14 <= 70, ''], [40, trigger, ''],
  ]).value
  const features = base.features
  const context = features && priceContext({
    features, ema20: base.ema20, atr14: base.atr14, rsi14: base.rsi14, previousClose: base.bar.close, price, regime,
    dayHigh: pre ? undefined : dateOrQuote.dayHigh, volume: pre ? undefined : dateOrQuote.volume,
    meanReversion: signals.some(signal => signal.id === 'S05'),
  })
  const confirmations = independentSignals(signals)
  const rsiScore = rsiPoints(base.rsi14)
  const position = context ? positionPoints(context) : 0
  const score = applyRules([
    [10, price > base.ema20, 'Fiyat EMA20 üzerinde'],
    [10, base.ema20 > base.ema50, 'Günlük EMA20, EMA50 üzerinde'],
    [10, features?.ema200 != null && features.ema50 > features.ema200, 'Günlük EMA50, EMA200 üzerinde'],
    [rsiScore, rsiScore > 0, 'RSI14 ' + Math.round(base.rsi14) + ' (' + rsiScore + '/15)'],
    [Math.min(40, 30 + 5 * (confirmations - 1)), trigger,
      'Kapanmış mumda BIST stratejisi alım koşulu' + (confirmations > 1 ? ' (' + confirmations + ' bağımsız teyit)' : '')],
    [5, (features?.volumeRatio ?? 0) >= 1, 'Son seans hacmi 20 günlük ortalamanın üzerinde'],
    [position, position > 0, '52 hafta konumu ' + position + '/10'],
  ])
  return { ...score, reasons: [...score.reasons, ...signals.map(signal => signal.label)], price, priceAt, trigger,
    legacy, signals: [...new Set(signals.map(signal => signal.id))], context }
}

/** Graham'ın F/K × PD/DD ≤ 22,5 ölçütüne dayalı değerleme düzeltmesi (−5…+5). */
export function valuation(score: FundamentalScore, quote: ScanQuote | undefined): MonitorValuation | undefined {
  const marketCap = quote?.marketCap
  if (!marketCap || marketCap <= 0) return undefined
  const equity = score.rules.find(rule => rule.id === 'equity')?.value ?? null
  const profit = score.rules.find(rule => rule.id === 'profit')?.value ?? null
  // Gelir tablosu yıl içinde birikimlidir: Eylül dönemi 9 aylık kârdır. Takvim dışı mali yıllarda yıllıklaştırılmaz.
  const month = Number(score.periodEnd.slice(5, 7))
  const months = [3, 6, 9, 12].includes(month) ? month : 12
  const annual = profit === null ? null : profit * 12 / months
  const pe = quote?.pe && quote.pe > 0 ? quote.pe : annual && annual > 0 ? marketCap / annual : null
  const pb = equity && equity > 0 ? marketCap / equity : null
  let points = 0
  if (pe !== null && pb !== null && pe * pb <= 22.5) points = 5
  else if ((pe !== null && pe > 30) || (pb !== null && pb > 8)) points = -5
  const round = (value: number | null) => value === null ? null : Math.round(value * 100) / 100
  return { marketCap, pe: round(pe), pb: round(pb), points }
}

export function valuationAdjustedScore(base: FundamentalScore | null, value: MonitorValuation | undefined) {
  if (!base || !value?.points) return base
  return { ...base, value: Math.max(0, Math.min(100, base.value + value.points)) }
}

export function verifiedBulletinOpinion(snapshot: DecisionBulletins | undefined) {
  return snapshot?.items.find(item => item.source === 'osmanli' && item.authenticated)?.opinion ?? undefined
}

export function combinedScore(f: number, t: number, opinion?: BulletinOpinion) {
  const base = f * rules.fundamentalWeight + t * rules.technicalWeight
  const value = Math.max(0, Math.min(100, base + (opinion ? monitorBulletinPoints[opinion] : 0)))
  return { value, bulletin: opinion ? { opinion, points: Math.round((value - base) * 100) / 100 } : undefined }
}

export interface OpportunityOptions {
  /** Aday zaten aktifse giriş filtreleri (gap, rejim, vetolar) uygulanmaz; yalnızca puan koşulları korunur. */
  existing?: boolean
}

/** Yeni giriş için gerekli birleşik puan: zayıf piyasada eşik yükselir. */
export function combinedThreshold(regime: MarketRegime | undefined) {
  return rules.combinedMin + (regime === 'WEAK' ? rules.weakRegimePenalty : 0)
}

function pricePlan(baseline: TechnicalBaseline, t: TechnicalScore, context: PriceContext | undefined) {
  const atrRisk = baseline.atr14 * rules.atrStop
  const devRisk = context?.devStop != null ? t.price - context.devStop : null
  const singleStrategy = t.signals.length === 1 ? t.signals[0] : undefined
  const strategyStop = isVersionedStrategy(singleStrategy) ? baseline.signals.find(signal =>
    signal.id === singleStrategy && signal.evidence?.strategy_version === version2Evidence[singleStrategy].version)?.invalidation : undefined
  const risk = strategyStop !== undefined ? t.price - strategyStop :
    rules.stopMode === 'DEVSTOP' && devRisk !== null && devRisk > 0 ? devRisk : atrRisk
  const stop = t.price - risk
  if (stop <= 0 || !Number.isFinite(risk)) return null
  let target = t.price + rules.targetR * risk
  if (rules.targetMode === 'FIB' && context?.fibTarget != null && context.fibTarget >= t.price + risk) target = context.fibTarget
  if (context && context.zone === 'BELOW_HIGH' && target > context.high52) {
    context.cappedTarget = context.high52
    const room = (context.high52 - t.price) / risk
    if (room < 1.5) context.vetoes.push('Hedef 52H zirve direncine çarpıyor: zirveye kadar ' +
      new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 }).format(room) + 'R kalıyor (en az 1,5R gerekli).')
  }
  return { entry: t.price, stop, target }
}

export function comparisonPricePlan(baseline: TechnicalBaseline, t: TechnicalScore) {
  const context = t.context ? { ...t.context, vetoes: [...t.context.vetoes] } : undefined
  const plan = pricePlan(baseline, t, context)
  if (!plan || !(plan.stop > 0 && plan.stop < plan.entry && plan.entry < plan.target) ||
      ![plan.stop, plan.entry, plan.target].every(Number.isFinite)) return null
  return { ...plan, veto: Boolean(context?.vetoes.length || (context && context.gapAtr > rules.maxGapAtr)) }
}

export function opportunity(symbol: ScanSymbol, baseline: TechnicalBaseline, f: FundamentalScore, t: TechnicalScore, opinion?: BulletinOpinion,
  options: OpportunityOptions = {}): Candidate | null {
  const { value: combined, bulletin } = combinedScore(f.value, t.value, opinion)
  const context = t.context ? { ...t.context, vetoes: [...t.context.vetoes] } : undefined
  const fresh = !options.existing
  const threshold = fresh ? combinedThreshold(context?.regime) : rules.combinedMin
  if (!passesFundamentals(f) || !t.trigger || t.value < rules.technicalMin || combined < threshold) return null
  if (fresh && context && context.gapAtr > rules.maxGapAtr) return null
  const projected = pricePlan(baseline, t, context)
  if (!projected) return null
  const { stop } = projected
  let { target } = projected
  const enforce = enforceVetoes()
  if (fresh && enforce && context?.vetoes.length) return null
  if (enforce && context?.cappedTarget != null) target = context.cappedTarget
  const warnings = (context?.vetoes ?? []).map(text => (enforce ? 'Uyarı: ' : 'Gölge uyarı (aday engellenmedi): ') + text)
  const strategies = t.signals.map(id => baseline.signals.find(signal => signal.id === id)?.evidence ??
    { strategy_id: id, strategyKey: canonicalStrategyId(id), strategy_version: null, timeframe: null })
  return { symbol: symbol.symbol, name: symbol.name, ...(symbol.sector && { sector: symbol.sector }), fundamentalScore: f.value, fundamentalQuarter: f.periodEnd.slice(0, 7).replace('-', '/'),
    technicalScore: t.value, combinedScore: combined, ...(bulletin && { bulletin }), price: t.price, priceAt: t.priceAt,
    entry: t.price, stop, target, reasons: [...warnings, ...f.reasons, ...t.reasons],
    strategyModels: baseline.signals.filter(signal => t.signals.includes(signal.id)).flatMap(signal => {
      const observations = [...(signal.observations ?? [])]
      if (context && context.regime !== 'UNKNOWN' && ['S01', 'S02', 'S14'].includes(signal.id))
        observations.push({ id: 'SM18', metric: 'XU100 piyasa rejimi', value: context.regime, sample: 1 })
      return observations.length ? [{ strategy: signal.id, observations,
        modelVersion, timeframe: signal.evidence?.timeframe ?? null,
        sourceAt: signal.evidence?.candleClosedAt ?? null, receivedAt: baseline.receivedAt ?? null,
        quality: signal.evidence?.candleClosedAt && baseline.receivedAt ? 'TIMESTAMPED' as const : 'LEGACY' as const,
      }] : []
    }),
    signals: t.signals, primaryStrategy: strategies[0], supportingStrategies: strategies.slice(1),
    fundamentalEvidence: f, legacyTechnicalScore: t.legacy, ...(context && { context }) }
}
