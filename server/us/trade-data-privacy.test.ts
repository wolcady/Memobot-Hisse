import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { classifyTradeDataSource, releaseActivationGate } from '../../shared/trade-data-privacy.ts'
import type { OwnerApproval } from '../../shared/trade-data-privacy.ts'

const now = Date.parse('2026-12-23T16:00:00.000Z')
const createdAt = new Date(now - 10_000).toISOString()
const observedAt = new Date(now - 5_000).toISOString()

// --- classifyTradeDataSource ---------------------------------------------------------------

test('a fully verified PAPER_BROKER_VERIFIED observation classifies as PAPER', () => {
  assert.equal(classifyTradeDataSource({ source: 'PAPER_BROKER_VERIFIED', brokerStatus: 'filled', observedAt, createdAt, now }), 'PAPER')
})

test('a fully verified LIVE_BROKER_VERIFIED observation classifies as REAL', () => {
  assert.equal(classifyTradeDataSource({ source: 'LIVE_BROKER_VERIFIED', brokerStatus: 'filled', observedAt, createdAt, now }), 'REAL')
})

test('synthetic replay and indicative feed sources never claim PAPER or REAL', () => {
  assert.equal(classifyTradeDataSource({ source: 'SYNTHETIC_REPLAY', brokerStatus: 'filled', observedAt, createdAt, now }), 'SIMULATED')
  assert.equal(classifyTradeDataSource({ source: 'INDICATIVE_FEED', brokerStatus: 'filled', observedAt, createdAt, now }), 'INDICATIVE')
})

test('a broker-tagged source with missing, empty or chronologically insane evidence fails closed to UNKNOWN, never fabricating verification', () => {
  assert.equal(classifyTradeDataSource({ source: 'PAPER_BROKER_VERIFIED', brokerStatus: null, observedAt, createdAt, now }), 'UNKNOWN')
  assert.equal(classifyTradeDataSource({ source: 'PAPER_BROKER_VERIFIED', brokerStatus: '  ', observedAt, createdAt, now }), 'UNKNOWN')
  assert.equal(classifyTradeDataSource({ source: 'PAPER_BROKER_VERIFIED', brokerStatus: 'filled', observedAt: new Date(now + 60_000).toISOString(), createdAt, now }), 'UNKNOWN')
  assert.equal(classifyTradeDataSource({ source: 'PAPER_BROKER_VERIFIED', brokerStatus: 'filled', observedAt: new Date(now - 20_000).toISOString(), createdAt, now }), 'UNKNOWN')
  assert.equal(classifyTradeDataSource({ source: 'LIVE_BROKER_VERIFIED', brokerStatus: null, observedAt, createdAt, now }), 'UNKNOWN')
})

test('relabeling identical fields under an unrecognized source is UNKNOWN, not any trusted class', () => {
  assert.equal(classifyTradeDataSource({ source: 'SOMETHING_ELSE', brokerStatus: 'filled', observedAt, createdAt, now }), 'UNKNOWN')
})

// --- releaseActivationGate ------------------------------------------------------------------

function approval(overrides: Partial<OwnerApproval> = {}): OwnerApproval {
  return { approvedBy: 'owner', approvedAt: new Date(now - 60_000).toISOString(), scope: 'US_OPTIONS_LIVE_ORDERS', ...overrides }
}

test('release reached plus a fresh, exactly-scoped owner approval is ALLOWED', () => {
  const result = releaseActivationGate({
    requestedScope: 'US_OPTIONS_LIVE_ORDERS', releasePhaseReached: true, ownerApproval: approval(), now, maxApprovalAgeMs: 3_600_000,
  })
  assert.deepEqual(result, { decision: 'ALLOWED', reasons: [] })
})

test('activation is never allowed before the RELEASE phase, even with a valid approval', () => {
  const result = releaseActivationGate({
    requestedScope: 'US_OPTIONS_LIVE_ORDERS', releasePhaseReached: false, ownerApproval: approval(), now, maxApprovalAgeMs: 3_600_000,
  })
  assert.equal(result.decision, 'BLOCKED')
  assert.ok(result.reasons.includes('RELEASE_FAZI_ULAŞILMADI'))
})

test('activation is never allowed with no owner approval at all, release phase notwithstanding', () => {
  const result = releaseActivationGate({
    requestedScope: 'US_OPTIONS_LIVE_ORDERS', releasePhaseReached: true, ownerApproval: null, now, maxApprovalAgeMs: 3_600_000,
  })
  assert.equal(result.decision, 'BLOCKED')
  assert.ok(result.reasons.includes('SAHİP_ONAYI_YOK'))
})

test('an approval for a different scope never covers the requested scope, even a seemingly broader one', () => {
  const result = releaseActivationGate({
    requestedScope: 'US_OPTIONS_LIVE_ORDERS', releasePhaseReached: true,
    ownerApproval: approval({ scope: 'US_EQUITY_LIVE_ORDERS' }), now, maxApprovalAgeMs: 3_600_000,
  })
  assert.equal(result.decision, 'BLOCKED')
  assert.ok(result.reasons.includes('ONAY_KAPSAMI_EŞLEŞMİYOR'))
})

test('a stale or future-dated approval is blocked, never treated as still valid', () => {
  const stale = releaseActivationGate({
    requestedScope: 'US_OPTIONS_LIVE_ORDERS', releasePhaseReached: true,
    ownerApproval: approval({ approvedAt: new Date(now - 7_200_000).toISOString() }), now, maxApprovalAgeMs: 3_600_000,
  })
  assert.equal(stale.decision, 'BLOCKED')
  const future = releaseActivationGate({
    requestedScope: 'US_OPTIONS_LIVE_ORDERS', releasePhaseReached: true,
    ownerApproval: approval({ approvedAt: new Date(now + 60_000).toISOString() }), now, maxApprovalAgeMs: 3_600_000,
  })
  assert.equal(future.decision, 'BLOCKED')
})

test('an approval with no named approver is blocked even if otherwise fresh and in-scope', () => {
  const result = releaseActivationGate({
    requestedScope: 'US_OPTIONS_LIVE_ORDERS', releasePhaseReached: true,
    ownerApproval: approval({ approvedBy: '  ' }), now, maxApprovalAgeMs: 3_600_000,
  })
  assert.equal(result.decision, 'BLOCKED')
})

// --- static source-text guard: US equity/option engines never couple to the user's own manual
// trade history, mirroring V6-EXE-001's BIST guard for the US side. -----------------------------

const forbiddenTokens = ['RecordedTrade', 'botAdvice', 'PortfolioTrade', "origin: 'MANUAL'", 'origin:\'MANUAL\'']
const guardedFiles = [
  '../../server/us/paper-orders.ts',
  '../../server/us/paper-risk.ts',
  '../../server/us/option-paper.ts',
  '../../shared/option-single-leg-lifecycle.ts',
  '../../shared/option-paper-preflight.ts',
  '../../shared/paper-fill-provenance.ts',
  '../../shared/option-exit-experiment.ts',
  '../../shared/trade-data-privacy.ts',
]

test('none of the US equity/option engine or lifecycle modules import or reference the user\'s own manual trade history', () => {
  for (const relative of guardedFiles) {
    const path = fileURLToPath(new URL(relative, import.meta.url))
    const source = readFileSync(path, 'utf8')
    for (const token of forbiddenTokens) {
      assert.ok(!source.includes(token), `${relative} içeriğinde yasak belirteç bulundu: ${token}`)
    }
  }
})

test('option-paper.ts submission stays disabled by default in committed source, pinning the activation default', () => {
  const path = fileURLToPath(new URL('../../server/us/option-paper.ts', import.meta.url))
  const source = readFileSync(path, 'utf8')
  assert.match(source, /enabled\s*=\s*false/, 'option-paper.ts submit() varsayılanı enabled=false olmalı')
})
