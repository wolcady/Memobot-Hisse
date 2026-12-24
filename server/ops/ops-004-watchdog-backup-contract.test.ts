import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  WATCHDOG_LIMITS, backupPerformed, restorePerformed, brokerReconciled,
  assertSingleSupervisorInstance, assertAtomicStateWrite, assertOriginPinned,
  assertUpdateOnlyWhenClean, assertHealthProbeTrustworthy, assertRestartBackoffRespected,
  assertGracefulShutdownBeforeKill, assertBackupManifestComplete, assertRestoreIsSafe,
  assertBrokerReconciliationFailClosed, assertRollbackTargetVerified,
  buildWatchdogBackupSnapshot,
  type SupervisorLock, type StateWrite, type UpdatePreconditions, type HealthProbe,
  type RestartAttempt, type ShutdownAttempt, type BackupManifest, type RestoreAttempt,
  type BrokerReconciliation, type RollbackTarget, type WatchdogBackupSnapshotInput,
} from '../../shared/watchdog-backup-contract.ts'
import { type RestoredArtifact } from '../../shared/interruption-fallback-contract.ts'

// --- fixtures ---------------------------------------------------------------------------------

const D64 = 'a'.repeat(64)
const SHA40 = '0'.repeat(39) + 'f'

function lock(overrides: Partial<SupervisorLock> = {}): SupervisorLock {
  return { ownerPid: 111, ownerAlive: false, claimantPid: 222, ...overrides }
}

function stateWrite(overrides: Partial<StateWrite> = {}): StateWrite {
  return {
    targetPath: 'runtime/watchdog/state.json',
    temporaryPath: 'runtime/watchdog/state.json.abc.tmp',
    exclusiveCreate: true,
    renamedIntoPlace: true,
    ...overrides,
  }
}

function preconditions(overrides: Partial<UpdatePreconditions> = {}): UpdatePreconditions {
  return { workingTreeClean: true, branch: 'main', targetSha: SHA40, updateSafe: true, ...overrides }
}

function probe(overrides: Partial<HealthProbe> = {}): HealthProbe {
  return {
    supervisorSecretPresented: true, supervisorSecretMatches: true,
    ready: true, checkUpdateRequested: true, updateSafe: true, ...overrides,
  }
}

function manifest(overrides: Partial<BackupManifest> = {}): BackupManifest {
  return {
    engine: 'SQLITE_WAL', schemaVersion: 3, sha256: D64, byteLength: 4096,
    createdAt: '2026-12-24T20:00:00Z', walCheckpointed: true, consistentSnapshot: true, ...overrides,
  }
}

function restored(overrides: Partial<RestoredArtifact> = {}): RestoredArtifact {
  return {
    restoredSha256: D64, restoredByteLength: 4096, storageReportedSha256: D64,
    expiresAt: '2026-12-25T20:00:00Z', expired: false, ...overrides,
  }
}

function restoreAttempt(overrides: Partial<RestoreAttempt> = {}): RestoreAttempt {
  return {
    manifest: manifest(), restored: restored(),
    restoreTargetPath: 'runtime/restore-check/hisse.db',
    livePath: 'runtime/hisse.db',
    expectedSchemaVersion: 3,
    freeBytesAtTarget: 1_000_000,
    ...overrides,
  }
}

function reconciliation(overrides: Partial<BrokerReconciliation> = {}): BrokerReconciliation {
  return {
    status: 'MATCHED', localOpenOrders: 2, brokerOpenOrders: 2,
    localPositions: 5, brokerPositions: 5, nonEquityAssetsSeen: 1,
    observedAt: '2026-12-24T20:00:00Z', ...overrides,
  }
}

function rollback(overrides: Partial<RollbackTarget> = {}): RollbackTarget {
  return { sha: SHA40, verifiedEvidenceRef: 'ci://51658106883', schemaVersion: 3, expectedSchemaVersion: 3, ...overrides }
}

// --- sabitler ---------------------------------------------------------------------------------

test('safety flags are hardcoded', () => {
  assert.equal(backupPerformed, false)
  assert.equal(restorePerformed, false)
  assert.equal(brokerReconciled, false)
})

test('watchdog limits match the measured V5 constants', () => {
  assert.equal(WATCHDOG_LIMITS.RESTART_BACKOFF_MS, 10_000)
  assert.equal(WATCHDOG_LIMITS.SPAWN_ERROR_BACKOFF_MS, 30_000)
  assert.equal(WATCHDOG_LIMITS.READINESS_WINDOW_MS, 60_000)
  assert.equal(WATCHDOG_LIMITS.GRACEFUL_STOP_MS, 90_000)
  assert.equal(WATCHDOG_LIMITS.FORCED_KILL_GRACE_MS, 10_000)
})

test('watchdog limits are frozen against a caller rewriting them', () => {
  assert.throws(() => {
    ;(WATCHDOG_LIMITS as unknown as Record<string, number>).GRACEFUL_STOP_MS = 1
  })
})

// --- tek örnek kilidi ---------------------------------------------------------------------------

test('a dead owner lock may be taken over', () => {
  assert.doesNotThrow(() => assertSingleSupervisorInstance(lock()))
})

test('a live owner may never be displaced by a second watchdog', () => {
  assert.throws(() => assertSingleSupervisorInstance(lock({ ownerAlive: true })), /a live supervisor already owns/)
})

test('the same process re-asserting its own live lock is fine', () => {
  assert.doesNotThrow(() => assertSingleSupervisorInstance(lock({ ownerAlive: true, ownerPid: 222, claimantPid: 222 })))
})

test('an unreadable owner pid requires manual inspection, not takeover', () => {
  assert.throws(() => assertSingleSupervisorInstance(lock({ ownerPid: 0 })), /manual lock inspection/)
  assert.throws(() => assertSingleSupervisorInstance(lock({ ownerPid: -1 })), /manual lock inspection/)
})

test('an unusable claimant pid is refused', () => {
  assert.throws(() => assertSingleSupervisorInstance(lock({ claimantPid: 0 })), /claimant pid is not usable/)
})

// --- atomik durum yazımı --------------------------------------------------------------------------

test('a temp-then-rename state write is accepted', () => {
  assert.doesNotThrow(() => assertAtomicStateWrite(stateWrite()))
})

test('an in-place state write is refused', () => {
  assert.throws(() => assertAtomicStateWrite(stateWrite({ temporaryPath: null })), /in place/)
})

test('a temporary path equal to the target is not a temporary path', () => {
  assert.throws(
    () => assertAtomicStateWrite(stateWrite({ temporaryPath: 'runtime/watchdog/state.json' })),
    /equals the target path/,
  )
})

test('a non-exclusive create or a missing rename is refused', () => {
  assert.throws(() => assertAtomicStateWrite(stateWrite({ exclusiveCreate: false })), /not created exclusively/)
  assert.throws(() => assertAtomicStateWrite(stateWrite({ renamedIntoPlace: false })), /never renamed into place/)
})

// --- origin ve güvenli update -----------------------------------------------------------------------

test('both documented origin forms are accepted', () => {
  assert.doesNotThrow(() => assertOriginPinned('https://github.com/wolcady/memobot-hisse'))
  assert.doesNotThrow(() => assertOriginPinned('https://github.com/wolcady/memobot-hisse.git'))
  assert.doesNotThrow(() => assertOriginPinned('git@github.com:wolcady/Memobot-Hisse.git'))
})

test('any other origin is refused', () => {
  for (const origin of [
    'https://github.com/someone/memobot-hisse',
    'https://github.com/wolcady/memobot-kripto',
    'https://gitlab.com/wolcady/memobot-hisse',
    '',
  ]) {
    assert.throws(() => assertOriginPinned(origin), /unexpected GitHub origin/)
  }
})

test('an update on a clean main checkout with a reported-safe runtime is allowed', () => {
  assert.doesNotThrow(() => assertUpdateOnlyWhenClean(preconditions()))
})

test('a dirty tree, a non-main branch, a bad sha or an unsafe runtime each refuse the update', () => {
  assert.throws(() => assertUpdateOnlyWhenClean(preconditions({ workingTreeClean: false })), /not clean/)
  assert.throws(() => assertUpdateOnlyWhenClean(preconditions({ branch: 'v6-foundation' })), /only runs on main/)
  assert.throws(() => assertUpdateOnlyWhenClean(preconditions({ branch: '' })), /only runs on main/)
  assert.throws(() => assertUpdateOnlyWhenClean(preconditions({ targetSha: 'abc123' })), /not a 40-hex/)
  assert.throws(() => assertUpdateOnlyWhenClean(preconditions({ updateSafe: false })), /did not report updateSafe/)
})

// --- sağlık yoklaması ----------------------------------------------------------------------------------

test('a health probe with a matching supervisor secret is trustworthy', () => {
  assert.doesNotThrow(() => assertHealthProbeTrustworthy(probe()))
})

test('a health response without a matching secret is not evidence', () => {
  assert.throws(() => assertHealthProbeTrustworthy(probe({ supervisorSecretPresented: false })), /not evidence/)
  assert.throws(() => assertHealthProbeTrustworthy(probe({ supervisorSecretMatches: false })), /not evidence/)
})

test('updateSafe can never be true while not ready or when it was not asked for', () => {
  assert.throws(() => assertHealthProbeTrustworthy(probe({ ready: false })), /while the runtime is not ready/)
  assert.throws(() => assertHealthProbeTrustworthy(probe({ checkUpdateRequested: false })), /update check was not requested/)
})

test('a not-ready runtime that correctly reports updateSafe false is fine', () => {
  assert.doesNotThrow(() => assertHealthProbeTrustworthy(probe({ ready: false, updateSafe: false })))
})

// --- yeniden başlatma backoff'u ---------------------------------------------------------------------------

test('a restart respecting the 10 s exit backoff is accepted', () => {
  assert.doesNotThrow(() => assertRestartBackoffRespected({ reason: 'CHILD_EXIT', elapsedSinceLastMs: 10_000 }))
  assert.doesNotThrow(() => assertRestartBackoffRespected({ reason: 'CHILD_EXIT', elapsedSinceLastMs: 12_000 }))
})

test('a crash loop that restarts faster than the backoff is refused', () => {
  // Bu oturumda gercekten yasandi: dist eksikken bekci ayni hatayi ~45 kez tekrarladi.
  assert.throws(
    () => assertRestartBackoffRespected({ reason: 'CHILD_EXIT', elapsedSinceLastMs: 200 }),
    /violates the 10000 ms backoff/,
  )
})

test('a spawn error carries the longer 30 s backoff', () => {
  assert.throws(
    () => assertRestartBackoffRespected({ reason: 'SPAWN_ERROR', elapsedSinceLastMs: 10_000 }),
    /violates the 30000 ms backoff/,
  )
  assert.doesNotThrow(() => assertRestartBackoffRespected({ reason: 'SPAWN_ERROR', elapsedSinceLastMs: 30_000 }))
})

test('an unusable restart interval is refused', () => {
  const bad: RestartAttempt = { reason: 'CHILD_EXIT', elapsedSinceLastMs: -1 }
  assert.throws(() => assertRestartBackoffRespected(bad), /not a usable duration/)
})

// --- graceful shutdown --------------------------------------------------------------------------------

test('a process that stops within the graceful window needs no kill', () => {
  const attempt: ShutdownAttempt = {
    gracefulSignalSent: true, waitedMs: 1_200, stillRunning: false, force: false, killIssued: false,
  }
  assert.doesNotThrow(() => assertGracefulShutdownBeforeKill(attempt))
})

test('shutdown without the graceful signal is refused', () => {
  assert.throws(
    () => assertGracefulShutdownBeforeKill({ gracefulSignalSent: false, waitedMs: 0, stillRunning: true, force: true, killIssued: true }),
    /without the graceful stop signal/,
  )
})

test('a kill before the 90 s window is refused', () => {
  assert.throws(
    () => assertGracefulShutdownBeforeKill({ gracefulSignalSent: true, waitedMs: 5_000, stillRunning: true, force: true, killIssued: true }),
    /the graceful window is 90000 ms/,
  )
})

test('a kill without force is refused; an unforced shutdown must fail instead', () => {
  assert.throws(
    () => assertGracefulShutdownBeforeKill({ gracefulSignalSent: true, waitedMs: 90_000, stillRunning: true, force: false, killIssued: true }),
    /kill issued without force/,
  )
})

test('an unforced shutdown that times out and does not kill is the correct behaviour', () => {
  assert.doesNotThrow(() => assertGracefulShutdownBeforeKill({
    gracefulSignalSent: true, waitedMs: 90_000, stillRunning: true, force: false, killIssued: false,
  }))
})

test('a forced shutdown past the window must actually issue the kill', () => {
  assert.throws(
    () => assertGracefulShutdownBeforeKill({ gracefulSignalSent: true, waitedMs: 90_000, stillRunning: true, force: true, killIssued: false }),
    /never issued the kill/,
  )
  assert.doesNotThrow(() => assertGracefulShutdownBeforeKill({
    gracefulSignalSent: true, waitedMs: 90_000, stillRunning: true, force: true, killIssued: true,
  }))
})

// --- V6-XPH-0014: backup manifesti --------------------------------------------------------------------

test('a complete consistent SQLite WAL backup manifest is accepted', () => {
  assert.doesNotThrow(() => assertBackupManifestComplete(manifest()))
})

test('a backup not taken from a consistent snapshot is refused', () => {
  assert.throws(() => assertBackupManifestComplete(manifest({ consistentSnapshot: false })), /consistent snapshot/)
})

test('a SQLite WAL backup without a checkpoint is refused', () => {
  assert.throws(() => assertBackupManifestComplete(manifest({ walCheckpointed: false })), /was not checkpointed/)
  assert.throws(() => assertBackupManifestComplete(manifest({ walCheckpointed: null })), /was not checkpointed/)
})

test('PostgreSQL and DPAPI backups must leave the WAL flag null rather than filling it in', () => {
  for (const engine of ['POSTGRESQL', 'DPAPI_BLOB'] as const) {
    assert.doesNotThrow(() => assertBackupManifestComplete(manifest({ engine, walCheckpointed: null })))
    assert.throws(
      () => assertBackupManifestComplete(manifest({ engine, walCheckpointed: true })),
      new RegExp(`walCheckpointed must be null for ${engine}`),
    )
  }
})

test('a backup with no digest, length, schema version or creation time is refused', () => {
  assert.throws(() => assertBackupManifestComplete(manifest({ sha256: 'nope' })), /not a sha256/)
  assert.throws(() => assertBackupManifestComplete(manifest({ byteLength: 0 })), /no usable byte length/)
  assert.throws(() => assertBackupManifestComplete(manifest({ schemaVersion: 0 })), /no usable schema version/)
  assert.throws(() => assertBackupManifestComplete(manifest({ createdAt: '' })), /no creation time/)
})

// --- V6-XPH-0014: isolated restore ve dört olumsuz senaryo -----------------------------------------------

test('an isolated, verified, version-matched restore with room on disk is accepted', () => {
  assert.doesNotThrow(() => assertRestoreIsSafe(restoreAttempt()))
})

test('isolated restore: a restore onto the live database is refused', () => {
  assert.throws(
    () => assertRestoreIsSafe(restoreAttempt({ restoreTargetPath: 'runtime/hisse.db' })),
    /restore target is the live database/,
  )
})

test('tamper: restored bytes that differ from the manifest digest are refused', () => {
  const tampered = restored({ restoredSha256: 'b'.repeat(64), storageReportedSha256: 'b'.repeat(64) })
  assert.throws(() => assertRestoreIsSafe(restoreAttempt({ restored: tampered })), /do not match the manifest digest/)
})

test('partial: a short restore is refused on byte length', () => {
  assert.throws(
    () => assertRestoreIsSafe(restoreAttempt({ restored: restored({ restoredByteLength: 2048 }) })),
    /byte length/,
  )
})

test('disk-full: not enough free space is refused, and unmeasured free space fails closed', () => {
  assert.throws(() => assertRestoreIsSafe(restoreAttempt({ freeBytesAtTarget: 100 })), /not enough free space/)
  assert.throws(() => assertRestoreIsSafe(restoreAttempt({ freeBytesAtTarget: null })), /not measured; fail closed/)
})

test('version mismatch: a schema version other than the expected one is refused', () => {
  assert.throws(
    () => assertRestoreIsSafe(restoreAttempt({ expectedSchemaVersion: 4 })),
    /schema version mismatch: backup is 3, target expects 4/,
  )
})

test('a restore whose source artifact has expired is refused', () => {
  assert.throws(() => assertRestoreIsSafe(restoreAttempt({ restored: restored({ expired: true }) })), /has expired/)
})

// --- broker mutabakatı ---------------------------------------------------------------------------------

test('a matched reconciliation with every count read is accepted', () => {
  assert.doesNotThrow(() => assertBrokerReconciliationFailClosed(reconciliation()))
})

test('an unknown reconciliation fails closed', () => {
  assert.throws(
    () => assertBrokerReconciliationFailClosed(reconciliation({ status: 'UNKNOWN' })),
    /UNKNOWN; fail closed/,
  )
})

test('every one of the four counts must actually have been read', () => {
  for (const key of ['localOpenOrders', 'brokerOpenOrders', 'localPositions', 'brokerPositions'] as const) {
    assert.throws(
      () => assertBrokerReconciliationFailClosed(reconciliation({ [key]: null })),
      new RegExp(`did not read ${key}`),
    )
  }
})

test('a MATCHED claim contradicted by the counts is refused', () => {
  assert.throws(
    () => assertBrokerReconciliationFailClosed(reconciliation({ brokerOpenOrders: 3 })),
    /MATCHED but open order counts differ/,
  )
  assert.throws(
    () => assertBrokerReconciliationFailClosed(reconciliation({ brokerPositions: 4 })),
    /MATCHED but position counts differ/,
  )
})

test('a MISMATCHED claim where everything agrees is also refused', () => {
  assert.throws(
    () => assertBrokerReconciliationFailClosed(reconciliation({ status: 'MISMATCHED' })),
    /MISMATCHED but every count agrees/,
  )
})

test('a genuine mismatch is reported without throwing', () => {
  assert.doesNotThrow(() => assertBrokerReconciliationFailClosed(
    reconciliation({ status: 'MISMATCHED', brokerOpenOrders: 3 }),
  ))
})

test('non-equity assets are counted separately and never fold into the equity match', () => {
  // Hisse disi varlik sayisi degisse de eslesme sonucu degismez.
  assert.doesNotThrow(() => assertBrokerReconciliationFailClosed(reconciliation({ nonEquityAssetsSeen: 99 })))
  assert.doesNotThrow(() => assertBrokerReconciliationFailClosed(reconciliation({ nonEquityAssetsSeen: null })))
})

test('a reconciliation with no observation time is refused', () => {
  assert.throws(() => assertBrokerReconciliationFailClosed(reconciliation({ observedAt: null })), /no observation time/)
})

// --- rollback ------------------------------------------------------------------------------------------

test('a verified rollback target with a matching schema is accepted', () => {
  assert.doesNotThrow(() => assertRollbackTargetVerified(rollback()))
})

test('an unverified or badly identified rollback target is refused', () => {
  assert.throws(() => assertRollbackTargetVerified(rollback({ sha: 'main' })), /not a 40-hex/)
  assert.throws(() => assertRollbackTargetVerified(rollback({ verifiedEvidenceRef: null })), /no verified evidence/)
})

test('rolling back code while leaving a newer schema behind is refused', () => {
  assert.throws(
    () => assertRollbackTargetVerified(rollback({ schemaVersion: 2, expectedSchemaVersion: 3 })),
    /rollback schema mismatch: target is 2, runtime expects 3/,
  )
})

// --- snapshot -------------------------------------------------------------------------------------------

function snapshotInput(overrides: Partial<WatchdogBackupSnapshotInput> = {}): WatchdogBackupSnapshotInput {
  return {
    generatedAt: '2026-12-24T21:00:00Z',
    phase: 'RUNNING',
    lock: lock(),
    probe: probe(),
    origin: 'https://github.com/wolcady/memobot-hisse',
    ...overrides,
  }
}

test('a healthy snapshot reports no blocking reasons and pins every safety field', () => {
  const snapshot = buildWatchdogBackupSnapshot(snapshotInput())
  assert.equal(snapshot.supervisorHealthy, true)
  assert.deepEqual(snapshot.blockingReasons, [])
  assert.equal(snapshot.phase, 'RUNNING')
  assert.equal(snapshot.backupPerformed, false)
  assert.equal(snapshot.restorePerformed, false)
  assert.equal(snapshot.brokerReconciled, false)
})

test('supervisorHealthy is derived and every blocking reason is collected at once', () => {
  const snapshot = buildWatchdogBackupSnapshot(snapshotInput({
    lock: lock({ ownerAlive: true }),
    probe: probe({ supervisorSecretMatches: false }),
    origin: 'https://github.com/someone/else',
  }))
  assert.equal(snapshot.supervisorHealthy, false)
  assert.equal(snapshot.blockingReasons.length, 3)
  for (const prefix of ['lock:', 'health:', 'origin:']) {
    assert.ok(snapshot.blockingReasons.some(r => r.startsWith(prefix)), `missing ${prefix}`)
  }
})

test('a not-ready runtime is never reported healthy even with no blocking reason', () => {
  const snapshot = buildWatchdogBackupSnapshot(snapshotInput({ probe: probe({ ready: false, updateSafe: false }) }))
  assert.deepEqual(snapshot.blockingReasons, [])
  assert.equal(snapshot.supervisorHealthy, false)
})

test('snapshot requires a generation time', () => {
  assert.throws(() => buildWatchdogBackupSnapshot(snapshotInput({ generatedAt: '' })), /requires a generation time/)
})
