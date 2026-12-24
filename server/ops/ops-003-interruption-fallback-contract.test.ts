import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  recoveryPerformed, realEgressAuthorized, paidFallbackApproved,
  assertManifestIntegrity, assertRestoredBytesMatch, assertIdempotentResume,
  assertFallbackModelVerified, assertClockSkewWithinTolerance,
  evaluateInterruption, buildInterruptionFallbackSnapshot,
  type CheckpointManifest, type PartitionRecord, type RestoredArtifact,
  type ResumeAttempt, type ModelFallbackCandidate, type ClockSkewObservation,
  type InterruptionAssessment, type InterruptionCause,
} from '../../shared/interruption-fallback-contract.ts'
import { type QuotaView } from '../../shared/resource-optimization-contract.ts'

// --- fixtures ---------------------------------------------------------------------------------

const DIGEST_A = 'a'.repeat(64)
const DIGEST_B = 'b'.repeat(64)
const DIGEST_M = 'c'.repeat(64)

function partition(index: number, overrides: Partial<PartitionRecord> = {}): PartitionRecord {
  return { index, sha256: DIGEST_A, byteLength: 1024, ...overrides }
}

function manifest(overrides: Partial<CheckpointManifest> = {}): CheckpointManifest {
  return {
    runId: 'run-1',
    expectedPartitions: 3,
    partitions: [partition(0), partition(1), partition(2)],
    manifestSha256: DIGEST_M,
    committedAt: '2026-12-24T19:00:00Z',
    ...overrides,
  }
}

function restored(overrides: Partial<RestoredArtifact> = {}): RestoredArtifact {
  return {
    restoredSha256: DIGEST_A,
    restoredByteLength: 1024,
    storageReportedSha256: DIGEST_A,
    expiresAt: '2026-12-25T19:00:00Z',
    expired: false,
    ...overrides,
  }
}

function quota(overrides: Partial<QuotaView> = {}): QuotaView {
  return { status: 'WITHIN_QUOTA', remainingMinutes: 400, observedAt: '2026-12-24T19:00:00Z', ...overrides }
}

function skew(overrides: Partial<ClockSkewObservation> = {}): ClockSkewObservation {
  return { skewMs: 120, toleranceMs: 2000, source: 'runner-ntp', ...overrides }
}

function candidate(overrides: Partial<ModelFallbackCandidate> = {}): ModelFallbackCandidate {
  return {
    modelId: 'bist-champion-7',
    verifiedEvidenceRef: 'ci://51652338452',
    verifiedAt: '2026-12-20T10:00:00Z',
    producedByInterruptedRun: false,
    ...overrides,
  }
}

function assessment(overrides: Partial<InterruptionAssessment> = {}): InterruptionAssessment {
  return {
    cause: 'GITHUB_OUTAGE',
    jobState: 'FAILED',
    quota: quota(),
    leaseState: 'RELEASED',
    manifest: manifest(),
    clockSkew: skew(),
    fallbackCandidate: candidate(),
    ...overrides,
  }
}

// --- sabitler ---------------------------------------------------------------------------------

test('safety flags are hardcoded and cannot be overridden', () => {
  assert.equal(recoveryPerformed, false)
  assert.equal(realEgressAuthorized, false)
  assert.equal(paidFallbackApproved, false)
})

// --- V6-XPH-0015: manifest ve partition bütünlüğü ------------------------------------------------

test('a complete, atomically committed manifest is accepted', () => {
  assert.doesNotThrow(() => assertManifestIntegrity(manifest()))
})

test('a manifest that was not atomically committed is a partial write, not a checkpoint', () => {
  assert.throws(() => assertManifestIntegrity(manifest({ committedAt: null })), /not atomically committed/)
})

test('a missing partition is refused', () => {
  const broken = manifest({ partitions: [partition(0), partition(2)], expectedPartitions: 3 })
  assert.throws(() => assertManifestIntegrity(broken), /does not match the declared 3/)
})

test('a gap in the index sequence is refused even when the count matches', () => {
  const broken = manifest({ partitions: [partition(0), partition(1), partition(3)] })
  assert.throws(() => assertManifestIntegrity(broken), /missing partition index 2/)
})

test('a duplicate partition index is refused', () => {
  const broken = manifest({ partitions: [partition(0), partition(1), partition(1)] })
  assert.throws(() => assertManifestIntegrity(broken), /duplicate partition index 1/)
})

test('a surplus partition is refused as a count mismatch', () => {
  const broken = manifest({ partitions: [partition(0), partition(1), partition(2), partition(3)] })
  assert.throws(() => assertManifestIntegrity(broken), /partition count 4 does not match the declared 3/)
})

test('the expected partition count is an independent declaration, not derived from the list', () => {
  // Eğer sayı listeden türetilseydi bu geçerdi; eksik parça kavramı tanımsız olurdu.
  const broken = manifest({ partitions: [partition(0)], expectedPartitions: 3 })
  assert.throws(() => assertManifestIntegrity(broken), /does not match the declared 3/)
})

test('a non-sha256 checksum is refused on both the manifest and a partition', () => {
  assert.throws(() => assertManifestIntegrity(manifest({ manifestSha256: 'deadbeef' })), /manifest checksum/)
  const broken = manifest({ partitions: [partition(0, { sha256: 'XYZ' }), partition(1), partition(2)] })
  assert.throws(() => assertManifestIntegrity(broken), /partition 0 checksum/)
})

test('a partition with no usable byte length is refused', () => {
  const broken = manifest({ partitions: [partition(0, { byteLength: 0 }), partition(1), partition(2)] })
  assert.throws(() => assertManifestIntegrity(broken), /partition 0 declares no usable byte length/)
})

test('a manifest with no run id or no partition count is refused', () => {
  assert.throws(() => assertManifestIntegrity(manifest({ runId: '' })), /no run id/)
  assert.throws(() => assertManifestIntegrity(manifest({ expectedPartitions: 0 })), /no usable partition count/)
})

// --- V6-XPH-0015: geri yüklenen baytlar ----------------------------------------------------------

test('restored bytes matching the manifest digest and length are accepted', () => {
  assert.doesNotThrow(() => assertRestoredBytesMatch(partition(0), restored()))
})

test('an expired artifact is not recovery evidence', () => {
  assert.throws(() => assertRestoredBytesMatch(partition(0), restored({ expired: true })), /has expired/)
})

test('an artifact with no retention expiry is refused', () => {
  assert.throws(() => assertRestoredBytesMatch(partition(0), restored({ expiresAt: null })), /no retention expiry/)
})

test('restored bytes that differ from the manifest digest are refused', () => {
  assert.throws(
    () => assertRestoredBytesMatch(partition(0), restored({ restoredSha256: DIGEST_B, storageReportedSha256: DIGEST_B })),
    /do not match the manifest digest/,
  )
})

test('a restored byte length mismatch is refused', () => {
  assert.throws(() => assertRestoredBytesMatch(partition(0), restored({ restoredByteLength: 2048 })), /byte length/)
})

test('a storage-reported digest contradicting the restored bytes is an integrity violation', () => {
  assert.throws(
    () => assertRestoredBytesMatch(partition(0), restored({ storageReportedSha256: DIGEST_B })),
    /contradicts the restored bytes/,
  )
})

test('storage that reports no digest of its own is still acceptable', () => {
  assert.doesNotThrow(() => assertRestoredBytesMatch(partition(0), restored({ storageReportedSha256: null })))
})

// --- V6-XPH-0015: idempotent resume --------------------------------------------------------------

test('a resume whose completed set only grows is idempotent', () => {
  const attempts: ResumeAttempt[] = [
    { attempt: 1, outcome: 'RESUMED', completedPartitions: [0] },
    { attempt: 2, outcome: 'RESUMED', completedPartitions: [0, 1] },
    { attempt: 3, outcome: 'RESUMED', completedPartitions: [0, 1, 2] },
  ]
  assert.doesNotThrow(() => assertIdempotentResume(attempts))
})

test('losing a completed partition between attempts means work was redone', () => {
  const attempts: ResumeAttempt[] = [
    { attempt: 1, outcome: 'RESUMED', completedPartitions: [0, 1] },
    { attempt: 2, outcome: 'RESUMED', completedPartitions: [1] },
  ]
  assert.throws(() => assertIdempotentResume(attempts), /lost completed partition 0/)
})

test('a deliberate restart must start from an empty set', () => {
  assert.doesNotThrow(() => assertIdempotentResume([
    { attempt: 1, outcome: 'RESUMED', completedPartitions: [0, 1] },
    { attempt: 2, outcome: 'RESTARTED', completedPartitions: [] },
    { attempt: 3, outcome: 'RESUMED', completedPartitions: [0] },
  ]))
  assert.throws(
    () => assertIdempotentResume([
      { attempt: 1, outcome: 'RESUMED', completedPartitions: [0, 1] },
      { attempt: 2, outcome: 'RESTARTED', completedPartitions: [0] },
    ]),
    /restart at attempt 2 carries partial progress/,
  )
})

test('a blocked resume is terminal', () => {
  assert.throws(
    () => assertIdempotentResume([
      { attempt: 1, outcome: 'BLOCKED', completedPartitions: [] },
      { attempt: 2, outcome: 'RESUMED', completedPartitions: [0] },
    ]),
    /blocked resume is terminal/,
  )
})

test('a resume attempt that double-counts a partition is refused', () => {
  assert.throws(
    () => assertIdempotentResume([{ attempt: 1, outcome: 'RESUMED', completedPartitions: [0, 0] }]),
    /double-counts a partition/,
  )
})

test('out-of-order or empty resume history is refused', () => {
  assert.throws(() => assertIdempotentResume([{ attempt: 2, outcome: 'RESUMED', completedPartitions: [] }]), /out of order/)
  assert.throws(() => assertIdempotentResume([]), /resume history is empty/)
})

// --- clock skew -----------------------------------------------------------------------------------

test('a measured skew inside tolerance is accepted, in both directions', () => {
  assert.doesNotThrow(() => assertClockSkewWithinTolerance(skew()))
  assert.doesNotThrow(() => assertClockSkewWithinTolerance(skew({ skewMs: -1999 })))
  assert.doesNotThrow(() => assertClockSkewWithinTolerance(skew({ skewMs: 2000 })))
})

test('an unmeasured clock skew fails closed', () => {
  assert.throws(() => assertClockSkewWithinTolerance(skew({ skewMs: null })), /not measured; fail closed/)
})

test('a skew measurement naming no reference source is not evidence', () => {
  assert.throws(() => assertClockSkewWithinTolerance(skew({ source: null })), /names no reference source/)
})

test('a skew beyond tolerance is refused in both directions', () => {
  assert.throws(() => assertClockSkewWithinTolerance(skew({ skewMs: 2001 })), /exceeds the 2000 ms tolerance/)
  assert.throws(() => assertClockSkewWithinTolerance(skew({ skewMs: -2001 })), /exceeds the 2000 ms tolerance/)
})

test('a non-positive tolerance is refused', () => {
  assert.throws(() => assertClockSkewWithinTolerance(skew({ toleranceMs: 0 })), /tolerance must be positive/)
})

// --- doğrulanmış model fallback ----------------------------------------------------------------------

test('a verified, uninterrupted candidate is accepted', () => {
  assert.doesNotThrow(() => assertFallbackModelVerified(candidate()))
})

test('a candidate produced by an interrupted run can never be the fallback target', () => {
  assert.throws(
    () => assertFallbackModelVerified(candidate({ producedByInterruptedRun: true })),
    /came from an interrupted run/,
  )
})

test('a candidate without verified evidence or a verification time is refused', () => {
  assert.throws(() => assertFallbackModelVerified(candidate({ verifiedEvidenceRef: null })), /no verified evidence/)
  assert.throws(() => assertFallbackModelVerified(candidate({ verifiedAt: null })), /no verification time/)
})

test('a candidate with no model id is refused', () => {
  assert.throws(() => assertFallbackModelVerified(candidate({ modelId: '' })), /no model id/)
})

// --- fail-closed kesinti değerlendirmesi ---------------------------------------------------------------

test('every interruption cause is recorded as blocking and continue is never granted', () => {
  const causes: readonly InterruptionCause[] = [
    'GITHUB_OUTAGE', 'QUOTA_EXCEEDED', 'DATASET_ERROR', 'ARTIFACT_HASH_MISMATCH',
    'STALE_MODEL', 'CLOCK_SKEW', 'RETENTION_EXPIRED', 'CHECKPOINT_CORRUPT',
  ]
  for (const cause of causes) {
    const decision = evaluateInterruption(assessment({ cause }))
    assert.equal(decision.mayContinue, false)
    assert.notEqual(decision.action, 'CONTINUE')
    assert.ok(decision.blockingReasons.some(r => r === `cause: ${cause}`))
  }
})

test('a clean interruption with a verified candidate falls back to that model', () => {
  const decision = evaluateInterruption(assessment())
  assert.equal(decision.action, 'FALLBACK_VERIFIED_MODEL')
  assert.deepEqual(decision.blockingReasons, ['cause: GITHUB_OUTAGE'])
  assert.equal(decision.mayContinue, false)
})

test('with no fallback candidate the only outcome is a veto on new trades', () => {
  const decision = evaluateInterruption(assessment({ fallbackCandidate: null }))
  assert.equal(decision.action, 'VETO_NEW_TRADES')
})

test('an unverified candidate never becomes a fallback target; trades are vetoed instead', () => {
  const decision = evaluateInterruption(assessment({ fallbackCandidate: candidate({ verifiedEvidenceRef: null }) }))
  assert.equal(decision.action, 'VETO_NEW_TRADES')
  assert.ok(decision.blockingReasons.some(r => r.startsWith('fallback:')))
})

test('a candidate from an interrupted run never becomes a fallback target', () => {
  const decision = evaluateInterruption(assessment({ fallbackCandidate: candidate({ producedByInterruptedRun: true }) }))
  assert.equal(decision.action, 'VETO_NEW_TRADES')
  assert.ok(decision.blockingReasons.some(r => r.includes('interrupted run')))
})

test('unknown quota fails closed inside the interruption assessment', () => {
  const decision = evaluateInterruption(assessment({ quota: quota({ status: 'UNKNOWN', remainingMinutes: null }) }))
  assert.equal(decision.action, 'VETO_NEW_TRADES')
  assert.ok(decision.blockingReasons.some(r => r.startsWith('quota:')))
})

test('a missing manifest is reported rather than silently tolerated', () => {
  const decision = evaluateInterruption(assessment({ manifest: null }))
  assert.ok(decision.blockingReasons.some(r => r.includes('no checkpoint manifest')))
})

test('a lease still held across the interruption blocks continuation', () => {
  const decision = evaluateInterruption(assessment({ leaseState: 'HELD' }))
  assert.equal(decision.action, 'VETO_NEW_TRADES')
  assert.ok(decision.blockingReasons.some(r => r.startsWith('lease:')))
})

test('a released or revoked lease does not block on its own', () => {
  for (const leaseState of ['RELEASED', 'REVOKED', 'EXPIRED', 'UNHELD'] as const) {
    const decision = evaluateInterruption(assessment({ leaseState }))
    assert.ok(!decision.blockingReasons.some(r => r.startsWith('lease:')))
  }
})

test('every blocking reason is reported at once, not just the first', () => {
  const decision = evaluateInterruption(assessment({
    quota: quota({ status: 'EXHAUSTED', remainingMinutes: null }),
    clockSkew: skew({ skewMs: null }),
    manifest: manifest({ committedAt: null }),
    leaseState: 'HELD',
  }))
  assert.equal(decision.action, 'VETO_NEW_TRADES')
  for (const prefix of ['cause:', 'quota:', 'clock skew:', 'manifest:', 'lease:']) {
    assert.ok(decision.blockingReasons.some(r => r.startsWith(prefix)), `missing ${prefix}`)
  }
  assert.ok(decision.blockingReasons.length >= 5)
})

// --- snapshot ---------------------------------------------------------------------------------------

test('snapshot derives manifestIntact and pins every safety field', () => {
  const snapshot = buildInterruptionFallbackSnapshot({ generatedAt: '2026-12-24T20:00:00Z', assessment: assessment() })
  assert.equal(snapshot.generatedAt, '2026-12-24T20:00:00Z')
  assert.equal(snapshot.manifestIntact, true)
  assert.equal(snapshot.decision.action, 'FALLBACK_VERIFIED_MODEL')
  assert.equal(snapshot.recoveryPerformed, false)
  assert.equal(snapshot.realEgressAuthorized, false)
  assert.equal(snapshot.tradesVetoed, 0)
})

test('manifestIntact is derived, not declared', () => {
  const broken = buildInterruptionFallbackSnapshot({
    generatedAt: '2026-12-24T20:00:00Z',
    assessment: assessment({ manifest: manifest({ committedAt: null }) }),
  })
  assert.equal(broken.manifestIntact, false)
  const absent = buildInterruptionFallbackSnapshot({
    generatedAt: '2026-12-24T20:00:00Z',
    assessment: assessment({ manifest: null }),
  })
  assert.equal(absent.manifestIntact, false)
})

test('snapshot requires a generation time', () => {
  assert.throws(
    () => buildInterruptionFallbackSnapshot({ generatedAt: '', assessment: assessment() }),
    /requires a generation time/,
  )
})
