import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildControlCenterSnapshot,
  assertNoPlaceholderForUnknownField,
  assertNoCrossEngineLedgerMixing,
  deriveSidebarAlerts,
} from '../../shared/control-center-contract.ts'
import type {
  ControlCenterSnapshotInput,
  MarketRegimeView,
  EngineStatusView,
  OpportunitySummaryView,
  PositionSummaryView,
  PnlView,
  PerformanceView,
  FeedAgeView,
  SessionView,
} from '../../shared/control-center-contract.ts'

function marketRegime(overrides?: Partial<MarketRegimeView>): MarketRegimeView {
  return { market: 'BIST', regime: 'NEUTRAL', state: 'AVAILABLE', source: '/api/bist/monitor', asOf: '2026-12-23T10:00:00Z', reason: 'range-bound', ...overrides }
}
function engineStatus(overrides?: Partial<EngineStatusView>): EngineStatusView {
  return { engine: 'BIST', connectionState: 'AVAILABLE', sessionState: 'AVAILABLE', feedState: 'AVAILABLE', opportunityState: 'AVAILABLE', ...overrides }
}
function opportunity(overrides?: Partial<OpportunitySummaryView>): OpportunitySummaryView {
  return { engine: 'BIST', count: 3, state: 'AVAILABLE', candidateIds: ['AKBNK', 'THYAO'], ...overrides }
}
function position(overrides?: Partial<PositionSummaryView>): PositionSummaryView {
  return { engine: 'BIST', ledgerType: 'MANUAL_CONFIRMED', tradeDataClass: 'UNKNOWN', quantity: 100, currency: 'TRY', markAgeSeconds: 5, partialCoverage: false, state: 'AVAILABLE', ...overrides }
}
function pnl(overrides?: Partial<PnlView>): PnlView {
  return { engine: 'BIST', ledgerType: 'MANUAL_CONFIRMED', tradeDataClass: 'UNKNOWN', realized: 100, unrealized: 50, currency: 'TRY', fxAsOf: null, feeBasisDisclosed: true, state: 'AVAILABLE', ...overrides }
}
function performance(overrides?: Partial<PerformanceView>): PerformanceView {
  return { engine: 'BIST', period: 'DAILY', resultType: 'REALIZED', winCount: 2, lossCount: 1, drawdown: -0.01, denominatorDisclosed: true, state: 'AVAILABLE', ...overrides }
}
function feedAge(overrides?: Partial<FeedAgeView>): FeedAgeView {
  return { engine: 'BIST', source: '/api/bist/data-agent', observedAt: '2026-12-23T10:00:00Z', receivedAt: '2026-12-23T10:00:01Z', staleThresholdSource: 'bist-session-policy', rightsClass: 'LICENSED', state: 'AVAILABLE', ...overrides }
}
function session(overrides?: Partial<SessionView>): SessionView {
  return { market: 'BIST', timezone: 'Europe/Istanbul', isHoliday: false, isEarlyClose: false, state: 'AVAILABLE', ...overrides }
}

function snapshotInput(overrides?: Partial<ControlCenterSnapshotInput>): ControlCenterSnapshotInput {
  return {
    generatedAt: '2026-12-23T10:00:05Z',
    marketRegimes: [marketRegime()],
    engineStatuses: [engineStatus()],
    opportunities: [opportunity()],
    positions: [position()],
    pnl: [pnl()],
    performance: [performance()],
    feedAges: [feedAge()],
    sessions: [session()],
    ...overrides,
  }
}

// --- buildControlCenterSnapshot ---------------------------------------------------------------

test('UIX-001 buildControlCenterSnapshot: packages a clean multi-engine snapshot', () => {
  const snap = buildControlCenterSnapshot(snapshotInput({
    engineStatuses: [engineStatus(), engineStatus({ engine: 'US_EQUITY' }), engineStatus({ engine: 'US_OPTIONS' })],
    positions: [position(), position({ engine: 'US_EQUITY', ledgerType: 'PAPER_BROKER_VERIFIED' }), position({ engine: 'US_OPTIONS', ledgerType: 'VIRTUAL_MODEL' })],
  }))
  assert.equal(snap.engineStatuses.length, 3)
  assert.equal(snap.positions.length, 3)
})

test('UIX-001 buildControlCenterSnapshot: rejects invalid generatedAt', () => {
  assert.throws(() => buildControlCenterSnapshot(snapshotInput({ generatedAt: 'not-a-date' })), /invalid generatedAt/)
})

test('UIX-001 buildControlCenterSnapshot: rejects invalid engine id', () => {
  assert.throws(() => buildControlCenterSnapshot(snapshotInput({ engineStatuses: [engineStatus({ engine: 'CRYPTO' as never })] })), /invalid engine_status engine/)
})

test('UIX-001 buildControlCenterSnapshot: rejects invalid field state', () => {
  assert.throws(() => buildControlCenterSnapshot(snapshotInput({ marketRegimes: [marketRegime({ state: 'HEALTHY' as never })] })), /invalid market_regime state/)
})

test('UIX-001 buildControlCenterSnapshot: rejects invalid market_regime label', () => {
  assert.throws(() => buildControlCenterSnapshot(snapshotInput({ marketRegimes: [marketRegime({ regime: 'BULLISH' as never })] })), /invalid market_regime regime/)
})

test('UIX-001 buildControlCenterSnapshot: rejects invalid ledgerType', () => {
  assert.throws(() => buildControlCenterSnapshot(snapshotInput({ positions: [position({ ledgerType: 'AGGREGATE' as never })] })), /invalid positions.ledgerType/)
})

test('UIX-001 buildControlCenterSnapshot: packaging never mutates caller candidateIds array (immutable copy)', () => {
  const ids = ['AKBNK']
  const snap = buildControlCenterSnapshot(snapshotInput({ opportunities: [opportunity({ candidateIds: ids })] }))
  ids.push('THYAO')
  assert.equal(snap.opportunities[0]!.candidateIds.length, 1)
})

// --- assertNoPlaceholderForUnknownField -------------------------------------------------------

test('UIX-001 assertNoPlaceholderForUnknownField: AVAILABLE state may carry real values', () => {
  assert.doesNotThrow(() => assertNoPlaceholderForUnknownField('positions', 'AVAILABLE', [100, true, 'TRY']))
})

test('UIX-001 assertNoPlaceholderForUnknownField: EMPTY state may carry a verified zero/false', () => {
  assert.doesNotThrow(() => assertNoPlaceholderForUnknownField('opportunities.count', 'EMPTY', [0]))
})

test('UIX-001 assertNoPlaceholderForUnknownField: UNKNOWN state rejects a non-null value', () => {
  assert.throws(() => assertNoPlaceholderForUnknownField('positions', 'UNKNOWN', [0]), /placeholder violation/)
})

test('UIX-001 assertNoPlaceholderForUnknownField: STALE state rejects a non-null value', () => {
  assert.throws(() => assertNoPlaceholderForUnknownField('pnl', 'STALE', [null, 50]), /placeholder violation/)
})

test('UIX-001 assertNoPlaceholderForUnknownField: ERROR state rejects a non-null value, even false', () => {
  assert.throws(() => assertNoPlaceholderForUnknownField('positions', 'ERROR', [false]), /placeholder violation/)
})

test('UIX-001 buildControlCenterSnapshot: end-to-end rejects a fabricated count under UNKNOWN state', () => {
  assert.throws(
    () => buildControlCenterSnapshot(snapshotInput({ opportunities: [opportunity({ state: 'UNKNOWN', count: 0 })] })),
    /placeholder violation/
  )
})

test('UIX-001 buildControlCenterSnapshot: UNKNOWN state with null count is accepted', () => {
  assert.doesNotThrow(() => buildControlCenterSnapshot(snapshotInput({ opportunities: [opportunity({ state: 'UNKNOWN', count: null })] })))
})

// --- assertNoCrossEngineLedgerMixing --------------------------------------------------------

test('UIX-001 assertNoCrossEngineLedgerMixing: distinct engines/ledgers pass', () => {
  assert.doesNotThrow(() => assertNoCrossEngineLedgerMixing(
    [position(), position({ engine: 'US_EQUITY', ledgerType: 'PAPER_BROKER_VERIFIED' })],
    [pnl(), pnl({ engine: 'US_EQUITY', ledgerType: 'PAPER_BROKER_VERIFIED' })],
    [performance(), performance({ engine: 'US_EQUITY' })]
  ))
})

test('UIX-001 assertNoCrossEngineLedgerMixing: rejects duplicate positions record for same engine+ledger', () => {
  assert.throws(() => assertNoCrossEngineLedgerMixing([position(), position()], [], []), /cross-engine ledger mixing: duplicate positions/)
})

test('UIX-001 assertNoCrossEngineLedgerMixing: rejects duplicate pnl record for same engine+ledger', () => {
  assert.throws(() => assertNoCrossEngineLedgerMixing([], [pnl(), pnl()], []), /cross-engine ledger mixing: duplicate pnl/)
})

test('UIX-001 assertNoCrossEngineLedgerMixing: rejects duplicate performance record for same engine+period+resultType', () => {
  assert.throws(() => assertNoCrossEngineLedgerMixing([], [], [performance(), performance()]), /cross-engine ledger mixing: duplicate performance/)
})

test('UIX-001 assertNoCrossEngineLedgerMixing: same engine with different ledger types is not mixing', () => {
  assert.doesNotThrow(() => assertNoCrossEngineLedgerMixing(
    [position(), position({ ledgerType: 'VIRTUAL_MODEL' })],
    [],
    []
  ))
})

test('UIX-001 buildControlCenterSnapshot: end-to-end rejects a duplicate engine+ledger positions row', () => {
  assert.throws(
    () => buildControlCenterSnapshot(snapshotInput({ positions: [position(), position()] })),
    /cross-engine ledger mixing/
  )
})

// --- deriveSidebarAlerts ------------------------------------------------------------------------

test('UIX-001 deriveSidebarAlerts: a fully AVAILABLE snapshot produces no alerts', () => {
  const snap = buildControlCenterSnapshot(snapshotInput())
  assert.deepEqual(deriveSidebarAlerts(snap), [])
})

test('UIX-001 deriveSidebarAlerts: ERROR engine_status.feedState surfaces one ERROR alert for that engine', () => {
  const snap = buildControlCenterSnapshot(snapshotInput({
    engineStatuses: [engineStatus({ feedState: 'ERROR' })],
  }))
  const alerts = deriveSidebarAlerts(snap)
  assert.equal(alerts.length, 1)
  assert.equal(alerts[0]!.engine, 'BIST')
  assert.equal(alerts[0]!.fieldGroup, 'engine_status')
  assert.equal(alerts[0]!.severity, 'ERROR')
})

test('UIX-001 deriveSidebarAlerts: STALE feed_age surfaces a WARNING, not an ERROR', () => {
  const snap = buildControlCenterSnapshot(snapshotInput({
    feedAges: [feedAge({ state: 'STALE', observedAt: null, receivedAt: null })],
  }))
  const alerts = deriveSidebarAlerts(snap)
  assert.equal(alerts.length, 1)
  assert.equal(alerts[0]!.severity, 'WARNING')
  assert.equal(alerts[0]!.fieldGroup, 'feed_age')
})

test('UIX-001 deriveSidebarAlerts: DISABLED positions surfaces a WARNING keyed to its own engine', () => {
  const snap = buildControlCenterSnapshot(snapshotInput({
    positions: [position({ state: 'DISABLED', quantity: null, markAgeSeconds: null, partialCoverage: null, currency: null })],
  }))
  const alerts = deriveSidebarAlerts(snap)
  assert.equal(alerts.length, 1)
  assert.equal(alerts[0]!.fieldGroup, 'positions')
  assert.equal(alerts[0]!.engine, 'BIST')
})

test('UIX-001 deriveSidebarAlerts: LOADING/DEMO/EMPTY states never produce an alert', () => {
  const snap = buildControlCenterSnapshot(snapshotInput({
    opportunities: [opportunity({ state: 'EMPTY', count: 0, candidateIds: [] })],
    sessions: [session({ state: 'DEMO', isHoliday: false, isEarlyClose: false })],
  }))
  assert.deepEqual(deriveSidebarAlerts(snap), [])
})

test('UIX-001 deriveSidebarAlerts: multiple engines in ERROR each produce their own alert, never merged', () => {
  const snap = buildControlCenterSnapshot(snapshotInput({
    engineStatuses: [
      engineStatus({ engine: 'BIST', connectionState: 'ERROR' }),
      engineStatus({ engine: 'US_OPTIONS', connectionState: 'ERROR' }),
    ],
  }))
  const alerts = deriveSidebarAlerts(snap)
  assert.equal(alerts.length, 2)
  assert.deepEqual(new Set(alerts.map(a => a.engine)), new Set(['BIST', 'US_OPTIONS']))
})

test('UIX-001 deriveSidebarAlerts: market_regime and session alerts carry a null engine (not engine-scoped fields)', () => {
  const snap = buildControlCenterSnapshot(snapshotInput({
    marketRegimes: [marketRegime({ state: 'ERROR', regime: 'UNKNOWN', source: null, asOf: null, reason: null })],
    sessions: [session({ state: 'ERROR', timezone: null, isHoliday: null, isEarlyClose: null })],
  }))
  const alerts = deriveSidebarAlerts(snap)
  assert.equal(alerts.length, 2)
  assert.ok(alerts.every(a => a.engine === null))
})
