import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyPaperFillProvenance } from '../../shared/paper-fill-provenance.ts'
import type { PaperFillObservation } from '../../shared/paper-fill-provenance.ts'

const NOW = Date.parse('2025-11-28T15:31:00Z')
const createdAt = new Date(NOW - 10_000).toISOString()

function obs(over: Partial<PaperFillObservation> = {}): PaperFillObservation {
  return { source: 'ALPACA_PAPER_API', brokerStatus: 'filled', observedAt: new Date(NOW - 1_000).toISOString(), createdAt, now: NOW, ...over }
}

test('a genuine Alpaca-sourced observation with a concrete status and a sane timestamp is BROKER_PAPER_VERIFIED', () => {
  assert.equal(classifyPaperFillProvenance(obs()), 'BROKER_PAPER_VERIFIED')
})

test('an offline replay or virtual-book observation never counts as a real broker fill, however complete its fields are', () => {
  assert.equal(classifyPaperFillProvenance(obs({ source: 'OFFLINE_REPLAY' })), 'SYNTHETIC_REPLAY')
  assert.equal(classifyPaperFillProvenance(obs({ source: 'VIRTUAL_BOOK' })), 'VIRTUAL')
  assert.equal(classifyPaperFillProvenance(obs({ source: 'something-else' })), 'UNKNOWN')
})

test('a broker-tagged observation without a usable status or a sane timestamp fails closed to UNKNOWN, never upgraded', () => {
  assert.equal(classifyPaperFillProvenance(obs({ brokerStatus: null })), 'UNKNOWN')
  assert.equal(classifyPaperFillProvenance(obs({ brokerStatus: '' })), 'UNKNOWN')
  assert.equal(classifyPaperFillProvenance(obs({ observedAt: null })), 'UNKNOWN')
  assert.equal(classifyPaperFillProvenance(obs({ observedAt: new Date(NOW + 60_000).toISOString() })), 'UNKNOWN') // future
  assert.equal(classifyPaperFillProvenance(obs({ observedAt: new Date(NOW - 20_000).toISOString() })), 'UNKNOWN') // before creation
  assert.equal(classifyPaperFillProvenance(obs({ createdAt: 'not-a-date' })), 'UNKNOWN')
})

test('relabeling the exact same fields under a different source can never fabricate BROKER_PAPER_VERIFIED', () => {
  const sameFields = { brokerStatus: 'filled', observedAt: new Date(NOW - 1_000).toISOString(), createdAt, now: NOW }
  assert.equal(classifyPaperFillProvenance({ ...sameFields, source: 'VIRTUAL_BOOK' }), 'VIRTUAL')
  assert.equal(classifyPaperFillProvenance({ ...sameFields, source: 'OFFLINE_REPLAY' }), 'SYNTHETIC_REPLAY')
})
