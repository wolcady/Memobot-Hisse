import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildRegressionAccessSnapshot,
  assertEveryRouteHasOwner,
  assertNoRemoteWriteCapability,
  uixTaskIds,
  liveVerificationRequired,
  type RouteCoverageEntry,
  type RegressionAccessSnapshotInput,
} from '../../shared/regression-access-contract.ts'
import type { ManualControlsView } from '../../shared/system-report-contract.ts'

function route(overrides: Partial<RouteCoverageEntry> = {}): RouteCoverageEntry {
  return {
    route: '/',
    element: 'Overview',
    designView: 'dashboardScreen',
    ownerTask: 'V6-UIX-001',
    legacyUrl: 'PRESERVE',
    featureSummary: 'overview',
    ...overrides,
  }
}

function safeManualControls(overrides: Partial<ManualControlsView> = {}): ManualControlsView {
  return {
    manualTrade: { state: 'EMPTY', symbol: null, market: null, direction: null, quantity: null, price: null, idempotencyKey: null, pendingCandidate: false },
    manualCommit: { state: 'EMPTY', provenance: null, isLive: false, brokerOrderPlaced: false },
    personalTracking: { state: 'EMPTY', note: null, isTrade: false, remoteWriteDenied: true },
    riskDraft: { state: 'EMPTY', proposedChange: null, isDraft: true, appliedSilently: false },
    protection: { state: 'EMPTY', sessionId: null, requiresServerAuth: true },
    connections: { state: 'EMPTY', provider: null, masked: false, liveAuthorization: false },
    backup: { state: 'EMPTY', manifestVerified: false, actualFileWrite: false },
    killSwitch: { state: 'EMPTY', engaged: false, blocksNewEntries: false, positionMonitoringContinues: true, autoLiquidation: false },
    notification: { state: 'EMPTY', consent: false, target: null, deliveryState: 'UNKNOWN', retryCount: null, actualDispatch: false },
    ...overrides,
  }
}

function baseInput(overrides: Partial<RegressionAccessSnapshotInput> = {}): RegressionAccessSnapshotInput {
  return {
    generatedAt: '2026-12-24T12:00:00.000Z',
    routes: [route({ route: '/' }), route({ route: '/gunluk-analiz', ownerTask: 'V6-UIX-006' }), route({ route: '*', element: 'section', designView: null, ownerTask: 'V6-UIX-007', featureSummary: '404' })],
    manualControls: safeManualControls(),
    ...overrides,
  }
}

// --- route ownership ---

test('all declared uix task ids are the fixed seven', () => {
  assert.deepEqual([...uixTaskIds], ['V6-UIX-001', 'V6-UIX-002', 'V6-UIX-003', 'V6-UIX-004', 'V6-UIX-005', 'V6-UIX-006', 'V6-UIX-007'])
})

test('route ownership: valid owner and PRESERVE passes', () => {
  assert.doesNotThrow(() => assertEveryRouteHasOwner([route()]))
})

test('route ownership: invalid ownerTask throws', () => {
  assert.throws(() => assertEveryRouteHasOwner([route({ ownerTask: 'V6-UIX-009' as any })]), /invalid ownerTask/)
})

test('route ownership: non-PRESERVE legacyUrl throws', () => {
  assert.throws(() => assertEveryRouteHasOwner([route({ legacyUrl: 'REMOVED' as any })]), /must be PRESERVE/)
})

test('route ownership: duplicate route path throws', () => {
  assert.throws(() => assertEveryRouteHasOwner([route({ route: '/x' }), route({ route: '/x' })]), /duplicate route entry/)
})

// --- manual access closure ---

test('manual access closure: all-false safe view passes and returns 8 entries', () => {
  const entries = assertNoRemoteWriteCapability(safeManualControls())
  assert.equal(entries.length, 8)
  assert.ok(entries.every(e => e.remoteWriteDenied === true))
})

test('manual access closure: isLive true throws', () => {
  assert.throws(() => assertNoRemoteWriteCapability(safeManualControls({
    manualCommit: { state: 'AVAILABLE', provenance: 'x', isLive: true as any, brokerOrderPlaced: false },
  })), /MANUAL_COMMIT_IS_LIVE must be false/)
})

test('manual access closure: brokerOrderPlaced true throws', () => {
  assert.throws(() => assertNoRemoteWriteCapability(safeManualControls({
    manualCommit: { state: 'AVAILABLE', provenance: 'x', isLive: false, brokerOrderPlaced: true as any },
  })), /MANUAL_COMMIT_BROKER_ORDER must be false/)
})

test('manual access closure: isTrade true throws', () => {
  assert.throws(() => assertNoRemoteWriteCapability(safeManualControls({
    personalTracking: { state: 'AVAILABLE', note: 'x', isTrade: true as any, remoteWriteDenied: true },
  })), /PERSONAL_TRACKING_IS_TRADE must be false/)
})

test('manual access closure: appliedSilently true throws', () => {
  assert.throws(() => assertNoRemoteWriteCapability(safeManualControls({
    riskDraft: { state: 'AVAILABLE', proposedChange: 'x', isDraft: true, appliedSilently: true as any },
  })), /RISK_DRAFT_APPLIED_SILENTLY must be false/)
})

test('manual access closure: liveAuthorization true throws', () => {
  assert.throws(() => assertNoRemoteWriteCapability(safeManualControls({
    connections: { state: 'AVAILABLE', provider: 'ibkr', masked: true, liveAuthorization: true as any },
  })), /CONNECTIONS_LIVE_AUTHORIZATION must be false/)
})

test('manual access closure: actualFileWrite true throws', () => {
  assert.throws(() => assertNoRemoteWriteCapability(safeManualControls({
    backup: { state: 'AVAILABLE', manifestVerified: true, actualFileWrite: true as any },
  })), /BACKUP_ACTUAL_FILE_WRITE must be false/)
})

test('manual access closure: autoLiquidation true throws', () => {
  assert.throws(() => assertNoRemoteWriteCapability(safeManualControls({
    killSwitch: { state: 'AVAILABLE', engaged: true, blocksNewEntries: true, positionMonitoringContinues: true, autoLiquidation: true as any },
  })), /KILL_SWITCH_AUTO_LIQUIDATION must be false/)
})

test('manual access closure: actualDispatch true throws', () => {
  assert.throws(() => assertNoRemoteWriteCapability(safeManualControls({
    notification: { state: 'AVAILABLE', consent: true, target: 'x', deliveryState: 'PENDING', retryCount: 0, actualDispatch: true as any },
  })), /NOTIFICATION_ACTUAL_DISPATCH must be false/)
})

test('manual access closure: isDraft false throws', () => {
  assert.throws(() => assertNoRemoteWriteCapability(safeManualControls({
    riskDraft: { state: 'AVAILABLE', proposedChange: 'x', isDraft: false as any, appliedSilently: false },
  })), /riskDraft.isDraft must remain true/)
})

test('manual access closure: requiresServerAuth false throws', () => {
  assert.throws(() => assertNoRemoteWriteCapability(safeManualControls({
    protection: { state: 'AVAILABLE', sessionId: 'x', requiresServerAuth: false as any },
  })), /protection.requiresServerAuth must remain true/)
})

test('manual access closure: personalTracking.remoteWriteDenied false throws', () => {
  assert.throws(() => assertNoRemoteWriteCapability(safeManualControls({
    personalTracking: { state: 'AVAILABLE', note: 'x', isTrade: false, remoteWriteDenied: false as any },
  })), /personalTracking.remoteWriteDenied must remain true/)
})

// --- end to end snapshot ---

test('builds a clean snapshot with hardcoded liveRegressionVerified false', () => {
  const snap = buildRegressionAccessSnapshot(baseInput())
  assert.equal(snap.liveRegressionVerified, false)
  assert.deepEqual([...snap.liveVerificationRequired], [...liveVerificationRequired])
  assert.equal(snap.routeCoverageByTask['V6-UIX-001'], 1)
  assert.equal(snap.routeCoverageByTask['V6-UIX-006'], 1)
  assert.equal(snap.routeCoverageByTask['V6-UIX-007'], 1)
  assert.equal(snap.manualAccessClosure.length, 8)
})

test('rejects invalid generatedAt', () => {
  assert.throws(() => buildRegressionAccessSnapshot(baseInput({ generatedAt: 'nope' })), /invalid generatedAt/)
})

test('rejects empty routes array', () => {
  assert.throws(() => buildRegressionAccessSnapshot(baseInput({ routes: [] })), /routes must be a non-empty array/)
})

test('end-to-end: duplicate route rejected', () => {
  assert.throws(() => buildRegressionAccessSnapshot(baseInput({
    routes: [route({ route: '/' }), route({ route: '/' })],
  })), /duplicate route entry/)
})

test('end-to-end: unsafe manual control rejected even with valid routes', () => {
  assert.throws(() => buildRegressionAccessSnapshot(baseInput({
    manualControls: safeManualControls({ killSwitch: { state: 'AVAILABLE', engaged: false, blocksNewEntries: false, positionMonitoringContinues: true, autoLiquidation: true as any } }),
  })), /KILL_SWITCH_AUTO_LIQUIDATION must be false/)
})

// --- immutability ---

test('immutability: mutating returned routes array does not affect source input', () => {
  const routes = [route({ route: '/' }), route({ route: '*', ownerTask: 'V6-UIX-007' })]
  const snap = buildRegressionAccessSnapshot(baseInput({ routes }))
  snap.routes.push(route({ route: '/extra' }))
  assert.equal(routes.length, 2)
})
