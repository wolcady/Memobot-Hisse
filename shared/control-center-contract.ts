/**
 * V6-UIX-001 — Sidebar and Control Center (Phase 20, V6-UIX). First task of the phase.
 *
 * Master Plan V1.1 p.39: "Sidebar ve Kontrol Merkezi: piyasa seçici, durum, fırsatlar, portföy,
 * günlük getiri türü, kaynaklar, uyarılar; üç motorun verisi ayrılmış." (Sidebar and Control
 * Center: market selector, status, opportunities, portfolio, daily-return type, sources, alerts;
 * the three engines' data kept separate.) Phase acceptance: "V5 işlev kaybı 0; responsive, a11y,
 * yetki ve veri tazeliği testleri." (No V5 functional loss; responsive, a11y, authority and data
 * freshness tests.)
 *
 * V6-UXF-003 (docs/v6/UXF-003-CONTROL-CENTER.md) already defines the field contract this task
 * implements and marks eight of its field groups `target: V6-UIX-001`: market_regime,
 * engine_status, opportunities, positions, pnl, performance, feed_age, session. (`resources` and
 * `cloud` target V6-UIX-004; `health` and `system_map` target V6-UIX-006 — out of scope here.)
 * This module only packages and validates those already-specified per-engine field views into one
 * immutable Control Center snapshot; it computes no price, score, regime, EV, or health value of
 * its own. `assertNoCrossEngineLedgerMixing` makes "üç motorun verisi ayrılmış" concrete: BIST,
 * US_EQUITY and US_OPTIONS each keep independent positions/pnl/performance records, and a caller
 * can never submit one record claiming to summarize more than one engine ("no cross-ledger
 * aggregate" from UXF-003's Engine boundaries table). `assertNoPlaceholderForUnknownField`
 * enforces UXF-003's "no numeric placeholder for unknown" rule: any field not in an AVAILABLE
 * state must carry a null value, never a fabricated zero. `deriveSidebarAlerts` is the "uyarılar"
 * (alerts) field the plan line names: it is a pure read of the already-built per-field states
 * below (ERROR/STALE/DISABLED), never an inferred health score or a new data source of its own.
 *
 * Pure, in-memory, no filesystem/network/process call. No runtime wiring, no order, no risk-gate
 * change, no activation. "kaynaklar" in the plan line is this contract's per-field `source`
 * provenance strings (UXF-003 "Source anchor .. read candidates"), not host CPU/RAM resources,
 * which UXF-003 explicitly assigns to V6-UIX-004.
 */

import { riskBudgetEngines, type RiskBudgetEngine } from './risk-budget.ts'
import type { TradeDataClass } from './trade-data-privacy.ts'

/** Kontrol Merkezi anlık görüntüsünün sunulduğu yol; arayüz ve sunucu aynı sabiti kullanır. */
export const controlCenterPath = '/api/control-center'

export type ControlCenterEngine = RiskBudgetEngine

/** UXF-003 "Data state / authorization": every field carries one of these, never an inferred healthy default. */
export type FieldState = 'LOADING' | 'EMPTY' | 'UNKNOWN' | 'STALE' | 'ERROR' | 'DISABLED' | 'DEMO' | 'AVAILABLE'

const fieldStates: readonly FieldState[] = ['LOADING', 'EMPTY', 'UNKNOWN', 'STALE', 'ERROR', 'DISABLED', 'DEMO', 'AVAILABLE']

function isValidEngine(x: unknown): x is ControlCenterEngine {
  return typeof x === 'string' && (riskBudgetEngines as readonly string[]).includes(x)
}

function isValidState(x: unknown): x is FieldState {
  return typeof x === 'string' && fieldStates.includes(x as FieldState)
}

/** UXF-003 Engine boundaries table: each engine's own position/PnL ledger class. Never mixed. */
export type ControlCenterLedgerType = 'MANUAL_CONFIRMED' | 'PAPER_BROKER_VERIFIED' | 'VIRTUAL_MODEL'

export type MarketRegimeLabel = 'BUY_FAVORABLE' | 'NEUTRAL' | 'SELL_FAVORABLE' | 'UNKNOWN'

export interface MarketRegimeView {
  market: 'BIST' | 'US'
  regime: MarketRegimeLabel
  state: FieldState
  source: string | null
  asOf: string | null
  reason: string | null
}

export interface EngineStatusView {
  engine: ControlCenterEngine
  connectionState: FieldState
  sessionState: FieldState
  feedState: FieldState
  opportunityState: FieldState
}

export interface OpportunitySummaryView {
  engine: ControlCenterEngine
  /** Null unless state is AVAILABLE or EMPTY (EMPTY is a verified count=0, never a guess). */
  count: number | null
  state: FieldState
  candidateIds: string[]
}

export interface PositionSummaryView {
  engine: ControlCenterEngine
  ledgerType: ControlCenterLedgerType
  tradeDataClass: TradeDataClass
  quantity: number | null
  currency: string | null
  markAgeSeconds: number | null
  partialCoverage: boolean | null
  state: FieldState
}

export interface PnlView {
  engine: ControlCenterEngine
  ledgerType: ControlCenterLedgerType
  tradeDataClass: TradeDataClass
  realized: number | null
  unrealized: number | null
  currency: string | null
  fxAsOf: string | null
  feeBasisDisclosed: boolean
  state: FieldState
}

export type PerformanceResultType = 'REALIZED' | 'UNREALIZED' | 'MODEL_VIRTUAL'

export interface PerformanceView {
  engine: ControlCenterEngine
  period: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'SINCE_INCEPTION'
  resultType: PerformanceResultType
  winCount: number | null
  lossCount: number | null
  drawdown: number | null
  denominatorDisclosed: boolean
  state: FieldState
}

export interface FeedAgeView {
  engine: ControlCenterEngine
  source: string | null
  observedAt: string | null
  receivedAt: string | null
  staleThresholdSource: string | null
  rightsClass: string | null
  state: FieldState
}

export interface SessionView {
  market: 'BIST' | 'US'
  timezone: string | null
  isHoliday: boolean | null
  isEarlyClose: boolean | null
  state: FieldState
}

export interface ControlCenterSnapshot {
  generatedAt: string
  marketRegimes: MarketRegimeView[]
  engineStatuses: EngineStatusView[]
  opportunities: OpportunitySummaryView[]
  positions: PositionSummaryView[]
  pnl: PnlView[]
  performance: PerformanceView[]
  feedAges: FeedAgeView[]
  sessions: SessionView[]
}

export type ControlCenterSnapshotInput = Omit<ControlCenterSnapshot, 'generatedAt'> & { generatedAt: string }

function assertEngineField(engine: unknown, label: string): void {
  if (!isValidEngine(engine)) throw new Error(`invalid ${label} engine`)
}

function assertStateField(state: unknown, label: string): void {
  if (!isValidState(state)) throw new Error(`invalid ${label} state`)
}

/**
 * Bir alan durumunun değer taşıyıp taşıyamayacağı. AVAILABLE gerçek veri, EMPTY doğrulanmış sıfır,
 * DEMO açıkça örnek veri; kalan durumlar kanıtın yokluğudur ve sayı taşıyamaz.
 *
 * Tek kaynak: sözleşmenin kendi denetimi, sunucu toplayıcısı ve arayüz bu aynı yüklemi kullanır.
 * Üçü ayrı ayrı yazıldığında biri değişip diğerleri kalabilir ve arayüz, sunucunun reddedeceği bir
 * değeri gösterebilir -- tam olarak bu modülün engellemek için var olduğu şey.
 */
export function fieldStateCarriesValue(state: FieldState): boolean {
  return state === 'AVAILABLE' || state === 'EMPTY' || state === 'DEMO'
}

/**
 * UXF-003 "no numeric placeholder for unknown": a field whose state is not AVAILABLE (and, for a
 * verified zero count, not EMPTY) must carry null for every numeric/value field it names -- never
 * a fabricated 0 standing in for missing data.
 */
export function assertNoPlaceholderForUnknownField(label: string, state: FieldState, values: Array<number | boolean | string | null>): void {
  const allowsValue = fieldStateCarriesValue(state)
  if (allowsValue) return
  for (const v of values) {
    if (v !== null) {
      throw new Error(`placeholder violation: ${label} state is ${state} but carries a non-null value`)
    }
  }
}

/**
 * "üç motorun verisi ayrılmış" made concrete for positions/pnl/performance: each record names
 * exactly one engine, and no engine may appear more than once per array (that would itself be a
 * caller trying to average/merge two readings into a single display row -- the cross-ledger
 * aggregate UXF-003 forbids).
 */
export function assertNoCrossEngineLedgerMixing(
  positions: PositionSummaryView[],
  pnl: PnlView[],
  performance: PerformanceView[]
): void {
  for (const [label, rows] of [
    ['positions', positions],
    ['pnl', pnl],
  ] as const) {
    const seen = new Set<string>()
    for (const r of rows as Array<{ engine: ControlCenterEngine; ledgerType: ControlCenterLedgerType }>) {
      const key = `${r.engine}:${r.ledgerType}`
      if (seen.has(key)) throw new Error(`cross-engine ledger mixing: duplicate ${label} record for ${key}`)
      seen.add(key)
    }
  }
  const perfSeen = new Set<string>()
  for (const r of performance) {
    const key = `${r.engine}:${r.period}:${r.resultType}`
    if (perfSeen.has(key)) throw new Error(`cross-engine ledger mixing: duplicate performance record for ${key}`)
    perfSeen.add(key)
  }
}

function validateMarketRegime(v: MarketRegimeView): void {
  if (v.market !== 'BIST' && v.market !== 'US') throw new Error('invalid market_regime market')
  const validRegimes: readonly MarketRegimeLabel[] = ['BUY_FAVORABLE', 'NEUTRAL', 'SELL_FAVORABLE', 'UNKNOWN']
  if (!validRegimes.includes(v.regime)) throw new Error('invalid market_regime regime')
  assertStateField(v.state, 'market_regime')
}

function validateEngineStatus(v: EngineStatusView): void {
  assertEngineField(v.engine, 'engine_status')
  assertStateField(v.connectionState, 'engine_status.connectionState')
  assertStateField(v.sessionState, 'engine_status.sessionState')
  assertStateField(v.feedState, 'engine_status.feedState')
  assertStateField(v.opportunityState, 'engine_status.opportunityState')
}

function validateOpportunity(v: OpportunitySummaryView): void {
  assertEngineField(v.engine, 'opportunities')
  assertStateField(v.state, 'opportunities')
  if (!Array.isArray(v.candidateIds)) throw new Error('invalid opportunities.candidateIds')
  assertNoPlaceholderForUnknownField('opportunities.count', v.state, [v.count])
}

function validatePosition(v: PositionSummaryView): void {
  assertEngineField(v.engine, 'positions')
  assertStateField(v.state, 'positions')
  const validLedgers: readonly ControlCenterLedgerType[] = ['MANUAL_CONFIRMED', 'PAPER_BROKER_VERIFIED', 'VIRTUAL_MODEL']
  if (!validLedgers.includes(v.ledgerType)) throw new Error('invalid positions.ledgerType')
  assertNoPlaceholderForUnknownField('positions', v.state, [v.quantity, v.markAgeSeconds, v.partialCoverage, v.currency])
}

function validatePnl(v: PnlView): void {
  assertEngineField(v.engine, 'pnl')
  assertStateField(v.state, 'pnl')
  assertNoPlaceholderForUnknownField('pnl', v.state, [v.realized, v.unrealized, v.currency, v.fxAsOf])
}

function validatePerformance(v: PerformanceView): void {
  assertEngineField(v.engine, 'performance')
  assertStateField(v.state, 'performance')
  const validPeriods = ['DAILY', 'WEEKLY', 'MONTHLY', 'SINCE_INCEPTION']
  if (!validPeriods.includes(v.period)) throw new Error('invalid performance.period')
  const validResultTypes: readonly PerformanceResultType[] = ['REALIZED', 'UNREALIZED', 'MODEL_VIRTUAL']
  if (!validResultTypes.includes(v.resultType)) throw new Error('invalid performance.resultType')
  assertNoPlaceholderForUnknownField('performance', v.state, [v.winCount, v.lossCount, v.drawdown])
}

function validateFeedAge(v: FeedAgeView): void {
  assertEngineField(v.engine, 'feed_age')
  assertStateField(v.state, 'feed_age')
  assertNoPlaceholderForUnknownField('feed_age', v.state, [v.observedAt, v.receivedAt])
}

function validateSession(v: SessionView): void {
  if (v.market !== 'BIST' && v.market !== 'US') throw new Error('invalid session market')
  assertStateField(v.state, 'session')
  assertNoPlaceholderForUnknownField('session', v.state, [v.isHoliday, v.isEarlyClose])
}

/**
 * Packages the eight UXF-003 field groups targeted at V6-UIX-001 into one immutable Control
 * Center snapshot. Pure validation and packaging only -- never computes a regime, score,
 * position, PnL or performance value itself; the caller (the already-accepted per-engine data
 * sources) owns all of that. Throws on the first structural or cross-engine-mixing violation.
 */
export function buildControlCenterSnapshot(input: ControlCenterSnapshotInput): ControlCenterSnapshot {
  if (typeof input.generatedAt !== 'string' || Number.isNaN(Date.parse(input.generatedAt))) {
    throw new Error('invalid generatedAt')
  }
  if (!Array.isArray(input.marketRegimes)) throw new Error('invalid marketRegimes')
  if (!Array.isArray(input.engineStatuses)) throw new Error('invalid engineStatuses')
  if (!Array.isArray(input.opportunities)) throw new Error('invalid opportunities')
  if (!Array.isArray(input.positions)) throw new Error('invalid positions')
  if (!Array.isArray(input.pnl)) throw new Error('invalid pnl')
  if (!Array.isArray(input.performance)) throw new Error('invalid performance')
  if (!Array.isArray(input.feedAges)) throw new Error('invalid feedAges')
  if (!Array.isArray(input.sessions)) throw new Error('invalid sessions')

  input.marketRegimes.forEach(validateMarketRegime)
  input.engineStatuses.forEach(validateEngineStatus)
  input.opportunities.forEach(validateOpportunity)
  input.positions.forEach(validatePosition)
  input.pnl.forEach(validatePnl)
  input.performance.forEach(validatePerformance)
  input.feedAges.forEach(validateFeedAge)
  input.sessions.forEach(validateSession)

  assertNoCrossEngineLedgerMixing(input.positions, input.pnl, input.performance)

  return {
    generatedAt: input.generatedAt,
    marketRegimes: input.marketRegimes.map(v => ({ ...v })),
    engineStatuses: input.engineStatuses.map(v => ({ ...v })),
    opportunities: input.opportunities.map(v => ({ ...v, candidateIds: [...v.candidateIds] })),
    positions: input.positions.map(v => ({ ...v })),
    pnl: input.pnl.map(v => ({ ...v })),
    performance: input.performance.map(v => ({ ...v })),
    feedAges: input.feedAges.map(v => ({ ...v })),
    sessions: input.sessions.map(v => ({ ...v })),
  }
}

export type SidebarAlertSeverity = 'WARNING' | 'ERROR'

export interface SidebarAlertView {
  engine: ControlCenterEngine | null
  fieldGroup: 'market_regime' | 'engine_status' | 'opportunities' | 'positions' | 'pnl' | 'performance' | 'feed_age' | 'session'
  severity: SidebarAlertSeverity
  state: FieldState
}

const alertStates: readonly FieldState[] = ['ERROR', 'STALE', 'DISABLED']

function stateToSeverity(state: FieldState): SidebarAlertSeverity {
  return state === 'ERROR' ? 'ERROR' : 'WARNING'
}

/**
 * "uyarılar" (alerts): a pure, read-only scan of a snapshot's already-built field states. Never
 * invents a new signal or infers a health score -- it only surfaces, per engine and field group,
 * the ERROR/STALE/DISABLED states those fields were already given. An AVAILABLE/EMPTY/DEMO/LOADING
 * field never produces an alert.
 */
export function deriveSidebarAlerts(snapshot: ControlCenterSnapshot): SidebarAlertView[] {
  const alerts: SidebarAlertView[] = []
  for (const r of snapshot.marketRegimes) {
    if (alertStates.includes(r.state)) alerts.push({ engine: null, fieldGroup: 'market_regime', severity: stateToSeverity(r.state), state: r.state })
  }
  for (const r of snapshot.engineStatuses) {
    for (const [field, state] of [
      ['engine_status', r.connectionState],
      ['engine_status', r.sessionState],
      ['engine_status', r.feedState],
      ['engine_status', r.opportunityState],
    ] as const) {
      if (alertStates.includes(state)) alerts.push({ engine: r.engine, fieldGroup: field, severity: stateToSeverity(state), state })
    }
  }
  for (const [label, rows] of [
    ['opportunities', snapshot.opportunities],
    ['positions', snapshot.positions],
    ['pnl', snapshot.pnl],
    ['performance', snapshot.performance],
    ['feed_age', snapshot.feedAges],
  ] as const) {
    for (const r of rows as Array<{ engine: ControlCenterEngine; state: FieldState }>) {
      if (alertStates.includes(r.state)) alerts.push({ engine: r.engine, fieldGroup: label, severity: stateToSeverity(r.state), state: r.state })
    }
  }
  for (const r of snapshot.sessions) {
    if (alertStates.includes(r.state)) alerts.push({ engine: null, fieldGroup: 'session', severity: stateToSeverity(r.state), state: r.state })
  }
  return alerts
}
