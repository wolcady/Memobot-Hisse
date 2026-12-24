import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  isMaskedValue, assertCriticalRiskFieldsMasked, assertModelCandidateHasOutcome,
  assertCloudErrorReflectsRealError, assertTelegramMessageValid, assertRateLimitRespected,
  assertOutboxHistoryConsistent, buildTelegramDispatchSnapshot, actualDispatch,
  type CriticalRiskPayload, type ModelCandidateApprovalPayload, type CloudErrorPayload,
  type TelegramMessage, type TelegramSendRecord, type TelegramOutboxHistory, type CloudJobView,
  type TelegramDispatchSnapshotInput,
} from '../../shared/telegram-report-contract.ts'

// --- fixtures ------------------------------------------------------------------------------------

function cloudJob(overrides: Partial<CloudJobView>): CloudJobView {
  return {
    state: 'AVAILABLE', jobId: 'JOB-1', jobState: 'FAILED', queuePosition: null,
    progressVerified: null, progressTotal: null, incomplete: null, errorMessage: 'synthetic failure',
    finalArtifactRef: null, lastSuccessAt: null, quotaRemaining: null, retentionExpiresAt: null,
    source: 'synthetic-fixture',
    ...overrides,
  }
}

function criticalRisk(overrides: Partial<CriticalRiskPayload> = {}): CriticalRiskPayload {
  return { engine: 'BIST', severity: 'HIGH', reasons: ['DATA_STALE'], accountRef: '****4417', orderRef: null, ...overrides }
}

function modelCandidate(overrides: Partial<ModelCandidateApprovalPayload> = {}): ModelCandidateApprovalPayload {
  return { engine: 'BIST', candidateId: 'C1', promotion: null, rollback: null, ...overrides }
}

function cloudError(overrides: Partial<CloudJobView> = {}): CloudErrorPayload {
  return { job: cloudJob(overrides) }
}

// --- isMaskedValue / assertCriticalRiskFieldsMasked -----------------------------------------------

test('isMaskedValue accepts null and a leading run of asterisks', () => {
  assert.equal(isMaskedValue(null), true)
  assert.equal(isMaskedValue('****4417'), true)
  assert.equal(isMaskedValue('**'), true)
})

test('isMaskedValue rejects a raw unmasked value', () => {
  assert.equal(isMaskedValue('ACC-1234567'), false)
})

test('assertCriticalRiskFieldsMasked accepts masked/null account and order refs', () => {
  assert.doesNotThrow(() => assertCriticalRiskFieldsMasked(criticalRisk()))
})

test('assertCriticalRiskFieldsMasked rejects a raw accountRef', () => {
  assert.throws(() => assertCriticalRiskFieldsMasked(criticalRisk({ accountRef: 'RAW-ACCOUNT-1' })), /accountRef must be masked/)
})

test('assertCriticalRiskFieldsMasked rejects a raw orderRef', () => {
  assert.throws(() => assertCriticalRiskFieldsMasked(criticalRisk({ orderRef: 'ORDER-99' })), /orderRef must be masked/)
})

// --- assertModelCandidateHasOutcome ----------------------------------------------------------------

test('assertModelCandidateHasOutcome accepts a promotion outcome', () => {
  assert.doesNotThrow(() => assertModelCandidateHasOutcome(modelCandidate({
    promotion: { decision: 'PROMOTE', reasons: [] } as any,
  })))
})

test('assertModelCandidateHasOutcome rejects neither promotion nor rollback', () => {
  assert.throws(() => assertModelCandidateHasOutcome(modelCandidate()), /must carry a promotion or a rollback outcome/)
})

// --- assertCloudErrorReflectsRealError -------------------------------------------------------------

test('assertCloudErrorReflectsRealError accepts a FAILED job with an errorMessage', () => {
  assert.doesNotThrow(() => assertCloudErrorReflectsRealError(cloudError({ jobState: 'FAILED', errorMessage: 'timeout' })))
})

test('assertCloudErrorReflectsRealError rejects a non-error jobState (no fake alarm)', () => {
  assert.throws(() => assertCloudErrorReflectsRealError(cloudError({ jobState: 'RUNNING', errorMessage: 'x' })), /jobState must be one of/)
})

test('assertCloudErrorReflectsRealError rejects a missing errorMessage', () => {
  assert.throws(() => assertCloudErrorReflectsRealError(cloudError({ jobState: 'FAILED', errorMessage: null })), /errorMessage must be present/)
})

// --- assertTelegramMessageValid (dispatch over all five kinds) ------------------------------------

test('assertTelegramMessageValid accepts a valid message of each kind', () => {
  const messages: TelegramMessage[] = [
    { kind: 'CRITICAL_RISK', payload: criticalRisk() },
    { kind: 'MODEL_CANDIDATE_APPROVAL', payload: modelCandidate({ rollback: { decision: 'ROLLBACK', reasons: [] } as any }) },
    { kind: 'CLOUD_ERROR', payload: cloudError() },
    { kind: 'SIGNAL_CHART', payload: { engine: 'BIST', instrumentId: 'AKBNK', chartRef: 'chart://1', caption: 'x' } },
    { kind: 'STOP_TP', payload: { engine: 'BIST', instrumentId: 'AKBNK', entry: 10, stop: 9, takeProfit: 12 } },
  ]
  for (const m of messages) assert.doesNotThrow(() => assertTelegramMessageValid(m))
})

test('assertTelegramMessageValid rejects an invalid CRITICAL_RISK message', () => {
  assert.throws(() => assertTelegramMessageValid({ kind: 'CRITICAL_RISK', payload: criticalRisk({ accountRef: 'RAW' }) }), /accountRef must be masked/)
})

// --- assertRateLimitRespected ----------------------------------------------------------------------

test('assertRateLimitRespected accepts sends spaced beyond the minimum interval', () => {
  const records: TelegramSendRecord[] = [
    { destination: 'chat-1', dedupKey: 'k1', sentAt: '2026-12-24T10:00:00Z' },
    { destination: 'chat-1', dedupKey: 'k2', sentAt: '2026-12-24T10:01:00Z' },
  ]
  assert.doesNotThrow(() => assertRateLimitRespected(records, 30_000))
})

test('assertRateLimitRespected rejects two sends to the same destination inside the minimum interval', () => {
  const records: TelegramSendRecord[] = [
    { destination: 'chat-1', dedupKey: 'k1', sentAt: '2026-12-24T10:00:00.000Z' },
    { destination: 'chat-1', dedupKey: 'k2', sentAt: '2026-12-24T10:00:00.500Z' },
  ]
  assert.throws(() => assertRateLimitRespected(records, 1000), /rate limit violated/)
})

test('assertRateLimitRespected tracks destinations independently', () => {
  const records: TelegramSendRecord[] = [
    { destination: 'chat-1', dedupKey: 'k1', sentAt: '2026-12-24T10:00:00.000Z' },
    { destination: 'chat-2', dedupKey: 'k2', sentAt: '2026-12-24T10:00:00.100Z' },
  ]
  assert.doesNotThrow(() => assertRateLimitRespected(records, 60_000))
})

// --- assertOutboxHistoryConsistent: V6-XPH-0005's own retest_plan ---------------------------------
// "Crash after commit before enqueue, retry, destination change, uncertain send and duplicate event tests."

test('assertOutboxHistoryConsistent accepts crash-after-commit -> retry(enqueue) -> crash(failed) -> retry -> sent', () => {
  const history: TelegramOutboxHistory = {
    dedupKey: 'DEDUP-1',
    attempts: [
      { attempt: 1, observedAt: '2026-12-24T10:00:00Z', destination: 'chat-1', state: 'COMMITTED' }, // crash before enqueue
      { attempt: 2, observedAt: '2026-12-24T10:01:00Z', destination: 'chat-1', state: 'ENQUEUED' },  // crash before send confirmed
      { attempt: 3, observedAt: '2026-12-24T10:02:00Z', destination: 'chat-1', state: 'FAILED' },    // transient send failure
      { attempt: 4, observedAt: '2026-12-24T10:03:00Z', destination: 'chat-2', state: 'SENT' },      // retried with a changed destination, delivered
    ],
  }
  assert.doesNotThrow(() => assertOutboxHistoryConsistent(history))
})

test('assertOutboxHistoryConsistent accepts an uncertain send correctly followed by a dedup-suppressed retry', () => {
  const history: TelegramOutboxHistory = {
    dedupKey: 'DEDUP-2',
    attempts: [
      { attempt: 1, observedAt: '2026-12-24T10:00:00Z', destination: 'chat-1', state: 'UNCERTAIN' },
      { attempt: 2, observedAt: '2026-12-24T10:01:00Z', destination: 'chat-1', state: 'DUPLICATE_SUPPRESSED' },
    ],
  }
  assert.doesNotThrow(() => assertOutboxHistoryConsistent(history))
})

test('assertOutboxHistoryConsistent rejects a second live send after an UNCERTAIN attempt', () => {
  const history: TelegramOutboxHistory = {
    dedupKey: 'DEDUP-3',
    attempts: [
      { attempt: 1, observedAt: '2026-12-24T10:00:00Z', destination: 'chat-1', state: 'UNCERTAIN' },
      { attempt: 2, observedAt: '2026-12-24T10:01:00Z', destination: 'chat-1', state: 'SENT' },
    ],
  }
  assert.throws(() => assertOutboxHistoryConsistent(history), /uncertain delivery must never duplicate/)
})

test('assertOutboxHistoryConsistent rejects an attempt following a terminal SENT attempt', () => {
  const history: TelegramOutboxHistory = {
    dedupKey: 'DEDUP-4',
    attempts: [
      { attempt: 1, observedAt: '2026-12-24T10:00:00Z', destination: 'chat-1', state: 'SENT' },
      { attempt: 2, observedAt: '2026-12-24T10:01:00Z', destination: 'chat-1', state: 'COMMITTED' },
    ],
  }
  assert.throws(() => assertOutboxHistoryConsistent(history), /no attempt may follow a terminal SENT attempt/)
})

test('assertOutboxHistoryConsistent rejects an attempt following a terminal DUPLICATE_SUPPRESSED attempt', () => {
  const history: TelegramOutboxHistory = {
    dedupKey: 'DEDUP-5',
    attempts: [
      { attempt: 1, observedAt: '2026-12-24T10:00:00Z', destination: 'chat-1', state: 'UNCERTAIN' },
      { attempt: 2, observedAt: '2026-12-24T10:01:00Z', destination: 'chat-1', state: 'DUPLICATE_SUPPRESSED' },
      { attempt: 3, observedAt: '2026-12-24T10:02:00Z', destination: 'chat-1', state: 'COMMITTED' },
    ],
  }
  assert.throws(() => assertOutboxHistoryConsistent(history), /no attempt may follow a terminal DUPLICATE_SUPPRESSED attempt/)
})

test('assertOutboxHistoryConsistent rejects out-of-order attempt numbers', () => {
  const history: TelegramOutboxHistory = {
    dedupKey: 'DEDUP-6',
    attempts: [
      { attempt: 1, observedAt: '2026-12-24T10:00:00Z', destination: 'chat-1', state: 'COMMITTED' },
      { attempt: 3, observedAt: '2026-12-24T10:01:00Z', destination: 'chat-1', state: 'SENT' },
    ],
  }
  assert.throws(() => assertOutboxHistoryConsistent(history), /strictly increasing/)
})

test('assertOutboxHistoryConsistent rejects an empty attempt list', () => {
  assert.throws(() => assertOutboxHistoryConsistent({ dedupKey: 'DEDUP-7', attempts: [] }), /at least one attempt/)
})

// --- buildTelegramDispatchSnapshot -----------------------------------------------------------------

function baseInput(overrides: Partial<TelegramDispatchSnapshotInput> = {}): TelegramDispatchSnapshotInput {
  return {
    generatedAt: '2026-12-24T18:00:00Z',
    messages: [{ kind: 'CRITICAL_RISK', payload: criticalRisk() }],
    sendRecords: [{ destination: 'chat-1', dedupKey: 'k1', sentAt: '2026-12-24T18:00:00Z' }],
    rateLimitMinIntervalMs: 1000,
    outbox: [{
      dedupKey: 'DEDUP-OK',
      attempts: [{ attempt: 1, observedAt: '2026-12-24T18:00:00Z', destination: 'chat-1', state: 'SENT' }],
    }],
    ...overrides,
  }
}

test('buildTelegramDispatchSnapshot builds a valid snapshot and forces actualDispatch false', () => {
  const snap = buildTelegramDispatchSnapshot(baseInput())
  assert.equal(snap.actualDispatch, false)
  assert.equal(actualDispatch, false)
  assert.equal(snap.messages.length, 1)
})

test('buildTelegramDispatchSnapshot ignores a caller attempt to set actualDispatch truthy', () => {
  const snap = buildTelegramDispatchSnapshot({ ...baseInput(), actualDispatch: true } as any)
  assert.equal(snap.actualDispatch, false)
})

test('buildTelegramDispatchSnapshot rejects invalid generatedAt', () => {
  assert.throws(() => buildTelegramDispatchSnapshot(baseInput({ generatedAt: 'nope' })), /invalid generatedAt/)
})

test('buildTelegramDispatchSnapshot propagates an invalid message', () => {
  const input = baseInput({ messages: [{ kind: 'CRITICAL_RISK', payload: criticalRisk({ orderRef: 'RAW-ORDER' }) }] })
  assert.throws(() => buildTelegramDispatchSnapshot(input), /orderRef must be masked/)
})

test('buildTelegramDispatchSnapshot propagates a rate-limit violation', () => {
  const input = baseInput({
    sendRecords: [
      { destination: 'chat-1', dedupKey: 'k1', sentAt: '2026-12-24T18:00:00.000Z' },
      { destination: 'chat-1', dedupKey: 'k2', sentAt: '2026-12-24T18:00:00.100Z' },
    ],
    rateLimitMinIntervalMs: 60_000,
  })
  assert.throws(() => buildTelegramDispatchSnapshot(input), /rate limit violated/)
})

test('buildTelegramDispatchSnapshot propagates an inconsistent outbox history', () => {
  const input = baseInput({
    outbox: [{
      dedupKey: 'DEDUP-BAD',
      attempts: [
        { attempt: 1, observedAt: '2026-12-24T18:00:00Z', destination: 'chat-1', state: 'UNCERTAIN' },
        { attempt: 2, observedAt: '2026-12-24T18:01:00Z', destination: 'chat-1', state: 'SENT' },
      ],
    }],
  })
  assert.throws(() => buildTelegramDispatchSnapshot(input), /uncertain delivery must never duplicate/)
})

test('buildTelegramDispatchSnapshot accepts the full synthetic V6-XPH-0005 crash/retry/dedup sequence embedded in a real snapshot', () => {
  const input = baseInput({
    outbox: [{
      dedupKey: 'DEDUP-XPH-0005',
      attempts: [
        { attempt: 1, observedAt: '2026-12-24T18:00:00Z', destination: 'chat-1', state: 'COMMITTED' },
        { attempt: 2, observedAt: '2026-12-24T18:01:00Z', destination: 'chat-2', state: 'UNCERTAIN' },
        { attempt: 3, observedAt: '2026-12-24T18:02:00Z', destination: 'chat-2', state: 'DUPLICATE_SUPPRESSED' },
      ],
    }],
  })
  const snap = buildTelegramDispatchSnapshot(input)
  assert.equal(snap.outbox[0].attempts.length, 3)
  assert.equal(snap.outbox[0].attempts[2].state, 'DUPLICATE_SUPPRESSED')
})

test('buildTelegramDispatchSnapshot returns a deep copy (mutating input after build does not affect the result)', () => {
  const input = baseInput()
  const snap = buildTelegramDispatchSnapshot(input)
  input.messages[0].payload = { ...criticalRisk(), accountRef: 'MUTATED' } as any
  input.outbox[0].attempts[0].state = 'FAILED'
  assert.notEqual((snap.messages[0].payload as CriticalRiskPayload).accountRef, 'MUTATED')
  assert.notEqual(snap.outbox[0].attempts[0].state, 'FAILED')
})
