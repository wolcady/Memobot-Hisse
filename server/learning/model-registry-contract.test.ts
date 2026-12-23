import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { assertNoEmbeddedCode, deriveModelRegistry } from '../../shared/model-registry-contract.ts'
import { appendLearningEvent } from '../../shared/learning-event-contract.ts'
import type { LearningEventRecord } from '../../shared/learning-event-contract.ts'
import {
  buildPromotionEventEnvelope,
  buildRollbackEventEnvelope,
  buildDriftDetectedEnvelope,
} from '../../shared/champion-challenger-contract.ts'

// --- assertNoEmbeddedCode ------------------------------------------------------------------------

test('a plain metadata payload passes the no-embedded-code guard', () => {
  assert.doesNotThrow(() => assertNoEmbeddedCode({ candidateId: 'm-1', decision: 'PROMOTE', reasons: [] }))
})

test('a payload containing a code-like token is rejected', () => {
  assert.throws(() => assertNoEmbeddedCode({ candidateId: 'm-1', note: 'eval(something)' }))
  assert.throws(() => assertNoEmbeddedCode({ candidateId: 'm-1', note: 'require(\'fs\')' }))
  assert.throws(() => assertNoEmbeddedCode({ candidateId: 'm-1', note: 'x => x + 1' }))
})

// --- deriveModelRegistry --------------------------------------------------------------------------

test('a model whose first event is a PROMOTE goes straight to CHAMPION with no prior REGISTERED event', () => {
  let chain: LearningEventRecord[] = []
  chain = appendLearningEvent(chain, buildPromotionEventEnvelope('US', 'model-1', 'V6-LRN', 1, { decision: 'PROMOTE', reasons: [] }))
  const registry = deriveModelRegistry(chain, 'US', 'V6-LRN')
  assert.equal(registry.length, 1)
  assert.equal(registry[0]!.status, 'CHAMPION')
  assert.equal(registry[0]!.lifecycleEventCount, 1)
})

test('SHADOW, REJECT, BLOCKED_INCOMPLETE and BLOCKED_NO_REAL_DATA decisions map to SHADOW, RETIRED and PENDING respectively', () => {
  const cases: Array<['SHADOW' | 'REJECT' | 'BLOCKED_INCOMPLETE' | 'BLOCKED_NO_REAL_DATA', string]> = [
    ['SHADOW', 'SHADOW'], ['REJECT', 'RETIRED'], ['BLOCKED_INCOMPLETE', 'PENDING'], ['BLOCKED_NO_REAL_DATA', 'PENDING'],
  ]
  for (const [decision, expectedStatus] of cases) {
    let chain: LearningEventRecord[] = []
    chain = appendLearningEvent(chain, buildPromotionEventEnvelope('US', 'model-x', 'V6-LRN', 1, { decision, reasons: [] }))
    const registry = deriveModelRegistry(chain, 'US', 'V6-LRN')
    assert.equal(registry[0]!.status, expectedStatus, `${decision} should map to ${expectedStatus}`)
  }
})

test('a model promoted after first being registered in shadow transitions PENDING-free from SHADOW to CHAMPION', () => {
  let chain: LearningEventRecord[] = []
  chain = appendLearningEvent(chain, buildPromotionEventEnvelope('US', 'model-2', 'V6-LRN', 1, { decision: 'SHADOW', reasons: ['x'] }))
  chain = appendLearningEvent(chain, buildPromotionEventEnvelope('US', 'model-2', 'V6-LRN', 2, { decision: 'PROMOTE', reasons: [] }))
  const registry = deriveModelRegistry(chain, 'US', 'V6-LRN')
  assert.equal(registry.length, 1)
  assert.equal(registry[0]!.status, 'CHAMPION')
  assert.equal(registry[0]!.lifecycleEventCount, 2)
})

test('a rollback after promotion moves the model to ROLLED_BACK', () => {
  let chain: LearningEventRecord[] = []
  chain = appendLearningEvent(chain, buildPromotionEventEnvelope('US', 'model-3', 'V6-LRN', 1, { decision: 'PROMOTE', reasons: [] }))
  chain = appendLearningEvent(chain, buildRollbackEventEnvelope('US', 'model-3', 'V6-LRN', 2, { decision: 'ROLLBACK', reasons: ['YUKSEK_DRIFT'] }))
  const registry = deriveModelRegistry(chain, 'US', 'V6-LRN')
  assert.equal(registry[0]!.status, 'ROLLED_BACK')
})

test('a rollback recorded for a model that was never CHAMPION throws rather than guessing a state', () => {
  let chain: LearningEventRecord[] = []
  chain = appendLearningEvent(chain, buildPromotionEventEnvelope('US', 'model-4', 'V6-LRN', 1, { decision: 'SHADOW', reasons: [] }))
  // A hand-crafted rollback event for a never-CHAMPION model; buildRollbackEventEnvelope itself
  // only builds for an actual ROLLBACK decision, so this simulates a malformed/forged history.
  const forged = buildRollbackEventEnvelope('US', 'model-4', 'V6-LRN', 2, { decision: 'ROLLBACK', reasons: ['forged'] })
  chain = appendLearningEvent(chain, forged)
  assert.throws(() => deriveModelRegistry(chain, 'US', 'V6-LRN'))
})

test('drift events update lastDriftStatus and driftEventCount without changing lifecycle status', () => {
  let chain: LearningEventRecord[] = []
  chain = appendLearningEvent(chain, buildPromotionEventEnvelope('US', 'model-5', 'V6-LRN', 1, { decision: 'PROMOTE', reasons: [] }))
  chain = appendLearningEvent(chain, buildDriftDetectedEnvelope('US', 'model-5', 'V6-LRN', 2, 'DRIFT_WARNING'))
  chain = appendLearningEvent(chain, buildDriftDetectedEnvelope('US', 'model-5', 'V6-LRN', 3, 'DRIFT_HIGH'))
  const registry = deriveModelRegistry(chain, 'US', 'V6-LRN')
  assert.equal(registry[0]!.status, 'CHAMPION')
  assert.equal(registry[0]!.lastDriftStatus, 'DRIFT_HIGH')
  assert.equal(registry[0]!.driftEventCount, 2)
})

test('a model with no drift events ever reports STABLE and zero drift event count', () => {
  let chain: LearningEventRecord[] = []
  chain = appendLearningEvent(chain, buildPromotionEventEnvelope('US', 'model-6', 'V6-LRN', 1, { decision: 'PROMOTE', reasons: [] }))
  const registry = deriveModelRegistry(chain, 'US', 'V6-LRN')
  assert.equal(registry[0]!.lastDriftStatus, 'STABLE')
  assert.equal(registry[0]!.driftEventCount, 0)
})

test('the registry includes every distinct model, sorted by modelId, and ignores other engines/phases', () => {
  let chain: LearningEventRecord[] = []
  chain = appendLearningEvent(chain, buildPromotionEventEnvelope('US', 'model-b', 'V6-LRN', 1, { decision: 'SHADOW', reasons: [] }))
  chain = appendLearningEvent(chain, buildPromotionEventEnvelope('US', 'model-a', 'V6-LRN', 1, { decision: 'SHADOW', reasons: [] }))
  chain = appendLearningEvent(chain, buildPromotionEventEnvelope('BIST', 'model-a', 'V6-LRN', 1, { decision: 'SHADOW', reasons: [] }))
  chain = appendLearningEvent(chain, buildPromotionEventEnvelope('US', 'model-c', 'V6-ORC', 1, { decision: 'SHADOW', reasons: [] }))
  const registry = deriveModelRegistry(chain, 'US', 'V6-LRN')
  assert.deepEqual(registry.map(r => r.modelId), ['model-a', 'model-b'])
})

test('an empty chain derives an empty registry', () => {
  assert.deepEqual(deriveModelRegistry([], 'US', 'V6-LRN'), [])
})

// --- static source-text guard -----------------------------------------------------------------

const forbiddenTokens = ['RecordedTrade', 'botAdvice', 'PortfolioTrade', "origin: 'MANUAL'", 'origin:\'MANUAL\'']

test('the model registry contract module itself contains no manual-trade-history coupling tokens', () => {
  const path = fileURLToPath(new URL('../../shared/model-registry-contract.ts', import.meta.url))
  const source = readFileSync(path, 'utf8')
  for (const token of forbiddenTokens) {
    assert.ok(!source.includes(token), `model-registry-contract.ts içeriğinde yasak belirteç bulundu: ${token}`)
  }
})

// --- synthetic end-to-end: a full lifecycle projected into the lightweight JSON register ----------

test('synthetic evidence: register -> shadow -> promote -> drift -> rollback projects correctly end to end', () => {
  let chain: LearningEventRecord[] = []
  let seq = 1
  chain = appendLearningEvent(chain, buildPromotionEventEnvelope('OPT', 'model-e2e', 'V6-LRN', seq++, { decision: 'BLOCKED_NO_REAL_DATA', reasons: ['GERCEK_YETKILI_ANLIK_GORUNTU_YOK'] }))
  let registry = deriveModelRegistry(chain, 'OPT', 'V6-LRN')
  assert.equal(registry[0]!.status, 'PENDING')
  chain = appendLearningEvent(chain, buildPromotionEventEnvelope('OPT', 'model-e2e', 'V6-LRN', seq++, { decision: 'SHADOW', reasons: ['TAM_YUKSELTME_ESIGI_KARSILANMADI'] }))
  registry = deriveModelRegistry(chain, 'OPT', 'V6-LRN')
  assert.equal(registry[0]!.status, 'SHADOW')
  chain = appendLearningEvent(chain, buildPromotionEventEnvelope('OPT', 'model-e2e', 'V6-LRN', seq++, { decision: 'PROMOTE', reasons: [] }))
  registry = deriveModelRegistry(chain, 'OPT', 'V6-LRN')
  assert.equal(registry[0]!.status, 'CHAMPION')
  chain = appendLearningEvent(chain, buildDriftDetectedEnvelope('OPT', 'model-e2e', 'V6-LRN', seq++, 'DRIFT_HIGH'))
  registry = deriveModelRegistry(chain, 'OPT', 'V6-LRN')
  assert.equal(registry[0]!.lastDriftStatus, 'DRIFT_HIGH')
  assert.equal(registry[0]!.status, 'CHAMPION')
  chain = appendLearningEvent(chain, buildRollbackEventEnvelope('OPT', 'model-e2e', 'V6-LRN', seq++, { decision: 'ROLLBACK', reasons: ['YUKSEK_DRIFT'] }))
  registry = deriveModelRegistry(chain, 'OPT', 'V6-LRN')
  assert.equal(registry[0]!.status, 'ROLLED_BACK')
  assert.equal(registry[0]!.lifecycleEventCount, 4)
  assert.equal(registry[0]!.driftEventCount, 1)
})
