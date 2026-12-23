/**
 * V6-UIX-004 — Cloud job status and host/Hisse resource telemetry (Phase 20, V6-UIX). Fourth task
 * of the phase.
 *
 * Master Plan V1.1 p.39 names this task "Bulut Optimizasyonu". V6-UXF-003
 * (docs/v6/UXF-003-CONTROL-CENTER.md) already defines and targets this task with its two
 * remaining field groups (control-center-contract.ts covered the other eight for V6-UIX-001):
 *  - "cloud" -- "Actual run ID/status, queue, verified progress/total, incomplete, error,
 *    artifact/last success, quota/retention; no fake success or paid fallback."
 *  - "resources" -- "Host versus Hisse process tree and live/research distinction, measured CPU %,
 *    core equivalent, RSS GiB, timestamp, workers; no inferred target-host usage."
 * docs/v6/UXF-004-QUANT-LAB.md fixes the cloud job lifecycle this module packages: "Future states
 * QUEUED/RUNNING/INCOMPLETE/FAILED/CANCELLED/BLOCKED/DONE_VERIFIED/UNKNOWN distinct; progress only
 * verified completed/expected work, no artificial 100% [...] No model candidate from incomplete or
 * failed." V6-XPH-0019 ("Parçalı bulut sonuçlarının UI ve rapor görünümü", MEDIUM, non-blocking,
 * already targets V6-UIX-004) states the same acceptance in its own words: "Gerçek progress,
 * checkpoint, profil, retry, incomplete/failed; nihai başarı yalnız tam sonuç." This module is the
 * concrete mechanism for that acceptance; V6-XPH-0019 itself is left OPEN (its retest_plan also
 * names V6-REP-002, so closing it is not this task's call alone).
 *
 * This module only packages and validates those already-specified fields into one immutable
 * snapshot; it computes no job progress, CPU/RSS measurement, or quota value of its own. It never
 * dispatches, cancels, or polls a real cloud job, and never starts a local collector.
 *
 * Hard invariants, each traceable to the field groups' own text:
 *  - `assertNoFakeCloudSuccess`: "no fake success" / "no artificial 100%" / "final success only on
 *    complete result" -- a job can only report `progressVerified === progressTotal` while in state
 *    DONE_VERIFIED, and only a DONE_VERIFIED job may carry a `finalArtifactRef`. Verified progress
 *    may never exceed the verified total.
 *  - `assertNoProcessScopeMixing`: "Host versus Hisse process tree and live/research distinction"
 *    -- LIVE and RESEARCH process-tree rows are kept separate; a scope may never be duplicated or
 *    merged into one aggregate reading (same pattern as every other V6-UIX task's cross-X guard).
 *  - `assertNoPlaceholderForUnknownField` (reused from V6-UIX-001's control-center-contract.ts):
 *    a field whose state is not AVAILABLE/EMPTY/DEMO carries null, never a fabricated number --
 *    "no inferred target-host usage" reduces to exactly this rule for the resources card.
 *
 * Pure, in-memory, no filesystem/network/process call. No runtime wiring, no order, no risk-gate
 * change, no activation, no resource allocation, no new local collector, no paid fallback. No new
 * repository dependency.
 */

import { type FieldState, assertNoPlaceholderForUnknownField } from './control-center-contract.ts'

export { type FieldState, assertNoPlaceholderForUnknownField }

/** UXF-004's own fixed cloud job lifecycle; "distinct" states, never inferred or merged. */
export type CloudJobState = 'QUEUED' | 'RUNNING' | 'INCOMPLETE' | 'FAILED' | 'CANCELLED' | 'BLOCKED' | 'DONE_VERIFIED' | 'UNKNOWN'

const cloudJobStates: readonly CloudJobState[] = ['QUEUED', 'RUNNING', 'INCOMPLETE', 'FAILED', 'CANCELLED', 'BLOCKED', 'DONE_VERIFIED', 'UNKNOWN']

/** "Host versus Hisse process tree and live/research distinction." */
export type ProcessScope = 'LIVE' | 'RESEARCH'

function assertState(state: unknown, label: string): void {
  const validStates: readonly FieldState[] = ['LOADING', 'EMPTY', 'UNKNOWN', 'STALE', 'ERROR', 'DISABLED', 'DEMO', 'AVAILABLE']
  if (typeof state !== 'string' || !validStates.includes(state as FieldState)) throw new Error(`invalid ${label} state`)
}

export interface CloudJobView {
  state: FieldState
  jobId: string | null
  jobState: CloudJobState
  queuePosition: number | null
  progressVerified: number | null
  progressTotal: number | null
  incomplete: boolean | null
  errorMessage: string | null
  /** Only ever non-null when jobState === 'DONE_VERIFIED'. See `assertNoFakeCloudSuccess`. */
  finalArtifactRef: string | null
  lastSuccessAt: string | null
  quotaRemaining: number | null
  retentionExpiresAt: string | null
  source: string | null
}

export interface ResourceUsageView {
  state: FieldState
  scope: ProcessScope
  measuredCpuPercent: number | null
  coreEquivalent: number | null
  rssGiB: number | null
  observedAt: string | null
  workerCount: number | null
}

export interface CloudResourceSnapshot {
  generatedAt: string
  cloudJob: CloudJobView
  resources: ResourceUsageView[]
}

export type CloudResourceSnapshotInput = Omit<CloudResourceSnapshot, 'generatedAt'> & { generatedAt: string }

/**
 * "No fake success" / "no artificial 100%" / "final success only on complete result": verified
 * progress may never exceed the verified total, a non-zero full match is only legitimate while the
 * job is DONE_VERIFIED, and a final artifact reference may only exist for a DONE_VERIFIED job --
 * "no model candidate from incomplete or failed" made concrete at the artifact-reference level.
 */
export function assertNoFakeCloudSuccess(job: CloudJobView): void {
  if (job.progressVerified !== null && job.progressTotal !== null) {
    if (job.progressVerified > job.progressTotal) {
      throw new Error('cloud job: progressVerified must never exceed progressTotal')
    }
    if (job.progressVerified === job.progressTotal && job.progressTotal > 0 && job.jobState !== 'DONE_VERIFIED') {
      throw new Error('cloud job: full progress is only valid while jobState is DONE_VERIFIED (no artificial 100%)')
    }
  }
  if (job.finalArtifactRef !== null && job.jobState !== 'DONE_VERIFIED') {
    throw new Error('cloud job: finalArtifactRef must be null unless jobState is DONE_VERIFIED (no fake success)')
  }
}

/**
 * "Host versus Hisse process tree and live/research distinction": LIVE and RESEARCH scopes are
 * never duplicated or merged into one row -- the resources-card counterpart of every other V6-UIX
 * task's cross-X mixing guard.
 */
export function assertNoProcessScopeMixing(resources: ResourceUsageView[]): void {
  const seen = new Set<ProcessScope>()
  for (const r of resources) {
    if (seen.has(r.scope)) throw new Error(`process-scope mixing: duplicate resources record for ${r.scope}`)
    seen.add(r.scope)
  }
}

function validateCloudJob(v: CloudJobView): void {
  assertState(v.state, 'cloudJob')
  if (!cloudJobStates.includes(v.jobState)) throw new Error('invalid cloudJob.jobState')
  assertNoPlaceholderForUnknownField('cloudJob', v.state, [
    v.jobId, v.queuePosition, v.progressVerified, v.progressTotal, v.incomplete,
    v.errorMessage, v.finalArtifactRef, v.lastSuccessAt, v.quotaRemaining, v.retentionExpiresAt,
  ])
  assertNoFakeCloudSuccess(v)
}

function validateResourceUsage(v: ResourceUsageView): void {
  assertState(v.state, 'resources')
  if (v.scope !== 'LIVE' && v.scope !== 'RESEARCH') throw new Error('invalid resources.scope')
  assertNoPlaceholderForUnknownField('resources', v.state, [v.measuredCpuPercent, v.coreEquivalent, v.rssGiB, v.observedAt, v.workerCount])
}

/**
 * Packages the "cloud" and "resources" field groups UXF-003 targets at V6-UIX-004 into one
 * immutable snapshot. Pure validation and packaging only -- never computes a job's progress, a
 * CPU/RSS measurement, or a quota value itself. Throws on the first structural, fake-success, or
 * process-scope-mixing violation.
 */
export function buildCloudResourceSnapshot(input: CloudResourceSnapshotInput): CloudResourceSnapshot {
  if (typeof input.generatedAt !== 'string' || Number.isNaN(Date.parse(input.generatedAt))) {
    throw new Error('invalid generatedAt')
  }
  if (!Array.isArray(input.resources)) throw new Error('invalid resources')

  validateCloudJob(input.cloudJob)
  input.resources.forEach(validateResourceUsage)
  assertNoProcessScopeMixing(input.resources)

  return {
    generatedAt: input.generatedAt,
    cloudJob: { ...input.cloudJob },
    resources: input.resources.map(r => ({ ...r })),
  }
}
