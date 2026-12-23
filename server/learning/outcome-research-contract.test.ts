import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  buildOutcomeLearningEnvelope,
  researchExportGate,
  PRIVATE_OUTCOME_RESEARCH_EXPORT_SCOPE,
} from '../../shared/outcome-research-contract.ts'
import type { OutcomeRecord, ResearchExportGateInput } from '../../shared/outcome-research-contract.ts'
import { appendLearningEvent, validateLearningEventChain } from '../../shared/learning-event-contract.ts'
import type { LearningEventRecord } from '../../shared/learning-event-contract.ts'
import type { OwnerApproval } from '../../shared/trade-data-privacy.ts'

const now = Date.parse('2026-12-23T17:00:00.000Z')

function outcome(overrides: Partial<OutcomeRecord> = {}): OutcomeRecord {
  return {
    engine: 'US', outcomeKind: 'CLOSED_TRADE', subjectId: 'outcome-1', dataClass: 'PAPER',
    labelAvailable: true, payload: { pnl: 12.5 }, ...overrides,
  }
}

// --- buildOutcomeLearningEnvelope ----------------------------------------------------------------

test('a valid outcome record builds an OUTCOME_RECORDED envelope carrying its fields', () => {
  const envelope = buildOutcomeLearningEnvelope(outcome(), 'V6-LRN', 1)
  assert.equal(envelope.kind, 'OUTCOME_RECORDED')
  assert.equal(envelope.engine, 'US')
  assert.equal(envelope.subjectId, 'outcome-1')
  assert.deepEqual(envelope.payload, { outcomeKind: 'CLOSED_TRADE', dataClass: 'PAPER', labelAvailable: true, detail: { pnl: 12.5 } })
})

test('each outcome kind named in the Master Plan builds a valid envelope', () => {
  for (const outcomeKind of ['CLOSED_TRADE', 'REJECTED_SIGNAL', 'UNOPENED_SIGNAL', 'SHADOW_ALTERNATIVE'] as const) {
    const envelope = buildOutcomeLearningEnvelope(outcome({ outcomeKind, subjectId: `o-${outcomeKind.toLowerCase()}` }), 'V6-LRN', 1)
    assert.equal(envelope.payload && (envelope.payload as any).outcomeKind, outcomeKind)
  }
})

test('labelAvailable=false is carried through unchanged, never guessed true (censored/delayed outcome)', () => {
  const envelope = buildOutcomeLearningEnvelope(outcome({ outcomeKind: 'SHADOW_ALTERNATIVE', labelAvailable: false }), 'V6-LRN', 1)
  assert.equal((envelope.payload as any).labelAvailable, false)
})

test('an invalid outcome kind, data class or subject id is rejected', () => {
  assert.throws(() => buildOutcomeLearningEnvelope(outcome({ outcomeKind: 'OTHER' as any }), 'V6-LRN', 1))
  assert.throws(() => buildOutcomeLearningEnvelope(outcome({ dataClass: 'TRUSTED' as any }), 'V6-LRN', 1))
  assert.throws(() => buildOutcomeLearningEnvelope(outcome({ subjectId: '' }), 'V6-LRN', 1))
})

test('a payload coupled to the manual trade history is rejected at envelope-build time', () => {
  assert.throws(() => buildOutcomeLearningEnvelope(outcome({ payload: { note: 'RecordedTrade reference' } }), 'V6-LRN', 1))
})

test('a built envelope appends cleanly into a learning-event chain and validates', () => {
  let chain: LearningEventRecord[] = []
  chain = appendLearningEvent(chain, buildOutcomeLearningEnvelope(outcome({ subjectId: 'o-1' }), 'V6-LRN', 1))
  chain = appendLearningEvent(chain, buildOutcomeLearningEnvelope(outcome({ subjectId: 'o-1', outcomeKind: 'SHADOW_ALTERNATIVE', labelAvailable: false }), 'V6-LRN', 2))
  assert.equal(chain.length, 2)
  assert.equal(validateLearningEventChain(chain), true)
})

// --- researchExportGate ---------------------------------------------------------------------------

function gateInput(overrides: Partial<ResearchExportGateInput> = {}): ResearchExportGateInput {
  return { dataClass: 'PAPER', granularity: 'AGGREGATE', ownerApproval: null, now, maxApprovalAgeMs: 3_600_000, ...overrides }
}

function approval(overrides: Partial<OwnerApproval> = {}): OwnerApproval {
  return { approvedBy: 'owner', approvedAt: new Date(now - 60_000).toISOString(), scope: PRIVATE_OUTCOME_RESEARCH_EXPORT_SCOPE, ...overrides }
}

test('synthetic (SIMULATED) and indicative outcomes are always exportable, raw or aggregate, with no approval', () => {
  for (const dataClass of ['SIMULATED', 'INDICATIVE'] as const) {
    for (const granularity of ['RAW', 'AGGREGATE'] as const) {
      const result = researchExportGate(gateInput({ dataClass, granularity, ownerApproval: null }))
      assert.deepEqual(result, { decision: 'ALLOWED', reasons: [] })
    }
  }
})

test('UNKNOWN is always blocked, any granularity, approval or not — never guessed exportable', () => {
  const withoutApproval = researchExportGate(gateInput({ dataClass: 'UNKNOWN', granularity: 'AGGREGATE', ownerApproval: null }))
  assert.equal(withoutApproval.decision, 'BLOCKED')
  const withApproval = researchExportGate(gateInput({ dataClass: 'UNKNOWN', granularity: 'AGGREGATE', ownerApproval: approval() }))
  assert.equal(withApproval.decision, 'BLOCKED')
  const raw = researchExportGate(gateInput({ dataClass: 'UNKNOWN', granularity: 'RAW', ownerApproval: approval() }))
  assert.equal(raw.decision, 'BLOCKED')
})

test('raw PAPER or REAL data is never exportable, even with a perfectly valid owner approval', () => {
  for (const dataClass of ['PAPER', 'REAL'] as const) {
    const result = researchExportGate(gateInput({ dataClass, granularity: 'RAW', ownerApproval: approval() }))
    assert.equal(result.decision, 'BLOCKED')
    assert.ok(result.reasons.includes('HAM_ÖZEL_VERİ_DIŞARI_AKTARILAMAZ'))
  }
})

test('an aggregate over PAPER or REAL data requires a fresh, exactly-scoped, named owner approval', () => {
  for (const dataClass of ['PAPER', 'REAL'] as const) {
    const allowed = researchExportGate(gateInput({ dataClass, granularity: 'AGGREGATE', ownerApproval: approval() }))
    assert.deepEqual(allowed, { decision: 'ALLOWED', reasons: [] })
  }
})

test('an aggregate export with no owner approval at all is blocked', () => {
  const result = researchExportGate(gateInput({ granularity: 'AGGREGATE', ownerApproval: null }))
  assert.equal(result.decision, 'BLOCKED')
  assert.ok(result.reasons.includes('SAHİP_ONAYI_YOK'))
})

test('an approval for a different scope never covers the research-export scope', () => {
  const result = researchExportGate(gateInput({ ownerApproval: approval({ scope: 'US_OPTIONS_LIVE_ORDERS' }) }))
  assert.equal(result.decision, 'BLOCKED')
  assert.ok(result.reasons.includes('ONAY_KAPSAMI_EŞLEŞMİYOR'))
})

test('a stale or future-dated approval is blocked, never treated as still valid', () => {
  const stale = researchExportGate(gateInput({ ownerApproval: approval({ approvedAt: new Date(now - 7_200_000).toISOString() }) }))
  assert.equal(stale.decision, 'BLOCKED')
  const future = researchExportGate(gateInput({ ownerApproval: approval({ approvedAt: new Date(now + 60_000).toISOString() }) }))
  assert.equal(future.decision, 'BLOCKED')
})

test('an approval with no named approver is blocked even if otherwise fresh and in-scope', () => {
  const result = researchExportGate(gateInput({ ownerApproval: approval({ approvedBy: '  ' }) }))
  assert.equal(result.decision, 'BLOCKED')
})

test('a malformed data class, granularity, or time parameter fails closed rather than falling through', () => {
  assert.equal(researchExportGate(gateInput({ dataClass: 'TRUSTED' as any })).decision, 'BLOCKED')
  assert.equal(researchExportGate(gateInput({ granularity: 'FULL' as any })).decision, 'BLOCKED')
  assert.equal(researchExportGate(gateInput({ maxApprovalAgeMs: -1 })).decision, 'BLOCKED')
})

// --- static source-text guard: the outcome-research contract itself never references the --------
// user's own manual trade history, mirroring every prior EXE/LRN guard. --------------------------

const forbiddenTokens = ['RecordedTrade', 'botAdvice', 'PortfolioTrade', "origin: 'MANUAL'", 'origin:\'MANUAL\'']

test('the outcome-research contract module itself contains no manual-trade-history coupling tokens', () => {
  const path = fileURLToPath(new URL('../../shared/outcome-research-contract.ts', import.meta.url))
  const source = readFileSync(path, 'utf8')
  for (const token of forbiddenTokens) {
    assert.ok(!source.includes(token), `outcome-research-contract.ts içeriğinde yasak belirteç bulundu: ${token}`)
  }
})

// --- synthetic end-to-end evidence: closed trade, rejected signal, unopened signal and shadow ----
// alternative recorded, chained and validated; none exportable raw, none without owner approval. --

test('synthetic evidence: a small multi-kind outcome chain builds, validates, and is gated correctly for export', () => {
  const records: OutcomeRecord[] = [
    { engine: 'US', outcomeKind: 'CLOSED_TRADE', subjectId: 'o-synthetic', dataClass: 'PAPER', labelAvailable: true, payload: { pnl: 4.2 } },
    { engine: 'US', outcomeKind: 'REJECTED_SIGNAL', subjectId: 'o-synthetic', dataClass: 'PAPER', labelAvailable: true, payload: { reason: 'risk_budget_exhausted' } },
    { engine: 'BIST', outcomeKind: 'UNOPENED_SIGNAL', subjectId: 'o-synthetic-bist', dataClass: 'SIMULATED', labelAvailable: false, payload: { reason: 'slot_unavailable' } },
    { engine: 'OPT', outcomeKind: 'SHADOW_ALTERNATIVE', subjectId: 'o-synthetic-opt', dataClass: 'SIMULATED', labelAvailable: false, payload: { variant: 'trailing_stop' } },
  ]
  let chain: LearningEventRecord[] = []
  for (const [i, record] of records.entries()) {
    const sameSubjectBefore = records.slice(0, i).filter(r => r.subjectId === record.subjectId).length
    chain = appendLearningEvent(chain, buildOutcomeLearningEnvelope(record, 'V6-LRN', sameSubjectBefore + 1))
  }
  assert.equal(chain.length, 4)
  assert.equal(validateLearningEventChain(chain), true)
  // The real (PAPER) closed trade and rejected signal: never raw, aggregate only with approval.
  assert.equal(researchExportGate({ dataClass: 'PAPER', granularity: 'RAW', ownerApproval: approval(), now, maxApprovalAgeMs: 3_600_000 }).decision, 'BLOCKED')
  assert.equal(researchExportGate({ dataClass: 'PAPER', granularity: 'AGGREGATE', ownerApproval: approval(), now, maxApprovalAgeMs: 3_600_000 }).decision, 'ALLOWED')
  // The synthetic (SIMULATED) unopened signal and shadow alternative: exportable raw, no approval needed.
  assert.equal(researchExportGate({ dataClass: 'SIMULATED', granularity: 'RAW', ownerApproval: null, now, maxApprovalAgeMs: 3_600_000 }).decision, 'ALLOWED')
})
