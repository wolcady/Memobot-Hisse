import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  assertNoValueWithoutMeasurement, assertCiRunnerIsNotHostMeasurement, assertWithinBudget,
  assertLatencyReferencePreserved, assertNoActivationWithoutMeasurement,
  buildHostMeasurementSnapshot, RESOURCE_BUDGETS, hostMeasurementSource,
  type ResourceMeasurement, type ResourceMetricId, type LatencyReference,
  type LocalComponentMeasurement, type HostMeasurementSnapshotInput,
} from '../../shared/host-measurement-contract.ts'

// --- fixtures ---------------------------------------------------------------------------------

function measured(metric: ResourceMetricId, value: number, overrides: Partial<ResourceMeasurement> = {}): ResourceMeasurement {
  return { metric, status: 'MEASURED', value, source: 'TARGET_HOST', observedAt: '2026-12-24T10:00:00Z', ...overrides }
}

function unknownMetric(metric: ResourceMetricId, overrides: Partial<ResourceMeasurement> = {}): ResourceMeasurement {
  return { metric, status: 'UNKNOWN', value: null, source: 'TARGET_HOST', observedAt: null, ...overrides }
}

function latency(overrides: Partial<LatencyReference> = {}): LatencyReference {
  return { referenceMs: 250, measuredMs: 180, status: 'MEASURED', source: 'TARGET_HOST', ...overrides }
}

/** Her metriği gerçek hedef hostta ölçülmüş, bütçe içinde bir bileşen. */
function fullyMeasuredComponent(overrides: Partial<LocalComponentMeasurement> = {}): LocalComponentMeasurement {
  return {
    componentId: 'duckdb-research-worker',
    requiredMetrics: ['LIVE_RAM_GIB', 'RESEARCH_RAM_GIB', 'HEAVY_WORKERS', 'HOT_DISK_GB'],
    measurements: [
      measured('LIVE_RAM_GIB', 2.1),
      measured('RESEARCH_RAM_GIB', 6.4),
      measured('HEAVY_WORKERS', 4),
      measured('HOT_DISK_GB', 92),
    ],
    latency: latency(),
    ...overrides,
  }
}

// --- bütçe tablosu RESOURCE_BASELINE.md ile birebir ---------------------------------------------

test('RESOURCE_BUDGETS mirrors the RESOURCE_BASELINE.md table verbatim', () => {
  assert.equal(RESOURCE_BUDGETS.LIVE_RAM_GIB, 4)
  assert.equal(RESOURCE_BUDGETS.RESEARCH_RAM_GIB, 8)
  assert.equal(RESOURCE_BUDGETS.TOTAL_RAM_GIB, 12)
  assert.equal(RESOURCE_BUDGETS.HEAVY_WORKERS, 4)
  assert.equal(RESOURCE_BUDGETS.GPU_VRAM_GIB, 3)
  assert.equal(RESOURCE_BUDGETS.HOT_DISK_GB, 150)
  // "ölç ve canlı gecikmeyi koru" / "referans korunacak" — sabit bir eşikleri yok
  assert.equal(RESOURCE_BUDGETS.CPU_P95_PERCENT, null)
  assert.equal(RESOURCE_BUDGETS.LIVE_DECISION_LATENCY_MS, null)
})

test('RESOURCE_BUDGETS is frozen — the caller can never raise a budget', () => {
  assert.throws(() => {
    // @ts-expect-error deliberately attempting a runtime mutation
    RESOURCE_BUDGETS.HEAVY_WORKERS = 16
  })
  assert.equal(RESOURCE_BUDGETS.HEAVY_WORKERS, 4)
})

// --- "gerçek değerler ölçüm yoksa UNKNOWN" ------------------------------------------------------

test('assertNoValueWithoutMeasurement accepts a MEASURED value with its observedAt', () => {
  assert.doesNotThrow(() => assertNoValueWithoutMeasurement(measured('LIVE_RAM_GIB', 2.1)))
})

test('assertNoValueWithoutMeasurement accepts an UNKNOWN metric with null value and null observedAt', () => {
  assert.doesNotThrow(() => assertNoValueWithoutMeasurement(unknownMetric('GPU_VRAM_GIB')))
})

test('assertNoValueWithoutMeasurement rejects an UNKNOWN metric carrying a value — no fabricated zero', () => {
  const m = unknownMetric('LIVE_RAM_GIB', { value: 0 })
  assert.throws(() => assertNoValueWithoutMeasurement(m), /UNKNOWN measurement can never carry a value/)
})

test('assertNoValueWithoutMeasurement rejects an UNKNOWN metric carrying an observedAt', () => {
  const m = unknownMetric('LIVE_RAM_GIB', { observedAt: '2026-12-24T10:00:00Z' })
  assert.throws(() => assertNoValueWithoutMeasurement(m), /can never carry an observedAt/)
})

test('assertNoValueWithoutMeasurement rejects a MEASURED metric with no value', () => {
  const m = measured('LIVE_RAM_GIB', 0)
  m.value = null
  assert.throws(() => assertNoValueWithoutMeasurement(m), /requires a finite value/)
})

test('assertNoValueWithoutMeasurement rejects a MEASURED metric with no observedAt', () => {
  assert.throws(() => assertNoValueWithoutMeasurement(measured('LIVE_RAM_GIB', 2, { observedAt: null })), /requires a valid observedAt/)
})

test('assertNoValueWithoutMeasurement rejects a negative measured value', () => {
  assert.throws(() => assertNoValueWithoutMeasurement(measured('HOT_DISK_GB', -1)), /can never be negative/)
})

// --- "CI runner değerleri gerçek PC ölçümü sayılmaz" ---------------------------------------------

test('assertCiRunnerIsNotHostMeasurement accepts a TARGET_HOST measurement', () => {
  assert.equal(hostMeasurementSource, 'TARGET_HOST')
  assert.doesNotThrow(() => assertCiRunnerIsNotHostMeasurement(measured('LIVE_RAM_GIB', 2.1)))
})

test('assertCiRunnerIsNotHostMeasurement rejects a CI_RUNNER value as a host measurement', () => {
  const m = measured('LIVE_RAM_GIB', 2.1, { source: 'CI_RUNNER' })
  assert.throws(() => assertCiRunnerIsNotHostMeasurement(m), /CI_RUNNER value is never a target-host measurement/)
})

test('assertCiRunnerIsNotHostMeasurement rejects a LEGACY_LAPTOP value as a host measurement', () => {
  const m = measured('LIVE_RAM_GIB', 2.1, { source: 'LEGACY_LAPTOP' })
  assert.throws(() => assertCiRunnerIsNotHostMeasurement(m), /LEGACY_LAPTOP value is never a target-host measurement/)
})

test('assertCiRunnerIsNotHostMeasurement rejects a SYNTHETIC value as a host measurement', () => {
  const m = measured('LIVE_RAM_GIB', 2.1, { source: 'SYNTHETIC' })
  assert.throws(() => assertCiRunnerIsNotHostMeasurement(m), /SYNTHETIC value is never a target-host measurement/)
})

test('assertCiRunnerIsNotHostMeasurement ignores UNKNOWN metrics whatever their source', () => {
  assert.doesNotThrow(() => assertCiRunnerIsNotHostMeasurement(unknownMetric('LIVE_RAM_GIB', { source: 'CI_RUNNER' })))
})

// --- bütçe uyumu ----------------------------------------------------------------------------------

test('assertWithinBudget accepts a measured value at exactly its budget', () => {
  assert.doesNotThrow(() => assertWithinBudget(measured('HEAVY_WORKERS', 4)))
  assert.doesNotThrow(() => assertWithinBudget(measured('LIVE_RAM_GIB', 4)))
})

test('assertWithinBudget rejects a measured value above its budget', () => {
  assert.throws(() => assertWithinBudget(measured('HEAVY_WORKERS', 5)), /measured 5 exceeds the fixed budget 4/)
  assert.throws(() => assertWithinBudget(measured('GPU_VRAM_GIB', 3.5)), /exceeds the fixed budget 3/)
  assert.throws(() => assertWithinBudget(measured('HOT_DISK_GB', 151)), /exceeds the fixed budget 150/)
})

test('assertWithinBudget ignores metrics with no fixed numeric budget', () => {
  assert.doesNotThrow(() => assertWithinBudget(measured('CPU_P95_PERCENT', 97)))
  assert.doesNotThrow(() => assertWithinBudget(measured('LIVE_DECISION_LATENCY_MS', 9000)))
})

test('assertWithinBudget ignores UNKNOWN metrics', () => {
  assert.doesNotThrow(() => assertWithinBudget(unknownMetric('HEAVY_WORKERS')))
})

// --- canlı karar gecikmesi: referans korunacak --------------------------------------------------------

test('assertLatencyReferencePreserved returns true when measured latency is at or under the reference', () => {
  assert.equal(assertLatencyReferencePreserved(latency({ measuredMs: 180 })), true)
  assert.equal(assertLatencyReferencePreserved(latency({ measuredMs: 250 })), true)
})

test('assertLatencyReferencePreserved returns false when measured latency exceeds the reference', () => {
  assert.equal(assertLatencyReferencePreserved(latency({ measuredMs: 251 })), false)
})

test('assertLatencyReferencePreserved returns false for an UNKNOWN latency — never assumed preserved', () => {
  assert.equal(assertLatencyReferencePreserved(latency({ status: 'UNKNOWN', measuredMs: null })), false)
})

test('assertLatencyReferencePreserved rejects an UNKNOWN latency carrying a measured value', () => {
  assert.throws(
    () => assertLatencyReferencePreserved(latency({ status: 'UNKNOWN' })),
    /UNKNOWN latency measurement can never carry a measured value/,
  )
})

test('assertLatencyReferencePreserved rejects a CI_RUNNER latency as a host measurement', () => {
  assert.throws(() => assertLatencyReferencePreserved(latency({ source: 'CI_RUNNER' })), /CI_RUNNER latency value is never a target-host measurement/)
})

test('assertLatencyReferencePreserved rejects a non-positive reference', () => {
  assert.throws(() => assertLatencyReferencePreserved(latency({ referenceMs: 0 })), /positive, finite number of milliseconds/)
})

// --- "ölçülmeyen yerel bileşen etkinleştirilmez" ----------------------------------------------------------

test('assertNoActivationWithoutMeasurement accepts a fully measured, in-budget component with preserved latency', () => {
  const result = assertNoActivationWithoutMeasurement(fullyMeasuredComponent())
  assert.equal(result.activationEligible, true)
  assert.deepEqual(result.blockingReasons, [])
})

test('assertNoActivationWithoutMeasurement blocks a component with one UNKNOWN required metric', () => {
  const component = fullyMeasuredComponent({
    measurements: [
      measured('LIVE_RAM_GIB', 2.1),
      unknownMetric('RESEARCH_RAM_GIB'),
      measured('HEAVY_WORKERS', 4),
      measured('HOT_DISK_GB', 92),
    ],
  })
  const result = assertNoActivationWithoutMeasurement(component)
  assert.equal(result.activationEligible, false)
  assert.deepEqual(result.blockingReasons, ['RESEARCH_RAM_GIB: UNKNOWN'])
})

test('assertNoActivationWithoutMeasurement blocks a component with a missing required metric', () => {
  const component = fullyMeasuredComponent({
    measurements: [measured('LIVE_RAM_GIB', 2.1), measured('HEAVY_WORKERS', 4), measured('HOT_DISK_GB', 92)],
  })
  const result = assertNoActivationWithoutMeasurement(component)
  assert.equal(result.activationEligible, false)
  assert.deepEqual(result.blockingReasons, ['RESEARCH_RAM_GIB: no measurement recorded'])
})

test('assertNoActivationWithoutMeasurement blocks a component measured only on the CI runner', () => {
  const component = fullyMeasuredComponent({
    measurements: [
      measured('LIVE_RAM_GIB', 2.1, { source: 'CI_RUNNER' }),
      measured('RESEARCH_RAM_GIB', 6.4, { source: 'CI_RUNNER' }),
      measured('HEAVY_WORKERS', 4, { source: 'CI_RUNNER' }),
      measured('HOT_DISK_GB', 92, { source: 'CI_RUNNER' }),
    ],
  })
  const result = assertNoActivationWithoutMeasurement(component)
  assert.equal(result.activationEligible, false)
  assert.equal(result.blockingReasons.length, 4)
  for (const reason of result.blockingReasons) {
    assert.match(reason, /CI_RUNNER is not a target-host measurement/)
  }
})

test('assertNoActivationWithoutMeasurement blocks a component measured only on the legacy laptop', () => {
  const component = fullyMeasuredComponent({
    requiredMetrics: ['LIVE_RAM_GIB'],
    measurements: [measured('LIVE_RAM_GIB', 2.1, { source: 'LEGACY_LAPTOP' })],
  })
  const result = assertNoActivationWithoutMeasurement(component)
  assert.equal(result.activationEligible, false)
  assert.deepEqual(result.blockingReasons, ['LIVE_RAM_GIB: LEGACY_LAPTOP is not a target-host measurement'])
})

test('assertNoActivationWithoutMeasurement blocks a component whose measured value exceeds budget', () => {
  const component = fullyMeasuredComponent({
    requiredMetrics: ['HEAVY_WORKERS'],
    measurements: [measured('HEAVY_WORKERS', 8)],
  })
  const result = assertNoActivationWithoutMeasurement(component)
  assert.equal(result.activationEligible, false)
  assert.deepEqual(result.blockingReasons, ['HEAVY_WORKERS: 8 exceeds budget 4'])
})

test('assertNoActivationWithoutMeasurement blocks a component with UNKNOWN live latency', () => {
  const component = fullyMeasuredComponent({ latency: latency({ status: 'UNKNOWN', measuredMs: null }) })
  const result = assertNoActivationWithoutMeasurement(component)
  assert.equal(result.activationEligible, false)
  assert.deepEqual(result.blockingReasons, ['LIVE_DECISION_LATENCY_MS: UNKNOWN'])
})

test('assertNoActivationWithoutMeasurement blocks a component whose latency exceeds the preserved reference', () => {
  const component = fullyMeasuredComponent({ latency: latency({ measuredMs: 400 }) })
  const result = assertNoActivationWithoutMeasurement(component)
  assert.equal(result.activationEligible, false)
  assert.deepEqual(result.blockingReasons, ['LIVE_DECISION_LATENCY_MS: measured latency exceeds the preserved reference'])
})

test('assertNoActivationWithoutMeasurement reports every blocking reason, not just the first', () => {
  const component = fullyMeasuredComponent({
    measurements: [
      unknownMetric('LIVE_RAM_GIB'),
      measured('RESEARCH_RAM_GIB', 9),
      measured('HEAVY_WORKERS', 4, { source: 'CI_RUNNER' }),
      measured('HOT_DISK_GB', 92),
    ],
    latency: latency({ status: 'UNKNOWN', measuredMs: null }),
  })
  const result = assertNoActivationWithoutMeasurement(component)
  assert.equal(result.activationEligible, false)
  assert.equal(result.blockingReasons.length, 4)
})

test('assertNoActivationWithoutMeasurement rejects a duplicate measurement for one metric', () => {
  const component = fullyMeasuredComponent({
    requiredMetrics: ['LIVE_RAM_GIB'],
    measurements: [measured('LIVE_RAM_GIB', 2.1), measured('LIVE_RAM_GIB', 3.2)],
  })
  assert.throws(() => assertNoActivationWithoutMeasurement(component), /duplicate measurement for LIVE_RAM_GIB/)
})

test('assertNoActivationWithoutMeasurement rejects a component declaring no required metric', () => {
  const component = fullyMeasuredComponent({ requiredMetrics: [] })
  assert.throws(() => assertNoActivationWithoutMeasurement(component), /at least one required metric must be declared/)
})

test('assertNoActivationWithoutMeasurement rejects a blank componentId', () => {
  assert.throws(() => assertNoActivationWithoutMeasurement(fullyMeasuredComponent({ componentId: '  ' })), /requires a componentId/)
})

test('assertNoActivationWithoutMeasurement propagates the no-value-without-measurement rule', () => {
  const component = fullyMeasuredComponent({
    requiredMetrics: ['LIVE_RAM_GIB'],
    measurements: [unknownMetric('LIVE_RAM_GIB', { value: 0 })],
  })
  assert.throws(() => assertNoActivationWithoutMeasurement(component), /UNKNOWN measurement can never carry a value/)
})

// --- Snapshot --------------------------------------------------------------------------------------------

test('buildHostMeasurementSnapshot derives targetHostMeasured and activates nothing', () => {
  const input: HostMeasurementSnapshotInput = {
    generatedAt: '2026-12-24T10:00:00Z',
    components: [fullyMeasuredComponent()],
  }
  const snap = buildHostMeasurementSnapshot(input)
  assert.equal(snap.targetHostMeasured, true)
  assert.equal(snap.componentsActivated, 0)
  assert.equal(snap.components[0].activationEligible, true)
})

test('buildHostMeasurementSnapshot reports targetHostMeasured false while any component is unmeasured', () => {
  const input: HostMeasurementSnapshotInput = {
    generatedAt: '2026-12-24T10:00:00Z',
    components: [
      fullyMeasuredComponent({ componentId: 'measured-one' }),
      fullyMeasuredComponent({
        componentId: 'unmeasured-one',
        requiredMetrics: ['GPU_VRAM_GIB'],
        measurements: [unknownMetric('GPU_VRAM_GIB')],
        latency: latency({ status: 'UNKNOWN', measuredMs: null }),
      }),
    ],
  }
  const snap = buildHostMeasurementSnapshot(input)
  assert.equal(snap.targetHostMeasured, false)
  assert.equal(snap.components[1].activationEligible, false)
})

test('buildHostMeasurementSnapshot models the project state today: every metric UNKNOWN, nothing eligible', () => {
  const allMetrics: ResourceMetricId[] = [
    'LIVE_RAM_GIB', 'RESEARCH_RAM_GIB', 'TOTAL_RAM_GIB', 'HEAVY_WORKERS',
    'CPU_P95_PERCENT', 'GPU_VRAM_GIB', 'HOT_DISK_GB',
  ]
  const input: HostMeasurementSnapshotInput = {
    generatedAt: '2026-12-24T10:00:00Z',
    components: [{
      componentId: 'all-unknown-baseline',
      requiredMetrics: allMetrics,
      measurements: allMetrics.map((metric) => unknownMetric(metric)),
      latency: latency({ status: 'UNKNOWN', measuredMs: null }),
    }],
  }
  const snap = buildHostMeasurementSnapshot(input)
  assert.equal(snap.targetHostMeasured, false)
  assert.equal(snap.componentsActivated, 0)
  // Yedi metrik + canlı gecikme = sekiz engelleyici gerekçe
  assert.equal(snap.components[0].blockingReasons.length, 8)
})

test('buildHostMeasurementSnapshot ignores a caller attempt to set componentsActivated', () => {
  const snap = buildHostMeasurementSnapshot({
    generatedAt: '2026-12-24T10:00:00Z',
    components: [fullyMeasuredComponent()],
    componentsActivated: 3,
  } as never)
  assert.equal(snap.componentsActivated, 0)
})

test('buildHostMeasurementSnapshot ignores a caller attempt to set targetHostMeasured', () => {
  const snap = buildHostMeasurementSnapshot({
    generatedAt: '2026-12-24T10:00:00Z',
    components: [fullyMeasuredComponent({
      requiredMetrics: ['GPU_VRAM_GIB'],
      measurements: [unknownMetric('GPU_VRAM_GIB')],
    })],
    targetHostMeasured: true,
  } as never)
  assert.equal(snap.targetHostMeasured, false)
})

test('buildHostMeasurementSnapshot rejects an invalid generatedAt', () => {
  assert.throws(
    () => buildHostMeasurementSnapshot({ generatedAt: 'whenever', components: [fullyMeasuredComponent()] }),
    /invalid generatedAt/,
  )
})

test('buildHostMeasurementSnapshot rejects an empty component list', () => {
  assert.throws(
    () => buildHostMeasurementSnapshot({ generatedAt: '2026-12-24T10:00:00Z', components: [] }),
    /requires at least one component/,
  )
})

test('buildHostMeasurementSnapshot rejects a duplicate componentId', () => {
  assert.throws(
    () => buildHostMeasurementSnapshot({
      generatedAt: '2026-12-24T10:00:00Z',
      components: [fullyMeasuredComponent(), fullyMeasuredComponent()],
    }),
    /duplicate component duckdb-research-worker/,
  )
})

test('buildHostMeasurementSnapshot returns a deep copy of blockingReasons', () => {
  const input: HostMeasurementSnapshotInput = {
    generatedAt: '2026-12-24T10:00:00Z',
    components: [fullyMeasuredComponent({
      requiredMetrics: ['GPU_VRAM_GIB'],
      measurements: [unknownMetric('GPU_VRAM_GIB')],
    })],
  }
  const snap = buildHostMeasurementSnapshot(input)
  const before = snap.components[0].blockingReasons.length
  snap.components[0].blockingReasons.push('MUTATED')
  const again = buildHostMeasurementSnapshot(input)
  assert.equal(again.components[0].blockingReasons.length, before)
})
