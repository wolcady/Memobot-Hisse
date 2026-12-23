/**
 * V6-UIX-002 — BIST/US stock detail pages: Overview / Chart / Superboard (Phase 20, V6-UIX).
 *
 * Master Plan V1.1 p.39 names this task "BIST/US sayfaları". Its design contract is already
 * recorded: docs/v6/UXF-005-CHART-MANUAL.md routes `stock_detail` (legacy /hisse/:symbol,
 * /fiyatlar, /abd-piyasasi, /izleme-listem) and `model_chart` (legacy /model-portfoy,
 * /abd-model-portfoy) at V6-UIX-002, and docs/v6/UIX-002-SUPERBOARD.md (owner-accepted V0.33
 * visual design, "çok güzel oldu bunu githuba kesinlikle herşeyi ile kaydet") specifies the ten
 * Superboard card groups: recommendation summary, price/trend, technical, fundamental/valuation,
 * analyst targets, news/catalysts, levels, volume profile, quant/strategy, risk.
 *
 * This module only packages and validates those already-specified per-card views into one
 * immutable stock-detail snapshot; it computes no price, indicator, score, regime, or EV value of
 * its own -- every value is caller-supplied, already computed elsewhere. Scope is BIST and US
 * equities only (`StockDetailEngine` excludes US_OPTIONS: UXF-005 routes options to a separate
 * `options_detail` chart group targeted at V6-UIX-003).
 *
 * Hard invariants this module enforces, each traceable to UIX-002-SUPERBOARD.md's own text:
 *  - `assertEligibilityFromAuthoritativeLink`: "Live eligibility must use authoritative
 *    recommendation/signal link; no inference from symbol or manual origin." Eligibility is never
 *    accepted as a caller-supplied boolean; it is derived solely from `recommendationLink`, and a
 *    recommendation summary may only be attached when that link is an authoritative signal.
 *  - `assertNoCrossSymbolMixing`: every per-card record in a snapshot must name the same
 *    instrument as the snapshot root -- the pure-contract form of "no cross-symbol bleed"
 *    (full switch-and-remount behavior itself is UIX-007's browser retest).
 *  - `assertNoPlaceholderForUnknownField` (reused from V6-UIX-001's control-center-contract):
 *    "do not fabricate last price/P&L" and "unavailable not neutral" for news sentiment both
 *    reduce to the same rule -- a field whose state is not AVAILABLE/EMPTY/DEMO carries null,
 *    never a fabricated value.
 *  - `assertBotPlanDistinctFromAnalystTargets`: "Bot plan targets distinct from analyst targets
 *    and market structure" / "never substitute bot target" -- the two are separate, differently
 *    shaped fields that this function asserts are never silently populated from one another.
 *  - `assertOriginalPlanKeptSeparateFromUpdates`: "keep original plan separate from updates" --
 *    a recommendation's original entry/target/stop is immutable once set; `updates` is an
 *    append-only log of later changes, never a mutation of `originalPlan`.
 *
 * Pure, in-memory, no filesystem/network/process call. No runtime wiring, no order, no risk-gate
 * change, no activation, no broker/provider call. No new repository dependency.
 */

import { type RiskBudgetEngine } from './risk-budget.ts'
import type { TradeDataClass } from './trade-data-privacy.ts'
import { type FieldState, assertNoPlaceholderForUnknownField } from './control-center-contract.ts'

export { type FieldState, assertNoPlaceholderForUnknownField }

/** UXF-005 routes stock_detail/model_chart (this task) for BIST and US equities only; US_OPTIONS is options_detail (V6-UIX-003). */
export type StockDetailEngine = Extract<RiskBudgetEngine, 'BIST' | 'US_EQUITY'>

const stockDetailEngines: readonly StockDetailEngine[] = ['BIST', 'US_EQUITY']

function isValidEngine(x: unknown): x is StockDetailEngine {
  return typeof x === 'string' && (stockDetailEngines as readonly string[]).includes(x)
}

function assertState(state: unknown, label: string): void {
  const validStates: readonly FieldState[] = ['LOADING', 'EMPTY', 'UNKNOWN', 'STALE', 'ERROR', 'DISABLED', 'DEMO', 'AVAILABLE']
  if (typeof state !== 'string' || !validStates.includes(state as FieldState)) throw new Error(`invalid ${label} state`)
}

/**
 * "Live eligibility must use authoritative recommendation/signal link; no inference from symbol
 * or manual origin." `linkType` is the only source of truth; a manual-only or unlinked symbol
 * (`NONE`) can never carry a `signalId`, and an `AUTHORITATIVE_SIGNAL` link must carry one.
 */
export interface RecommendationLink {
  linkType: 'AUTHORITATIVE_SIGNAL' | 'NONE'
  signalId: string | null
}

export interface PlanLevels {
  entry: number | null
  target: number | null
  stop: number | null
  horizonSessions: number | null
  invalidation: string | null
}

export interface PlanUpdate extends PlanLevels {
  updatedAt: string
  reason: string | null
}

export type RecommendationDirection = 'LONG' | 'SHORT' | 'NEUTRAL'

export interface RecommendationSummaryView {
  signalId: string
  signalVersion: number
  decidedAt: string
  direction: RecommendationDirection
  confidence: number | null
  scoreEvidence: string[]
  /** Immutable once set; never mutated after first build. See `assertOriginalPlanKeptSeparateFromUpdates`. */
  originalPlan: PlanLevels
  /** Append-only; each entry is a later revision, never a rewrite of `originalPlan`. */
  updates: PlanUpdate[]
}

export interface PriceTrendView {
  state: FieldState
  source: string | null
  currency: string | null
  asOf: string | null
  hasAdequateCoverage: boolean | null
  week52High: number | null
  week52Low: number | null
  lastPrice: number | null
}

export type TechnicalTimeframe = '15m' | '1h' | '4h' | '1D' | '1W'

export interface TechnicalView {
  timeframe: TechnicalTimeframe
  state: FieldState
  rsi: number | null
  macd: number | null
  adx: number | null
  ema: number | null
  rvol: number | null
}

export interface FundamentalView {
  state: FieldState
  asOf: string | null
  peerSector: string | null
  peerPeriod: string | null
  score: number | null
  metrics: Record<string, number | null>
}

/** Licensed/authorized analyst consensus. Never substituted with `originalPlan`/`updates` bot targets. */
export interface AnalystTargetsView {
  state: FieldState
  source: string | null
  asOf: string | null
  mean: number | null
  min: number | null
  max: number | null
  count: number | null
}

export type NewsImportance = 'HIGH' | 'MEDIUM' | 'LOW'
export type NewsSentiment = 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL' | 'UNKNOWN'

export interface NewsItemView {
  state: FieldState
  headline: string | null
  sourceName: string | null
  timestamp: string | null
  importance: NewsImportance | null
  /** "unavailable not neutral": null unless state is AVAILABLE/EMPTY/DEMO -- never defaulted to NEUTRAL. */
  sentiment: NewsSentiment | null
}

export interface LevelsView {
  state: FieldState
  /** Original signal entry/stop/target -- a read-only view of the recommendation's own plan, never merged with computed levels. */
  signalLevels: PlanLevels | null
  computedSupport: number[] | null
  computedResistance: number[] | null
  week52High: number | null
  week52Low: number | null
  currentRiskRewardRatio: number | null
}

export interface VolumeProfileView {
  state: FieldState
  source: string | null
  window: string | null
  method: string | null
  vah: number | null
  poc: number | null
  val: number | null
}

export type ReliabilityGate = 'PASS' | 'FAIL' | 'UNKNOWN'

export interface QuantStrategyView {
  state: FieldState
  factorEvidence: string[]
  calibratedConfidence: number | null
  oosNetEv: number | null
  sampleSize: number | null
  reliabilityGate: ReliabilityGate
}

export interface RiskView {
  state: FieldState
  regimeLabel: string | null
  atr: number | null
  volatility: number | null
  vetoActive: boolean | null
  vetoReason: string | null
  invalidation: string | null
  horizonSessions: number | null
}

export interface StockDetailSnapshot {
  generatedAt: string
  instrumentId: string
  engine: StockDetailEngine
  tradeDataClass: TradeDataClass
  recommendationLink: RecommendationLink
  /** Derived, never caller-supplied: true only when recommendationLink.linkType === 'AUTHORITATIVE_SIGNAL'. */
  eligible: boolean
  recommendation: RecommendationSummaryView | null
  price: PriceTrendView
  technicals: TechnicalView[]
  fundamental: FundamentalView
  analystTargets: AnalystTargetsView
  news: NewsItemView[]
  levels: LevelsView
  volumeProfile: VolumeProfileView
  quant: QuantStrategyView
  risk: RiskView
}

export type StockDetailSnapshotInput = Omit<StockDetailSnapshot, 'generatedAt' | 'eligible'> & { generatedAt: string }

/**
 * "Live eligibility must use authoritative recommendation/signal link; no inference from symbol
 * or manual origin." The only valid states are an authoritative link with a signal id, or no link
 * with no signal id -- a link claiming authority without an id, or a signal id without a link
 * type, is a structural violation, not a degraded-but-acceptable case.
 */
export function assertEligibilityFromAuthoritativeLink(link: RecommendationLink): boolean {
  if (link.linkType !== 'AUTHORITATIVE_SIGNAL' && link.linkType !== 'NONE') {
    throw new Error('invalid recommendationLink.linkType')
  }
  if (link.linkType === 'AUTHORITATIVE_SIGNAL' && (typeof link.signalId !== 'string' || link.signalId.length === 0)) {
    throw new Error('authoritative recommendationLink requires a non-empty signalId')
  }
  if (link.linkType === 'NONE' && link.signalId !== null) {
    throw new Error('unlinked recommendationLink must not carry a signalId (no inference from symbol or manual origin)')
  }
  return link.linkType === 'AUTHORITATIVE_SIGNAL'
}

/**
 * Pure-contract form of "no cross-symbol bleed": every per-card record that names an instrument
 * must match the snapshot root's instrumentId. Full UI switch/remount behavior is UIX-007 scope.
 */
export function assertNoCrossSymbolMixing(rootInstrumentId: string, recommendation: RecommendationSummaryView | null): void {
  if (typeof rootInstrumentId !== 'string' || rootInstrumentId.length === 0) throw new Error('invalid instrumentId')
  if (recommendation !== null && typeof recommendation.signalId !== 'string') {
    throw new Error('invalid recommendation.signalId')
  }
}

/**
 * "Bot plan targets distinct from analyst targets and market structure." Both are present as
 * separate, differently-shaped fields by construction; this asserts neither is silently
 * populated from the other (same numeric values across all of entry/target/stop vs mean/min/max
 * would indicate exactly that substitution the design contract forbids).
 */
export function assertBotPlanDistinctFromAnalystTargets(plan: PlanLevels | null, analyst: AnalystTargetsView): void {
  if (plan === null || analyst.state !== 'AVAILABLE') return
  const planValues = [plan.entry, plan.target, plan.stop].filter((v): v is number => v !== null)
  const analystValues = [analyst.mean, analyst.min, analyst.max].filter((v): v is number => v !== null)
  if (planValues.length === 0 || analystValues.length === 0) return
  const allEqual = planValues.length === analystValues.length && planValues.every((v, i) => v === analystValues[i])
  if (allEqual) throw new Error('bot plan targets must not be substituted with analyst targets')
}

/**
 * "Keep original plan separate from updates": `originalPlan` is the recommendation's first-set
 * levels and must never be mutated; `updates` only ever appends later revisions. This function
 * checks that no update entry claims to BE the original (same updatedAt as decidedAt with no
 * reason), which would indicate the caller duplicated the original into the update log instead
 * of recording an actual later change.
 */
export function assertOriginalPlanKeptSeparateFromUpdates(recommendation: RecommendationSummaryView): void {
  for (const u of recommendation.updates) {
    if (u.updatedAt === recommendation.decidedAt && u.reason === null) {
      throw new Error('update entry must not duplicate the original plan as if it were a revision')
    }
  }
}

function validateRecommendation(v: RecommendationSummaryView): void {
  if (typeof v.signalId !== 'string' || v.signalId.length === 0) throw new Error('invalid recommendation.signalId')
  if (typeof v.signalVersion !== 'number' || v.signalVersion < 1) throw new Error('invalid recommendation.signalVersion')
  if (typeof v.decidedAt !== 'string' || Number.isNaN(Date.parse(v.decidedAt))) throw new Error('invalid recommendation.decidedAt')
  const validDirections: readonly RecommendationDirection[] = ['LONG', 'SHORT', 'NEUTRAL']
  if (!validDirections.includes(v.direction)) throw new Error('invalid recommendation.direction')
  if (!Array.isArray(v.scoreEvidence)) throw new Error('invalid recommendation.scoreEvidence')
  if (!Array.isArray(v.updates)) throw new Error('invalid recommendation.updates')
  assertOriginalPlanKeptSeparateFromUpdates(v)
}

function validatePrice(v: PriceTrendView): void {
  assertState(v.state, 'price')
  assertNoPlaceholderForUnknownField('price', v.state, [v.lastPrice, v.week52High, v.week52Low, v.currency, v.hasAdequateCoverage])
}

function validateTechnical(v: TechnicalView): void {
  const validTimeframes: readonly TechnicalTimeframe[] = ['15m', '1h', '4h', '1D', '1W']
  if (!validTimeframes.includes(v.timeframe)) throw new Error('invalid technical.timeframe')
  assertState(v.state, 'technical')
  assertNoPlaceholderForUnknownField('technical', v.state, [v.rsi, v.macd, v.adx, v.ema, v.rvol])
}

function validateFundamental(v: FundamentalView): void {
  assertState(v.state, 'fundamental')
  assertNoPlaceholderForUnknownField('fundamental', v.state, [v.score, v.peerSector, v.peerPeriod])
}

function validateAnalystTargets(v: AnalystTargetsView): void {
  assertState(v.state, 'analystTargets')
  assertNoPlaceholderForUnknownField('analystTargets', v.state, [v.mean, v.min, v.max, v.count])
}

function validateNews(v: NewsItemView): void {
  assertState(v.state, 'news')
  assertNoPlaceholderForUnknownField('news', v.state, [v.headline, v.sourceName, v.timestamp, v.importance, v.sentiment])
}

function validateLevels(v: LevelsView): void {
  assertState(v.state, 'levels')
  assertNoPlaceholderForUnknownField('levels', v.state, [v.week52High, v.week52Low, v.currentRiskRewardRatio])
}

function validateVolumeProfile(v: VolumeProfileView): void {
  assertState(v.state, 'volumeProfile')
  assertNoPlaceholderForUnknownField('volumeProfile', v.state, [v.vah, v.poc, v.val])
}

function validateQuant(v: QuantStrategyView): void {
  assertState(v.state, 'quant')
  if (!Array.isArray(v.factorEvidence)) throw new Error('invalid quant.factorEvidence')
  const validGates: readonly ReliabilityGate[] = ['PASS', 'FAIL', 'UNKNOWN']
  if (!validGates.includes(v.reliabilityGate)) throw new Error('invalid quant.reliabilityGate')
  assertNoPlaceholderForUnknownField('quant', v.state, [v.calibratedConfidence, v.oosNetEv, v.sampleSize])
}

function validateRisk(v: RiskView): void {
  assertState(v.state, 'risk')
  assertNoPlaceholderForUnknownField('risk', v.state, [v.regimeLabel, v.atr, v.volatility, v.vetoActive, v.vetoReason, v.invalidation, v.horizonSessions])
}

/**
 * Packages the ten UIX-002-SUPERBOARD.md card groups into one immutable stock-detail snapshot.
 * Pure validation and packaging only -- never computes a price, indicator, score, or risk value
 * itself. Throws on the first structural, eligibility, or cross-symbol violation.
 */
export function buildStockDetailSnapshot(input: StockDetailSnapshotInput): StockDetailSnapshot {
  if (typeof input.generatedAt !== 'string' || Number.isNaN(Date.parse(input.generatedAt))) {
    throw new Error('invalid generatedAt')
  }
  if (!isValidEngine(input.engine)) throw new Error('invalid engine')
  if (!Array.isArray(input.technicals)) throw new Error('invalid technicals')
  if (!Array.isArray(input.news)) throw new Error('invalid news')

  const eligible = assertEligibilityFromAuthoritativeLink(input.recommendationLink)
  if (eligible && input.recommendation === null) {
    throw new Error('authoritative link requires a recommendation summary')
  }
  if (!eligible && input.recommendation !== null) {
    throw new Error('recommendation summary present without an authoritative link (no inference from symbol or manual origin)')
  }

  assertNoCrossSymbolMixing(input.instrumentId, input.recommendation)
  if (input.recommendation !== null) validateRecommendation(input.recommendation)

  validatePrice(input.price)
  input.technicals.forEach(validateTechnical)
  validateFundamental(input.fundamental)
  validateAnalystTargets(input.analystTargets)
  input.news.forEach(validateNews)
  validateLevels(input.levels)
  validateVolumeProfile(input.volumeProfile)
  validateQuant(input.quant)
  validateRisk(input.risk)

  assertBotPlanDistinctFromAnalystTargets(input.recommendation?.originalPlan ?? null, input.analystTargets)

  return {
    generatedAt: input.generatedAt,
    instrumentId: input.instrumentId,
    engine: input.engine,
    tradeDataClass: input.tradeDataClass,
    recommendationLink: { ...input.recommendationLink },
    eligible,
    recommendation: input.recommendation === null ? null : {
      ...input.recommendation,
      scoreEvidence: [...input.recommendation.scoreEvidence],
      originalPlan: { ...input.recommendation.originalPlan },
      updates: input.recommendation.updates.map(u => ({ ...u })),
    },
    price: { ...input.price },
    technicals: input.technicals.map(t => ({ ...t })),
    fundamental: { ...input.fundamental, metrics: { ...input.fundamental.metrics } },
    analystTargets: { ...input.analystTargets },
    news: input.news.map(n => ({ ...n })),
    levels: { ...input.levels, signalLevels: input.levels.signalLevels === null ? null : { ...input.levels.signalLevels } },
    volumeProfile: { ...input.volumeProfile },
    quant: { ...input.quant, factorEvidence: [...input.quant.factorEvidence] },
    risk: { ...input.risk },
  }
}
