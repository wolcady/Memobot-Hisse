import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  transferPerformed,
  researchAuthorized,
  modelActivated,
  evaluateResearchInputAdmission,
  assertResearchInputAdmitted,
  assertModelCandidatePublishable,
  buildCloudDataAdmissionSnapshot,
  type ResearchInputRequest,
  type SourceRightsVerdict,
  type SourceOperation,
  type EgressSurface,
} from '../../shared/cloud-data-admission-contract.ts'

const DIGEST = 'a'.repeat(64)
const NOW = '2026-12-25T00:00:00.000Z'
const LATER = '2027-06-01T00:00:00.000Z'

const OPERATIONS: readonly SourceOperation[] = ['ACQUIRE', 'RETAIN', 'CLOUD', 'REDISTRIBUTE']

function rights(sourceId: string, overrides: Partial<SourceRightsVerdict> = {}): SourceRightsVerdict[] {
  return OPERATIONS.map((operation) => ({
    sourceId,
    operation,
    verdict: 'ALLOW' as const,
    evidenceRef: 'SOURCE_REGISTER#' + sourceId,
    expiresAt: LATER,
    ...overrides,
  }))
}

function synthetic(overrides: Partial<ResearchInputRequest> = {}): ResearchInputRequest {
  return {
    origin: 'GENERATED_SYNTHETIC',
    contentClass: 'SYNTHETIC_FIXTURE',
    tradeDataClass: null,
    identity: { datasetId: null, engineId: null, sourceIds: [], payloadDigest: null, registerState: 'ABSENT' },
    rights: [],
    zeroCostVerified: true,
    approvalRef: null,
    asOf: NOW,
    ...overrides,
  }
}

function derived(overrides: Partial<ResearchInputRequest> = {}): ResearchInputRequest {
  return {
    origin: 'PROVIDER_DERIVED_AGGREGATE',
    contentClass: 'PERMITTED_AGGREGATE',
    tradeDataClass: null,
    identity: {
      datasetId: 'DS-001',
      engineId: 'BIST',
      sourceIds: ['SRC-BLS'],
      payloadDigest: DIGEST,
      registerState: 'REGISTERED',
    },
    rights: rights('SRC-BLS'),
    zeroCostVerified: true,
    approvalRef: null,
    asOf: NOW,
    ...overrides,
  }
}

// --- sabit bayraklar -------------------------------------------------------

test('module never transfers, authorizes research or activates a model', () => {
  assert.equal(transferPerformed, false)
  assert.equal(researchAuthorized, false)
  assert.equal(modelActivated, false)
  const snapshot = buildCloudDataAdmissionSnapshot({ requests: [synthetic()] })
  assert.equal(snapshot.transferPerformed, false)
  assert.equal(snapshot.researchAuthorized, false)
  assert.equal(snapshot.modelActivated, false)
})

// --- sentetik köken --------------------------------------------------------

test('generated synthetic fixture and result are admitted', () => {
  assert.deepEqual(evaluateResearchInputAdmission(synthetic()), { admitted: true, reason: null })
  assert.deepEqual(
    evaluateResearchInputAdmission(synthetic({ contentClass: 'SYNTHETIC_RESULT' })),
    { admitted: true, reason: null },
  )
})

test('synthetic input may not carry provider or dataset identity', () => {
  const withSource = synthetic({
    identity: { datasetId: null, engineId: null, sourceIds: ['SRC-BLS'], payloadDigest: null, registerState: 'ABSENT' },
  })
  assert.deepEqual(evaluateResearchInputAdmission(withSource), { admitted: false, reason: 'BLOCKED_SECURITY' })

  const withDataset = synthetic({
    identity: { datasetId: 'DS-001', engineId: null, sourceIds: [], payloadDigest: null, registerState: 'ABSENT' },
  })
  assert.deepEqual(evaluateResearchInputAdmission(withDataset), { admitted: false, reason: 'BLOCKED_SECURITY' })
})

test('provider-derived data relabelled as synthetic is refused', () => {
  // Sınıf sentetik, köken sentetik, ama izinli toplulaştırma sınıfı taşıyor: etiket uyuşmuyor.
  const mislabelled = synthetic({ contentClass: 'PERMITTED_AGGREGATE' })
  assert.deepEqual(evaluateResearchInputAdmission(mislabelled), { admitted: false, reason: 'BLOCKED_SECURITY' })
})

// --- sağlayıcıdan türemiş köken --------------------------------------------

test('provider-derived aggregate with full rights is admitted', () => {
  assert.deepEqual(evaluateResearchInputAdmission(derived()), { admitted: true, reason: null })
})

test('multi-source lineage is refused pending the CLD-004 manifest', () => {
  const multi = derived({
    identity: { ...derived().identity, sourceIds: ['SRC-BLS', 'SRC-BEA'] },
    rights: [...rights('SRC-BLS'), ...rights('SRC-BEA')],
  })
  assert.deepEqual(evaluateResearchInputAdmission(multi), { admitted: false, reason: 'BLOCKED_SECURITY' })
})

test('derived input requires dataset, engine and a sha256 payload digest', () => {
  for (const identity of [
    { ...derived().identity, datasetId: null },
    { ...derived().identity, datasetId: '   ' },
    { ...derived().identity, engineId: null },
    { ...derived().identity, payloadDigest: null },
    { ...derived().identity, payloadDigest: 'not-a-digest' },
    { ...derived().identity, payloadDigest: 'A'.repeat(64) },
    { ...derived().identity, sourceIds: [] },
    { ...derived().identity, sourceIds: ['  '] },
  ]) {
    assert.deepEqual(
      evaluateResearchInputAdmission(derived({ identity })),
      { admitted: false, reason: 'BLOCKED_SECURITY' },
      JSON.stringify(identity),
    )
  }
})

test('dataset register must be REGISTERED, CI_PASSED or DONE', () => {
  for (const registerState of ['REGISTERED', 'CI_PASSED', 'DONE'] as const) {
    assert.equal(
      evaluateResearchInputAdmission(derived({ identity: { ...derived().identity, registerState } })).admitted,
      true,
      registerState,
    )
  }
  for (const registerState of ['PENDING', 'ABSENT'] as const) {
    assert.deepEqual(
      evaluateResearchInputAdmission(derived({ identity: { ...derived().identity, registerState } })),
      { admitted: false, reason: 'BLOCKED_LICENSE' },
      registerState,
    )
  }
})

// --- işlem-başına haklar ---------------------------------------------------

test('every one of the four operations must be ALLOW on its own', () => {
  for (const missing of OPERATIONS) {
    const partial = rights('SRC-BLS').filter((r) => r.operation !== missing)
    assert.deepEqual(
      evaluateResearchInputAdmission(derived({ rights: partial })),
      { admitted: false, reason: 'BLOCKED_LICENSE' },
      'missing ' + missing,
    )
  }
})

test('DENY and UNKNOWN verdicts both block; unknown rights are not rights', () => {
  for (const verdict of ['DENY', 'UNKNOWN'] as const) {
    const rows = rights('SRC-BLS').map((r) => (r.operation === 'REDISTRIBUTE' ? { ...r, verdict } : r))
    assert.deepEqual(
      evaluateResearchInputAdmission(derived({ rights: rows })),
      { admitted: false, reason: 'BLOCKED_LICENSE' },
      verdict,
    )
  }
})

test('an ALLOW without evidence or with a passed expiry is not an ALLOW', () => {
  const noEvidence = rights('SRC-BLS').map((r) => (r.operation === 'CLOUD' ? { ...r, evidenceRef: null } : r))
  assert.deepEqual(
    evaluateResearchInputAdmission(derived({ rights: noEvidence })),
    { admitted: false, reason: 'BLOCKED_LICENSE' },
  )

  const expired = rights('SRC-BLS').map((r) =>
    r.operation === 'CLOUD' ? { ...r, expiresAt: '2026-01-01T00:00:00.000Z' } : r)
  assert.deepEqual(
    evaluateResearchInputAdmission(derived({ rights: expired })),
    { admitted: false, reason: 'BLOCKED_LICENSE' },
  )

  const noExpiry = rights('SRC-BLS').map((r) => (r.operation === 'CLOUD' ? { ...r, expiresAt: null } : r))
  assert.deepEqual(
    evaluateResearchInputAdmission(derived({ rights: noExpiry })),
    { admitted: false, reason: 'BLOCKED_LICENSE' },
  )
})

test("another source's rights cannot admit this input", () => {
  const foreign = [...rights('SRC-BLS'), ...rights('SRC-OTHER')]
  assert.deepEqual(
    evaluateResearchInputAdmission(derived({ rights: foreign })),
    { admitted: false, reason: 'BLOCKED_SECURITY' },
  )
})

// --- maliyet, onay ve özel veri --------------------------------------------

test('an unverified free path blocks rather than falling back to a paid one', () => {
  assert.deepEqual(
    evaluateResearchInputAdmission(derived({ zeroCostVerified: false })),
    { admitted: false, reason: 'BLOCKED_FREE_DATA' },
  )
})

test('an approval reference is refused while SEC-006 approves no publication', () => {
  assert.deepEqual(
    evaluateResearchInputAdmission(derived({ approvalRef: 'PUB-1' })),
    { admitted: false, reason: 'BLOCKED_APPROVAL' },
  )
  assert.deepEqual(
    evaluateResearchInputAdmission(synthetic({ approvalRef: 'PUB-1' })),
    { admitted: false, reason: 'BLOCKED_APPROVAL' },
  )
})

test('private, unclassified and realised trade data are blocked before any rights question', () => {
  for (const contentClass of
    ['PRIVATE_ACCOUNT', 'PRIVATE_TRADES', 'CREDENTIAL', 'RUNTIME_CONFIG', 'DATABASE', 'BACKUP', 'RAW_MARKET_DATA', 'UNKNOWN'] as const) {
    assert.deepEqual(
      evaluateResearchInputAdmission(derived({ contentClass })),
      { admitted: false, reason: 'BLOCKED_PRIVATE_DATA' },
      contentClass,
    )
  }
  for (const tradeDataClass of ['REAL', 'PAPER', 'UNKNOWN'] as const) {
    assert.deepEqual(
      evaluateResearchInputAdmission(derived({ tradeDataClass })),
      { admitted: false, reason: 'BLOCKED_PRIVATE_DATA' },
      tradeDataClass,
    )
  }
})

test('simulated and indicative trade data may pass under an allowed class', () => {
  for (const tradeDataClass of ['SIMULATED', 'INDICATIVE'] as const) {
    assert.equal(evaluateResearchInputAdmission(derived({ tradeDataClass })).admitted, true, tradeDataClass)
  }
})

test('an unrecognised origin or an unparseable asOf is refused', () => {
  assert.deepEqual(
    evaluateResearchInputAdmission(derived({ origin: 'SOMETHING_ELSE' as never })),
    { admitted: false, reason: 'BLOCKED_SECURITY' },
  )
  assert.deepEqual(
    evaluateResearchInputAdmission(derived({ asOf: 'not-a-time' })),
    { admitted: false, reason: 'BLOCKED_SECURITY' },
  )
})

test('assertResearchInputAdmitted is fail-closed and names the reason', () => {
  assert.doesNotThrow(() => assertResearchInputAdmitted(derived()))
  assert.throws(
    () => assertResearchInputAdmitted(derived({ zeroCostVerified: false })),
    /BLOCKED_FREE_DATA/,
  )
})

// --- model adayı yayını ----------------------------------------------------

test('a model candidate needs its digest and verification record', () => {
  const base = {
    surface: 'ARTIFACT' as EgressSurface,
    contentClass: 'VERIFIED_MODEL_CANDIDATE' as const,
    artifactDigest: DIGEST,
    verificationEvidenceRef: 'LRN-004#cmp-1',
    activationRequested: false,
  }
  assert.doesNotThrow(() => assertModelCandidatePublishable(base))
  assert.throws(() => assertModelCandidatePublishable({ ...base, artifactDigest: null }), /sha256/)
  assert.throws(() => assertModelCandidatePublishable({ ...base, artifactDigest: 'short' }), /sha256/)
  assert.throws(() => assertModelCandidatePublishable({ ...base, verificationEvidenceRef: null }), /verification/)
  assert.throws(() => assertModelCandidatePublishable({ ...base, verificationEvidenceRef: '  ' }), /verification/)
  assert.throws(
    () => assertModelCandidatePublishable({ ...base, contentClass: 'SYNTHETIC_RESULT' }),
    /VERIFIED_MODEL_CANDIDATE/,
  )
})

test('publishing is not activation', () => {
  assert.throws(
    () => assertModelCandidatePublishable({
      surface: 'ARTIFACT',
      contentClass: 'VERIFIED_MODEL_CANDIDATE',
      artifactDigest: DIGEST,
      verificationEvidenceRef: 'LRN-004#cmp-1',
      activationRequested: true,
    }),
    /not activation/,
  )
})

test('a verified model candidate is publishable on each of the seven surfaces', () => {
  for (const surface of
    ['REPOSITORY', 'RUNNER_INPUT', 'LOG', 'CACHE', 'CHECKPOINT', 'ARTIFACT', 'RELEASE'] as const) {
    assert.doesNotThrow(() => assertModelCandidatePublishable({
      surface,
      contentClass: 'VERIFIED_MODEL_CANDIDATE',
      artifactDigest: DIGEST,
      verificationEvidenceRef: 'LRN-004#cmp-1',
      activationRequested: false,
    }), surface)
  }
  assert.throws(() => assertModelCandidatePublishable({
    surface: 'EMAIL' as EgressSurface,
    contentClass: 'VERIFIED_MODEL_CANDIDATE',
    artifactDigest: DIGEST,
    verificationEvidenceRef: 'LRN-004#cmp-1',
    activationRequested: false,
  }), /BLOCKED_SECURITY/)
})

// --- özet ------------------------------------------------------------------

test('the snapshot counts admissions and records every refusal reason', () => {
  const snapshot = buildCloudDataAdmissionSnapshot({
    requests: [
      synthetic(),
      derived(),
      derived({ zeroCostVerified: false }),
      derived({ contentClass: 'PRIVATE_TRADES' }),
      derived({ identity: { ...derived().identity, registerState: 'ABSENT' } }),
    ],
  })
  assert.equal(snapshot.admittedInputs, 2)
  assert.deepEqual([...snapshot.refusals], ['BLOCKED_FREE_DATA', 'BLOCKED_PRIVATE_DATA', 'BLOCKED_LICENSE'])
})
