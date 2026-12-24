import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  monitoringActivatesNothing, recoveryExecuted, dualBotSoakTestRun,
  assertMonitoringIsNotActivationEvidence, assertMonitoringOverheadBounded,
  assertBackpressureApplied, assertWorkerChurnAccounted, assertCancelledWorkerReleasedLease,
  assertAllRecoveryScenariosExercised, assertNoWorkAdmittedWithoutConnectivity,
  buildPassiveMonitoringSnapshot,
  type MonitorSample, type BackpressureSignal, type BackpressureAction,
  type WorkerChurnWindow, type RecoveryOutcome, type RecoveryScenario, type ConnectivityView,
  type PassiveMonitoringSnapshotInput, type WorkerBudgetView, type LeaseState,
} from '../../shared/passive-monitoring-contract.ts'

// --- fixtures ---------------------------------------------------------------------------------

function sample(overrides: Partial<MonitorSample> = {}): MonitorSample {
  return {
    componentId: 'bist-feed',
    state: 'OBSERVED',
    observedAt: '2026-12-25T00:00:00Z',
    usedAsActivationEvidence: false,
    ...overrides,
  }
}

function backpressure(overrides: Partial<BackpressureSignal> = {}): BackpressureSignal {
  return { queueDepth: 10, queueDepthLimit: 100, oldestAgeSeconds: 30, maxAgeSeconds: 600, action: 'CONTINUE', ...overrides }
}

function churn(overrides: Partial<WorkerChurnWindow> = {}): WorkerChurnWindow {
  return { started: 10, completed: 7, cancelled: 2, stillRunning: 1, childProcesses: 1, windowSeconds: 300, ...overrides }
}

const SCENARIOS: readonly RecoveryScenario[] = ['NETWORK_LOSS', 'CRASH', 'RESTART', 'DISK_FULL', 'LEASE_LOST', 'BACKPRESSURE']

function outcomes(override?: (s: RecoveryScenario) => Partial<RecoveryOutcome>): RecoveryOutcome[] {
  return SCENARIOS.map(scenario => ({
    scenario, exercised: true, failedClosed: true, phase: 'RUNNING' as const,
    evidenceRef: `ci://ops006/${scenario.toLowerCase()}`,
    ...(override ? override(scenario) : {}),
  }))
}

function connectivity(overrides: Partial<ConnectivityView> = {}): ConnectivityView {
  return { reachable: true, lastSuccessAt: '2026-12-25T00:00:00Z', admittedNewWork: true, ...overrides }
}

function workers(): WorkerBudgetView[] {
  return [
    { scope: 'LIVE', heavyWorkers: 1, nativeThreadLimit: 8, ownerProcess: 'hisse-live' },
    { scope: 'RESEARCH', heavyWorkers: 2, nativeThreadLimit: 16, ownerProcess: 'hisse-research' },
  ]
}

// --- sabitler ---------------------------------------------------------------------------------

test('safety flags are hardcoded', () => {
  assert.equal(monitoringActivatesNothing, true)
  assert.equal(recoveryExecuted, false)
  assert.equal(dualBotSoakTestRun, false)
})

// --- pasif izleme bir kapı değildir ---------------------------------------------------------------

test('an ordinary observation is accepted', () => {
  assert.doesNotThrow(() => assertMonitoringIsNotActivationEvidence(sample()))
})

test('observation can never be used as activation evidence', () => {
  assert.throws(
    () => assertMonitoringIsNotActivationEvidence(sample({ usedAsActivationEvidence: true })),
    /passive observation is not activation evidence/,
  )
})

test('an observed or degraded sample must carry a timestamp', () => {
  for (const state of ['OBSERVED', 'DEGRADED'] as const) {
    assert.throws(
      () => assertMonitoringIsNotActivationEvidence(sample({ state, observedAt: null })),
      /carries no timestamp/,
    )
  }
})

test('an unreachable or unobserved sample may not claim a timestamp', () => {
  for (const state of ['UNREACHABLE', 'NOT_OBSERVED'] as const) {
    assert.throws(
      () => assertMonitoringIsNotActivationEvidence(sample({ state, observedAt: '2026-12-25T00:00:00Z' })),
      /may not carry an observation time/,
    )
    assert.doesNotThrow(() => assertMonitoringIsNotActivationEvidence(sample({ state, observedAt: null })))
  }
})

test('a sample naming no component is refused', () => {
  assert.throws(() => assertMonitoringIsNotActivationEvidence(sample({ componentId: '' })), /names no component/)
})

test('passive monitoring may not consume a heavy worker slot', () => {
  assert.doesNotThrow(() => assertMonitoringOverheadBounded(5_000, 0))
  assert.throws(() => assertMonitoringOverheadBounded(5_000, 1), /may not consume a heavy worker slot/)
})

test('a non-positive monitoring interval is refused', () => {
  assert.throws(() => assertMonitoringOverheadBounded(0, 0), /positive number of milliseconds/)
  assert.throws(() => assertMonitoringOverheadBounded(Number.NaN, 0), /positive number of milliseconds/)
})

// --- backpressure -------------------------------------------------------------------------------

test('within both thresholds, continuing is correct', () => {
  assert.doesNotThrow(() => assertBackpressureApplied(backpressure()))
})

test('exceeding the depth limit while continuing is the absence of backpressure', () => {
  assert.throws(
    () => assertBackpressureApplied(backpressure({ queueDepth: 101 })),
    /threshold exceeded but the action is CONTINUE/,
  )
})

test('exceeding the age limit while continuing is likewise refused', () => {
  assert.throws(
    () => assertBackpressureApplied(backpressure({ oldestAgeSeconds: 601 })),
    /threshold exceeded but the action is CONTINUE/,
  )
})

test('any shedding action is accepted once a threshold is crossed', () => {
  for (const action of ['SHED', 'SHRINK_BATCH', 'DEFER'] as BackpressureAction[]) {
    assert.doesNotThrow(() => assertBackpressureApplied(backpressure({ queueDepth: 500, action })))
  }
})

test('shedding work while comfortably inside both limits loses data for nothing', () => {
  assert.throws(
    () => assertBackpressureApplied(backpressure({ action: 'SHED' })),
    /shed while both thresholds were within limits/,
  )
})

test('sitting exactly on a limit is not yet over it', () => {
  assert.doesNotThrow(() => assertBackpressureApplied(backpressure({ queueDepth: 100, oldestAgeSeconds: 600 })))
})

test('unusable or non-positive limits are refused', () => {
  assert.throws(() => assertBackpressureApplied(backpressure({ queueDepthLimit: 0 })), /limit must be positive/)
  assert.throws(() => assertBackpressureApplied(backpressure({ maxAgeSeconds: 0 })), /limit must be positive/)
  assert.throws(() => assertBackpressureApplied(backpressure({ queueDepth: -1 })), /not a usable value/)
})

// --- V6-XPH-0006: doygunluk, iptal, çalkantı, çocuk worker -------------------------------------------

test('a balanced churn window within budget is accepted', () => {
  assert.doesNotThrow(() => assertWorkerChurnAccounted(churn()))
})

test('a churn window that does not balance means a worker was lost', () => {
  assert.throws(
    () => assertWorkerChurnAccounted(churn({ started: 10, completed: 5, cancelled: 2, stillRunning: 1 })),
    /does not balance: started 10, accounted 8/,
  )
})

test('child processes count against the heavy worker budget', () => {
  // Calisan 2 + cocuk 3 = 5 > 4: bu, XPH-0006 nin adlandirdigi eksigin ta kendisi.
  assert.throws(
    () => assertWorkerChurnAccounted(churn({ started: 10, completed: 6, cancelled: 2, stillRunning: 2, childProcesses: 3 })),
    /child processes \(5\) exceed the budget of 4/,
  )
})

test('the concurrent total may sit exactly on the budget', () => {
  assert.doesNotThrow(() => assertWorkerChurnAccounted(
    churn({ started: 10, completed: 5, cancelled: 3, stillRunning: 2, childProcesses: 2 }),
  ))
})

test('an unusable count or window is refused', () => {
  assert.throws(() => assertWorkerChurnAccounted(churn({ started: -1 })), /not a usable count/)
  assert.throws(() => assertWorkerChurnAccounted(churn({ windowSeconds: 0 })), /positive duration/)
})

test('a cancelled worker may not keep holding its lease', () => {
  assert.throws(() => assertCancelledWorkerReleasedLease(true, 'HELD'), /still holds its lease/)
  for (const state of ['RELEASED', 'REVOKED', 'EXPIRED', 'UNHELD'] as LeaseState[]) {
    assert.doesNotThrow(() => assertCancelledWorkerReleasedLease(true, state))
  }
  assert.doesNotThrow(() => assertCancelledWorkerReleasedLease(false, 'HELD'))
})

// --- recovery senaryoları ---------------------------------------------------------------------------

test('all six scenarios exercised and failing closed is accepted', () => {
  assert.doesNotThrow(() => assertAllRecoveryScenariosExercised(outcomes()))
})

test('every single scenario is individually required', () => {
  for (const missing of SCENARIOS) {
    const partial = outcomes().filter(o => o.scenario !== missing)
    assert.throws(() => assertAllRecoveryScenariosExercised(partial), new RegExp(`${missing} was never exercised`))
  }
})

test('a scenario recorded but not actually exercised is refused', () => {
  const list = outcomes(s => (s === 'DISK_FULL' ? { exercised: false } : {}))
  assert.throws(() => assertAllRecoveryScenariosExercised(list), /DISK_FULL is recorded but was not exercised/)
})

test('a scenario that did not fail closed is refused even while the phase reads RUNNING', () => {
  const list = outcomes(s => (s === 'NETWORK_LOSS' ? { failedClosed: false, phase: 'RUNNING' as const } : {}))
  assert.throws(() => assertAllRecoveryScenariosExercised(list), /NETWORK_LOSS did not fail closed/)
})

test('a scenario with no evidence reference is refused', () => {
  const list = outcomes(s => (s === 'CRASH' ? { evidenceRef: null } : {}))
  assert.throws(() => assertAllRecoveryScenariosExercised(list), /CRASH carries no evidence reference/)
})

test('a duplicate scenario entry is refused', () => {
  const list = [...outcomes(), outcomes()[0]!]
  assert.throws(() => assertAllRecoveryScenariosExercised(list), /duplicate scenario NETWORK_LOSS/)
})

// --- ağ kopuşu ---------------------------------------------------------------------------------------

test('work may be admitted on a measured, reachable network', () => {
  assert.doesNotThrow(() => assertNoWorkAdmittedWithoutConnectivity(connectivity()))
})

test('unmeasured connectivity blocks new work', () => {
  assert.throws(
    () => assertNoWorkAdmittedWithoutConnectivity(connectivity({ reachable: null, lastSuccessAt: null })),
    /not measured; new work may not be admitted/,
  )
})

test('an unreachable network blocks new work', () => {
  assert.throws(
    () => assertNoWorkAdmittedWithoutConnectivity(connectivity({ reachable: false })),
    /unreachable; new work may not be admitted/,
  )
})

test('a past success is not a present connection', () => {
  assert.throws(
    () => assertNoWorkAdmittedWithoutConnectivity(connectivity({ lastSuccessAt: null })),
    /carries no successful contact time/,
  )
})

test('not admitting work while unreachable is the correct behaviour', () => {
  assert.doesNotThrow(() => assertNoWorkAdmittedWithoutConnectivity(
    connectivity({ reachable: false, admittedNewWork: false }),
  ))
  assert.doesNotThrow(() => assertNoWorkAdmittedWithoutConnectivity(
    connectivity({ reachable: null, lastSuccessAt: null, admittedNewWork: false }),
  ))
})

// --- snapshot ------------------------------------------------------------------------------------------

function snapshotInput(overrides: Partial<PassiveMonitoringSnapshotInput> = {}): PassiveMonitoringSnapshotInput {
  return {
    generatedAt: '2026-12-25T01:00:00Z',
    samples: [sample(), sample({ componentId: 'us-feed', state: 'DEGRADED' })],
    outcomes: outcomes(),
    workers: workers(),
    churn: churn(),
    connectivity: connectivity(),
    ...overrides,
  }
}

test('a clean snapshot verifies recovery and pins every safety field', () => {
  const snapshot = buildPassiveMonitoringSnapshot(snapshotInput())
  assert.equal(snapshot.recoveryVerified, true)
  assert.deepEqual(snapshot.blockingReasons, [])
  assert.equal(snapshot.recoveryExecuted, false)
  assert.equal(snapshot.dualBotSoakTestRun, false)
  assert.equal(snapshot.componentsActivated, 0)
})

test('recoveryVerified is derived and every blocking reason is collected at once', () => {
  const snapshot = buildPassiveMonitoringSnapshot(snapshotInput({
    samples: [sample({ usedAsActivationEvidence: true })],
    outcomes: outcomes().filter(o => o.scenario !== 'CRASH'),
    churn: churn({ started: 10, completed: 1, cancelled: 1, stillRunning: 1 }),
    connectivity: connectivity({ reachable: false }),
  }))
  assert.equal(snapshot.recoveryVerified, false)
  assert.ok(snapshot.blockingReasons.length >= 4)
  assert.ok(snapshot.blockingReasons.some(r => r.startsWith('monitor bist-feed:')))
  assert.ok(snapshot.blockingReasons.some(r => r.startsWith('recovery:')))
  assert.ok(snapshot.blockingReasons.some(r => r.startsWith('churn:')))
  assert.ok(snapshot.blockingReasons.some(r => r.startsWith('connectivity:')))
})

test('snapshot requires a generation time', () => {
  assert.throws(() => buildPassiveMonitoringSnapshot(snapshotInput({ generatedAt: '' })), /requires a generation time/)
})
