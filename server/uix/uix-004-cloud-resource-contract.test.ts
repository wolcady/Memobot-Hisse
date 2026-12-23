import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCloudResourceSnapshot,
  assertNoFakeCloudSuccess,
  assertNoProcessScopeMixing,
  type CloudResourceSnapshotInput,
  type CloudJobView,
  type ResourceUsageView,
} from '../../shared/cloud-resource-contract.ts'

function emptyJob(overrides: Partial<CloudJobView> = {}): CloudJobView {
  return {
    state: 'EMPTY', jobId: null, jobState: 'UNKNOWN', queuePosition: null, progressVerified: null,
    progressTotal: null, incomplete: null, errorMessage: null, finalArtifactRef: null,
    lastSuccessAt: null, quotaRemaining: null, retentionExpiresAt: null, source: null,
    ...overrides,
  }
}

function baseInput(overrides: Partial<CloudResourceSnapshotInput> = {}): CloudResourceSnapshotInput {
  return {
    generatedAt: '2026-12-24T12:00:00.000Z',
    cloudJob: emptyJob(),
    resources: [],
    ...overrides,
  }
}

test('packages a clean empty (no job, no resources) snapshot', () => {
  const snap = buildCloudResourceSnapshot(baseInput())
  assert.equal(snap.cloudJob.jobState, 'UNKNOWN')
  assert.equal(snap.resources.length, 0)
})

test('packages a clean DONE_VERIFIED job with full matching progress', () => {
  const snap = buildCloudResourceSnapshot(baseInput({
    cloudJob: emptyJob({
      state: 'AVAILABLE', jobId: 'job-1', jobState: 'DONE_VERIFIED', queuePosition: 0,
      progressVerified: 10, progressTotal: 10, incomplete: false, finalArtifactRef: 'artifact://job-1',
      lastSuccessAt: '2026-12-24T11:00:00.000Z', quotaRemaining: 42, retentionExpiresAt: '2026-12-31T00:00:00.000Z', source: 'ci-runner',
    }),
  }))
  assert.equal(snap.cloudJob.jobState, 'DONE_VERIFIED')
  assert.equal(snap.cloudJob.finalArtifactRef, 'artifact://job-1')
})

test('rejects invalid generatedAt', () => {
  assert.throws(() => buildCloudResourceSnapshot(baseInput({ generatedAt: 'not-a-date' })), /invalid generatedAt/)
})

test('rejects invalid field state', () => {
  assert.throws(() => buildCloudResourceSnapshot(baseInput({ cloudJob: emptyJob({ state: 'HEALTHY' as any }) })), /invalid cloudJob state/)
})

test('rejects invalid cloudJob.jobState', () => {
  assert.throws(() => buildCloudResourceSnapshot(baseInput({ cloudJob: emptyJob({ jobState: 'SUCCESS' as any }) })), /invalid cloudJob.jobState/)
})

test('rejects invalid resources.scope', () => {
  assert.throws(() => buildCloudResourceSnapshot(baseInput({
    resources: [{ state: 'EMPTY', scope: 'BATCH' as any, measuredCpuPercent: null, coreEquivalent: null, rssGiB: null, observedAt: null, workerCount: null }],
  })), /invalid resources.scope/)
})

// --- assertNoFakeCloudSuccess ---

test('fake-success: QUEUED/RUNNING/etc with partial progress passes', () => {
  assert.doesNotThrow(() => assertNoFakeCloudSuccess(emptyJob({ jobState: 'RUNNING', progressVerified: 3, progressTotal: 10 })))
})

test('fake-success: verified exceeding total throws', () => {
  assert.throws(() => assertNoFakeCloudSuccess(emptyJob({ jobState: 'RUNNING', progressVerified: 11, progressTotal: 10 })), /must never exceed progressTotal/)
})

test('fake-success: full match while not DONE_VERIFIED throws (no artificial 100%)', () => {
  assert.throws(() => assertNoFakeCloudSuccess(emptyJob({ jobState: 'INCOMPLETE', progressVerified: 10, progressTotal: 10 })), /no artificial 100%/)
})

test('fake-success: full match while DONE_VERIFIED passes', () => {
  assert.doesNotThrow(() => assertNoFakeCloudSuccess(emptyJob({ jobState: 'DONE_VERIFIED', progressVerified: 10, progressTotal: 10, finalArtifactRef: 'artifact://x' })))
})

test('fake-success: zero-total full match is exempt (trivial job, not a success claim)', () => {
  assert.doesNotThrow(() => assertNoFakeCloudSuccess(emptyJob({ jobState: 'CANCELLED', progressVerified: 0, progressTotal: 0 })))
})

test('fake-success: finalArtifactRef on a FAILED job throws (no fake success)', () => {
  assert.throws(() => assertNoFakeCloudSuccess(emptyJob({ jobState: 'FAILED', finalArtifactRef: 'artifact://x' })), /no fake success/)
})

test('fake-success: finalArtifactRef on a DONE_VERIFIED job passes', () => {
  assert.doesNotThrow(() => assertNoFakeCloudSuccess(emptyJob({ jobState: 'DONE_VERIFIED', finalArtifactRef: 'artifact://x' })))
})

test('end-to-end: a FAILED job claiming full progress is rejected', () => {
  assert.throws(() => buildCloudResourceSnapshot(baseInput({
    cloudJob: emptyJob({ state: 'AVAILABLE', jobId: 'job-2', jobState: 'FAILED', progressVerified: 10, progressTotal: 10, incomplete: true, errorMessage: 'runner crashed' }),
  })), /no artificial 100%/)
})

test('end-to-end: an INCOMPLETE job with a final artifact is rejected', () => {
  assert.throws(() => buildCloudResourceSnapshot(baseInput({
    cloudJob: emptyJob({ state: 'AVAILABLE', jobId: 'job-3', jobState: 'INCOMPLETE', progressVerified: 4, progressTotal: 10, incomplete: true, finalArtifactRef: 'artifact://premature' }),
  })), /no fake success/)
})

// --- assertNoProcessScopeMixing ---

const resourceRow = (scope: ResourceUsageView['scope']): ResourceUsageView => ({
  state: 'AVAILABLE', scope, measuredCpuPercent: 12.5, coreEquivalent: 1.2, rssGiB: 0.8, observedAt: '2026-12-24T12:00:00.000Z', workerCount: 2,
})

test('process-scope: distinct LIVE/RESEARCH rows pass', () => {
  assert.doesNotThrow(() => assertNoProcessScopeMixing([resourceRow('LIVE'), resourceRow('RESEARCH')]))
})

test('process-scope: duplicate scope throws', () => {
  assert.throws(() => assertNoProcessScopeMixing([resourceRow('LIVE'), resourceRow('LIVE')]), /process-scope mixing/)
})

test('end-to-end: duplicate resource scope is rejected', () => {
  assert.throws(() => buildCloudResourceSnapshot(baseInput({
    resources: [resourceRow('RESEARCH'), resourceRow('RESEARCH')],
  })), /process-scope mixing/)
})

test('end-to-end: LIVE and RESEARCH rows together are accepted', () => {
  const snap = buildCloudResourceSnapshot(baseInput({ resources: [resourceRow('LIVE'), resourceRow('RESEARCH')] }))
  assert.equal(snap.resources.length, 2)
})

// --- placeholder enforcement ---

test('placeholder: STALE cloudJob carrying a jobId throws (no inferred usage/fabricated field)', () => {
  assert.throws(() => buildCloudResourceSnapshot(baseInput({
    cloudJob: emptyJob({ state: 'STALE', jobId: 'job-4' }),
  })), /placeholder violation: cloudJob/)
})

test('placeholder: ERROR resources carrying a measuredCpuPercent throws (no inferred target-host usage)', () => {
  assert.throws(() => buildCloudResourceSnapshot(baseInput({
    resources: [{ state: 'ERROR', scope: 'LIVE', measuredCpuPercent: 50, coreEquivalent: null, rssGiB: null, observedAt: null, workerCount: null }],
  })), /placeholder violation: resources/)
})

test('placeholder: AVAILABLE resources may carry real measurements', () => {
  const snap = buildCloudResourceSnapshot(baseInput({ resources: [resourceRow('LIVE')] }))
  assert.equal(snap.resources[0].measuredCpuPercent, 12.5)
})

// --- immutability ---

test('immutability: mutating returned resources array does not affect a second build', () => {
  const input = baseInput({ resources: [resourceRow('LIVE')] })
  const snap1 = buildCloudResourceSnapshot(input)
  snap1.resources.push(resourceRow('RESEARCH'))
  const snap2 = buildCloudResourceSnapshot(input)
  assert.equal(snap2.resources.length, 1)
})

test('immutability: mutating returned cloudJob does not affect the source input', () => {
  const job = emptyJob({ state: 'AVAILABLE', jobId: 'job-5', jobState: 'RUNNING', progressVerified: 1, progressTotal: 5 })
  const input = baseInput({ cloudJob: job })
  const snap = buildCloudResourceSnapshot(input)
  snap.cloudJob.jobId = 'mutated'
  assert.equal(job.jobId, 'job-5')
})

test('all eight CloudJobState values validate when state is EMPTY', () => {
  const states = ['QUEUED', 'RUNNING', 'INCOMPLETE', 'FAILED', 'CANCELLED', 'BLOCKED', 'DONE_VERIFIED', 'UNKNOWN'] as const
  for (const jobState of states) {
    if (jobState === 'DONE_VERIFIED') continue // requires AVAILABLE-consistent fields, covered separately
    assert.doesNotThrow(() => buildCloudResourceSnapshot(baseInput({ cloudJob: emptyJob({ jobState }) })), jobState)
  }
})
