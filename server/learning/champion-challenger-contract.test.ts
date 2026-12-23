import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  decidePromotion,
  decideRollback,
  buildPromotionEventEnvelope,
  buildRollbackEventEnvelope,
  buildDriftDetectedEnvelope,
} from '../../shared/champion-challenger-contract.ts'
import type { PromotionInput, RollbackInput, CandidateMetrics, ExperimentCompleteness } from '../../shared/champion-challenger-contract.ts'
import { appendLearningEvent, validateLearningEventChain } from '../../shared/learning-event-contract.ts'
import type { LearningEventRecord } from '../../shared/learning-event-contract.ts'

function metrics(overrides: Partial<CandidateMetrics> = {}): CandidateMetrics {
  return { candidateId: 'challenger-1', brier: 0.18, logLoss: 0.55, ece: 0.03, netEvAfterCosts: 120, driftStatus: 'STABLE', ...overrides }
}

function champion(overrides: Partial<CandidateMetrics> = {}): CandidateMetrics {
  return { candidateId: 'champion-1', brier: 0.22, logLoss: 0.6, ece: 0.05, netEvAfterCosts: 100, driftStatus: 'STABLE', ...overrides }
}

function finishedExperiment(overrides: Partial<ExperimentCompleteness> = {}): ExperimentCompleteness {
  return { finished: true, status: 'complete', reservedSelected: 'challenger-1', ...overrides }
}

function promotionInput(overrides: Partial<PromotionInput> = {}): PromotionInput {
  return {
    engine: 'US',
    dataProvenance: 'REAL_AUTHORIZED_SNAPSHOT',
    experiment: finishedExperiment(),
    champion: champion(),
    challenger: metrics(),
    ...overrides,
  }
}

// --- the real-data gate always wins -----------------------------------------------------------

test('no decision is ever made without an explicit REAL_AUTHORIZED_SNAPSHOT provenance, however good the numbers', () => {
  const result = decidePromotion(promotionInput({ dataProvenance: 'SYNTHETIC_OR_UNAVAILABLE' }))
  assert.deepEqual(result, { decision: 'BLOCKED_NO_REAL_DATA', reasons: ['GERCEK_YETKILI_ANLIK_GORUNTU_YOK'] })
})

test('a perfectly-performing challenger is still BLOCKED_NO_REAL_DATA on synthetic data, never promoted', () => {
  const result = decidePromotion(promotionInput({
    dataProvenance: 'SYNTHETIC_OR_UNAVAILABLE',
    challenger: metrics({ brier: 0, logLoss: 0, ece: 0, netEvAfterCosts: 1_000_000 }),
  }))
  assert.equal(result.decision, 'BLOCKED_NO_REAL_DATA')
})

// --- incomplete experiments never enter Champion-Challenger -------------------------------------

test('an unfinished experiment is BLOCKED_INCOMPLETE', () => {
  const result = decidePromotion(promotionInput({ experiment: finishedExperiment({ finished: false }) }))
  assert.equal(result.decision, 'BLOCKED_INCOMPLETE')
})

test('a finished-but-failed experiment is BLOCKED_INCOMPLETE', () => {
  const result = decidePromotion(promotionInput({ experiment: finishedExperiment({ status: 'failed' }) }))
  assert.equal(result.decision, 'BLOCKED_INCOMPLETE')
})

test('an experiment with no reserved/selected candidate (locked OOS never consumed) is BLOCKED_INCOMPLETE', () => {
  const result = decidePromotion(promotionInput({ experiment: finishedExperiment({ reservedSelected: null }) }))
  assert.equal(result.decision, 'BLOCKED_INCOMPLETE')
})

test('a challenger that is not the experiment\'s single reserved/selected candidate is rejected as a programming error', () => {
  assert.throws(() => decidePromotion(promotionInput({ experiment: finishedExperiment({ reservedSelected: 'someone-else' }) })))
})

// --- promotion rule ---------------------------------------------------------------------------

test('a challenger that beats the champion on every predeclared metric is PROMOTE', () => {
  const result = decidePromotion(promotionInput())
  assert.deepEqual(result, { decision: 'PROMOTE', reasons: [] })
})

test('a challenger with high drift is REJECT even if every metric otherwise wins', () => {
  const result = decidePromotion(promotionInput({ challenger: metrics({ driftStatus: 'DRIFT_HIGH' }) }))
  assert.equal(result.decision, 'REJECT')
  assert.ok(result.reasons.includes('YUKSEK_DRIFT'))
})

test('a challenger that is no worse on net EV but misses the full bar (e.g. ECE not improved) goes to SHADOW', () => {
  const result = decidePromotion(promotionInput({ challenger: metrics({ ece: 0.05 }) }))
  assert.deepEqual(result, { decision: 'SHADOW', reasons: ['TAM_YUKSELTME_ESIGI_KARSILANMADI'] })
})

test('a challenger that is worse on net EV and misses the full bar is REJECT, not SHADOW', () => {
  const result = decidePromotion(promotionInput({ challenger: metrics({ ece: 0.05, netEvAfterCosts: 50 }) }))
  assert.deepEqual(result, { decision: 'REJECT', reasons: ['DUSUK_PERFORMANS'] })
})

test('a net-negative news-veto overlay blocks promotion even when the core metrics all win', () => {
  const result = decidePromotion(promotionInput({ newsVeto: { incrementalNetReturn: -5, falseVetoes: 2, missedOpportunityRate: 0.1, vetoPrecision: 0.4 } }))
  assert.deepEqual(result, { decision: 'REJECT', reasons: ['HABER_VETO_NET_GETIRIYI_DUSURUYOR'] })
})

test('a non-negative news-veto overlay does not block an otherwise-winning challenger', () => {
  const result = decidePromotion(promotionInput({ newsVeto: { incrementalNetReturn: 0, falseVetoes: 0, missedOpportunityRate: null, vetoPrecision: null } }))
  assert.deepEqual(result, { decision: 'PROMOTE', reasons: [] })
})

test('invalid candidate metrics are rejected rather than silently decided on', () => {
  assert.throws(() => decidePromotion(promotionInput({ challenger: metrics({ ece: 1.5 }) })))
  assert.throws(() => decidePromotion(promotionInput({ champion: champion({ brier: -1 }) })))
})

// --- rollback rule -----------------------------------------------------------------------------

function rollbackInput(overrides: Partial<RollbackInput> = {}): RollbackInput {
  return {
    dataProvenance: 'REAL_AUTHORIZED_SNAPSHOT',
    promoted: metrics({ candidateId: 'promoted-1' }),
    previousChampion: champion(),
    monitoringWindows: 5,
    minWindowsBeforeRollback: 3,
    ...overrides,
  }
}

test('rollback is also always BLOCKED_NO_REAL_DATA without an explicit real-data provenance', () => {
  const result = decideRollback(rollbackInput({ dataProvenance: 'SYNTHETIC_OR_UNAVAILABLE' }))
  assert.equal(result.decision, 'BLOCKED_NO_REAL_DATA')
})

test('a single bad window never triggers rollback before the minimum monitoring window is reached', () => {
  const result = decideRollback(rollbackInput({ monitoringWindows: 1, minWindowsBeforeRollback: 3, promoted: metrics({ driftStatus: 'DRIFT_HIGH' }) }))
  assert.deepEqual(result, { decision: 'HOLD', reasons: ['IZLEME_PENCERESI_YETERSIZ'] })
})

test('a healthy promoted candidate past the monitoring window is HOLD', () => {
  const result = decideRollback(rollbackInput())
  assert.deepEqual(result, { decision: 'HOLD', reasons: [] })
})

test('high drift past the monitoring window triggers ROLLBACK', () => {
  const result = decideRollback(rollbackInput({ promoted: metrics({ driftStatus: 'DRIFT_HIGH' }) }))
  assert.equal(result.decision, 'ROLLBACK')
  assert.ok(result.reasons.includes('YUKSEK_DRIFT'))
})

test('a net-EV regression below the previous champion triggers ROLLBACK', () => {
  const result = decideRollback(rollbackInput({ promoted: metrics({ netEvAfterCosts: 10 }) }))
  assert.equal(result.decision, 'ROLLBACK')
  assert.ok(result.reasons.includes('NET_EV_GERILEME'))
})

test('a simultaneous Brier and Log Loss regression triggers ROLLBACK', () => {
  const result = decideRollback(rollbackInput({ promoted: metrics({ brier: 0.9, logLoss: 0.9 }) }))
  assert.equal(result.decision, 'ROLLBACK')
  assert.ok(result.reasons.includes('KALIBRASYON_GERILEME'))
})

test('a Brier regression alone (Log Loss still improved) does not trigger rollback by itself', () => {
  const result = decideRollback(rollbackInput({ promoted: metrics({ brier: 0.9 }) }))
  assert.deepEqual(result, { decision: 'HOLD', reasons: [] })
})

test('invalid monitoring-window parameters fail closed by throwing', () => {
  assert.throws(() => decideRollback(rollbackInput({ monitoringWindows: -1 })))
  assert.throws(() => decideRollback(rollbackInput({ minWindowsBeforeRollback: 0 })))
})

// --- event envelopes ---------------------------------------------------------------------------

test('a PROMOTE decision is recorded as MODEL_CANDIDATE_APPROVED', () => {
  const envelope = buildPromotionEventEnvelope('US', 'challenger-1', 'V6-LRN', 1, { decision: 'PROMOTE', reasons: [] })
  assert.equal(envelope.kind, 'MODEL_CANDIDATE_APPROVED')
})

test('every non-PROMOTE decision is recorded as MODEL_CANDIDATE_REGISTERED, never dropped', () => {
  for (const decision of ['SHADOW', 'REJECT', 'BLOCKED_INCOMPLETE', 'BLOCKED_NO_REAL_DATA'] as const) {
    const envelope = buildPromotionEventEnvelope('US', 'challenger-1', 'V6-LRN', 1, { decision, reasons: [] })
    assert.equal(envelope.kind, 'MODEL_CANDIDATE_REGISTERED')
  }
})

test('a rollback event may only be built for an actual ROLLBACK decision', () => {
  assert.throws(() => buildRollbackEventEnvelope('US', 'promoted-1', 'V6-LRN', 1, { decision: 'HOLD', reasons: [] }))
  const envelope = buildRollbackEventEnvelope('US', 'promoted-1', 'V6-LRN', 1, { decision: 'ROLLBACK', reasons: ['YUKSEK_DRIFT'] })
  assert.equal(envelope.kind, 'MODEL_CANDIDATE_ROLLED_BACK')
})

test('a drift-detected event may only be built for an actual warning/high drift status', () => {
  assert.throws(() => buildDriftDetectedEnvelope('US', 'promoted-1', 'V6-LRN', 1, 'STABLE' as never))
  const warning = buildDriftDetectedEnvelope('US', 'promoted-1', 'V6-LRN', 1, 'DRIFT_WARNING')
  assert.equal(warning.kind, 'DRIFT_DETECTED')
})

test('a full promotion sequence appends cleanly into a V6-LRN-001 chain and validates', () => {
  let chain: LearningEventRecord[] = []
  const result = decidePromotion(promotionInput())
  chain = appendLearningEvent(chain, buildPromotionEventEnvelope('US', 'challenger-1', 'V6-LRN', 1, result))
  const drift = buildDriftDetectedEnvelope('US', 'challenger-1', 'V6-LRN', 2, 'DRIFT_WARNING')
  chain = appendLearningEvent(chain, drift)
  const rollback = decideRollback(rollbackInput({ promoted: metrics({ driftStatus: 'DRIFT_HIGH' }) }))
  chain = appendLearningEvent(chain, buildRollbackEventEnvelope('US', 'promoted-1', 'V6-LRN', 1, rollback))
  assert.equal(validateLearningEventChain(chain), true)
  assert.equal(chain.length, 3)
})

// --- static source-text guard -----------------------------------------------------------------

const forbiddenTokens = ['RecordedTrade', 'botAdvice', 'PortfolioTrade', "origin: 'MANUAL'", 'origin:\'MANUAL\'']

test('the champion-challenger contract module itself contains no manual-trade-history coupling tokens', () => {
  const path = fileURLToPath(new URL('../../shared/champion-challenger-contract.ts', import.meta.url))
  const source = readFileSync(path, 'utf8')
  for (const token of forbiddenTokens) {
    assert.ok(!source.includes(token), `champion-challenger-contract.ts içeriğinde yasak belirteç bulundu: ${token}`)
  }
})
