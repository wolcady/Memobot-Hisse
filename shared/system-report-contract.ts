/**
 * V6-UIX-006 — Raporlar, Sistem Sağlığı, Bekçi, Ayarlar/Bağlantılar, manuel portföy, Telegram
 * (Phase 20, V6-UIX). Sixth task of the phase.
 *
 * Master Plan V1.1 p.39; Notion scope: "Raporlar, Sistem Sağlığı, Bekçi, Ayarlar/Bağlantılar,
 * manuel portföy, Telegram, mevcut tüm kontroller; responsive ve dark/light." This task hosts the
 * two UXF-003 field groups the plan explicitly reserved for it (confirmed when V6-UIX-001 was
 * built: "`health`/`system_map` (hedef V6-UIX-006) bu görevin kapsamı dışında bırakıldı"), one
 * UXF-005 chart group, and all nine of UXF-005's "Manual controls":
 *  - **health** — "Actual health and measured as_of; no numerical health score without defined
 *    inputs; unknown stays unknown."
 *  - **system_map** — "Offline/normal/incident DEMO scenarios visibly separate; nodes/edges,
 *    incident/queue drilldown, data vs blocked/unknown; never green motion without measured flow."
 *  - **report_chart** — "journal and report history, daily heatmap, performance and comparison;
 *    existing specialized drilldowns retained, measured return type and units."
 *  - **Manual controls** (manual_trade, manual_commit, personal_tracking, risk_draft, protection,
 *    connections, backup, kill_switch, notification) — each already carries its own hard rule in
 *    UXF-005, quoted at each view below; this module's job is making every one of those rules a
 *    structural invariant rather than a caller-trusted convention.
 *
 * This module computes no health score, no system-map flow measurement, no report metric, and no
 * manual-control business decision itself -- it only packages and validates already-computed
 * values from elsewhere, exactly like UIX-001 through UIX-005.
 *
 * Reuse: `FieldState`/`assertNoPlaceholderForUnknownField` from V6-UIX-001's
 * control-center-contract.ts.
 *
 * Several of UXF-005's manual-control rules are safety invariants that must hold regardless of
 * what a caller supplies, not merely a default: "no automatic liquidation" (kill_switch), "no
 * broker order" (manual_commit), "not a trade" (personal_tracking), "never silently apply"
 * (risk_draft), "no live authorization" (connections), "no actual file write" (backup), "no actual
 * dispatch" (notification). For each, this module's input type omits that field entirely (same
 * pattern as V6-UIX-003's `activationEligible` and V6-UIX-004's cloud-job finality) and the builder
 * hardcodes the safe value -- a caller cannot override it even by mistake.
 *
 * Pure, in-memory, no filesystem/network/process call. No runtime wiring, no order, no risk-gate
 * change, no activation, no actual dispatch, no actual file write, no live authorization, no
 * automatic liquidation. No new repository dependency.
 */

import { type FieldState, assertNoPlaceholderForUnknownField } from './control-center-contract.ts'

export { type FieldState, assertNoPlaceholderForUnknownField }

function assertState(state: unknown, label: string): void {
  const validStates: readonly FieldState[] = ['LOADING', 'EMPTY', 'UNKNOWN', 'STALE', 'ERROR', 'DISABLED', 'DEMO', 'AVAILABLE']
  if (typeof state !== 'string' || !validStates.includes(state as FieldState)) throw new Error(`invalid ${label} state`)
}

// --- health: "no numerical health score without defined inputs" ------------------------------------

export interface HealthView {
  state: FieldState
  measuredAt: string | null
  score: number | null
  inputs: string[]
}

/** "No numerical health score without defined inputs; unknown stays unknown." */
export function assertNoHealthScoreWithoutInputs(view: HealthView): void {
  if (view.score !== null && view.inputs.length === 0) {
    throw new Error('health: a numerical score requires at least one defined input')
  }
}

function validateHealth(v: HealthView): void {
  assertState(v.state, 'health')
  if (!Array.isArray(v.inputs)) throw new Error('invalid health.inputs')
  assertNoPlaceholderForUnknownField('health', v.state, [v.measuredAt, v.score])
  assertNoHealthScoreWithoutInputs(v)
}

// --- system_map: "never green motion without measured flow" ----------------------------------------

export type SystemMapScenario = 'OFFLINE' | 'NORMAL' | 'INCIDENT' | 'DEMO'
export type SystemMapNodeStatus = 'DATA' | 'BLOCKED' | 'UNKNOWN'

export interface SystemMapNode {
  id: string
  label: string
  status: SystemMapNodeStatus
}

export interface SystemMapEdge {
  from: string
  to: string
  /** Visual "flowing" motion. See assertNoGreenMotionWithoutMeasuredFlow. */
  animated: boolean
  measuredFlow: boolean
}

export interface SystemMapView {
  state: FieldState
  scenario: SystemMapScenario
  nodes: SystemMapNode[]
  edges: SystemMapEdge[]
}

/** "Offline/normal/incident DEMO scenarios visibly separate ... never green motion without measured flow." */
export function assertNoGreenMotionWithoutMeasuredFlow(edges: SystemMapEdge[]): void {
  for (const e of edges) {
    if (e.animated && !e.measuredFlow) {
      throw new Error(`system map: edge ${e.from}->${e.to} may not animate without measured flow`)
    }
  }
}

function validateSystemMap(v: SystemMapView): void {
  assertState(v.state, 'systemMap')
  const scenarios: readonly SystemMapScenario[] = ['OFFLINE', 'NORMAL', 'INCIDENT', 'DEMO']
  if (!scenarios.includes(v.scenario)) throw new Error('invalid systemMap.scenario')
  if (!Array.isArray(v.nodes) || !Array.isArray(v.edges)) throw new Error('invalid systemMap nodes/edges')
  const nodeIds = new Set(v.nodes.map(n => n.id))
  for (const e of v.edges) {
    if (!nodeIds.has(e.from) || !nodeIds.has(e.to)) throw new Error(`system map: edge references unknown node (${e.from} -> ${e.to})`)
  }
  assertNoGreenMotionWithoutMeasuredFlow(v.edges)
}

// --- report_chart: journal/report history, daily heatmap, performance and comparison ---------------

export type ReportReturnType = 'GROSS' | 'NET' | 'UNKNOWN'

export interface HeatmapCell {
  date: string
  returnValue: number | null
}

export interface PerformanceSummary {
  periodLabel: string
  returnValue: number | null
  comparisonLabel: string | null
  comparisonValue: number | null
}

export interface ReportChartView {
  state: FieldState
  dailyHeatmap: HeatmapCell[] | null
  performance: PerformanceSummary[] | null
  returnType: ReportReturnType
  units: string | null
}

function validateReportChart(v: ReportChartView): void {
  assertState(v.state, 'reportChart')
  const returnTypes: readonly ReportReturnType[] = ['GROSS', 'NET', 'UNKNOWN']
  if (!returnTypes.includes(v.returnType)) throw new Error('invalid reportChart.returnType')
  assertNoPlaceholderForUnknownField('reportChart', v.state, [v.units])
  const allowsValue = v.state === 'AVAILABLE' || v.state === 'EMPTY' || v.state === 'DEMO'
  if (!allowsValue && (v.dailyHeatmap !== null || v.performance !== null)) {
    throw new Error(`placeholder violation: reportChart state is ${v.state} but carries a non-null value`)
  }
  if (v.returnType === 'UNKNOWN' && (v.dailyHeatmap !== null || v.performance !== null)) {
    throw new Error('report chart: measured return type is required before reporting a return value ("measured return type and units")')
  }
}

// --- Manual controls -------------------------------------------------------------------------------

export type ManualTradeDirection = 'BUY' | 'SELL'

/** "Confirm actual manual fill; positive finite quantity/prices, correct market/direction, duplicate guard, pending candidate stays candidate." */
export interface ManualTradeView {
  state: FieldState
  symbol: string | null
  market: string | null
  direction: ManualTradeDirection | null
  quantity: number | null
  price: number | null
  idempotencyKey: string | null
  /** True while the fill is unconfirmed -- "pending candidate stays candidate" (never silently promoted to confirmed). */
  pendingCandidate: boolean
}

function validateManualTrade(v: ManualTradeView): void {
  assertState(v.state, 'manualTrade')
  assertNoPlaceholderForUnknownField('manualTrade', v.state, [v.symbol, v.market, v.direction, v.quantity, v.price, v.idempotencyKey])
  if (v.state === 'AVAILABLE') {
    if (v.quantity !== null && !(Number.isFinite(v.quantity) && v.quantity > 0)) throw new Error('manual trade: quantity must be a positive finite number')
    if (v.price !== null && !(Number.isFinite(v.price) && v.price > 0)) throw new Error('manual trade: price must be a positive finite number')
  }
}

/** "Demo browser commit is not live; server validation, idempotency and provenance; no broker order." */
export interface ManualCommitView {
  state: FieldState
  provenance: string | null
  /** Always false -- never a caller input. See the module-level note on hardcoded safety fields. */
  isLive: false
  /** Always false -- never a caller input. */
  brokerOrderPlaced: false
}
export type ManualCommitInput = Omit<ManualCommitView, 'isLive' | 'brokerOrderPlaced'>

/** "Tracking reference not a trade; no guessed price/date; remote server writes denied." */
export interface PersonalTrackingView {
  state: FieldState
  note: string | null
  /** Always false -- never a caller input. */
  isTrade: false
  /** Always true -- never a caller input. */
  remoteWriteDenied: true
}
export type PersonalTrackingInput = Omit<PersonalTrackingView, 'isTrade' | 'remoteWriteDenied'>

/** "Draft only; never weaken immutable veto/risk gates or silently apply." */
export interface RiskDraftView {
  state: FieldState
  proposedChange: string | null
  /** Always true -- never a caller input. */
  isDraft: true
  /** Always false -- never a caller input. */
  appliedSilently: false
}
export type RiskDraftInput = Omit<RiskDraftView, 'isDraft' | 'appliedSilently'>

/** "Server-side authentication and session required; prototype lock not auth; no secrets in browser." */
export interface ProtectionView {
  state: FieldState
  sessionId: string | null
  /** Always true -- never a caller input. */
  requiresServerAuth: true
}
export type ProtectionInput = Omit<ProtectionView, 'requiresServerAuth'>

/** "Local secret store/DPAPI, masking, sanitized errors, provider rights; no live authorization." */
export interface ConnectionsView {
  state: FieldState
  provider: string | null
  masked: boolean
  /** Always false -- never a caller input. */
  liveAuthorization: false
}
export type ConnectionsInput = Omit<ConnectionsView, 'liveAuthorization'>

/** "Local path validation and explicit authorized action; verified manifest; no actual file write in design." */
export interface BackupView {
  state: FieldState
  manifestVerified: boolean
  /** Always false -- never a caller input. */
  actualFileWrite: false
}
export type BackupInput = Omit<BackupView, 'actualFileWrite'>

/** "Block new automatic entries; safe cancellation of pending entry only; protection and position monitoring continue; no automatic liquidation; reset separately authorized." */
export interface KillSwitchView {
  state: FieldState
  engaged: boolean
  blocksNewEntries: boolean
  positionMonitoringContinues: boolean
  /** Always false -- never a caller input. */
  autoLiquidation: false
}
export type KillSwitchInput = Omit<KillSwitchView, 'autoLiquidation'>

/** "No actual dispatch; consent, target, delivery state and retry gate; remote read-only." */
export interface NotificationView {
  state: FieldState
  consent: boolean
  target: string | null
  deliveryState: 'PENDING' | 'SENT' | 'FAILED' | 'UNKNOWN'
  retryCount: number | null
  /** Always false -- never a caller input. */
  actualDispatch: false
}
export type NotificationInput = Omit<NotificationView, 'actualDispatch'>

export interface ManualControlsView {
  manualTrade: ManualTradeView
  manualCommit: ManualCommitView
  personalTracking: PersonalTrackingView
  riskDraft: RiskDraftView
  protection: ProtectionView
  connections: ConnectionsView
  backup: BackupView
  killSwitch: KillSwitchView
  notification: NotificationView
}

export interface ManualControlsInput {
  manualTrade: ManualTradeView
  manualCommit: ManualCommitInput
  personalTracking: PersonalTrackingInput
  riskDraft: RiskDraftInput
  protection: ProtectionInput
  connections: ConnectionsInput
  backup: BackupInput
  killSwitch: KillSwitchInput
  notification: NotificationInput
}

function validateManualControls(input: ManualControlsInput): ManualControlsView {
  validateManualTrade(input.manualTrade)

  assertState(input.manualCommit.state, 'manualCommit')
  assertNoPlaceholderForUnknownField('manualCommit', input.manualCommit.state, [input.manualCommit.provenance])

  assertState(input.personalTracking.state, 'personalTracking')
  assertNoPlaceholderForUnknownField('personalTracking', input.personalTracking.state, [input.personalTracking.note])

  assertState(input.riskDraft.state, 'riskDraft')
  assertNoPlaceholderForUnknownField('riskDraft', input.riskDraft.state, [input.riskDraft.proposedChange])

  assertState(input.protection.state, 'protection')
  assertNoPlaceholderForUnknownField('protection', input.protection.state, [input.protection.sessionId])

  assertState(input.connections.state, 'connections')
  assertNoPlaceholderForUnknownField('connections', input.connections.state, [input.connections.provider])

  assertState(input.backup.state, 'backup')

  assertState(input.killSwitch.state, 'killSwitch')
  if (input.killSwitch.engaged && !input.killSwitch.blocksNewEntries) {
    throw new Error('kill switch: engaging the switch must block new automatic entries')
  }
  if (input.killSwitch.engaged && !input.killSwitch.positionMonitoringContinues) {
    throw new Error('kill switch: engaging the switch must not stop position monitoring')
  }

  assertState(input.notification.state, 'notification')
  const deliveryStates = ['PENDING', 'SENT', 'FAILED', 'UNKNOWN'] as const
  if (!deliveryStates.includes(input.notification.deliveryState)) throw new Error('invalid notification.deliveryState')
  assertNoPlaceholderForUnknownField('notification', input.notification.state, [input.notification.target, input.notification.retryCount])

  return {
    manualTrade: { ...input.manualTrade },
    manualCommit: { ...input.manualCommit, isLive: false, brokerOrderPlaced: false },
    personalTracking: { ...input.personalTracking, isTrade: false, remoteWriteDenied: true },
    riskDraft: { ...input.riskDraft, isDraft: true, appliedSilently: false },
    protection: { ...input.protection, requiresServerAuth: true },
    connections: { ...input.connections, liveAuthorization: false },
    backup: { ...input.backup, actualFileWrite: false },
    killSwitch: { ...input.killSwitch, autoLiquidation: false },
    notification: { ...input.notification, actualDispatch: false },
  }
}

// --- Top-level snapshot ------------------------------------------------------------------------------

export interface SystemReportSnapshot {
  generatedAt: string
  health: HealthView
  systemMap: SystemMapView
  reportChart: ReportChartView
  manualControls: ManualControlsView
}

export interface SystemReportSnapshotInput {
  generatedAt: string
  health: HealthView
  systemMap: SystemMapView
  reportChart: ReportChartView
  manualControls: ManualControlsInput
}

/**
 * Packages the health and system_map field groups, the report_chart group, and all nine manual
 * controls into one immutable snapshot. Pure validation and packaging only -- never computes a
 * health score, a system-map flow measurement, a report metric, or a manual-control business
 * decision itself. Throws on the first structural or safety-invariant violation.
 */
export function buildSystemReportSnapshot(input: SystemReportSnapshotInput): SystemReportSnapshot {
  if (typeof input.generatedAt !== 'string' || Number.isNaN(Date.parse(input.generatedAt))) {
    throw new Error('invalid generatedAt')
  }

  validateHealth(input.health)
  validateSystemMap(input.systemMap)
  validateReportChart(input.reportChart)
  const manualControls = validateManualControls(input.manualControls)

  return {
    generatedAt: input.generatedAt,
    health: { ...input.health, inputs: [...input.health.inputs] },
    systemMap: {
      ...input.systemMap,
      nodes: input.systemMap.nodes.map(n => ({ ...n })),
      edges: input.systemMap.edges.map(e => ({ ...e })),
    },
    reportChart: {
      ...input.reportChart,
      dailyHeatmap: input.reportChart.dailyHeatmap ? input.reportChart.dailyHeatmap.map(c => ({ ...c })) : null,
      performance: input.reportChart.performance ? input.reportChart.performance.map(p => ({ ...p })) : null,
    },
    manualControls,
  }
}
