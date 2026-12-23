import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  assertNoCodeRiskOrKeyMutation,
  candidateActivationScope,
  buildCandidateManifest,
  activateCandidate,
  rollbackActivation,
} from '../../shared/candidate-activation-contract.ts'
import type { CandidateManifest, ActivationInput } from '../../shared/candidate-activation-contract.ts'
import type { CandidateMetrics, PromotionResult, RollbackResult } from '../../shared/champion-challenger-contract.ts'
import type { OwnerApproval } from '../../shared/trade-data-privacy.ts'

const now = Date.parse('2026-12-23T19:00:00.000Z')

function champion(overrides: Partial<CandidateMetrics> = {}): CandidateMetrics {
  return { candidateId: 'champion-1', brier: 0.22, logLoss: 0.6, ece: 0.05, netEvAfterCosts: 100, driftStatus: 'STABLE', ...overrides }
}

function challenger(overrides: Partial<CandidateMetrics> = {}): CandidateMetrics {
  return { candidateId: 'challenger-1', brier: 0.18, logLoss: 0.55, ece: 0.03, netEvAfterCosts: 120, driftStatus: 'STABLE', ...overrides }
}

function promoted(overrides: Partial<PromotionResult> = {}): PromotionResult {
  return { decision: 'PROMOTE', reasons: [], ...overrides }
}

// --- assertNoCodeRiskOrKeyMutation --------------------------------------------------------------

test('a plain manifest passes the no-code/risk/key guard', () => {
  const manifest = buildCandidateManifest('US', champion(), challenger(), promoted())
  assert.doesNotThrow(() => assertNoCodeRiskOrKeyMutation(manifest))
})

test('a payload carrying a code, risk-gate or key/secret/token field is rejected', () => {
  assert.throws(() => assertNoCodeRiskOrKeyMutation({ candidateId: 'x', code: 'console.log(1)' }))
  assert.throws(() => assertNoCodeRiskOrKeyMutation({ candidateId: 'x', riskLimit: 1000 }))
  assert.throws(() => assertNoCodeRiskOrKeyMutation({ candidateId: 'x', apiKey: 'abc' }))
  assert.throws(() => assertNoCodeRiskOrKeyMutation({ candidateId: 'x', secret: 'abc' }))
})

// --- buildCandidateManifest ----------------------------------------------------------------------

test('the manifest summarizes engine, decision, reasons and both candidates\' metrics', () => {
  const manifest = buildCandidateManifest('US', champion(), challenger(), promoted())
  assert.deepEqual(manifest, {
    candidateId: 'challenger-1',
    engine: 'US',
    promotionDecision: 'PROMOTE',
    reasons: [],
    champion: { candidateId: 'champion-1', brier: 0.22, logLoss: 0.6, ece: 0.05, netEvAfterCosts: 100 },
    challenger: { candidateId: 'challenger-1', brier: 0.18, logLoss: 0.55, ece: 0.03, netEvAfterCosts: 120 },
  })
})

// --- activateCandidate ----------------------------------------------------------------------------

function approval(candidateId: string, overrides: Partial<OwnerApproval> = {}): OwnerApproval {
  return { approvedBy: 'owner', approvedAt: new Date(now - 60_000).toISOString(), scope: candidateActivationScope(candidateId), ...overrides }
}

function activationInput(manifest: CandidateManifest, overrides: Partial<ActivationInput> = {}): ActivationInput {
  return { manifest, ownerApproval: approval(manifest.candidateId), now, maxApprovalAgeMs: 3_600_000, ...overrides }
}

test('a PROMOTE manifest with a fresh, exactly-scoped, named approval activates', () => {
  const manifest = buildCandidateManifest('US', champion(), challenger(), promoted())
  const result = activateCandidate(activationInput(manifest))
  assert.deepEqual(result, { status: 'ACTIVATED', candidateId: 'challenger-1', reasons: [] })
})

test('a non-PROMOTE manifest is BLOCKED_NOT_PROMOTED, however valid the approval', () => {
  for (const decision of ['SHADOW', 'REJECT', 'BLOCKED_INCOMPLETE', 'BLOCKED_NO_REAL_DATA'] as const) {
    const manifest = buildCandidateManifest('US', champion(), challenger(), promoted({ decision, reasons: [] }))
    const result = activateCandidate(activationInput(manifest))
    assert.equal(result.status, 'BLOCKED_NOT_PROMOTED', `${decision} must never activate`)
  }
})

test('activation with no owner approval at all is blocked', () => {
  const manifest = buildCandidateManifest('US', champion(), challenger(), promoted())
  const result = activateCandidate(activationInput(manifest, { ownerApproval: null }))
  assert.equal(result.status, 'BLOCKED_APPROVAL_INVALID')
  assert.ok(result.reasons.includes('SAHIP_ONAYI_YOK'))
})

test('an approval scoped to a different candidate never activates this one', () => {
  const manifest = buildCandidateManifest('US', champion(), challenger(), promoted())
  const result = activateCandidate(activationInput(manifest, { ownerApproval: approval('some-other-candidate') }))
  assert.equal(result.status, 'BLOCKED_APPROVAL_INVALID')
  assert.ok(result.reasons.includes('ONAY_KAPSAMI_ESLESMIYOR'))
})

test('a stale or future-dated approval is blocked, never treated as still valid', () => {
  const manifest = buildCandidateManifest('US', champion(), challenger(), promoted())
  const stale = activateCandidate(activationInput(manifest, { ownerApproval: approval('challenger-1', { approvedAt: new Date(now - 7_200_000).toISOString() }) }))
  assert.equal(stale.status, 'BLOCKED_APPROVAL_INVALID')
  assert.ok(stale.reasons.includes('ONAY_ESKI_VEYA_GECERSIZ'))
  const future = activateCandidate(activationInput(manifest, { ownerApproval: approval('challenger-1', { approvedAt: new Date(now + 60_000).toISOString() }) }))
  assert.equal(future.status, 'BLOCKED_APPROVAL_INVALID')
})

test('an approval with no named approver is blocked even if otherwise fresh and in-scope', () => {
  const manifest = buildCandidateManifest('US', champion(), challenger(), promoted())
  const result = activateCandidate(activationInput(manifest, { ownerApproval: approval('challenger-1', { approvedBy: '  ' }) }))
  assert.equal(result.status, 'BLOCKED_APPROVAL_INVALID')
  assert.ok(result.reasons.includes('ONAYLAYAN_KIMLIGI_GECERSIZ'))
})

test('invalid time parameters fail closed rather than activating', () => {
  const manifest = buildCandidateManifest('US', champion(), challenger(), promoted())
  const result = activateCandidate(activationInput(manifest, { maxApprovalAgeMs: -1 }))
  assert.equal(result.status, 'BLOCKED_APPROVAL_INVALID')
  assert.ok(result.reasons.includes('ZAMAN_PARAMETRELERI_GECERSIZ'))
})

// --- rollbackActivation ----------------------------------------------------------------------------

test('an actual ROLLBACK decision rolls back without needing any fresh approval', () => {
  const rollback: RollbackResult = { decision: 'ROLLBACK', reasons: ['YUKSEK_DRIFT'] }
  const result = rollbackActivation('challenger-1', rollback)
  assert.deepEqual(result, { status: 'ROLLED_BACK', candidateId: 'challenger-1', reasons: ['YUKSEK_DRIFT'] })
})

test('a HOLD or BLOCKED_NO_REAL_DATA rollback result is NOT_APPLICABLE — nothing to roll back', () => {
  for (const decision of ['HOLD', 'BLOCKED_NO_REAL_DATA'] as const) {
    const result = rollbackActivation('challenger-1', { decision, reasons: [] })
    assert.deepEqual(result, { status: 'NOT_APPLICABLE', candidateId: 'challenger-1', reasons: [] })
  }
})

// --- static source-text guard -----------------------------------------------------------------

const forbiddenTokens = ['RecordedTrade', 'botAdvice', 'PortfolioTrade', "origin: 'MANUAL'", 'origin:\'MANUAL\'']

test('the candidate activation contract module itself contains no manual-trade-history coupling tokens', () => {
  const path = fileURLToPath(new URL('../../shared/candidate-activation-contract.ts', import.meta.url))
  const source = readFileSync(path, 'utf8')
  for (const token of forbiddenTokens) {
    assert.ok(!source.includes(token), `candidate-activation-contract.ts içeriğinde yasak belirteç bulundu: ${token}`)
  }
})

// --- synthetic end-to-end: manifest -> approved activation -> drift-triggered rollback -----------

test('synthetic evidence: a promoted candidate is activated on approval and later rolled back on a drift trigger', () => {
  const manifest = buildCandidateManifest('OPT', champion(), challenger(), promoted())
  const activation = activateCandidate(activationInput(manifest))
  assert.equal(activation.status, 'ACTIVATED')
  const rollback = rollbackActivation(manifest.candidateId, { decision: 'ROLLBACK', reasons: ['YUKSEK_DRIFT', 'NET_EV_GERILEME'] })
  assert.equal(rollback.status, 'ROLLED_BACK')
  assert.deepEqual(rollback.reasons, ['YUKSEK_DRIFT', 'NET_EV_GERILEME'])
})
