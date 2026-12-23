import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildDecisionTrailRecord,
  assertFallbackDisciplineHolds,
  compareDecisionTrailProvenance,
} from '../../shared/decision-trail-contract.ts'
import type { DecisionTrailInput, DecisionTrailRecord } from '../../shared/decision-trail-contract.ts'

function input(overrides?: Partial<DecisionTrailInput>): DecisionTrailInput {
  return {
    engine: 'US_EQUITY',
    instrumentId: 'AAPL',
    decisionAt: '2026-12-23T12:00:00.000Z',
    featureSha: 'feat-abc123',
    modelSha: 'model-def456',
    modelVersion: 'v6-orc-2026.12.23',
    strategyWeights: [{ strategyId: 'mean-reversion', weight: 0.6 }, { strategyId: 'momentum', weight: 0.4 }],
    vetoVerdict: 'ALLOW',
    action: 'ENTER',
    fallbackApplied: false,
    fallbackReason: null,
    userSettingsSha: 'settings-xyz789',
    reasons: [],
    ...overrides,
  }
}

// --- buildDecisionTrailRecord ------------------------------------------------------------------

test('ORC-006 buildDecisionTrailRecord: packages a clean ENTER record', () => {
  const record = buildDecisionTrailRecord(input())
  assert.equal(record.action, 'ENTER')
  assert.equal(record.vetoVerdict, 'ALLOW')
  assert.equal(record.fallbackApplied, false)
  assert.equal(record.fallbackReason, null)
  assert.deepEqual(record.strategyWeights, [{ strategyId: 'mean-reversion', weight: 0.6 }, { strategyId: 'momentum', weight: 0.4 }])
})

test('ORC-006 buildDecisionTrailRecord: packages a clean fallback NO_TRADE record', () => {
  const record = buildDecisionTrailRecord(input({
    vetoVerdict: 'HALT', action: 'NO_TRADE', fallbackApplied: true, fallbackReason: 'HARD_VETO_HALT', reasons: ['GUARD_HALT'],
  }))
  assert.equal(record.action, 'NO_TRADE')
  assert.equal(record.fallbackApplied, true)
  assert.equal(record.fallbackReason, 'HARD_VETO_HALT')
})

test('ORC-006 buildDecisionTrailRecord: defaults modelSha to null and reasons to empty array when omitted', () => {
  const { modelSha, reasons, ...rest } = input()
  const record = buildDecisionTrailRecord(rest as DecisionTrailInput)
  assert.equal(record.modelSha, null)
  assert.deepEqual(record.reasons, [])
})

test('ORC-006 buildDecisionTrailRecord: rejects invalid engine id', () => {
  assert.throws(() => buildDecisionTrailRecord(input({ engine: 'CRYPTO' as never })), /invalid engine id/)
})

test('ORC-006 buildDecisionTrailRecord: rejects blank instrumentId', () => {
  assert.throws(() => buildDecisionTrailRecord(input({ instrumentId: '  ' })), /invalid instrumentId/)
})

test('ORC-006 buildDecisionTrailRecord: rejects invalid decisionAt', () => {
  assert.throws(() => buildDecisionTrailRecord(input({ decisionAt: 'not-a-date' })), /invalid decisionAt/)
})

test('ORC-006 buildDecisionTrailRecord: rejects blank featureSha', () => {
  assert.throws(() => buildDecisionTrailRecord(input({ featureSha: '' })), /invalid featureSha/)
})

test('ORC-006 buildDecisionTrailRecord: rejects blank modelVersion', () => {
  assert.throws(() => buildDecisionTrailRecord(input({ modelVersion: '' })), /invalid modelVersion/)
})

test('ORC-006 buildDecisionTrailRecord: rejects a malformed strategy weight', () => {
  assert.throws(() => buildDecisionTrailRecord(input({ strategyWeights: [{ strategyId: '', weight: 1 }] })), /invalid strategyId/)
  assert.throws(() => buildDecisionTrailRecord(input({ strategyWeights: [{ strategyId: 'x', weight: NaN }] })), /invalid strategy weight/)
})

test('ORC-006 buildDecisionTrailRecord: rejects an invalid vetoVerdict', () => {
  assert.throws(() => buildDecisionTrailRecord(input({ vetoVerdict: 'MAYBE' as never })), /invalid vetoVerdict/)
})

test('ORC-006 buildDecisionTrailRecord: rejects blank userSettingsSha', () => {
  assert.throws(() => buildDecisionTrailRecord(input({ userSettingsSha: '' })), /invalid userSettingsSha/)
})

// --- assertFallbackDisciplineHolds (also exercised through buildDecisionTrailRecord) -----------

test('ORC-006 assertFallbackDisciplineHolds: rejects fallbackApplied true with action ENTER', () => {
  assert.throws(() => buildDecisionTrailRecord(input({
    action: 'ENTER', vetoVerdict: 'ALLOW', fallbackApplied: true, fallbackReason: 'x',
  })), /fallback discipline violated: fallbackApplied is true but action is not NO_TRADE/)
})

test('ORC-006 assertFallbackDisciplineHolds: rejects fallbackApplied true with an empty reason', () => {
  assert.throws(() => buildDecisionTrailRecord(input({
    action: 'NO_TRADE', vetoVerdict: 'HALT', fallbackApplied: true, fallbackReason: '',
  })), /fallback discipline violated: fallbackApplied is true but fallbackReason is missing/)
})

test('ORC-006 assertFallbackDisciplineHolds: rejects a fallbackReason set without fallbackApplied', () => {
  assert.throws(() => buildDecisionTrailRecord(input({
    action: 'NO_TRADE', vetoVerdict: 'HALT', fallbackApplied: false, fallbackReason: 'should not be here',
  })), /fallback discipline violated: fallbackReason set without fallbackApplied/)
})

test('ORC-006 assertFallbackDisciplineHolds: rejects ENTER action with a non-ALLOW veto verdict', () => {
  assert.throws(() => buildDecisionTrailRecord(input({
    action: 'ENTER', vetoVerdict: 'NO_NEW_RISK', fallbackApplied: false, fallbackReason: null,
  })), /fallback discipline violated: ENTER action with a non-ALLOW veto verdict/)
})

test('ORC-006 assertFallbackDisciplineHolds: a clean NO_TRADE with no fallback and an ALLOW verdict is fine (e.g. portfolio-fit rejection)', () => {
  const record = buildDecisionTrailRecord(input({
    action: 'NO_TRADE', vetoVerdict: 'ALLOW', fallbackApplied: false, fallbackReason: null, reasons: ['CORRELATION_ADJUSTED_WEIGHT_BELOW_MINIMUM'],
  }))
  assert.doesNotThrow(() => assertFallbackDisciplineHolds(record))
})

// --- compareDecisionTrailProvenance (audit replay) ----------------------------------------------

function recordWith(overrides?: Partial<DecisionTrailRecord>): DecisionTrailRecord {
  return { ...buildDecisionTrailRecord(input()), ...overrides }
}

test('ORC-006 compareDecisionTrailProvenance: matches when all three identities are unchanged', () => {
  const record = recordWith()
  const result = compareDecisionTrailProvenance(record, {
    featureSha: record.featureSha, modelSha: record.modelSha, userSettingsSha: record.userSettingsSha,
  })
  assert.equal(result.match, true)
  assert.deepEqual(result.mismatches, [])
})

test('ORC-006 compareDecisionTrailProvenance: reports a featureSha drift', () => {
  const record = recordWith()
  const result = compareDecisionTrailProvenance(record, {
    featureSha: 'different-feature-sha', modelSha: record.modelSha, userSettingsSha: record.userSettingsSha,
  })
  assert.equal(result.match, false)
  assert.deepEqual(result.mismatches, ['featureSha'])
})

test('ORC-006 compareDecisionTrailProvenance: reports a modelSha drift, including null vs a value', () => {
  const record = recordWith({ modelSha: null })
  const result = compareDecisionTrailProvenance(record, {
    featureSha: record.featureSha, modelSha: 'now-has-a-sha', userSettingsSha: record.userSettingsSha,
  })
  assert.equal(result.match, false)
  assert.deepEqual(result.mismatches, ['modelSha'])
})

test('ORC-006 compareDecisionTrailProvenance: reports a userSettingsSha drift', () => {
  const record = recordWith()
  const result = compareDecisionTrailProvenance(record, {
    featureSha: record.featureSha, modelSha: record.modelSha, userSettingsSha: 'changed-settings',
  })
  assert.equal(result.match, false)
  assert.deepEqual(result.mismatches, ['userSettingsSha'])
})

test('ORC-006 compareDecisionTrailProvenance: reports all three drifting at once', () => {
  const record = recordWith()
  const result = compareDecisionTrailProvenance(record, {
    featureSha: 'a', modelSha: 'b', userSettingsSha: 'c',
  })
  assert.equal(result.match, false)
  assert.deepEqual(result.mismatches, ['featureSha', 'modelSha', 'userSettingsSha'])
})

test('ORC-006 compareDecisionTrailProvenance: rejects an invalid expected featureSha', () => {
  const record = recordWith()
  assert.throws(() => compareDecisionTrailProvenance(record, { featureSha: '', modelSha: null, userSettingsSha: 'x' }), /invalid expected featureSha/)
})

test('ORC-006 compareDecisionTrailProvenance: rejects an invalid expected userSettingsSha', () => {
  const record = recordWith()
  assert.throws(() => compareDecisionTrailProvenance(record, { featureSha: 'x', modelSha: null, userSettingsSha: '' }), /invalid expected userSettingsSha/)
})
