import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  buildLearningEventKey,
  assertNoManualTradeHistoryCoupling,
  appendLearningEvent,
  validateLearningEventChain,
  GENESIS_HASH,
} from '../../shared/learning-event-contract.ts'
import type { LearningEventEnvelope, LearningEventRecord } from '../../shared/learning-event-contract.ts'

// --- buildLearningEventKey ---------------------------------------------------------------------

test('identical identity fields always produce the identical deterministic key', () => {
  const identity = { engine: 'US' as const, phaseId: 'V6-LRN', kind: 'TRIAL_PROPOSED' as const, subjectId: 'optuna-study-1', sequence: 1 }
  assert.equal(buildLearningEventKey(identity), buildLearningEventKey({ ...identity }))
})

test('any differing identity field changes the key', () => {
  const base = { engine: 'US' as const, phaseId: 'V6-LRN', kind: 'TRIAL_PROPOSED' as const, subjectId: 'optuna-study-1', sequence: 1 }
  const baseKey = buildLearningEventKey(base)
  assert.notEqual(buildLearningEventKey({ ...base, engine: 'BIST' }), baseKey)
  assert.notEqual(buildLearningEventKey({ ...base, phaseId: 'V6-ORC' }), baseKey)
  assert.notEqual(buildLearningEventKey({ ...base, kind: 'TRIAL_RECORDED' }), baseKey)
  assert.notEqual(buildLearningEventKey({ ...base, subjectId: 'optuna-study-2' }), baseKey)
  assert.notEqual(buildLearningEventKey({ ...base, sequence: 2 }), baseKey)
})

test('an invalid engine, id or non-positive sequence is rejected rather than silently keyed', () => {
  const base = { engine: 'US' as const, phaseId: 'V6-LRN', kind: 'TRIAL_PROPOSED' as const, subjectId: 'optuna-study-1', sequence: 1 }
  assert.throws(() => buildLearningEventKey({ ...base, engine: 'CRYPTO' as any }))
  assert.throws(() => buildLearningEventKey({ ...base, subjectId: '' }))
  assert.throws(() => buildLearningEventKey({ ...base, sequence: 0 }))
  assert.throws(() => buildLearningEventKey({ ...base, sequence: 1.5 }))
})

// --- assertNoManualTradeHistoryCoupling --------------------------------------------------------

test('a clean synthetic payload passes the manual-trade-history privacy guard', () => {
  assert.doesNotThrow(() => assertNoManualTradeHistoryCoupling({ study: 'optuna-study-1', trial: 7, value: 0.42 }))
})

test('any of the EXE-phase forbidden tokens anywhere in the payload fails closed', () => {
  assert.throws(() => assertNoManualTradeHistoryCoupling({ note: 'see RecordedTrade for context' }))
  assert.throws(() => assertNoManualTradeHistoryCoupling({ note: 'botAdvice applied' }))
  assert.throws(() => assertNoManualTradeHistoryCoupling({ note: 'linked PortfolioTrade row' }))
  assert.throws(() => assertNoManualTradeHistoryCoupling({ origin: 'MANUAL' }))
})

// --- appendLearningEvent / validateLearningEventChain -------------------------------------------

function envelope(overrides: Partial<LearningEventEnvelope> = {}): LearningEventEnvelope {
  return { engine: 'US', phaseId: 'V6-LRN', kind: 'EVENT_CONTRACT_SELF_TEST', subjectId: 'self-test', sequence: 1, payload: { note: 'synthetic' }, ...overrides }
}

test('appending to an empty chain starts from the genesis hash and produces a one-record chain', () => {
  const chain = appendLearningEvent([], envelope())
  assert.equal(chain.length, 1)
  assert.equal(chain[0]!.previousHash, GENESIS_HASH)
  assert.equal(chain[0]!.sequence, 1)
})

test('the input chain array is never mutated by append', () => {
  const original: LearningEventRecord[] = []
  const next = appendLearningEvent(original, envelope())
  assert.equal(original.length, 0)
  assert.equal(next.length, 1)
})

test('appending the same sequence of synthetic events always yields the identical final chain hash (determinism)', () => {
  const events: LearningEventEnvelope[] = [
    envelope({ kind: 'TRIAL_PROPOSED', subjectId: 'optuna-study-1', sequence: 1, payload: { params: { lr: 0.01 } } }),
    envelope({ kind: 'TRIAL_RECORDED', subjectId: 'optuna-study-1', sequence: 2, payload: { score: 0.71 } }),
    envelope({ kind: 'MODEL_CANDIDATE_REGISTERED', subjectId: 'candidate-7', sequence: 1, payload: { version: 'v0.0.1-synthetic' } }),
  ]
  const build = () => events.reduce((chain: LearningEventRecord[], e) => appendLearningEvent(chain, e), [])
  const first = build()
  const second = build()
  assert.deepEqual(first.map(r => r.hash), second.map(r => r.hash))
  assert.equal(first.at(-1)!.hash, second.at(-1)!.hash)
})

test('a duplicate (engine, phaseId, kind, subjectId, sequence) key is rejected', () => {
  const chain = appendLearningEvent([], envelope())
  assert.throws(() => appendLearningEvent(chain, envelope()))
})

test('an out-of-order sequence for the same (engine, phaseId) lineage is rejected', () => {
  const chain = appendLearningEvent([], envelope({ subjectId: 'study-a', sequence: 1 }))
  assert.throws(() => appendLearningEvent(chain, envelope({ subjectId: 'study-a', sequence: 3 })))
})

test('independent subjects each start their own sequence at 1 within the same chain', () => {
  let chain: LearningEventRecord[] = []
  chain = appendLearningEvent(chain, envelope({ subjectId: 'study-a', sequence: 1 }))
  chain = appendLearningEvent(chain, envelope({ subjectId: 'study-b', sequence: 1 }))
  assert.equal(chain.length, 2)
})

test('a payload coupling to the manual trade history is rejected at append time, not just at read time', () => {
  assert.throws(() => appendLearningEvent([], envelope({ payload: { note: 'RecordedTrade reference' } })))
})

test('a freshly built chain validates end to end', () => {
  let chain: LearningEventRecord[] = []
  chain = appendLearningEvent(chain, envelope({ sequence: 1 }))
  chain = appendLearningEvent(chain, envelope({ kind: 'TRIAL_RECORDED', sequence: 2 }))
  assert.equal(validateLearningEventChain(chain), true)
})

test('an empty chain validates trivially', () => {
  assert.equal(validateLearningEventChain([]), true)
})

test('tampering with a recorded envelope after the fact is detected by chain validation', () => {
  const chain = appendLearningEvent([], envelope())
  const tampered: LearningEventRecord[] = [{ ...chain[0]!, envelope: { ...chain[0]!.envelope, payload: { note: 'altered' } } }]
  assert.equal(validateLearningEventChain(tampered), false)
})

test('breaking the previousHash link is detected by chain validation', () => {
  let chain = appendLearningEvent([], envelope({ subjectId: 'study-a', sequence: 1 }))
  chain = appendLearningEvent(chain, envelope({ subjectId: 'study-a', sequence: 2 }))
  const broken: LearningEventRecord[] = [chain[0]!, { ...chain[1]!, previousHash: GENESIS_HASH }]
  assert.equal(validateLearningEventChain(broken), false)
})

// --- static source-text guard: the contract module itself never references the user's own ------
// manual trade history, mirroring V6-EXE-001/006's guards for the EXE phase. ---------------------

const forbiddenTokens = ['RecordedTrade', 'botAdvice', 'PortfolioTrade', "origin: 'MANUAL'", 'origin:\'MANUAL\'']

test('the learning-event contract module itself contains no manual-trade-history coupling tokens (outside its own guard list)', () => {
  const path = fileURLToPath(new URL('../../shared/learning-event-contract.ts', import.meta.url))
  const source = readFileSync(path, 'utf8')
  // The module legitimately names these tokens inside its own guard constant/comments/tests; exclude the one line that declares them.
  const sourceWithoutGuardDeclaration = source.replace(/const FORBIDDEN_TOKENS[^\n]*\n/, '')
  for (const token of forbiddenTokens) {
    assert.ok(!sourceWithoutGuardDeclaration.includes(token), `learning-event-contract.ts içeriğinde yasak belirteç bulundu: ${token}`)
  }
})

// --- synthetic end-to-end evidence: a small, fully synthetic multi-kind chain exercising ---------
// the envelope kinds the later LRN tasks will specialize against. No real data, no training. -----

test('synthetic evidence: a small multi-kind, multi-engine learning-event chain builds and validates', () => {
  let chain: LearningEventRecord[] = []
  chain = appendLearningEvent(chain, { engine: 'US', phaseId: 'V6-LRN', kind: 'TRIAL_PROPOSED', subjectId: 'optuna-study-1', sequence: 1, payload: { params: { depth: 3 } } })
  chain = appendLearningEvent(chain, { engine: 'US', phaseId: 'V6-LRN', kind: 'TRIAL_RECORDED', subjectId: 'optuna-study-1', sequence: 2, payload: { score: 0.63, status: 'complete' } })
  chain = appendLearningEvent(chain, { engine: 'US', phaseId: 'V6-LRN', kind: 'MODEL_CANDIDATE_REGISTERED', subjectId: 'candidate-synthetic-1', sequence: 1, payload: { fromTrial: 'optuna-study-1' } })
  chain = appendLearningEvent(chain, { engine: 'BIST', phaseId: 'V6-LRN', kind: 'DRIFT_DETECTED', subjectId: 'candidate-synthetic-1', sequence: 1, payload: { metric: 'psi', value: 0.31 } })
  assert.equal(chain.length, 4)
  assert.equal(validateLearningEventChain(chain), true)
  assert.ok(chain.every(r => /^[a-f0-9]{64}$/.test(r.hash)))
})
