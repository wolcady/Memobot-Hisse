import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  RUNNER_REFERENCE, HARD_LIMIT_MINUTES, TARGET_TIMEOUT_MIN_MINUTES, TARGET_TIMEOUT_MAX_MINUTES,
  optimizationApplied, dynamicVramApproved, paidRunnerApproved,
  assertRunnerCapacityMeasured, assertHardLimitIsNotATarget, assertDurationEstimateComplete,
  assertSoftDeadlineLeavesUploadReserve, assertLeaseAtomic, assertLeaseHistoryConsistent,
  assertQuotaFailClosed, assertGuardsEnforced, assertWorkerBudgetBounded, assertQueueAgeBounded,
  assertNoDynamicVramBorrowing, assertNoAutomaticHeavyLocalFallback,
  evaluateJobAdmission, buildResourceOptimizationSnapshot,
  type RunnerPreflight, type TimeBudget, type Lease, type LeaseState, type QuotaView,
  type Guard, type WorkerBudgetView, type QueueItemView, type VramRequest,
  type FallbackDecision, type JobAdmissionInput,
} from '../../shared/resource-optimization-contract.ts'
import { type ResourceMeasurement, type ResourceMetricId } from '../../shared/host-measurement-contract.ts'

// --- fixtures ---------------------------------------------------------------------------------

function runnerMetric(metric: ResourceMetricId, value: number, overrides: Partial<ResourceMeasurement> = {}): ResourceMeasurement {
  return { metric, status: 'MEASURED', value, source: 'CI_RUNNER', observedAt: '2026-12-24T18:00:00Z', ...overrides }
}

function preflight(overrides: Partial<RunnerPreflight> = {}): RunnerPreflight {
  return {
    runnerClass: 'PUBLIC_X64_LINUX',
    cpu: runnerMetric('CPU_P95_PERCENT', 4),
    ram: runnerMetric('TOTAL_RAM_GIB', 16),
    disk: runnerMetric('HOT_DISK_GB', 14),
    imageOverheadGB: runnerMetric('HOT_DISK_GB', 2),
    ...overrides,
  }
}

function budget(overrides: Partial<TimeBudget> = {}): TimeBudget {
  return {
    jobTimeoutMinutes: 90,
    softDeadlineMinutes: 75,
    uploadReserve: runnerMetric('HOT_DISK_GB', 10),
    estimates: [
      { phase: 'INIT', minutes: 5, uncertaintyMinutes: 1 },
      { phase: 'DATA', minutes: 15, uncertaintyMinutes: 3 },
      { phase: 'COMPUTE', minutes: 35, uncertaintyMinutes: 5 },
      { phase: 'CHECKPOINT', minutes: 4, uncertaintyMinutes: 1 },
      { phase: 'UPLOAD', minutes: 5, uncertaintyMinutes: 1 },
    ],
    ...overrides,
  }
}

function quota(overrides: Partial<QuotaView> = {}): QuotaView {
  return { status: 'WITHIN_QUOTA', remainingMinutes: 500, observedAt: '2026-12-24T18:00:00Z', ...overrides }
}

function guards(overrides: readonly Partial<Guard>[] = []): Guard[] {
  const base: Guard[] = [
    { id: 'TIMEOUT', state: 'ENFORCED', threshold: 90, evidenceRef: 'ci://timeout' },
    { id: 'OOM', state: 'ENFORCED', threshold: 15, evidenceRef: 'ci://oom' },
    { id: 'DISK', state: 'ENFORCED', threshold: 12, evidenceRef: 'ci://disk' },
  ]
  return base.map((guard, index) => ({ ...guard, ...(overrides[index] ?? {}) }))
}

function workers(overrides: Partial<WorkerBudgetView>[] = []): WorkerBudgetView[] {
  const base: WorkerBudgetView[] = [
    { scope: 'LIVE', heavyWorkers: 1, nativeThreadLimit: 8, ownerProcess: 'hisse-live' },
    { scope: 'RESEARCH', heavyWorkers: 2, nativeThreadLimit: 16, ownerProcess: 'hisse-research' },
  ]
  return base.map((view, index) => ({ ...view, ...(overrides[index] ?? {}) }))
}

function admissionInput(overrides: Partial<JobAdmissionInput> = {}): JobAdmissionInput {
  return {
    preflight: preflight(),
    budget: budget(),
    quota: quota(),
    guards: guards(),
    leases: [{ resource: 'GPU_VRAM', state: 'HELD', holder: 'hisse', acquiredAt: '2026-12-24T18:00:00Z', expiresAt: '2026-12-24T19:00:00Z' }],
    workers: workers(),
    ...overrides,
  }
}

// --- sabitler ---------------------------------------------------------------------------------

test('safety flags are hardcoded and cannot be overridden', () => {
  assert.equal(optimizationApplied, false)
  assert.equal(dynamicVramApproved, false)
  assert.equal(paidRunnerApproved, false)
})

test('protocol constants match CLOUD_BACKTEST_PROTOCOL.md', () => {
  assert.equal(HARD_LIMIT_MINUTES, 360)
  assert.equal(TARGET_TIMEOUT_MIN_MINUTES, 60)
  assert.equal(TARGET_TIMEOUT_MAX_MINUTES, 120)
  assert.equal(RUNNER_REFERENCE.PUBLIC_X64_LINUX.vcpu, 4)
  assert.equal(RUNNER_REFERENCE.PUBLIC_X64_LINUX.ramGiB, 16)
  assert.equal(RUNNER_REFERENCE.PRIVATE_X64_LINUX.vcpu, 2)
  assert.equal(RUNNER_REFERENCE.PRIVATE_X64_LINUX.ramGiB, 8)
  assert.equal(RUNNER_REFERENCE.PUBLIC_X64_LINUX.diskGB, 14)
  assert.equal(RUNNER_REFERENCE.PRIVATE_X64_LINUX.diskGB, 14)
  assert.equal(RUNNER_REFERENCE.PUBLIC_X64_LINUX.gpu, false)
  assert.equal(RUNNER_REFERENCE.PRIVATE_X64_LINUX.gpu, false)
})

test('runner reference is frozen so a caller cannot rewrite the documented capacity', () => {
  assert.throws(() => {
    ;(RUNNER_REFERENCE as unknown as Record<string, unknown>).PUBLIC_X64_LINUX = { vcpu: 64 }
  })
})

// --- V6-XPH-0016: runner preflight -------------------------------------------------------------

test('a fully measured CI runner preflight is accepted', () => {
  assert.doesNotThrow(() => assertRunnerCapacityMeasured(preflight()))
})

test('UNKNOWN runner class cannot be accepted', () => {
  assert.throws(() => assertRunnerCapacityMeasured(preflight({ runnerClass: 'UNKNOWN' })), /runner class UNKNOWN/)
})

test('each of cpu, ram, disk and image overhead must be measured', () => {
  for (const key of ['cpu', 'ram', 'disk', 'imageOverheadGB'] as const) {
    const broken = preflight({ [key]: { metric: 'TOTAL_RAM_GIB', status: 'UNKNOWN', value: null, source: 'CI_RUNNER', observedAt: null } } as Partial<RunnerPreflight>)
    assert.throws(() => assertRunnerCapacityMeasured(broken), new RegExp(`runner ${key} not measured`))
  }
})

test('the documented reference is not a measurement: SYNTHETIC source is refused', () => {
  const broken = preflight({ cpu: runnerMetric('CPU_P95_PERCENT', 4, { source: 'SYNTHETIC' }) })
  assert.throws(() => assertRunnerCapacityMeasured(broken), /is not a runner measurement/)
})

test('a target-host measurement never satisfies a runner preflight', () => {
  const broken = preflight({ ram: runnerMetric('TOTAL_RAM_GIB', 32, { source: 'TARGET_HOST' }) })
  assert.throws(() => assertRunnerCapacityMeasured(broken), /source TARGET_HOST is not a runner measurement/)
})

test('a measured runner metric may not carry a null value', () => {
  const broken = preflight({ disk: { metric: 'HOT_DISK_GB', status: 'MEASURED', value: null, source: 'CI_RUNNER', observedAt: '2026-12-24T18:00:00Z' } })
  assert.throws(() => assertRunnerCapacityMeasured(broken))
})

// --- V6-XPH-0016: süre bütçesi -----------------------------------------------------------------

test('a job timeout inside the 60-120 minute window is accepted', () => {
  assert.doesNotThrow(() => assertHardLimitIsNotATarget(budget()))
  assert.doesNotThrow(() => assertHardLimitIsNotATarget(budget({ jobTimeoutMinutes: 60, softDeadlineMinutes: 45 })))
  assert.doesNotThrow(() => assertHardLimitIsNotATarget(budget({ jobTimeoutMinutes: 120 })))
})

test('the 6 hour hard limit is not a target and may never be reached', () => {
  assert.throws(() => assertHardLimitIsNotATarget(budget({ jobTimeoutMinutes: HARD_LIMIT_MINUTES })), /hard limit/)
  assert.throws(() => assertHardLimitIsNotATarget(budget({ jobTimeoutMinutes: HARD_LIMIT_MINUTES + 1 })), /hard limit/)
})

test('a job timeout outside the target window is refused in both directions', () => {
  assert.throws(() => assertHardLimitIsNotATarget(budget({ jobTimeoutMinutes: 121 })), /exceeds the 60-120 minute target/)
  assert.throws(() => assertHardLimitIsNotATarget(budget({ jobTimeoutMinutes: 59 })), /below the 60-120 minute target/)
})

test('a non-positive job timeout is refused', () => {
  assert.throws(() => assertHardLimitIsNotATarget(budget({ jobTimeoutMinutes: 0 })), /positive number of minutes/)
  assert.throws(() => assertHardLimitIsNotATarget(budget({ jobTimeoutMinutes: Number.NaN })), /positive number of minutes/)
})

test('all five duration phases are required', () => {
  assert.doesNotThrow(() => assertDurationEstimateComplete(budget()))
  for (const phase of ['INIT', 'DATA', 'COMPUTE', 'CHECKPOINT', 'UPLOAD'] as const) {
    const estimates = budget().estimates.filter(e => e.phase !== phase)
    assert.throws(() => assertDurationEstimateComplete(budget({ estimates })), new RegExp(`missing phase ${phase}`))
  }
})

test('a duplicate duration phase is refused', () => {
  const estimates = [...budget().estimates, { phase: 'COMPUTE' as const, minutes: 10, uncertaintyMinutes: 1 }]
  assert.throws(() => assertDurationEstimateComplete(budget({ estimates })), /duplicate duration phase COMPUTE/)
})

test('every duration phase must carry an uncertainty margin', () => {
  const estimates = budget().estimates.map(e => (e.phase === 'DATA' ? { ...e, uncertaintyMinutes: Number.NaN } : e))
  assert.throws(() => assertDurationEstimateComplete(budget({ estimates })), /carries no uncertainty margin/)
})

test('a negative phase estimate is refused', () => {
  const estimates = budget().estimates.map(e => (e.phase === 'INIT' ? { ...e, minutes: -1 } : e))
  assert.throws(() => assertDurationEstimateComplete(budget({ estimates })), /invalid estimate/)
})

// --- V6-XPH-0016: soft deadline ve upload rezervi ------------------------------------------------

test('a measured upload reserve that fits before the timeout is accepted', () => {
  assert.doesNotThrow(() => assertSoftDeadlineLeavesUploadReserve(budget()))
})

test('an unmeasured upload reserve blocks admission', () => {
  const unmeasured: ResourceMeasurement = { metric: 'HOT_DISK_GB', status: 'UNKNOWN', value: null, source: 'CI_RUNNER', observedAt: null }
  assert.throws(() => assertSoftDeadlineLeavesUploadReserve(budget({ uploadReserve: unmeasured })), /not measured/)
})

test('the soft deadline must leave the measured upload reserve before the timeout', () => {
  assert.throws(
    () => assertSoftDeadlineLeavesUploadReserve(budget({ softDeadlineMinutes: 85 })),
    /does not leave the measured upload reserve/,
  )
})

test('the soft deadline exactly at timeout minus reserve is accepted', () => {
  assert.doesNotThrow(() => assertSoftDeadlineLeavesUploadReserve(budget({ softDeadlineMinutes: 80 })))
})

test('worst-case duration including uncertainty may not exceed the soft deadline', () => {
  const estimates = budget().estimates.map(e => (e.phase === 'COMPUTE' ? { ...e, uncertaintyMinutes: 30 } : e))
  assert.throws(() => assertSoftDeadlineLeavesUploadReserve(budget({ estimates })), /worst-case duration estimate exceeds/)
})

test('a non-positive upload reserve is refused', () => {
  const zero = runnerMetric('HOT_DISK_GB', 0)
  assert.throws(() => assertSoftDeadlineLeavesUploadReserve(budget({ uploadReserve: zero })), /must be positive/)
})

// --- ortak atomik lease --------------------------------------------------------------------------

test('a single held lease per resource is accepted', () => {
  const leases: Lease[] = [
    { resource: 'GPU_VRAM', state: 'HELD', holder: 'hisse', acquiredAt: '2026-12-24T18:00:00Z', expiresAt: '2026-12-24T19:00:00Z' },
    { resource: 'HOT_DISK', state: 'HELD', holder: 'kripto', acquiredAt: '2026-12-24T18:00:00Z', expiresAt: '2026-12-24T19:00:00Z' },
  ]
  assert.doesNotThrow(() => assertLeaseAtomic(leases))
})

test('two bots holding the same resource at once is a double grant', () => {
  const leases: Lease[] = [
    { resource: 'GPU_VRAM', state: 'HELD', holder: 'hisse', acquiredAt: '2026-12-24T18:00:00Z', expiresAt: '2026-12-24T19:00:00Z' },
    { resource: 'GPU_VRAM', state: 'HELD', holder: 'kripto', acquiredAt: '2026-12-24T18:10:00Z', expiresAt: '2026-12-24T19:10:00Z' },
  ]
  assert.throws(() => assertLeaseAtomic(leases), /double grant on GPU_VRAM/)
})

test('a held lease must name its holder and carry acquisition and expiry', () => {
  assert.throws(
    () => assertLeaseAtomic([{ resource: 'GPU_VRAM', state: 'HELD', holder: null, acquiredAt: '2026-12-24T18:00:00Z', expiresAt: '2026-12-24T19:00:00Z' }]),
    /has no holder/,
  )
  assert.throws(
    () => assertLeaseAtomic([{ resource: 'GPU_VRAM', state: 'HELD', holder: 'hisse', acquiredAt: null, expiresAt: '2026-12-24T19:00:00Z' }]),
    /no acquisition or expiry/,
  )
  assert.throws(
    () => assertLeaseAtomic([{ resource: 'GPU_VRAM', state: 'HELD', holder: 'hisse', acquiredAt: '2026-12-24T18:00:00Z', expiresAt: null }]),
    /no acquisition or expiry/,
  )
})

test('a lease may not expire before it was acquired', () => {
  assert.throws(
    () => assertLeaseAtomic([{ resource: 'GPU_VRAM', state: 'HELD', holder: 'hisse', acquiredAt: '2026-12-24T19:00:00Z', expiresAt: '2026-12-24T18:00:00Z' }]),
    /expires before it was acquired/,
  )
})

test('an unheld lease carries no holder or timing', () => {
  assert.doesNotThrow(() => assertLeaseAtomic([{ resource: 'HOT_DISK', state: 'UNHELD', holder: null, acquiredAt: null, expiresAt: null }]))
  assert.throws(
    () => assertLeaseAtomic([{ resource: 'HOT_DISK', state: 'UNHELD', holder: 'hisse', acquiredAt: null, expiresAt: null }]),
    /carries holder or timing/,
  )
})

test('released and revoked leases do not occupy the resource', () => {
  const leases: Lease[] = [
    { resource: 'GPU_VRAM', state: 'RELEASED', holder: 'kripto', acquiredAt: '2026-12-24T17:00:00Z', expiresAt: '2026-12-24T18:00:00Z' },
    { resource: 'GPU_VRAM', state: 'HELD', holder: 'hisse', acquiredAt: '2026-12-24T18:00:00Z', expiresAt: '2026-12-24T19:00:00Z' },
  ]
  assert.doesNotThrow(() => assertLeaseAtomic(leases))
})

test('lease lifecycle starts UNHELD and only terminal states end a hold', () => {
  assert.doesNotThrow(() => assertLeaseHistoryConsistent(['UNHELD', 'HELD', 'RELEASED', 'UNHELD', 'HELD', 'REVOKED']))
  assert.doesNotThrow(() => assertLeaseHistoryConsistent(['UNHELD', 'HELD', 'EXPIRED', 'UNHELD']))
})

test('a lease may not be re-held without returning to UNHELD', () => {
  assert.throws(() => assertLeaseHistoryConsistent(['UNHELD', 'HELD', 'RELEASED', 'HELD']), /invalid lease transition RELEASED -> HELD/)
})

test('a revoked lease may not silently continue', () => {
  assert.throws(() => assertLeaseHistoryConsistent(['UNHELD', 'HELD', 'REVOKED', 'REVOKED']), /invalid lease transition REVOKED -> REVOKED/)
})

test('lease history must start UNHELD and may not be empty', () => {
  assert.throws(() => assertLeaseHistoryConsistent(['HELD' as LeaseState]), /must start UNHELD/)
  assert.throws(() => assertLeaseHistoryConsistent([]), /lease history is empty/)
})

// --- kota ----------------------------------------------------------------------------------------

test('a within-quota claim with remaining minutes and an observation time is accepted', () => {
  assert.doesNotThrow(() => assertQuotaFailClosed(quota()))
})

test('unknown quota fails closed', () => {
  assert.throws(() => assertQuotaFailClosed(quota({ status: 'UNKNOWN', remainingMinutes: null })), /fail closed/)
})

test('exhausted quota has no paid fallback', () => {
  assert.throws(() => assertQuotaFailClosed(quota({ status: 'EXHAUSTED', remainingMinutes: null })), /no paid fallback/)
})

test('a within-quota claim without remaining minutes is unevidenced', () => {
  assert.throws(() => assertQuotaFailClosed(quota({ remainingMinutes: null })), /carries no remaining minutes/)
})

test('a within-quota claim contradicting its own remaining minutes is refused', () => {
  assert.throws(() => assertQuotaFailClosed(quota({ remainingMinutes: 0 })), /contradicts its own remaining minutes/)
})

test('a within-quota claim without an observation time is refused', () => {
  assert.throws(() => assertQuotaFailClosed(quota({ observedAt: null })), /no observation time/)
})

// --- guard'lar -------------------------------------------------------------------------------------

test('all three guards enforced with thresholds and evidence are accepted', () => {
  assert.doesNotThrow(() => assertGuardsEnforced(guards()))
})

test('a declared-only guard is not an enforced guard', () => {
  assert.throws(() => assertGuardsEnforced(guards([{ state: 'DECLARED_ONLY' }])), /guard TIMEOUT is DECLARED_ONLY/)
})

test('each of the three guards is individually required', () => {
  for (const id of ['TIMEOUT', 'OOM', 'DISK'] as const) {
    const remaining = guards().filter(g => g.id !== id)
    assert.throws(() => assertGuardsEnforced(remaining), new RegExp(`guard ${id} is absent`))
  }
})

test('an enforced guard needs a usable threshold and an evidence reference', () => {
  assert.throws(() => assertGuardsEnforced(guards([{ threshold: null }])), /no usable threshold/)
  assert.throws(() => assertGuardsEnforced(guards([{ threshold: 0 }])), /no usable threshold/)
  assert.throws(() => assertGuardsEnforced(guards([{ evidenceRef: null }])), /no evidence reference/)
})

test('a duplicate guard entry is refused', () => {
  assert.throws(() => assertGuardsEnforced([...guards(), guards()[0] as Guard]), /duplicate guard TIMEOUT/)
})

// --- V6-XPH-0006: worker ve thread bütçesi -------------------------------------------------------

test('a total heavy worker count within the budget is accepted', () => {
  assert.doesNotThrow(() => assertWorkerBudgetBounded(workers()))
})

test('the budget is read across scopes, not per scope', () => {
  const overBudget = workers([{ heavyWorkers: 3 }, { heavyWorkers: 3 }])
  assert.throws(() => assertWorkerBudgetBounded(overBudget), /total heavy workers 6 exceed the budget of 4/)
})

test('the total may sit exactly on the budget', () => {
  assert.doesNotThrow(() => assertWorkerBudgetBounded(workers([{ heavyWorkers: 2 }, { heavyWorkers: 2 }])))
})

test('every scope must declare its owning process', () => {
  assert.throws(() => assertWorkerBudgetBounded(workers([{ ownerProcess: null }])), /declares no owning process/)
})

test('a null native thread limit means unlimited and is refused', () => {
  assert.throws(() => assertWorkerBudgetBounded(workers([{ nativeThreadLimit: null }])), /declares no native thread limit/)
})

test('an invalid native thread limit is refused', () => {
  assert.throws(() => assertWorkerBudgetBounded(workers([{ nativeThreadLimit: 0 }])), /invalid native thread limit/)
})

test('a duplicate scope is refused', () => {
  assert.throws(() => assertWorkerBudgetBounded([...workers(), workers()[0] as WorkerBudgetView]), /duplicate worker budget scope LIVE/)
})

test('a negative heavy worker count is refused', () => {
  assert.throws(() => assertWorkerBudgetBounded(workers([{ heavyWorkers: -1 }])), /invalid heavy worker count/)
})

// --- V6-XPH-0006: sınırlı kuyruk yaşı --------------------------------------------------------------

test('queue items within the age bound are accepted', () => {
  const items: QueueItemView[] = [{ id: 'a', ageSeconds: 10 }, { id: 'b', ageSeconds: 300 }]
  assert.doesNotThrow(() => assertQueueAgeBounded(items, 600))
})

test('an item exceeding the bounded queue age is refused', () => {
  assert.throws(() => assertQueueAgeBounded([{ id: 'a', ageSeconds: 601 }], 600), /exceeds the bounded queue age/)
})

test('an item exactly at the bound is accepted', () => {
  assert.doesNotThrow(() => assertQueueAgeBounded([{ id: 'a', ageSeconds: 600 }], 600))
})

test('the queue age bound must be positive', () => {
  assert.throws(() => assertQueueAgeBounded([], 0), /positive number of seconds/)
})

test('duplicate queue item ids are refused', () => {
  assert.throws(() => assertQueueAgeBounded([{ id: 'a', ageSeconds: 1 }, { id: 'a', ageSeconds: 2 }], 600), /duplicate queue item a/)
})

// --- V6-XPH-0018: VRAM ve fallback -----------------------------------------------------------------

test('VRAM requests within the 3 GiB budget are accepted', () => {
  const requests: VramRequest[] = [{ holder: 'hisse', requestedGiB: 2 }, { holder: 'hisse-aux', requestedGiB: 1 }]
  assert.doesNotThrow(() => assertNoDynamicVramBorrowing(requests))
})

test('a single request above the budget is dynamic borrowing and is refused', () => {
  assert.throws(() => assertNoDynamicVramBorrowing([{ holder: 'hisse', requestedGiB: 4 }]), /exceeds the 3 GiB budget/)
})

test('concurrent requests may not sum above the budget', () => {
  const requests: VramRequest[] = [{ holder: 'hisse', requestedGiB: 2 }, { holder: 'kripto', requestedGiB: 2 }]
  assert.throws(() => assertNoDynamicVramBorrowing(requests), /total 4 GiB and exceed/)
})

test('an invalid VRAM request is refused', () => {
  assert.throws(() => assertNoDynamicVramBorrowing([{ holder: 'hisse', requestedGiB: -1 }]), /invalid VRAM request/)
})

test('automatic heavy local fallback is never approved', () => {
  const decision: FallbackDecision = { jobId: 'job-1', kind: 'HEAVY_LOCAL', withinBudgetRef: null }
  assert.throws(() => assertNoAutomaticHeavyLocalFallback(decision), /heavy local fallback is not approved/)
})

test('paid runner fallback is never approved', () => {
  const decision: FallbackDecision = { jobId: 'job-1', kind: 'PAID_RUNNER', withinBudgetRef: null }
  assert.throws(() => assertNoAutomaticHeavyLocalFallback(decision), /paid runner fallback is not approved/)
})

test('CPU fallback within budget must name the budget it relies on', () => {
  assert.doesNotThrow(() => assertNoAutomaticHeavyLocalFallback({ jobId: 'job-1', kind: 'CPU_WITHIN_BUDGET', withinBudgetRef: 'RESOURCE_BUDGETS.LIVE_RAM_GIB' }))
  assert.throws(
    () => assertNoAutomaticHeavyLocalFallback({ jobId: 'job-1', kind: 'CPU_WITHIN_BUDGET', withinBudgetRef: null }),
    /claims no budget reference/,
  )
})

test('deferring or splitting the job is always a valid outcome', () => {
  assert.doesNotThrow(() => assertNoAutomaticHeavyLocalFallback({ jobId: 'job-1', kind: 'NONE', withinBudgetRef: null }))
  assert.throws(
    () => assertNoAutomaticHeavyLocalFallback({ jobId: 'job-1', kind: 'NONE', withinBudgetRef: 'x' }),
    /no fallback was taken but a budget reference is attached/,
  )
})

// --- kabul kapısı -------------------------------------------------------------------------------

test('a fully evidenced job is admitted', () => {
  const result = evaluateJobAdmission(admissionInput())
  assert.equal(result.admitted, true)
  assert.deepEqual(result.blockingReasons, [])
})

test('admission is fail-closed and reports every blocking reason at once', () => {
  const result = evaluateJobAdmission(admissionInput({
    preflight: preflight({ runnerClass: 'UNKNOWN' }),
    quota: quota({ status: 'UNKNOWN', remainingMinutes: null }),
    guards: guards([{ state: 'ABSENT' }]),
  }))
  assert.equal(result.admitted, false)
  assert.ok(result.blockingReasons.length >= 3)
  assert.ok(result.blockingReasons.some(r => r.startsWith('runner preflight:')))
  assert.ok(result.blockingReasons.some(r => r.startsWith('quota:')))
  assert.ok(result.blockingReasons.some(r => r.startsWith('guards:')))
})

test('a double-granted lease alone blocks admission', () => {
  const leases: Lease[] = [
    { resource: 'GPU_VRAM', state: 'HELD', holder: 'hisse', acquiredAt: '2026-12-24T18:00:00Z', expiresAt: '2026-12-24T19:00:00Z' },
    { resource: 'GPU_VRAM', state: 'HELD', holder: 'kripto', acquiredAt: '2026-12-24T18:00:00Z', expiresAt: '2026-12-24T19:00:00Z' },
  ]
  const result = evaluateJobAdmission(admissionInput({ leases }))
  assert.equal(result.admitted, false)
  assert.ok(result.blockingReasons.some(r => r.includes('double grant')))
})

test('an over-budget worker total alone blocks admission', () => {
  const result = evaluateJobAdmission(admissionInput({ workers: workers([{ heavyWorkers: 3 }, { heavyWorkers: 3 }]) }))
  assert.equal(result.admitted, false)
  assert.ok(result.blockingReasons.some(r => r.startsWith('worker budget:')))
})

// --- snapshot -------------------------------------------------------------------------------------

test('snapshot derives runnerMeasured and pins every safety field', () => {
  const snapshot = buildResourceOptimizationSnapshot({ generatedAt: '2026-12-24T18:30:00Z', admission: admissionInput() })
  assert.equal(snapshot.generatedAt, '2026-12-24T18:30:00Z')
  assert.equal(snapshot.runnerMeasured, true)
  assert.equal(snapshot.admission.admitted, true)
  assert.equal(snapshot.optimizationApplied, false)
  assert.equal(snapshot.dynamicVramApproved, false)
  assert.equal(snapshot.leasesAcquired, 0)
})

test('runnerMeasured is derived, not declared', () => {
  const snapshot = buildResourceOptimizationSnapshot({
    generatedAt: '2026-12-24T18:30:00Z',
    admission: admissionInput({ preflight: preflight({ runnerClass: 'UNKNOWN' }) }),
  })
  assert.equal(snapshot.runnerMeasured, false)
  assert.equal(snapshot.admission.admitted, false)
})

test('snapshot requires a generation time', () => {
  assert.throws(() => buildResourceOptimizationSnapshot({ generatedAt: '', admission: admissionInput() }), /requires a generation time/)
})
